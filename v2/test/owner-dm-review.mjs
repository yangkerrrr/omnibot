import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,unlinkSync,rmdirSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

process.env.DATABASE_PATH=':memory:';
process.env.DISCORD_GUILD_ID='120000000000000001';
delete process.env.DISCORD_TOKEN;delete process.env.GROQ_API_KEY;delete process.env.OMNIBOT_MC_KEY;
const {db,setSetting}=await import('../src/bot/db.ts');
const {dmReviewQueue:q,DmReviewPreflightError}=await import('../src/bot/dm-review.ts');
const {dmReviewDependencies}=await import('../src/bot/discord.ts');
const {registerDmReviewApi}=await import('../src/web/dm-review-api.ts');
const guild=process.env.DISCORD_GUILD_ID,scoped='120000000000000002',other='120000000000000003',oldGuild='120000000000000999';
const token='z'.repeat(43);
const cli=fileURLToPath(new URL('../scripts/dm-review.mjs',import.meta.url));
const originalOpen=dmReviewDependencies.open,originalPreflight=dmReviewDependencies.preflight;
let server,origin,temp,tokenFile,topicFile,calls,seq=120000000000010000n,redirectHits=0;
const message=(text,override={})=>({messageId:String(++seq),guildId:guild,userId:scoped,text,attachmentCount:0,membershipVerified:true,...override});
const noAuto={open:async()=>assert.fail('unexpected auto-ticket in fixture')};
const ingest=(text,overrides={})=>q.ingest(message(text,overrides),noAuto);
const auth=()=>({Authorization:`Bearer ${token}`});
const safeTopic='Minecraft launcher crashes on join.';
const auditCount=()=>db.prepare('SELECT COUNT(*) c FROM audit_log').get().c;

before(async()=>{
 const app=express();app.use(express.json({limit:'32kb'}));registerDmReviewApi(app);
 app.get('/forbidden-redirect',(_,res)=>{redirectHits++;res.json({error:'unexpected redirect'});});
 server=createServer(app).listen(0,'127.0.0.1');await once(server,'listening');origin=`http://127.0.0.1:${server.address().port}`;
 temp=mkdtempSync(join(tmpdir(),'omnibot-owner-review-test-'));tokenFile=join(temp,'token.txt');topicFile=join(temp,'topic.txt');
 writeFileSync(tokenFile,token+'\n',{mode:0o600});writeFileSync(topicFile,safeTopic+'\n',{mode:0o600});
});
after(async()=>{
 dmReviewDependencies.open=originalOpen;dmReviewDependencies.preflight=originalPreflight;
 server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 unlinkSync(tokenFile);unlinkSync(topicFile);rmdirSync(temp);
});
beforeEach(()=>{
 db.exec('DELETE FROM dm_reviews; DELETE FROM tickets; DELETE FROM categories; DELETE FROM audit_log;');
 db.prepare("INSERT INTO categories(id,name,enabled) VALUES ('support','Support',1)").run();
 setSetting('dm_review_user_ids',JSON.stringify([scoped]));
 process.env.DISCORD_GUILD_ID=guild;
 process.env.DM_REVIEW_OWNER_TOKEN=token;process.env.PORTAL_ACCESS_CODE='synthetic-other-portal-code';delete process.env.GROQ_API_KEY;
 calls=[];
 dmReviewDependencies.preflight=async(row,category)=>row.guild_id===guild&&row.user_id===scoped&&(!category||category==='support');
 dmReviewDependencies.open=async(row,topic,category)=>{calls.push({message_id:row.message_id,topic,category});return 'synthetic-ticket';};
});
async function request(path,{headers=auth(),body,base=origin}={}){
 const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return {status:response.status,headers:response.headers,json:await response.json()};
}
function runCli(args,overrides={}){
 return new Promise((resolve,reject)=>{
  // No live credentials, no shell, and Windows test subprocesses stay hidden.
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,DM_REVIEW_API_ORIGIN:origin,DM_REVIEW_OWNER_TOKEN_FILE:tokenFile,...overrides};
  const child=spawn(process.execPath,[cli,...args],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let out='',err='';const timer=setTimeout(()=>{child.kill();reject(Error('CLI fixture timed out'));},10000);
  child.stdout.on('data',data=>out+=data);child.stderr.on('data',data=>err+=data);
  child.on('error',error=>{clearTimeout(timer);reject(error);});
  child.on('close',code=>{clearTimeout(timer);assert.ok(!out.includes(token)&&!err.includes(token),'owner token must not be printed');resolve({code,out,err,json:out?JSON.parse(out):null});});
 });
}
const resolveRow=(row,body)=>request(`/api/dm-review/${row.message_id}/resolve`,{body:{expected_updated_at:row.updated_at,...body}});

test('every owner route requires separate token, is no-store, and invalid scope fails closed',async()=>{
 const row=await ingest('Can we talk later?');
 for(const path of ['/api/dm-review/summary','/api/dm-review/pending?metadata_only=1',`/api/dm-review/${row.message_id}`]){
  const denied=await request(path,{headers:{Authorization:'Bearer '+process.env.PORTAL_ACCESS_CODE}});
  assert.equal(denied.status,401);assert.equal(denied.headers.get('cache-control'),'no-store');
  assert.equal(denied.headers.get('referrer-policy'),'no-referrer');
  assert.ok(!JSON.stringify(denied.json).includes(row.safe_text));
 }
 assert.equal((await request(`/api/dm-review/${row.message_id}/resolve`,{headers:{},body:{decision:'dismiss'}})).status,401);
 delete process.env.DM_REVIEW_OWNER_TOKEN;
 assert.equal((await request('/api/dm-review/summary')).status,503);
 process.env.DM_REVIEW_OWNER_TOKEN=token;process.env.GROQ_API_KEY=token;
 assert.equal((await request('/api/dm-review/summary')).status,503);
 delete process.env.GROQ_API_KEY;setSetting('dm_review_user_ids','malformed');
 assert.equal((await request('/api/dm-review/summary')).status,503);
 assert.equal(q.get(guild,row.message_id).status,'pending');
});

test('real CLI status/list are metadata only, inspect is exact and current-guild/current-sender scoped',async()=>{
 const first=await ingest('We should talk about gameplay later.');
 const withheld=await ingest('My account password is synthetic-private-value');
 const unverified=await ingest('Minecraft crashes when joining.',{membershipVerified:false});
 const unrelated=await ingest('Unrelated private conversation',{userId:other});
 const former=await ingest('Former guild conversation',{guildId:oldGuild});
 const before=auditCount();
 const status=await runCli(['status']);
 assert.equal(status.code,0);assert.equal(status.json.pending,3);assert.equal(status.json.review_scope_count,1);
 assert.equal(status.json.next_pending.message_id,first.message_id);assert.ok(!status.out.includes(first.safe_text));assert.ok(!status.out.includes(scoped));
 const list=await runCli(['list']);assert.equal(list.code,0);assert.equal(list.json.reviews.length,3);
 assert.ok(list.json.reviews.every(row=>!Object.hasOwn(row,'safe_text')&&row.user_id===scoped&&row.guild_id===guild));
 assert.ok(!list.out.includes('Unrelated private conversation')&&!list.out.includes(former.message_id));
 const detail=await runCli(['inspect',first.message_id]);assert.equal(detail.code,0);assert.equal(detail.json.review.safe_text,first.safe_text);
 assert.deepEqual(detail.json.categories,[{id:'support',name:'Support'}]);
 const secret=await runCli(['inspect',withheld.message_id]);assert.equal(secret.json.review.safe_text,'');assert.ok(!secret.out.includes('synthetic-private-value'));
 const noMembership=await runCli(['inspect',unverified.message_id]);assert.equal(noMembership.json.review.safe_text,'');
 for(const row of [unrelated,former])assert.equal((await runCli(['inspect',row.message_id])).code,1);
 assert.equal(auditCount(),before,'reads must not create audit history or mutate state');
 setSetting('dm_review_user_ids',JSON.stringify([other]));
 assert.equal((await request(`/api/dm-review/${first.message_id}`)).status,404);
 assert.equal((await resolveRow(first,{decision:'dismiss'})).status,404);
 assert.equal(q.get(guild,first.message_id).status,'pending','former scope receipt preserved');
});

test('default pending list is metadata-only; exact detail re-screens historic text and keeps unscoped rows hidden',async()=>{
 const row=await ingest('Maybe Minecraft later?');
 const unrelated=await ingest('Unrelated synthetic private line',{userId:other});
 const withheld=await ingest('My password is hidden');
 db.prepare('UPDATE dm_reviews SET safe_text=? WHERE message_id=?').run('Synthetic apparently innocuous message',withheld.message_id);
 // Simulate an older stored receipt whose text would no longer pass current policy.
 db.prepare('UPDATE dm_reviews SET safe_text=? WHERE message_id=?').run('password synthetic-old-secret',row.message_id);
 for(const path of ['/api/dm-review/pending','/api/dm-review/pending?metadata_only=0']){
  const result=await request(path);
  assert.equal(result.status,200);assert.equal(result.json.reviews.length,2);
  assert.ok(result.json.reviews.every(row=>!Object.hasOwn(row,'safe_text')));
  assert.ok(!JSON.stringify(result.json).includes('synthetic-old-secret')&&!JSON.stringify(result.json).includes(unrelated.message_id));
 }
 assert.equal((await request(`/api/dm-review/${row.message_id}`)).json.review.safe_text,'');
 assert.equal((await request(`/api/dm-review/${withheld.message_id}`)).json.review.safe_text,'');
});

test('real CLI decisions require exact inspected revision and independently written concrete topic',async()=>{
 const row=await ingest('Can we talk about the SMP?');
 const detail=(await runCli(['inspect',row.message_id])).json.review;
 const stale=await runCli(['approve',row.message_id,'--expect',String(detail.updated_at-1),'--topic-file',topicFile,'--category','support']);
 assert.equal(stale.code,1);assert.match(stale.err,/409/);assert.equal(calls.length,0);
 const missingRevision=await runCli(['approve',row.message_id,'--topic-file',topicFile]);assert.equal(missingRevision.code,1);
 assert.equal((await request(`/api/dm-review/${row.message_id}/resolve`,{body:{decision:'approve',topic:safeTopic}})).status,400);
 assert.equal((await resolveRow(row,{decision:'approve',topic:'Possibly later?'})).status,400);
 assert.equal((await resolveRow(row,{decision:'approve',topic:'My API key is synthetic'})).status,400);
 const approved=await runCli(['approve',row.message_id,'--expect',String(detail.updated_at),'--topic-file',topicFile,'--category','support']);
 assert.equal(approved.code,0);assert.equal(approved.json.decision_applied,true);assert.equal(approved.json.outcome,'applied');assert.equal(approved.json.review.status,'opened');assert.equal(approved.json.review.safe_text,'');
 assert.deepEqual(calls,[{message_id:row.message_id,topic:safeTopic,category:'support'}]);
 assert.equal((await runCli(['approve',row.message_id,'--expect',String(detail.updated_at),'--topic-file',topicFile])).code,1);
 const dismissal=await ingest('Could we talk?');
 const dismissed=await runCli(['dismiss',dismissal.message_id,'--expect',String(dismissal.updated_at)]);
 assert.equal(dismissed.code,0);assert.equal(dismissed.json.decision_applied,true);assert.equal(dismissed.json.review.status,'dismissed');
 assert.equal(dismissed.json.review.safe_text,'');assert.equal(calls.length,1);
 const audit=db.prepare("SELECT detail FROM audit_log WHERE action LIKE 'dm_review.%'").all();
 assert.ok(!JSON.stringify(audit).includes(safeTopic)&&!JSON.stringify(audit).includes(dismissal.safe_text));
});

test('simultaneous approval and dismissal of same receipt cannot create after dismissal',async()=>{
 const row=await ingest('Need to discuss something.');
 let entered,release;const preflightEntered=new Promise(r=>entered=r);
 dmReviewDependencies.preflight=()=>{entered();return new Promise(r=>release=r);};
 const approval=resolveRow(row,{decision:'approve',topic:safeTopic});
 await preflightEntered;
 const dismissal=await resolveRow(row,{decision:'dismiss'});
 assert.equal(dismissal.json.review.status,'dismissed');
 release(true);const second=await approval;
 assert.equal(second.status,409);assert.equal(second.json.status,'dismissed');assert.equal(calls.length,0);
});

test('two concurrent dismissals of one revision only acknowledge the winning decision',async()=>{
 const row=await ingest('Maybe we can talk tomorrow?');
 const results=await Promise.all([resolveRow(row,{decision:'dismiss'}),resolveRow(row,{decision:'dismiss'})]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal(results.filter(r=>r.json.decision_applied===true).length,1);
 assert.equal(db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='dm_review.dismissed'").get().c,1);
 assert.equal(calls.length,0);
});

test('changed revision during asynchronous preflight prevents stale owner approval',async()=>{
 let reviewEntered,releaseReview;const reviewing=new Promise(r=>reviewEntered=r);
 const input=message('Minecraft crashes when I join.');
 const ingestion=q.ingest(input,{review:()=>{reviewEntered();return new Promise(r=>releaseReview=r);},open:async()=>assert.fail()});
 await reviewing;
 const original=q.get(guild,input.messageId);
 let preflightEntered,releasePreflight;const preflight=new Promise(r=>preflightEntered=r);
 dmReviewDependencies.preflight=()=>{preflightEntered();return new Promise(r=>releasePreflight=r);};
 const approval=resolveRow(original,{decision:'approve',topic:safeTopic});await preflight;
 releaseReview('{"verdict":"uncertain"}');const changed=await ingestion;
 assert.ok(changed.updated_at>original.updated_at);assert.equal(changed.reason,'ai_uncertain');
 releasePreflight(true);const result=await approval;
 assert.equal(result.status,409);assert.equal(result.json.status,'pending');assert.equal(q.get(guild,input.messageId).reason,'ai_uncertain');assert.equal(calls.length,0);
 const fresh=await resolveRow(changed,{decision:'dismiss'});assert.equal(fresh.json.review.status,'dismissed');
});

test('concurrent duplicate approvals create exactly once; an existing open ticket is reused',async()=>{
 const row=await ingest('Questions about Minecraft gameplay.');
 let release,entered;const opening=new Promise(r=>entered=r);
 dmReviewDependencies.open=()=>{calls.push('one-create');entered();return new Promise(r=>release=r);};
 const a=resolveRow(row,{decision:'approve',topic:safeTopic});await opening;
 const b=await resolveRow(row,{decision:'approve',topic:safeTopic});
 assert.equal(b.status,409);assert.equal(calls.length,1);
 release('synthetic-ticket');assert.equal((await a).json.review.status,'opened');
 const existing=await ingest('Could we talk about another issue?');
 db.prepare("INSERT INTO tickets(id,guild_id,channel_id,category_id,creator_id,status,created_at,last_user_message_at) VALUES ('existing',?,'synthetic-channel','support',?,'open',1,1)").run(guild,scoped);
 const reused=await resolveRow(existing,{decision:'approve',topic:safeTopic});
 assert.equal(reused.json.review.status,'existing_ticket');assert.equal(reused.json.review.ticket_id,'existing');assert.equal(calls.length,1);
});

test('two owners preflight the same revision: only the actual winner reports applied',async()=>{
 const row=await ingest('Can we investigate something later?');
 const waiting=[];let firstReady,ready;
 const first=new Promise(resolve=>firstReady=resolve),both=new Promise(resolve=>ready=resolve);
 dmReviewDependencies.preflight=()=>new Promise(resolve=>{waiting.push(resolve);if(waiting.length===1)firstReady();if(waiting.length===2)ready();});
 const a=resolveRow(row,{decision:'approve',topic:safeTopic});await first;
 const b=resolveRow(row,{decision:'approve',topic:safeTopic});await both;
 waiting[1](true);const winner=await b;
 assert.equal(winner.status,200);assert.equal(winner.json.decision_applied,true);assert.equal(winner.json.review.status,'opened');
 waiting[0](true);const loser=await a;
 assert.equal(loser.status,409);assert.equal(loser.json.status,'opened');assert.equal(loser.json.decision_applied,undefined);
 assert.equal(calls.length,1);
});

test('scope or guild revoked during async preflight cannot mutate receipt or make a ticket',async()=>{
 for(const change of ['sender','guild']){
  setSetting('dm_review_user_ids',JSON.stringify([scoped]));process.env.DISCORD_GUILD_ID=guild;
  const row=await ingest('Can we discuss a problem?');
  let entered,release;const waiting=new Promise(r=>entered=r);
  dmReviewDependencies.preflight=()=>{entered();return new Promise(r=>release=r);};
  const before=auditCount();
  const approval=resolveRow(row,{decision:'approve',topic:safeTopic});await waiting;
  if(change==='sender')setSetting('dm_review_user_ids','[]');else process.env.DISCORD_GUILD_ID=oldGuild;
  release(true);const response=await approval;
  assert.equal(response.status,404);assert.equal(calls.length,0);
  assert.equal(q.get(guild,row.message_id).updated_at,row.updated_at);
  assert.equal(q.get(guild,row.message_id).status,'pending');assert.equal(auditCount(),before);
 }
});

test('category must exist and stay enabled; default route is pinned through preflight',async()=>{
 const row=await ingest('Could we talk about a problem?');
 assert.equal((await resolveRow(row,{decision:'approve',topic:safeTopic,category_id:''})).status,400);
 assert.equal((await resolveRow(row,{decision:'approve',topic:safeTopic,category_id:'not-a-route'})).status,400);
 let entered,release;const waiting=new Promise(r=>entered=r);
 dmReviewDependencies.preflight=(_row,category)=>{assert.equal(category,'support');entered();return new Promise(r=>release=r);};
 const before=auditCount();
 const approval=resolveRow(row,{decision:'approve',topic:safeTopic});await waiting;
 db.prepare("UPDATE categories SET enabled=0 WHERE id='support'").run();
 db.prepare("INSERT INTO categories(id,name,enabled) VALUES ('fallback','Other',1)").run();
 release(true);const response=await approval;
 assert.equal(response.status,409);assert.equal(response.json.status,'pending');assert.equal(calls.length,0);
 assert.equal(q.get(guild,row.message_id).updated_at,row.updated_at);assert.equal(auditCount(),before);
});

test('known pre-action scope/route loss returns pending; concurrent manual ticket accurately reports reuse',async()=>{
 const row=await ingest('Can we discuss the launcher?');
 dmReviewDependencies.open=async()=>{throw new DmReviewPreflightError('synthetic scope loss before any external action');};
 const unavailable=await resolveRow(row,{decision:'approve',topic:safeTopic});
 assert.equal(unavailable.status,200);assert.equal(unavailable.json.decision_applied,false);assert.equal(unavailable.json.outcome,'pending');
 assert.equal(unavailable.json.review.status,'pending');assert.equal(unavailable.json.review.reason,'ticket_preflight_unavailable');
 dmReviewDependencies.open=async()=>({ticketId:'manual-race-ticket',reused:true});
 const reused=await resolveRow(q.get(guild,row.message_id),{decision:'approve',topic:safeTopic});
 assert.equal(reused.json.decision_applied,true);assert.equal(reused.json.review.status,'existing_ticket');
 assert.equal(reused.json.review.ticket_id,'manual-race-ticket');
});

test('unknown creation stays frozen, metadata summary exposes reconciliation, CLI never claims success',async()=>{
 const row=await ingest('Want to discuss a problem.');
 dmReviewDependencies.open=async()=>{calls.push('one-attempt');throw Error('synthetic unknown outcome');};
 const action=await runCli(['approve',row.message_id,'--expect',String(row.updated_at),'--topic-file',topicFile]);
 assert.equal(action.code,2);assert.equal(action.json.decision_applied,false);assert.equal(action.json.outcome,'needs_reconciliation');assert.equal(action.json.review.status,'needs_reconciliation');assert.equal(action.json.review.safe_text,'');
 const summary=await runCli(['status']);assert.equal(summary.json.needs_reconciliation,1);assert.equal(summary.json.next_reconciliation.message_id,row.message_id);
 const detail=await runCli(['inspect',row.message_id]);assert.equal(detail.json.review.safe_text,'');
 assert.equal((await resolveRow(detail.json.review,{decision:'dismiss'})).status,409);
 assert.equal((await resolveRow(detail.json.review,{decision:'approve',topic:safeTopic})).status,409);
 assert.equal(calls.length,1);
});

test('CLI projects metadata even if compatible server supplies extra private fields and rejects echoed token',async()=>{
 const row=await ingest('Could we talk about something?');
 const fake=createServer((req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url.includes('summary'))res.end(JSON.stringify({review_scope_count:1,pending:1,opening:0,needs_reconciliation:0,next_pending:{...row},next_opening:null,next_reconciliation:null,unexpected_private_message:'synthetic private detail'}));
  else if(req.url.includes('pending'))res.end(JSON.stringify({reviews:[{...row,safe_text:'synthetic private detail'}]}));
  else res.end(JSON.stringify({review:{...row,safe_text:token},categories:[]}));
 }).listen(0,'127.0.0.1');await once(fake,'listening');
 const env={DM_REVIEW_API_ORIGIN:`http://127.0.0.1:${fake.address().port}`};
 try{
  const status=await runCli(['status'],env);assert.equal(status.code,0);assert.ok(!status.out.includes(row.safe_text)&&!status.out.includes(scoped)&&!status.out.includes('unexpected_private_message'));
  const list=await runCli(['list'],env);assert.equal(list.code,0);assert.ok(!list.out.includes('synthetic private detail'));
  const inspect=await runCli(['inspect',row.message_id],env);assert.equal(inspect.code,1);assert.equal(inspect.out,'');assert.match(inspect.err,/prohibited credential/);
 }finally{fake.closeAllConnections();await new Promise(r=>fake.close(r));}
 if(process.platform!=='win32'){
  chmodSync(tokenFile,0o644);
  try{assert.equal((await runCli(['status'])).code,1);}finally{chmodSync(tokenFile,0o600);}
 }
});

test('CLI forbids remote plaintext, credentials in URL and redirects without leaking bearer',async()=>{
 for(const invalid of ['http://192.0.2.1:3000','https://user:pass@example.invalid','https://example.invalid/path','https://example.invalid/?token=unsafe']){
  const result=await runCli(['status'],{DM_REVIEW_API_ORIGIN:invalid});assert.equal(result.code,1);assert.match(result.err,/HTTPS origin/);
 }
 const redirect=createServer((_,res)=>{res.writeHead(302,{Location:origin+'/forbidden-redirect'});res.end();}).listen(0,'127.0.0.1');
 await once(redirect,'listening');try{
  redirectHits=0;
  const result=await runCli(['status'],{DM_REVIEW_API_ORIGIN:`http://127.0.0.1:${redirect.address().port}`});
  assert.equal(result.code,1);assert.equal(redirectHits,0);assert.match(result.err,/could not be completed/);
 }finally{redirect.closeAllConnections();await new Promise(r=>redirect.close(r));}
});
