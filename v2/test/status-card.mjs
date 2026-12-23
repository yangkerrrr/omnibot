import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {CommunityCardPublisher,approvalHash,cardPayload,cardMarker} from '../src/bot/community-cards.ts';
import {normalizeStatus,renderStatusCard,renderStatusPng,runtimeSnapshot,statusTemplateHash} from '../src/bot/status-card-renderer.ts';
import {liveCardMatches} from '../src/bot/card-live-match.ts';
const NOW=Date.parse('2026-12-23T15:20:00Z');
const target={guildId:'100000000000000001',channelId:'100000000000000002',appId:'100000000000000003',type:0,aclHash:'a'.repeat(64)};
const message='100000000000000004';
// Header-only synthetic background is sufficient for publisher/approval tests.
// The single native smoke below generates a real PNG in its own child.
const background=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(background);background.writeUInt32BE(1600,16);background.writeUInt32BE(900,20);
const baseImage={filename:'status.png',alt:'Approved Brass status cover',data:background};
const base={key:'status',title:'Status',body:'Approved base copy.',image:{filename:baseImage.filename,alt:baseImage.alt}};
const pinned=approvalHash(base,target,baseImage);
const template=statusTemplateHash(pinned,background);
const snapshot=runtimeSnapshot(true,{connected:true,lastSync:NOW-2000,status:{online:3,max:20}},NOW);
const options={approvedHash:pinned,image:baseImage,dynamicStatus:{snapshot,background,approvedTemplateHash:template}};
const digest=s=>createHash('sha256').update(s).digest('hex');
async function mockRasterize(svg){
 const hash=digest(svg);
 // Tiny valid PNG encodes a deterministic digest, preserving realistic image and
 // content-hash tests without running the native rasterizer dozens of times.
 const png=new PNG({width:4,height:2});Buffer.from(hash,'hex').copy(png.data);
 return PNG.sync.write(png);
}
const mockRaster=(snapshot,background,now)=>renderStatusPng(snapshot,background,now,mockRasterize);
test('same verified snapshot emits deterministic SVG and accessible text from one state; no uptime inference',async()=>{
 const a=await mockRaster(snapshot,background,NOW),b=await mockRaster(snapshot,background,NOW);
 assert.deepEqual(a.image,b.image);assert.equal(a.status,b.status);
 assert.match(a.image.alt,/Minecraft bridge: CONNECTED/);assert.match(a.status,/Minecraft bridge: CONNECTED/);
 assert.match(a.image.alt,/Players: 3 \/ 20/);assert.match(a.status,/Players at observation: 3 \/ 20/);
 assert.match(a.status,/Last heartbeat: .*SAST/);assert.match(a.status,/Last check: .*SAST/);
 assert.match(a.status,/does not prove Minecraft server uptime/);
});
test('isolated renderer emits real 1600x900 PNG with bounded child lifetime',async()=>{
 const tiny=new PNG({width:2,height:2});tiny.data.fill(100);
 const actual=await renderStatusPng(snapshot,PNG.sync.write(tiny),NOW);
 assert.equal(actual.image.data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 assert.equal(actual.image.data.readUInt32BE(16),1600);assert.equal(actual.image.data.readUInt32BE(20),900);
 assert.match(actual.status,/Players at observation: 3 \/ 20/);
});
test('unknown, stale, future and invalid counters never assert game uptime or invented counts',()=>{
 for(const input of [{sourceVerified:false},runtimeSnapshot(true,{connected:true,lastSync:NOW-16_000,status:{online:3,max:20}},NOW),runtimeSnapshot(true,{connected:true,lastSync:NOW+1000,status:{online:3,max:20}},NOW),{...snapshot,checkedAt:new Date(NOW+1).toISOString()}]){
  const out=normalizeStatus(input,NOW);assert.equal(out.bridge,'UNKNOWN');assert.equal(out.players,'-');
 }
 assert.equal(normalizeStatus({...snapshot,minecraft:{...snapshot.minecraft,online:21}},NOW).players,'-');
 assert.equal(normalizeStatus(snapshot,NOW+61_000).bot,'UNKNOWN');
 assert.equal(normalizeStatus({sourceVerified:false},NOW).checkedLabel,'NO VERIFIED CHECK');
});
test('template approval binds exact base pin, renderer and background',()=>{
 const altered=Buffer.from(background);altered[8]^=1;
 assert.notEqual(statusTemplateHash(pinned,altered),template);
 assert.notEqual(statusTemplateHash('b'.repeat(64),background),template);
 assert.throws(()=>statusTemplateHash(pinned,Buffer.from('not PNG')));
});
async function fixture(){
 const dir=await mkdtemp(join(tmpdir(),'brass-status-test-'));
 const file=join(dir,target.guildId+'-status.json');let now=NOW;
 const counts={send:0,edit:0,verify:0,matches:0};
 let actual,mode='normal';
 const transport={target,validate:async()=>{},find:async()=>actual?message:null,verify:async(id,marker)=>{counts.verify++;assert.equal(id,message);assert.equal(marker,cardMarker('status'));if(!actual)throw Error('message missing');},
 matches:async(id,marker,payload,image)=>{counts.matches++;assert.equal(id,message);return !!actual&&JSON.stringify(actual.payload)===JSON.stringify(payload)&&actual.image.data.equals(image.data);},
 send:async(payload,image)=>{counts.send++;actual={payload,image};return message;},
 edit:async(id,payload,image)=>{assert.equal(id,message);counts.edit++;if(mode==='before')throw Error('edit failed before');actual={payload,image};if(mode==='after')throw Error('ambiguous edit');}};
 const publisher=()=>new CommunityCardPublisher(dir,()=>now,mockRasterize);
 const next=(counts=3)=>({...options,dynamicStatus:{...options.dynamicStatus,snapshot:runtimeSnapshot(true,{connected:true,lastSync:now-1000,status:{online:counts,max:20}},now)}});
 return {dir,file,counts,transport,publisher,next,setNow:n=>{now=n;},setMode:m=>{mode=m;},corrupt:()=>{actual.payload.components[0].components[1].content='changed';},state:async()=>JSON.parse(await readFile(file,'utf8'))};
}
test('no initial publish without explicit create; tampered template/base and arbitrary dynamic copy rejected',async()=>{
 const f=await fixture();
 await assert.rejects(f.publisher().publish(base,f.transport,options),/first post/);
 await assert.rejects(f.publisher().publish(base,f.transport,{...options,allowCreate:true,dynamicStatus:{...options.dynamicStatus,approvedTemplateHash:'b'.repeat(64)}}),/template/);
 await assert.rejects(f.publisher().publish({...base,body:'changed'},f.transport,{...options,allowCreate:true}),/approved/);
 await assert.rejects(f.publisher().publish(base,f.transport,{...options,status:'Arbitrary false claim',allowCreate:true}),/Arbitrary/);
 assert.equal(f.counts.send,0);
});
test('same observed payload is no-op only after fresh live verification; changed copy deferred then repairs same message',async()=>{
 const f=await fixture();
 assert.equal(await f.publisher().publish(base,f.transport,{...options,allowCreate:true}),'created');
 assert.equal(await f.publisher().publish(base,f.transport,options),'unchanged');assert.ok(f.counts.matches>=2);
 f.corrupt();
 assert.equal(await f.publisher().publish(base,f.transport,options),'deferred');assert.equal(f.counts.edit,0);
 f.setNow(NOW+60_000);
 assert.equal(await f.publisher().publish(base,f.transport,f.next(4)),'updated');assert.equal(f.counts.send,1);assert.equal(f.counts.edit,1);
 assert.equal((await f.state()).messageId,message);
});
test('ambiguous accepted edit finalizes after fresh read, never sends or edits twice',async()=>{
 const f=await fixture();await f.publisher().publish(base,f.transport,{...options,allowCreate:true});
 f.setNow(NOW+60_000);const next=f.next(4);f.setMode('after');
 await assert.rejects(f.publisher().publish(base,f.transport,next),/ambiguous/);
 assert.equal((await f.state()).pending,true);assert.equal((await f.state()).messageId,message);
 assert.equal(await f.publisher().publish(base,f.transport,next),'unchanged');
 assert.equal((await f.state()).pending,false);assert.equal(f.counts.send,1);assert.equal(f.counts.edit,1);
});
test('failed edit keeps prior message and durable rate limit; restart retries only after 60s',async()=>{
 const f=await fixture();await f.publisher().publish(base,f.transport,{...options,allowCreate:true});
 f.setNow(NOW+60_000);const next=f.next(4);f.setMode('before');
 await assert.rejects(f.publisher().publish(base,f.transport,next),/edit failed/);
 const pending=await f.state();assert.equal(pending.pending,true);assert.notEqual(pending.pendingHash,pending.hash);assert.equal(pending.messageId,message);
 f.setMode('normal');f.setNow(NOW+119_999);assert.equal(await f.publisher().publish(base,f.transport,f.next(4)),'deferred');
 f.setNow(NOW+120_000);assert.equal(await f.publisher().publish(base,f.transport,f.next(4)),'updated');
 assert.equal(f.counts.send,1);assert.equal((await f.state()).pending,false);
});
test('crash before edit response cannot bypass rate cap after recovery; new entry cannot be sent',async()=>{
 const f=await fixture();await f.publisher().publish(base,f.transport,{...options,allowCreate:true});
 const state=await f.state();state.pending=true;state.pendingHash='a'.repeat(64);state.lastMutationAt=NOW;await writeFile(f.file,JSON.stringify(state));
 f.setNow(NOW+120_000);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'deferred');
 f.setNow(NOW+179_999);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'deferred');
 f.setNow(NOW+180_000);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'updated');assert.equal(f.counts.send,1);
});
test('live comparisons validate complete components and attachment bytes, not saved hashes or filenames',async()=>{
 const r=await mockRaster(snapshot,background,NOW),payload=cardPayload({...base,image:{filename:r.image.filename,alt:r.image.alt}},r.image,r.status);
 const copy=structuredClone(payload.components);const url='https://cdn.discordapp.com/attachments/123/456/'+r.image.filename;
 copy[0].components[0].items[0].media.url=url;
 copy[0].id=1;
 const actual={components:copy,attachments:[{filename:r.image.filename,description:r.image.alt,size:r.image.data.length,url}]};
 assert.equal(await liveCardMatches(actual,payload,r.image,async()=>r.image.data),true);
 const forged=Buffer.from(r.image.data);forged[forged.length-1]^=1;
 assert.equal(await liveCardMatches(actual,payload,r.image,async()=>forged),false);
 copy[0].components[1].content='unauthorized';assert.equal(await liveCardMatches(actual,payload,r.image,async()=>{throw Error('should not download');}),false);
});

test('legacy status state without an attempt timestamp cannot skip the migration cooldown',async()=>{
 const f=await fixture();await f.publisher().publish(base,f.transport,{...options,allowCreate:true});
 const old=await f.state();delete old.lastMutationAt;await writeFile(f.file,JSON.stringify(old));
 f.setNow(NOW+10);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'deferred');
 f.setNow(NOW+60_009);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'deferred');
 f.setNow(NOW+60_010);assert.equal(await f.publisher().publish(base,f.transport,f.next(5)),'updated');
 assert.equal(f.counts.send,1);assert.equal(f.counts.edit,1);
});

test('default native status uses only approved static header; raster never called and changed text edits same message',async()=>{
 const f=await fixture();
 let calls=0,now=NOW;
 const native=()=>new CommunityCardPublisher(f.dir,()=>now,async()=>{calls++;throw Error('native status must not render');});
 const opt={approvedHash:pinned,image:baseImage,statusSnapshot:snapshot};
 assert.equal(await native().publish(base,f.transport,{...opt,allowCreate:true}),'created');
 assert.equal(await native().publish(base,f.transport,opt),'unchanged');
 now+=59_999;
 assert.equal(await native().publish(base,f.transport,{...opt,statusSnapshot:runtimeSnapshot(true,{connected:true,lastSync:now-1000,status:{online:4,max:20}},now)}),'deferred');
 now+=1;
 assert.equal(await native().publish(base,f.transport,{...opt,statusSnapshot:runtimeSnapshot(true,{connected:true,lastSync:now-1000,status:{online:4,max:20}},now)}),'updated');
 assert.equal(calls,0);assert.equal(f.counts.send,1);assert.equal(f.counts.edit,1);
 assert.equal((await f.state()).messageId,message);
});
