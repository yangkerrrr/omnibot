import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {createMinecraftStatusReader,freshGameStatus} from '../src/bot/minecraft-status.ts';
import {runtimeSnapshot,statusPresentation} from '../src/bot/status-card-renderer.ts';
const varint=n=>{let v=n>>>0,a=[];do{let b=v&127;v>>>=7;if(v)b|=128;a.push(b);}while(v);return Buffer.from(a);};
const frame=b=>Buffer.concat([varint(b.length),b]);
const data={version:{name:'NeoForge 1.21.1',protocol:767},players:{online:4,max:20,sample:[{name:'PRIVATE_PLAYER',id:'secret'}]},description:'PRIVATE_MOTD',favicon:'PRIVATE_ICON'};
const packet=value=>{const body=Buffer.from(JSON.stringify(value));return frame(Buffer.concat([Buffer.from([0]),varint(body.length),body]));};
async function fixture(t,response=packet(data)){
 let connections=0;const sockets=new Set();
 const server=createServer(socket=>{
  sockets.add(socket);connections++;socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});
  let received=Buffer.alloc(0),sent=false;
  socket.on('data',chunk=>{
   received=Buffer.concat([received,chunk]);
   const host=Buffer.from('127.0.0.1'),port=Buffer.alloc(2);port.writeUInt16BE(server.address().port);
   const expected=Buffer.concat([frame(Buffer.concat([varint(0),varint(-1),varint(host.length),host,port,varint(1)])),frame(varint(0))]);
   if(received.length>=expected.length&&!sent){
    sent=true;assert.deepEqual(received,expected);
    if(response){socket.write(response.subarray(0,1));setImmediate(()=>socket.write(response.subarray(1)));}
   }
  });
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(resolve);}));
 const env={COMMUNITY_CARDS_GAME_STATUS_ENABLED:'true',COMMUNITY_CARDS_GAME_STATUS_HOST:'127.0.0.1',COMMUNITY_CARDS_GAME_STATUS_PORT:String(server.address().port)};
 return {env,connections:()=>connections};
}
test('pinned local fixture receives status handshake only; output excludes all private fields; 60s cap across concurrent calls',async t=>{
 const f=await fixture(t);let now=100_000;
 const reader=createMinecraftStatusReader(f.env,()=>now);
 const [a,b]=await Promise.all([reader.observe('untrusted.example',123),reader.observe()]);
 assert.deepEqual(a,b);assert.deepEqual(a,{responded:true,checkedAt:now,online:4,max:20,version:'NeoForge 1.21.1'});
 assert.equal(f.connections(),1);assert.doesNotMatch(JSON.stringify(a),/PRIVATE|secret|127\.0\.0\.1/);
 now+=59_999;assert.deepEqual(await reader.observe(),a);assert.equal(f.connections(),1);
 now+=1;assert.equal((await reader.observe()).checkedAt,now);assert.equal(f.connections(),2);
});
test('disabled and invalid protected config never connect; target captured once',async t=>{
 const f=await fixture(t);
 for(const env of [{...f.env,COMMUNITY_CARDS_GAME_STATUS_ENABLED:'false'},{...f.env,COMMUNITY_CARDS_GAME_STATUS_HOST:'http://127.0.0.1'},{...f.env,COMMUNITY_CARDS_GAME_STATUS_PORT:'65536'}]){
  assert.deepEqual(await createMinecraftStatusReader(env).observe(),{responded:false});
 }
 assert.equal(f.connections(),0);
 const env={...f.env},reader=createMinecraftStatusReader(env);
 env.COMMUNITY_CARDS_GAME_STATUS_HOST='untrusted.example';assert.equal((await reader.observe()).responded,true);assert.equal(f.connections(),1);
});
for(const [name,response] of Object.entries({
 'oversized packet':varint(65537),
 'malformed JSON':frame(Buffer.from([0,1,0xff])),
 'wrong packet ID':frame(Buffer.from([1,2,123,125])),
 'extra trailing data':Buffer.concat([packet(data),Buffer.from([0])]),
 'unsafe version':packet({...data,version:{name:'@everyone https://bad.example',protocol:767}}),
 'invalid player counts':packet({...data,players:{online:100,max:5}})
})){
 test(name+' fails closed, no repeat within minute',async t=>{
  const f=await fixture(t,response);const reader=createMinecraftStatusReader(f.env);
  assert.deepEqual(await reader.observe(),{responded:false});assert.deepEqual(await reader.observe(),{responded:false});assert.equal(f.connections(),1);
 });
}
test('silent TCP socket times out after bounded 3s and returns unknown',async t=>{
 const f=await fixture(t,null),reader=createMinecraftStatusReader(f.env),start=Date.now();
 assert.deepEqual(await reader.observe(),{responded:false});assert.ok(Date.now()-start<4000);assert.equal(f.connections(),1);
});
test('stale direct status is unknown and independent from bridge or bot readiness',()=>{
 const now=100_000,game={responded:true,checkedAt:now-1000,online:4,max:20,version:'NeoForge 1.21.1'};
 assert.deepEqual(freshGameStatus(game,now+60_000),{responded:false});
 const snap=runtimeSnapshot(true,{connected:false,lastSync:0,status:null},now,game);
 const text=statusPresentation(snap,now).text;
 assert.match(text,/OmniBot: READY/);assert.match(text,/Minecraft bridge: UNKNOWN/);assert.match(text,/Direct game status: ONLINE \(Java status response\)/);assert.match(text,/4 \/ 20 players, NeoForge 1.21.1/);
 assert.doesNotMatch(statusPresentation({...snap,game:{...game,checkedAt:now-60_001}},now).text,/Direct game status: ONLINE/);
 assert.doesNotMatch(statusPresentation({...snap,sourceVerified:false},now).text,/Direct game status: ONLINE/);
});

test('closed localhost port returns unknown without attempting alternate hosts',async()=>{
 const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;await new Promise(resolve=>server.close(resolve));
 const reader=createMinecraftStatusReader({COMMUNITY_CARDS_GAME_STATUS_ENABLED:'true',COMMUNITY_CARDS_GAME_STATUS_HOST:'127.0.0.1',COMMUNITY_CARDS_GAME_STATUS_PORT:String(port)});
 assert.deepEqual(await reader.observe(),{responded:false});
 assert.deepEqual(await reader.observe(),{responded:false});
});
