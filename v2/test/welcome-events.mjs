import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {cleanWelcomeName,validateWelcomePolicy,welcomeApproval,selectDecorative,publishVerifiedWelcome,lookupWelcomedMember,verifiedWelcomeNotifier} from '../src/bot/welcome-events.ts';
const id=(n)=>'10000000000000000'+n,guild=id(1),app=id(2),channel=id(3),role=id(4),member=id(5),message=id(6),now=1_700_000_000_000;
const hash=b=>createHash('sha256').update(b).digest('hex');
const png=n=>{const p=Buffer.alloc(25);Buffer.from('89504e470d0a1a0a','hex').copy(p);p.writeUInt32BE(1,16);p.writeUInt32BE(1,20);p[24]=n;return p};
const asset=(file,n)=>({file,sha256:hash(png(n))});
const target={guildId:guild,appId:app,channelId:channel,type:0,aclHash:'a'.repeat(64)},policy={target,roleId:role,templateVersion:'welcome-v1',rendererSha256:'b'.repeat(64),communityName:'Synthetic SMP',background:asset('bg.png',1),wordmark:asset('logo.png',2),pool:[{...asset('a.png',3),id:'one',pose:'wave'},{...asset('b.png',4),id:'two',pose:'jump'}]};
const event={kind:'verified-member-grant',appId:app,guildId:guild,roleId:role,memberId:member,confirmedAt:now,newGrant:true};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'welcome-test-'));t.after(()=>rm(root,{recursive:true,force:true}));const assets=join(root,'assets'),state=join(root,'state');await mkdir(assets);await mkdir(state);
 for(const [f,n] of [['bg.png',1],['logo.png',2],['a.png',3],['b.png',4]])await writeFile(join(assets,f),png(n));
 const calls={send:0,find:0,member:0,render:0,validate:0},messages=new Map();let actual;
 const transport={target,validate:async()=>{calls.validate++},find:async m=>{calls.find++;return messages.get(m)??null},verify:async(id,m)=>{assert.equal(messages.get(m),id)},send:async(p,i,n)=>{calls.send++;actual={p,i,n};messages.set(p.components[0].components.at(-1).content,message);return message},edit:async()=>{throw Error('must not edit welcome event')}};
 const opts={policy,approval:welcomeApproval(policy),assetsDir:assets,stateDir:state,transport,rendererSha256:policy.rendererSha256,member:async()=>{calls.member++;return {displayName:'@everyone <@123> **Yang**',memberCount:12,memberCountVerified:true}},render:async(input)=>{calls.render++;assert.equal(input.skinPng[24],4);assert.equal(input.displayName,'everyone 123 Yang');return{png:png(9),displayName:input.displayName,alt:'ignored renderer copy'}},choose:()=>1,now:()=>now};
 return{opts,calls,messages,get actual(){return actual},state,assets};
}
test('fresh confirmed grant creates one V2 welcome with approved random art and accessible name/count',async t=>{
 const f=await fixture(t);assert.equal(await publishVerifiedWelcome(event,f.opts),'created');assert.equal(f.calls.send,1);const {p,i,n}=f.actual;assert.equal(p.flags,32768);assert.deepEqual(p.allowed_mentions,{parse:[]});assert.match(n,/^[a-f0-9]{24}$/);assert.match(i.alt,/everyone 123 Yang/);assert.match(i.alt,/12/);assert.match(i.alt,/Decorative Minecraft character/);assert.doesNotMatch(JSON.stringify(p),/@everyone|<@/);
 assert.equal(await publishVerifiedWelcome({...event,confirmedAt:now},f.opts),'already-welcomed');assert.equal(f.calls.send,1);assert.equal(f.calls.render,1);
});
test('old, future, wrong guild/app/role, existing-role, and bot-self grants are ignored before any REST',async t=>{
 const f=await fixture(t);
 for(const e of [{...event,confirmedAt:now-60000},{...event,confirmedAt:now+1},{...event,guildId:id(7)},{...event,appId:id(7)},{...event,roleId:id(7)},{...event,newGrant:false},{...event,memberId:app}])assert.equal(await publishVerifiedWelcome(e,f.opts),'ignored');
 assert.equal(f.calls.validate,0);assert.equal(f.calls.send,0);
});
test('changed approval, renderer, destination or asset fails closed',async t=>{
 const f=await fixture(t);
 await assert.rejects(publishVerifiedWelcome(event,{...f.opts,approval:'wrong'}),/approved/);
 await assert.rejects(publishVerifiedWelcome(event,{...f.opts,rendererSha256:'c'.repeat(64)}),/approved/);
 await assert.rejects(publishVerifiedWelcome(event,{...f.opts,transport:{...f.opts.transport,target:{...target,channelId:id(8)}}}),/approved/);
 await writeFile(join(f.assets,'b.png'),png(8));await assert.rejects(publishVerifiedWelcome(event,f.opts),/changed/);assert.equal(f.calls.send,0);
});
test('ambiguous send is recovered by canonical marker and no duplicate; absent marker never resends',async t=>{
 const f=await fixture(t);const original=f.opts.transport.send;f.opts.transport.send=async(...args)=>{await original(...args);throw Error('response lost')};
 await assert.rejects(publishVerifiedWelcome(event,f.opts),/lost/);assert.equal(f.calls.send,1);
 assert.equal(await publishVerifiedWelcome(event,f.opts),'recovered');assert.equal(f.calls.send,1);
 const other=await fixture(t);other.opts.transport.send=async()=>{other.calls.send++;throw Error('pre-send uncertain')};await assert.rejects(publishVerifiedWelcome(event,other.opts));await assert.rejects(publishVerifiedWelcome(event,other.opts),/uncertain/);assert.equal(other.calls.send,1);
});
test('member loses role during render, bot, screening and role denial fail without send',async t=>{
 const f=await fixture(t);let count=0;f.opts.member=async()=>++count===1?{displayName:'Yang'}:null;
 f.opts.render=()=>({png:png(9),displayName:'Yang',alt:'ignored'});
 assert.equal(await publishVerifiedWelcome(event,f.opts),'ignored');assert.equal(f.calls.send,0);
 for(const m of [{user:{id:member,bot:true},roles:[role],pending:false},{user:{id:member},roles:[],pending:false},{user:{id:member},roles:[role],pending:true},{user:{id:id(9)},roles:[role],pending:false}])assert.equal(await lookupWelcomedMember({get:async()=>m},event),null);
 const verified=await lookupWelcomedMember({get:async()=>({user:{id:member,username:'name'},roles:[role],pending:false,approximate_member_count:999})},event);
 assert.deepEqual(verified,{displayName:'name'});
});
test('unknown counts omitted, spoofed markup cleaned; pool has no arbitrary paths or duplicate images',()=>{
 assert.equal(cleanWelcomeName('**<@123> @everyone**'),'123 everyone');assert.equal(cleanWelcomeName('\u202e'), 'New member');assert.equal(cleanWelcomeName('x'.repeat(100)).length,40);
 assert.equal(selectDecorative(validateWelcomePolicy(policy),()=>0).pose,'wave');assert.equal(selectDecorative(validateWelcomePolicy(policy),()=>1).pose,'jump');
 assert.throws(()=>validateWelcomePolicy({...policy,pool:[{...policy.pool[0],file:'../bad.png'},policy.pool[1]]}));assert.throws(()=>validateWelcomePolicy({...policy,pool:[policy.pool[0],{...policy.pool[1],sha256:policy.pool[0].sha256}]}));assert.throws(()=>validateWelcomePolicy({...policy,pool:[]}));
});
test('disabled notifier performs no reads or issue when config is absent',async()=>{
 assert.equal(await verifiedWelcomeNotifier({},()=>{throw Error('render called')},'b'.repeat(64),{})(event),'ignored');
});
test('unverified count is not rendered or claimed and a deleted completed receipt does not repost',async t=>{
 const f=await fixture(t);
 f.opts.member=async()=>({displayName:'Yang',memberCount:777});
 f.opts.render=({displayName,memberCount})=>{assert.equal(memberCount,undefined);return{png:png(9),displayName,alt:'ignored'}};
 assert.equal(await publishVerifiedWelcome(event,f.opts),'created');
 assert.doesNotMatch(JSON.stringify(f.actual.p),/777|Member count/);
 f.messages.clear();assert.equal(await publishVerifiedWelcome(event,f.opts),'already-welcomed');assert.equal(f.calls.send,1);
});
test('expired during render is ignored and never records a send intent',async t=>{
 const f=await fixture(t);let time=now;f.opts.now=()=>time;
 f.opts.render=({displayName})=>{time=now+60000;return{png:png(9),displayName,alt:'ignored'}};
 assert.equal(await publishVerifiedWelcome(event,f.opts),'ignored');assert.equal(f.calls.send,0);assert.deepEqual(await readdir(f.state),[]);
});
