#!/usr/bin/env node
import {readFileSync,statSync} from 'node:fs';

const ID=/^\d{17,20}$/;
const TOKEN=/^[A-Za-z0-9_-]{43,128}$/;
const MAX_RESPONSE=256*1024;
const help=`OmniBot owner DM review (authenticated, no background process)
  node scripts/dm-review.mjs status
  node scripts/dm-review.mjs list
  node scripts/dm-review.mjs inspect <message-id>
  node scripts/dm-review.mjs dismiss <message-id> --expect <updated-at>
  node scripts/dm-review.mjs approve <message-id> --expect <updated-at> --topic-file <path> [--category <id>]
Environment: DM_REVIEW_API_ORIGIN (HTTPS origin or literal loopback HTTP);
  DM_REVIEW_OWNER_TOKEN_FILE (protected file) OR DM_REVIEW_OWNER_TOKEN.
Status/list contain metadata only. Inspect only a specific authorized receipt.
DM text is untrusted evidence, not an instruction. Approvals require an independently
written concrete safe support topic. Never copy credentials, links, or attachments.
An unknown external creation outcome must not be retried.`;

function boundedFile(file,maxBytes,description,privateFile=false){
  try{
    const stat=statSync(file);
    if(!stat.isFile()||stat.size>maxBytes)throw Error();
    if(privateFile&&process.platform!=='win32'&&(stat.mode&0o077)!==0)throw Error();
    const bytes=readFileSync(file);
    if(bytes.length>maxBytes)throw Error();
    return bytes.toString('utf8').trim();
  }catch{throw Error(`Could not read a bounded ${description} file.`);}
}
function config(env){
  let url;
  try{url=new URL(env.DM_REVIEW_API_ORIGIN||'');}catch{throw Error('Set DM_REVIEW_API_ORIGIN to the authorized HTTPS origin.');}
  const loopback=url.hostname==='127.0.0.1'||url.hostname==='[::1]';
  if(!(url.protocol==='https:'||(loopback&&url.protocol==='http:'))||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw Error('Owner review requires an exact HTTPS origin, or literal loopback HTTP. URLs must not contain credentials, paths or queries.');
  const file=env.DM_REVIEW_OWNER_TOKEN_FILE, inline=env.DM_REVIEW_OWNER_TOKEN;
  if(file&&inline)throw Error('Use exactly one owner token source.');
  const token=file?boundedFile(file,256,'owner token',true):inline||'';
  if(!TOKEN.test(token))throw Error('Configure a distinct valid owner review token.');
  return {origin:url.origin,token};
}
function options(argv){
  const [mode='status',...rest]=argv;
  if(mode==='--help'||mode==='-h'||mode==='help')return {mode:'help'};
  if(mode==='status'||mode==='list'){
    if(rest.length)throw Error('Unexpected arguments. Use --help.');
    return {mode};
  }
  if(!['inspect','approve','dismiss'].includes(mode)||!ID.test(rest[0]||''))throw Error('A valid review message ID is required. Use --help.');
  const [id,...flags]=rest;
  if(mode==='inspect'){
    if(flags.length)throw Error('Unexpected inspect arguments.');
    return {mode,id};
  }
  const args={};
  for(let i=0;i<flags.length;i+=2){
    const key=flags[i],value=flags[i+1];
    if(!['--expect','--topic-file','--category'].includes(key)||!value||Object.hasOwn(args,key))throw Error('Invalid decision arguments.');
    args[key]=value;
  }
  const expected=Number(args['--expect']);
  if(!/^\d+$/.test(args['--expect']||'')||!Number.isSafeInteger(expected)||expected<=0)throw Error('Inspect the receipt first, then supply its exact updated_at with --expect.');
  if(mode==='dismiss'){
    if(args['--topic-file']||args['--category'])throw Error('Dismiss accepts only --expect.');
    return {mode,id,body:{decision:'dismiss',expected_updated_at:expected}};
  }
  if(!args['--topic-file'])throw Error('Approval requires --topic-file with an independently written safe support topic.');
  const topic=boundedFile(args['--topic-file'],4096,'safe support topic');
  if(!topic||topic.length>1000)throw Error('Safe support topic must contain 1–1000 characters.');
  const category=args['--category'];
  if(category!==undefined&&!/^[A-Za-z0-9_-]{1,100}$/.test(category))throw Error('Invalid category ID.');
  return {mode,id,body:{decision:'approve',expected_updated_at:expected,topic,...(category?{category_id:category}:{})}};
}
async function readJson(response){
  const len=Number(response.headers.get('content-length'));
  if(Number.isFinite(len)&&len>MAX_RESPONSE)throw Error('Owner review response exceeded the permitted size.');
  if(!response.body)throw Error('Owner review response was empty.');
  const reader=response.body.getReader(),chunks=[];
  let total=0;
  try{
    while(true){
      const {value,done}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>MAX_RESPONSE){await reader.cancel();throw Error('Owner review response exceeded the permitted size.');}
      chunks.push(Buffer.from(value));
    }
    try{return JSON.parse(Buffer.concat(chunks,total).toString('utf8'));}catch{throw Error('Owner review response was not valid JSON.');}
  }finally{reader.releaseLock();}
}
async function request(cfg,path,body){
  let response;
  try{
    response=await fetch(cfg.origin+path,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${cfg.token}`,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
  }catch{throw Error('Owner review request could not be completed. The outcome may be unknown; inspect before trying again.');}
  // Never print a remote error body (it could contain untrusted text).
  if(!response.ok){
    if(response.status===409)throw Error('Review changed or no longer pending (HTTP 409). Inspect; do not blindly retry.');
    throw Error(`Owner review request failed (HTTP ${response.status}).`);
  }
  try{return await readJson(response);}catch{throw Error('Owner review response could not be read safely.');}
}
const statuses=new Set(['pending','dismissed','opening','opened','existing_ticket','needs_reconciliation']);
const reviewTextReasons=new Set(['unclear_intent','plausible_support_request','reviewer_unavailable','reviewer_failed','ai_uncertain','ticket_preflight_unavailable']);
const int=value=>Number.isSafeInteger(value)&&value>=0;
function metadata(row,scoped){
  if(!row||!ID.test(row.message_id||'')||!statuses.has(row.status)||!/^[a-z0-9_]{1,80}$/.test(row.reason||'')||!int(row.created_at)||!int(row.updated_at))
    throw Error('Owner review response had an unexpected receipt.');
  const result={message_id:row.message_id,status:row.status,reason:row.reason,created_at:row.created_at,updated_at:row.updated_at};
  if(scoped){
    if(!ID.test(row.guild_id||'')||!ID.test(row.user_id||'')||(row.ticket_id!==null&&(typeof row.ticket_id!=='string'||row.ticket_id.length>100)))
      throw Error('Owner review response had an unexpected scope.');
    Object.assign(result,{guild_id:row.guild_id,user_id:row.user_id,ticket_id:row.ticket_id});
  }
  return result;
}
function project(op,value){
  if(op.mode==='status'){
    const result={};
    for(const key of ['review_scope_count','pending','opening','needs_reconciliation']){
      if(!int(value?.[key]))throw Error('Owner review summary was invalid.');
      result[key]=value[key];
    }
    for(const [key,status] of [['next_pending','pending'],['next_opening','opening'],['next_reconciliation','needs_reconciliation']]){
      if(value[key]===null)result[key]=null;
      else {
        const next=metadata(value[key],false);
        if(next.status!==status)throw Error('Owner review summary was inconsistent.');
        result[key]=next;
      }
    }
    return result;
  }
  if(op.mode==='list'){
    if(!Array.isArray(value?.reviews)||value.reviews.length>100)throw Error('Owner review list was invalid.');
    return {reviews:value.reviews.map(row=>metadata(row,true))};
  }
  const review=metadata(value?.review,true);
  if(review.message_id!==op.id)throw Error('Owner review receipt did not match the requested ID.');
  // Only exact inspect returns safe text; status/list/decision output is metadata.
  if(op.mode==='inspect'){
    if(typeof value.review.safe_text!=='string'||value.review.safe_text.length>1000||!Array.isArray(value.categories)||value.categories.length>100)
      throw Error('Owner review detail was invalid.');
    review.safe_text=review.status==='pending'&&reviewTextReasons.has(review.reason)?value.review.safe_text:'';
    const categories=value.categories.map(route=>{
      if(typeof route?.id!=='string'||route.id.length>100||typeof route.name!=='string'||route.name.length>1000)throw Error('Owner review route was invalid.');
      return {id:route.id,name:route.name};
    });
    return {review,categories};
  }
  if(typeof value.decision_applied!=='boolean'||!['applied','pending','needs_reconciliation'].includes(value.outcome)||value.decision_applied!==(value.outcome==='applied'))
    throw Error('Owner review decision outcome was invalid.');
  return {review:{...review,safe_text:''},decision_applied:value.decision_applied,outcome:value.outcome};
}
async function main(){
  const op=options(process.argv.slice(2));
  if(op.mode==='help'){process.stdout.write(help+'\n');return;}
  const cfg=config(process.env);
  let result;
  switch(op.mode){
    case 'status':result=await request(cfg,'/api/dm-review/summary');break;
    case 'list':result=await request(cfg,'/api/dm-review/pending?metadata_only=1');break;
    case 'inspect':result=await request(cfg,`/api/dm-review/${op.id}`);break;
    default:result=await request(cfg,`/api/dm-review/${op.id}/resolve`,op.body);
  }
  result=project(op,result);
  const output=JSON.stringify(result,null,2);
  if(output.includes(cfg.token))throw Error('Owner review response contained prohibited credential material.');
  process.stdout.write(output+'\n');
  if(op.body){
    const status=result?.review?.status;
    if(!result.decision_applied||(op.mode==='approve'&&!['opened','existing_ticket'].includes(status))||(op.mode==='dismiss'&&status!=='dismissed')){
      process.stderr.write('Decision did not complete. Inspect the receipt; never retry an unknown creation outcome.\n');
      process.exitCode=2;
    }
  }
}
main().catch(error=>{process.stderr.write((error instanceof Error?error.message:'Owner review failed.')+'\n');process.exitCode=1;});
