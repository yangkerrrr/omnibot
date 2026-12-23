import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RoadmapPublisher, ROADMAP_MARKER, validateRoadmap } from '../src/bot/roadmap.ts';
const CHANNEL='100000000000000001', ID='100000000000000002';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZpjkAAAAASUVORK5CYII=','base64');
const IMAGES=[{filename:'roadmap-overview.png',png:PNG,alt:'Overview'},{filename:'roadmap-core.png',png:PNG,alt:'Core details'}];
function sample() {return {title:'We Create SMP',updated_at:'2026-12-23T02:00:00Z',items:[{id:'one',title:'Example',detail:'Test',project:'wccore',status:'next',page:'Core & gameplay',projectLabel:'We Create Core',link:'https://github.com/example/project/pull/1'}]};}
async function fixture(t){
 const d=await mkdtemp(join(tmpdir(),'roadmap-test-'));
 t.after(()=>rm(d,{recursive:true,force:true}));
 const dataPath=join(d,'roadmap.json'),statePath=join(d,'roadmap-state.json');
 await writeFile(dataPath,JSON.stringify(sample()));
 let renders=0, sent=0, edited=0, existing=null, fail=false;
 const options={dataPath,statePath,render:async()=>{renders++;return IMAGES;}};
 const transport={channelId:CHANNEL,find:async()=>existing,verify:async id=>assert.equal(id,existing),send:async(content,png)=>{sent++;assert.ok(content.endsWith(ROADMAP_MARKER));assert.ok(!content.includes('github.com'));assert.deepEqual(png,IMAGES);existing=ID;if(fail)throw Error('ambiguous outcome');return ID;},edit:async(id,content,png)=>{edited++;assert.equal(id,ID);assert.ok(content.endsWith(ROADMAP_MARKER));assert.deepEqual(png,IMAGES);}};
 return {options,transport,counts:()=>({renders,sent,edited}),fail:()=>{fail=true},setExisting:value=>{existing=value}};
}
test('first send, restart, changed content edits same message, unchanged content skips rendering/network write',async t=>{
 const f=await fixture(t);let p=new RoadmapPublisher(f.options);
 assert.equal(await p.publish(f.transport),'created');
 assert.deepEqual(f.counts(),{renders:1,sent:1,edited:0});
 p=new RoadmapPublisher(f.options);
 assert.equal(await p.publish(f.transport),'unchanged');
 assert.deepEqual(f.counts(),{renders:1,sent:1,edited:0});
 await p.upsert({...sample().items[0],status:'busy'});
 assert.equal(await p.publish(f.transport),'updated');
 const state=JSON.parse(await readFile(f.options.statePath,'utf8'));
 assert.equal((await p.read()).items[0].page,'Core & gameplay');
 assert.equal(state.messageId,ID);
 assert.deepEqual(f.counts(),{renders:2,sent:1,edited:1});
 await p.upsert({...sample().items[0],status:'busy'});
 assert.equal(await p.publish(f.transport),'unchanged');
 assert.deepEqual(f.counts(),{renders:2,sent:1,edited:1});
});
test('ambiguous send recovery edits existing marker rather than duplicate post',async t=>{
 const f=await fixture(t), p=new RoadmapPublisher(f.options);f.fail();
 await assert.rejects(p.publish(f.transport),/ambiguous/);
 assert.equal(JSON.parse(await readFile(f.options.statePath,'utf8')).pending,true);
 assert.equal(await new RoadmapPublisher(f.options).publish(f.transport),'updated');
 assert.equal(f.counts().sent,1);
});
test('pending send without recovered message fails closed and invalid JSON never posts',async t=>{
 const f=await fixture(t),p=new RoadmapPublisher(f.options);f.fail();
 await assert.rejects(p.publish(f.transport));f.setExisting(null);
 await assert.rejects(p.publish(f.transport),/uncertain/);
 assert.equal(f.counts().sent,1);
 await writeFile(f.options.dataPath,'{invalid');await assert.rejects(p.publish(f.transport));
 assert.equal(f.counts().sent,1);
});
test('missing saved message or channel change does not repost',async t=>{
 const f=await fixture(t),p=new RoadmapPublisher(f.options);
 await p.publish(f.transport);f.setExisting(null);
 await assert.rejects(p.publish(f.transport));
 await assert.rejects(p.publish({...f.transport,channelId:'100000000000000003'}),/different channel/);
 assert.equal(f.counts().sent,1);
});
test('concurrent sweeps serialize, malformed and duplicate input rejected',async t=>{
 const f=await fixture(t),p=new RoadmapPublisher(f.options);
 assert.deepEqual(await Promise.all([p.publish(f.transport),p.publish(f.transport)]),['created','unchanged']);
 assert.equal(f.counts().sent,1);
 const data=sample();data.items.push({...data.items[0]});
 assert.throws(()=>validateRoadmap(data),/unique/);
 const bad=sample();bad.items[0].link='http://example.test/';
 assert.throws(()=>validateRoadmap(bad),/HTTPS/);
});


test('validates page count, unique filenames, image type and metadata before posting',async t=>{
 const f=await fixture(t);
 for(const images of [[],Array.from({length:11},(_,i)=>({filename:`p${i}.png`,png:PNG})),[IMAGES[0],IMAGES[0]],[{filename:'../outside.png',png:PNG}],[{filename:'bad.png',png:Buffer.from('not png')}]]){
   const p=new RoadmapPublisher({...f.options,render:async()=>images});
   await assert.rejects(p.publish(f.transport));
 }
 assert.equal(f.counts().sent,0);
 const data=sample();data.items.push({id:'second',title:'Second',detail:'Test',project:'wccore',status:'busy',page:'Core & gameplay',projectLabel:'We Create Core'});
 assert.equal(validateRoadmap(data).items[0].projectLabel,'We Create Core');
 const p=new RoadmapPublisher(f.options);await p.upsert({id:'new',title:'New',detail:'Test',project:'wccore',status:'busy'});
 assert.equal((await p.read()).items.find(i=>i.id==='new').page,'Core & gameplay');
});
