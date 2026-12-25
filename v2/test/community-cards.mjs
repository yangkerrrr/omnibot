import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CommunityCardPublisher,validateCard,validateTarget,approvalHash,cardPayload,cardMarker,statusCopy,unsupportedDirectorySync} from '../src/bot/community-cards.ts';
import {audienceHash,cardSettings,inspectCardTarget,discordCardTransport} from '../src/bot/community-cards-discord.ts';
import {inspectRestCardTarget,restCardTransport} from '../src/bot/community-cards-rest.ts';
const guild='100000000000000001',channel='100000000000000002',app='100000000000000003',message='100000000000000004';
const target={guildId:guild,channelId:channel,appId:app,type:0,aclHash:'a'.repeat(64)};
const card={key:'rules',title:'Community rules',body:'Owner-reviewed policy.',sections:[{heading:'Read first',body:'This is synthetic fixture copy.'}],buttons:[{label:'Read more',url:'https://example.test/rules'}]};
async function fixture(){
 const dir=await mkdtemp(join(tmpdir(),'omnibot-cards-test-'));const messages=new Set();const calls={send:0,edit:0,verify:0,validate:0};
 const transport={target,validate:async()=>{calls.validate++;},find:async()=>messages.has(message)?message:null,verify:async id=>{calls.verify++;if(!messages.has(id))throw Error('Message absent');},matches:async()=>false,send:async(p,image,nonce)=>{calls.send++;assert.equal(p.flags,32768);assert.deepEqual(p.allowed_mentions,{parse:[]});assert.match(nonce,/^[a-f0-9]{24}$/);messages.add(message);return message;},edit:async()=>{calls.edit++;}};
 const options={approvedHash:approvalHash(card,target),allowCreate:true};
 return {dir,transport,calls,messages,options,publisher:new CommunityCardPublisher(dir),path:join(dir,`${guild}-rules.json`)};
}
test('V2 payload has gallery/text/separators/link buttons, no legacy content, no mentions',()=>{
 const png=Buffer.alloc(24);Buffer.from('89504e470d0a1a0a','hex').copy(png);png.writeUInt32BE(1200,16);png.writeUInt32BE(300,20);
 const image={filename:'rules.png',alt:'Original wide community rules title artwork',data:png};
 const c={...card,image:{filename:image.filename,alt:image.alt}};const p=cardPayload(c,image);const parts=p.components[0].components;
 assert.equal(p.flags,32768);assert.equal(p.content,undefined);assert.equal(p.embeds,undefined);assert.deepEqual(p.allowed_mentions,{parse:[]});
 assert.equal(parts[0].type,12);assert.equal(parts[0].items[0].media.url,'attachment://rules.png');assert.equal(parts.at(-1).content,cardMarker('rules'));assert.equal(parts.find(x=>x.type===1).components[0].style,5);
 assert.throws(()=>cardPayload(c));assert.throws(()=>cardPayload(c,{...image,filename:'../rules.png'}));assert.throws(()=>cardPayload(c,{...image,data:Buffer.from('not an image')}));
});
test('create, restart unchanged, edit keeps same message',async()=>{
 const f=await fixture();assert.equal(await f.publisher.publish(card,f.transport,f.options),'created');
 assert.equal(await new CommunityCardPublisher(f.dir).publish(card,f.transport,f.options),'updated');
 const next={...card,body:'Reviewed replacement.'};assert.equal(await f.publisher.publish(next,f.transport,{approvedHash:approvalHash(next,target)}),'updated');
 assert.equal(f.calls.send,1);assert.equal(f.calls.edit,2);assert.equal(JSON.parse(await readFile(f.path)).messageId,message);
});
test('ambiguous send intent survives restart and recovers existing marker, never duplicate',async()=>{
 const f=await fixture(),send=f.transport.send;f.transport.send=async(...args)=>{await send(...args);throw Error('lost response');};
 await assert.rejects(f.publisher.publish(card,f.transport,f.options));assert.equal(JSON.parse(await readFile(f.path)).pending,true);
 assert.equal(await new CommunityCardPublisher(f.dir).publish(card,f.transport,f.options),'updated');assert.equal(f.calls.send,1);
});
test('uncertain send without recovered marker refuses second send',async()=>{
 const f=await fixture();f.transport.send=async()=>{f.calls.send++;throw Error('timeout');};await assert.rejects(f.publisher.publish(card,f.transport,f.options));
 await assert.rejects(new CommunityCardPublisher(f.dir).publish(card,f.transport,f.options),/uncertain/);assert.equal(f.calls.send,1);
});
test('saved deleted message and corrupt state never trigger replacement',async()=>{
 const f=await fixture();await f.publisher.publish(card,f.transport,f.options);f.messages.clear();await assert.rejects(f.publisher.publish(card,f.transport,f.options));assert.equal(f.calls.send,1);
 await writeFile(f.path,'bad JSON');await assert.rejects(f.publisher.publish(card,f.transport,f.options),/unreadable/);assert.equal(f.calls.send,1);
});
test('content, image, audience and destination require exact approval; state migration explicit',async()=>{
 const f=await fixture();await assert.rejects(f.publisher.publish({...card,body:'Changed'},f.transport,f.options),/approved/);assert.equal(f.calls.send,0);
 await f.publisher.publish(card,f.transport,f.options);const moved={...target,channelId:'100000000000000005'};
 await assert.rejects(f.publisher.publish(card,{...f.transport,target:moved},{approvedHash:approvalHash(card,moved)}),/destination mismatch/);assert.equal(f.calls.send,1);
 const otherApp={...target,appId:'100000000000000006'};await assert.rejects(f.publisher.publish(card,{...f.transport,target:otherApp},{approvedHash:approvalHash(card,otherApp)}),/destination mismatch/);
});
test('cross-instance exclusive lock prevents competing first sends',async()=>{
 const f=await fixture();let unlock;const wait=new Promise(r=>unlock=r);const send=f.transport.send;f.transport.send=async(...args)=>{await wait;return send(...args);};
 const first=f.publisher.publish(card,f.transport,f.options);await new Promise(r=>setTimeout(r,25));
 await assert.rejects(new CommunityCardPublisher(f.dir).publish(card,f.transport,f.options),/locked/);unlock();await first;assert.equal(f.calls.send,1);
});
test('stale lock, duplicate/recovery scan failure and changed ACL fail closed',async()=>{
 const f=await fixture();await mkdir(f.path+'.lock');await assert.rejects(f.publisher.publish(card,f.transport,f.options),/locked/);
 const g=await fixture();g.transport.find=async()=>{throw Error('Multiple markers');};await assert.rejects(g.publisher.publish(card,g.transport,g.options));assert.equal(g.calls.send,0);
 const h=await fixture();h.transport.validate=async()=>{throw Error('Audience changed');};await assert.rejects(h.publisher.publish(card,h.transport,h.options));assert.equal(h.calls.send,0);
});
test('status refresh cannot create initial message; verified stats expire to unknown',async()=>{
 const f=await fixture(),s={key:'status',title:'Status',body:'Verified observations only.'};
 await assert.rejects(f.publisher.publish(s,f.transport,{approvedHash:approvalHash(s,target),updateOnly:true}),/first post/);assert.equal(f.calls.send,0);
 const now=100_000;assert.match(statusCopy({botReady:true,connected:true,lastSync:99_000,online:3,max:20},now),/Players at observation: 3 \/ 20/);
 assert.doesNotMatch(statusCopy({botReady:true,connected:true,lastSync:80_000,online:3,max:20},now),/Players/);
 assert.match(statusCopy({botReady:true},now),/unknown/);assert.doesNotMatch(statusCopy({botReady:true,connected:true,lastSync:99_000,online:30,max:20},now),/Players/);
});
test('manifest boundaries reject arbitrary key, unsafe URLs, overlength and image traversal',()=>{
 for(const value of [{...card,key:'arbitrary'},{...card,body:'a'.repeat(3500)},{...card,buttons:[{label:'X',url:'http://example.test'}]},{...card,buttons:[{label:'X',url:'https://example.test/?token=secret'}]},{...card,image:{filename:'../a.png',alt:'X'}}])assert.throws(()=>validateCard(value));
 assert.throws(()=>validateTarget({...target,aclHash:''}));assert.throws(()=>validateTarget({...target,type:1}));
});
test('audience digest stable order, changes on permission/category/global role changes',()=>{
 const a={guildId:guild,id:channel,type:0,parentId:null,permissionOverwrites:{cache:new Map([[guild,{id:guild,type:0,allow:{bitfield:0n},deny:{bitfield:1024n}}]])}};
 const roles=new Map([[guild,{id:guild,permissions:{bitfield:0n}}],[app,{id:app,permissions:{bitfield:8n}}]]);
 const first=audienceHash(a,roles);assert.equal(audienceHash(a,new Map([...roles].reverse())),first);
 assert.notEqual(audienceHash({...a,parentId:app},roles),first);assert.notEqual(audienceHash(a,new Map([[guild,{id:guild,permissions:{bitfield:1024n}}]])),first);
});
test('settings pin app/guild, reject arbitrary target and inspect wrong bot before channel read',async()=>{
 const env={DISCORD_GUILD_ID:guild,DISCORD_CLIENT_ID:app,COMMUNITY_CARDS_MANIFEST:'cards.json',COMMUNITY_CARDS_STATE_DIR:'state',COMMUNITY_CARDS_TARGETS_JSON:JSON.stringify({rules:target}),COMMUNITY_CARDS_APPROVALS_JSON:'{}'};
 assert.equal(cardSettings(env).targets.rules.channelId,channel);assert.throws(()=>cardSettings({...env,DISCORD_GUILD_ID:app}));assert.throws(()=>cardSettings({...env,COMMUNITY_CARDS_TARGETS_JSON:JSON.stringify({other:target})}));
 await assert.rejects(inspectCardTarget({isReady:()=>true,user:{id:guild},application:{id:app}},target),/Unexpected bot/);
});

test('Discord transport rechecks exact ownership, V2 marker and audience before edit',async()=>{
 const roles=new Map([[guild,{id:guild,permissions:{bitfield:0n}}]]);let sent=0,edited=0,author=app;
 const msg={id:message,author:{get id(){return author;}},guildId:guild,channelId:channel,flags:{has:()=>true},components:[{toJSON:()=>cardPayload(card).components[0]}],edit:async options=>{edited++;assert.deepEqual(options.allowedMentions,{parse:[]});assert.deepEqual(options.attachments,[]);}};
 const c={id:channel,type:0,guildId:guild,parentId:null,permissionOverwrites:{cache:new Map()},guild:{roles:{fetch:async()=>roles},members:{fetchMe:async()=>({})}},permissionsFor:()=>({has:()=>true}),messages:{fetch:async arg=>arg?.message?msg:new Map([[message,msg]])},send:async options=>{sent++;assert.equal(options.enforceNonce,true);assert.deepEqual(options.allowedMentions,{parse:[]});return msg;}};
 const client={isReady:()=>true,user:{id:app},application:{id:app},channels:{fetch:async()=>c}};
 const pinned={...target,aclHash:audienceHash(c,roles)},t=discordCardTransport(client,pinned);
 assert.equal(await t.find(cardMarker('rules')),message);await t.edit(message,cardPayload(card));assert.equal(edited,1);
 author=guild;await assert.rejects(t.edit(message,cardPayload(card)),/ownership/);assert.equal(edited,1);author=app;
 roles.set(app,{id:app,permissions:{bitfield:1024n}});await assert.rejects(t.send(cardPayload(card),undefined,'123'),/audience/);assert.equal(sent,0);
});

test('missing state never authorizes a fresh send without explicit create action',async()=>{
 const f=await fixture();await assert.rejects(f.publisher.publish(card,f.transport,{approvedHash:f.options.approvedHash}),/first post/);assert.equal(f.calls.send,0);
});
test('reserved dedupe marker cannot be inserted into card copy',()=>{
 assert.throws(()=>validateCard({...card,body:cardMarker('welcome')}));
});

test('Linux durability failures cannot be ignored as Windows directory sync limits',()=>{
 for(const code of ['EPERM','EIO','ENOSPC','EINVAL'])assert.equal(unsupportedDirectorySync({code},'linux'),false);
 assert.equal(unsupportedDirectorySync({code:'EPERM'},'win32'),true);assert.equal(unsupportedDirectorySync({code:'EIO'},'win32'),false);
});

test('unexpected nonce-recovered message cannot clear pending intent',async()=>{
 const f=await fixture();f.transport.send=async()=>message;await assert.rejects(f.publisher.publish(card,f.transport,f.options),/absent/);assert.equal(JSON.parse(await readFile(f.path)).pending,true);
});

test('REST-only validation pins identity, guild, permissions and exact audience without writes',async()=>{
 const roles=[{id:guild,permissions:'0'},{id:'100000000000000005',permissions:'8'}];
 const ch={id:channel,guild_id:guild,type:0,parent_id:null,permission_overwrites:[]};let writes=0;const routes=[];
 const rest={get:async path=>{routes.push(path);if(path==='/users/@me')return{id:app,bot:true};if(path==='/oauth2/applications/@me')return{id:app};if(path===`/channels/${channel}`)return ch;if(path.endsWith('/roles'))return roles;if(path.includes('/members/'))return{user:{id:app},roles:[roles[1].id]};throw Error('Unexpected GET');},post:async()=>{writes++;},patch:async()=>{writes++;}};
 const pin=await inspectRestCardTarget(rest,target);await restCardTransport(rest,pin).validate();assert.equal(writes,0);assert.ok(routes.every(p=>!p.includes('/commands')));
 ch.permission_overwrites.push({id:guild,type:0,allow:'0',deny:'1024'});await assert.rejects(restCardTransport(rest,pin).validate(),/audience/);
 ch.guild_id='100000000000000999';await assert.rejects(inspectRestCardTarget(rest,target),/destination/);ch.guild_id=guild;
 roles[1].permissions='0';await assert.rejects(inspectRestCardTarget(rest,target),/permissions/);assert.equal(writes,0);
});

test('REST sends V2 nonce-enforced multipart and replaces only owned marked message',async()=>{
 const ch={id:channel,guild_id:guild,type:0,parent_id:null,permission_overwrites:[]};const roles=[{id:guild,permissions:'8'}];let post,patch;
 const payload=cardPayload(card);let m={id:message,channel_id:channel,author:{id:app},flags:32768,components:payload.components};
 const rest={get:async path=>{if(path==='/users/@me')return{id:app,bot:true};if(path==='/oauth2/applications/@me')return{id:app};if(path===`/channels/${channel}`)return ch;if(path.endsWith('/roles'))return roles;if(path.includes('/members/'))return{user:{id:app},roles:[]};if(path.endsWith(`/messages/${message}`))return m;if(path.endsWith('/messages'))return[m];throw Error('Unexpected GET');},post:async(path,o)=>{post=o;return{id:message};},patch:async(path,o)=>{patch=o;return m;}};
 const transport=restCardTransport(rest,await inspectRestCardTarget(rest,target));assert.equal(await transport.find(cardMarker('rules')),message);await transport.send(payload,undefined,'a'.repeat(24));assert.equal(post.body.enforce_nonce,true);assert.deepEqual(post.body.allowed_mentions,{parse:[]});
 await transport.edit(message,payload);assert.deepEqual(patch.body.attachments,[]);m={...m,author:{id:'100000000000000999'}};patch=null;await assert.rejects(transport.edit(message,payload),/ownership/);assert.equal(patch,null);
});

test('standalone status does not equate REST access with Gateway or game health',()=>{
 const copy=statusCopy({},100000);assert.match(copy,/OmniBot: unknown/);assert.match(copy,/Minecraft: unknown/);assert.doesNotMatch(copy,/Players at observation/);
});
