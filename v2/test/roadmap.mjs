import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, copyFile, link, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { RoadmapPublisher, ROADMAP_MARKER, validateRoadmap, scriptRenderer } from '../src/bot/roadmap.ts';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Resvg } from '@resvg/resvg-js';
import { PNG as PNGReader } from 'pngjs';
import { applyRoadmapReview, prepareRoadmapReview, previewRoadmapReview } from '../src/bot/roadmap-review.ts';
import { loadRoadmapFonts, ROADMAP_FONT_NAMES, roadmapRendererRevision, verifyRoadmapTextRendering } from '../scripts/roadmap_fonts.mjs';
import { renderRoadmapPages } from '../scripts/render_roadmap.mjs';
const RENDERER=fileURLToPath(new URL('../scripts/render_roadmap_png.mjs',import.meta.url));
const REVIEW_CLI=fileURLToPath(new URL('../scripts/roadmap_review.mjs',import.meta.url));
const execFileAsync=promisify(execFile);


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
test('actual renderer paints overview numbers and changes image bytes when 90 becomes 97 features', async t => {
  const base = sample();
  base.items = Array.from({length:90}, (_, index) => ({
    id:'fixture-'+index, title:'Synthetic feature '+index, detail:'Synthetic public roadmap test.',
    project:'fixture-'+index%6, projectLabel:'Fixture '+index%6, page:'Fixture chapter '+index%6, status:'done',
  }));
  const changed = {...base, items:[...base.items, ...Array.from({length:7}, (_, offset) => ({
    id:'added-'+offset,title:'Added fixture '+offset,detail:'Synthetic change only.',
    project:'fixture-'+offset%6,projectLabel:'Fixture '+offset%6,page:'Fixture chapter '+offset%6,status:'done',
  }))]};
  const svgA=renderRoadmapPages(base)[0].svg, svgB=renderRoadmapPages(changed)[0].svg;
  // Reproduce the symptom without relying on the runner's system font
  // discovery: valid PNGs are identical when the only overview differences
  // are text and no font is available.
  const blankOpts={font:{loadSystemFonts:false,fontFiles:[],defaultFontFamily:'DejaVu Sans'}};
  const blankA=new Resvg(svgA,blankOpts).render().asPng();
  const blankB=new Resvg(svgB,blankOpts).render().asPng();
  assert.deepEqual(blankA,blankB,'the no-font failure must really be reproduced');
  const render=scriptRenderer(RENDERER);
  const oldPages=await render(validateRoadmap(base)), newPages=await render(validateRoadmap(changed));
  assert.equal(oldPages.length,7); assert.equal(newPages.length,7);
  assert.equal(newPages[0].filename,'01-service-overview.png');
  assert.notDeepEqual(oldPages[0].png,newPages[0].png,'actual overview PNG must change');
  const old=PNGReader.sync.read(oldPages[0].png), updated=PNGReader.sync.read(newPages[0].png), blank=PNGReader.sync.read(blankA);
  assert.equal(old.width,updated.width);assert.equal(old.height,updated.height);
  // Count strip first tile: only text varies here, not grid/header/panel.
  let actualInk=0, changedPixels=0, inkVsBlank=0;
  for(let y=199;y<229;y++)for(let x=430;x<489;x++){
    const index=(y*old.width+x)*4;
    if(updated.data[index]>140 && updated.data[index+1]>140 && updated.data[index+2]>140) actualInk++;
    if(!updated.data.subarray(index,index+4).equals(old.data.subarray(index,index+4))) changedPixels++;
    if(!updated.data.subarray(index,index+4).equals(blank.data.subarray(index,index+4))) inkVsBlank++;
  }
  assert.ok(actualInk>35, 'the actual numerical text has visible bright pixels');
  assert.ok(changedPixels>10, 'numerical region changes with count');
  assert.ok(inkVsBlank>35, 'fix must add actual glyph pixels in the text region');
  t.diagnostic('Visible overview count pixels='+actualInk+'; changed number pixels='+changedPixels+'; ink vs blank='+inkVsBlank+'; PNG bytes '+oldPages[0].png.length+' -> '+newPages[0].png.length);
});

test('font bytes are included in revision and a missing or corrupt font fails closed', async t => {
  const originalDir = process.env.ROADMAP_FONT_DIR;
  const d=await mkdtemp(join(tmpdir(),'roadmap-font-revision-'));
  t.after(async()=>{if(originalDir===undefined) delete process.env.ROADMAP_FONT_DIR; else process.env.ROADMAP_FONT_DIR=originalDir;await rm(d,{recursive:true,force:true});});
  const installed=await loadRoadmapFonts();
  const initial=await roadmapRendererRevision(RENDERER);
  for(const source of installed.fontFiles) await copyFile(source,join(d,basename(source)));
  process.env.ROADMAP_FONT_DIR=d;
  assert.equal(await roadmapRendererRevision(RENDERER),initial,'font directory name should not invalidate digest');
  const changed=join(d,ROADMAP_FONT_NAMES[0]);
  const bytes=await readFile(changed);
  await writeFile(changed,Buffer.concat([bytes,Buffer.from([0])]));
  assert.notEqual(await roadmapRendererRevision(RENDERER),initial,'actual changed font bytes must invalidate revision');
  await writeFile(changed,Buffer.alloc(2048));
  await assert.rejects(roadmapRendererRevision(RENDERER),/Required roadmap font unavailable/);
  await assert.rejects(scriptRenderer(RENDERER)(validateRoadmap(sample())),/Required roadmap font unavailable/);
  await rm(changed);
  await assert.rejects(roadmapRendererRevision(RENDERER),/Required roadmap font unavailable/);
  await assert.rejects(verifyRoadmapTextRendering({loadSystemFonts:false,fontFiles:[]}),/textless PNG/);
});

test('same roadmap data repaints the same Discord post on renderer-only revision change',async t=>{
  const f=await fixture(t);
  let revision='before';
  const p=new RoadmapPublisher({...f.options,rendererRevision:async()=>revision});
  assert.equal(await p.publish(f.transport),'created');
  assert.equal(await p.publish(f.transport),'unchanged');
  revision='after';
  assert.equal(await p.publish(f.transport),'updated');
  assert.deepEqual(f.counts(),{renders:2,sent:1,edited:1});
  assert.equal(JSON.parse(await readFile(f.options.statePath,'utf8')).messageId,ID);
});

test('operator CLI prepares, pins, preflights and atomically applies a reviewed version; no Discord or state writes',async t=>{
  const d=await mkdtemp(join(tmpdir(),'roadmap-review-cli-'));
  t.after(()=>rm(d,{recursive:true,force:true}));
  const live=join(d,'roadmap.json'), draft=join(d,'draft.json'), reviewed=join(d,'reviewed.json'), state=join(d,'roadmap-state.json');
  const old=sample();old.updated_at=new Date(Date.now()-60_000).toISOString();
  const candidate={...old,updated_at:new Date(Date.now()-1000).toISOString(),items:[{...old.items[0],status:'done'},{...old.items[0],id:'new',title:'New fixture',status:'busy'}]};
  const currentBytes=Buffer.from(JSON.stringify(old)+'\n'), stateBytes=Buffer.from('synthetic state sentinel');
  await writeFile(live,currentBytes);await writeFile(draft,JSON.stringify(candidate));await writeFile(state,stateBytes);
  const cli=async(...args)=>JSON.parse((await execFileAsync(process.execPath,[REVIEW_CLI,...args],{windowsHide:true,timeout:45_000})).stdout);
  const prep=await cli('prepare',draft,reviewed);
  const preview=await cli('preview',live,reviewed);
  assert.equal(preview.candidateSha256,prep.candidateSha256);
  assert.deepEqual(preview.changed,['one']);assert.deepEqual(preview.added,['new']);
  assert.deepEqual(await readFile(live),currentBytes);
  await assert.rejects(cli('apply',live,reviewed,'--expect-current','0'.repeat(64),'--expect-candidate',preview.candidateSha256),/Live roadmap changed/);
  await assert.rejects(cli('apply',live,reviewed,'--expect-current',preview.currentSha256,'--expect-candidate','0'.repeat(64)),/Reviewed candidate digest mismatch/);
  // The reviewed file must be exact canonical bytes, not a resized/reformatted
  // or duplicate-key document that could be interpreted differently.
  const reviewedBytes=await readFile(reviewed);
  await writeFile(reviewed,Buffer.concat([reviewedBytes,Buffer.from(' ')]));
  await assert.rejects(cli('preview',live,reviewed),/not canonical/);
  await writeFile(reviewed,reviewedBytes);
  const lock=live+'.write.lock'; await writeFile(lock,'fixture lock');
  await assert.rejects(cli('apply',live,reviewed,'--expect-current',preview.currentSha256,'--expect-candidate',preview.candidateSha256),/writer lock exists/);
  const p=new RoadmapPublisher({dataPath:live,statePath:state,render:async()=>IMAGES});
  await assert.rejects(p.upsert({...old.items[0],status:'busy'}),/writer lock exists/);
  await rm(lock);
  const applied=await cli('apply',live,reviewed,'--expect-current',preview.currentSha256,'--expect-candidate',preview.candidateSha256);
  assert.equal(applied.result,'applied'); assert.equal(applied.itemCount,2); assert.equal(applied.pageCount,2);
  assert.equal(applied.appliedSha256,preview.candidateSha256);
  assert.deepEqual(await readFile(applied.backupPath),currentBytes);
  assert.deepEqual(await readFile(live),reviewedBytes);
  assert.deepEqual(await readFile(state),stateBytes);
  await assert.rejects(cli('apply',live,reviewed,'--expect-current',preview.currentSha256,'--expect-candidate',preview.candidateSha256),/Live roadmap changed/);
  await assert.rejects(cli('prepare',draft,reviewed),/EEXIST/);
  t.diagnostic('Applied exact reviewed digest '+applied.appliedSha256+' and retained exact old bytes, state untouched.');
});

test('review candidate failures preserve live snapshot, no backup or writer lock left behind',async t=>{
  const d=await mkdtemp(join(tmpdir(),'roadmap-review-guard-'));
  t.after(()=>rm(d,{recursive:true,force:true}));
  const live=join(d,'roadmap.json'),draft=join(d,'draft.json'),reviewed=join(d,'reviewed.json');
  const old=sample();old.updated_at=new Date(Date.now()-60_000).toISOString();
  const original=Buffer.from(JSON.stringify(old));
  await writeFile(live,original);
  const candidate={...old,updated_at:new Date(Date.now()-1000).toISOString(),items:Array.from({length:10},(_,index)=>({...old.items[0],id:'chapter-'+index,page:'Chapter '+index}))};
  await writeFile(draft,JSON.stringify({...candidate,privateData:'unexpected field'}));
  await assert.rejects(prepareRoadmapReview(draft,reviewed),/unexpected field/);
  await writeFile(draft,JSON.stringify(candidate));
  await prepareRoadmapReview(draft,reviewed);
  const preview=await previewRoadmapReview(live,reviewed);
  await assert.rejects(applyRoadmapReview({dataPath:live,candidatePath:reviewed,expectedCurrentSha256:preview.currentSha256,expectedCandidateSha256:preview.candidateSha256,render:scriptRenderer(RENDERER)}),/more than nine chapters/);
  assert.deepEqual(await readFile(live),original);
  assert.deepEqual((await readdir(d)).sort(),['draft.json','reviewed.json','roadmap.json']);
  const linked=join(d,'hardlinked.json');await link(draft,linked);
  await assert.rejects(prepareRoadmapReview(linked,join(d,'bad.json')),/singly linked/);
  await rm(linked);
  const same=join(d,'same.json');await writeFile(draft,JSON.stringify({...old,updated_at:candidate.updated_at}));
  await prepareRoadmapReview(draft,same);
  await assert.rejects(previewRoadmapReview(live,same),/Timestamp-only/);
  const stale=join(d,'stale.json');await writeFile(draft,JSON.stringify({...old,updated_at:old.updated_at,items:[{...old.items[0],status:'done'}]}));
  await prepareRoadmapReview(draft,stale);
  await assert.rejects(previewRoadmapReview(live,stale),/newer.*UTC timestamp/);
});

test('operator review rechecks live snapshot after an out-of-band edit during preflight',async t=>{
  const d=await mkdtemp(join(tmpdir(),'roadmap-review-out-of-band-'));
  t.after(()=>rm(d,{recursive:true,force:true}));
  const live=join(d,'roadmap.json'),draft=join(d,'draft.json'),reviewed=join(d,'reviewed.json');
  const old=sample();old.updated_at=new Date(Date.now()-60_000).toISOString();
  const candidate={...old,updated_at:new Date().toISOString(),items:[{...old.items[0],status:'done'}]};
  await writeFile(live,JSON.stringify(old));await writeFile(draft,JSON.stringify(candidate));
  await prepareRoadmapReview(draft,reviewed);
  const preview=await previewRoadmapReview(live,reviewed);
  const edited=Buffer.from(JSON.stringify({...old,items:[{...old.items[0],status:'busy'}]}));
  await assert.rejects(applyRoadmapReview({dataPath:live,candidatePath:reviewed,expectedCurrentSha256:preview.currentSha256,expectedCandidateSha256:preview.candidateSha256,render:async()=>{await writeFile(live,edited);return IMAGES;}}),/changed during preflight/);
  assert.deepEqual(await readFile(live),edited);
  assert.deepEqual((await readdir(d)).sort(),['draft.json','reviewed.json','roadmap.json']);
});
