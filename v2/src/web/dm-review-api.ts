import { createHash, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { configuredGuildId } from '../bot/guild-scope.js';
import { db, setting } from '../bot/db.js';
import { dmReviewQueue, triageDm, validReviewUserIds, dmReviewEnabledFor } from '../bot/dm-review.js';
import { dmReviewDependencies } from '../bot/discord.js';

const idPattern=/^\d{17,20}$/;
export function authorizeDmReview(req:Request,res:Response):boolean {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Pragma','no-cache');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');
  // Deliberately distinct from the community/staff portal login. Only a separately configured owner secret enables access.
  const secret=process.env.DM_REVIEW_OWNER_TOKEN||'';
  const otherSecrets=[process.env.PORTAL_ACCESS_CODE,process.env.DISCORD_TOKEN,process.env.GROQ_API_KEY,process.env.OMNIBOT_MC_KEY];
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(secret)||otherSecrets.includes(secret)||!configuredGuildId()){
    res.status(503).json({error:'Owner review access is not configured.'});return false;
  }
  const header=typeof req.headers.authorization==='string'?req.headers.authorization:'';
  const match=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(header);
  const supplied=match?.[1]||'';
  const hash=(value:string)=>createHash('sha256').update(value).digest();
  if(!timingSafeEqual(hash(supplied),hash(secret))){
    res.status(401).json({error:'Owner review authorization required.'});return false;
  }
  return true;
}
function ownerScope(req:Request,res:Response){
  if(!authorizeDmReview(req,res))return undefined;
  const guild=configuredGuildId();
  let users:unknown;
  try{users=JSON.parse(setting('dm_review_user_ids')?.value||'[]');}catch{}
  if(!guild||!validReviewUserIds(users)){res.status(503).json({error:'Owner review scope is unavailable.'});return undefined;}
  return {guild,users};
}
type ReviewRow=NonNullable<ReturnType<typeof dmReviewQueue.get>>;
const reviewTextReasons=new Set(['unclear_intent','plausible_support_request','reviewer_unavailable','reviewer_failed','ai_uncertain','ticket_preflight_unavailable']);
function ownerView(row:ReviewRow,metadataOnly=false){
  const {safe_text,...metadata}=row;
  if(metadataOnly)return metadata;
  // Re-screen historical content before providing even an authorized detail.
  // Uncertain external side effects need reconciliation, never replayed content.
  return {...metadata,safe_text:row.status==='pending'&&reviewTextReasons.has(row.reason)&&safe_text?triageDm(safe_text,0).safeText:''};
}
function exactReview(req:Request,res:Response,scope:{guild:string;users:string[]}){
  const id=String(req.params.id);
  if(!idPattern.test(id)){res.status(400).json({error:'Invalid review identifier.'});return undefined;}
  const row=dmReviewQueue.get(scope.guild,id);
  if(!row||!scope.users.includes(row.user_id)){res.status(404).json({error:'Review not found.'});return undefined;}
  return row;
}
function expectedRevision(req:Request,res:Response,row:ReviewRow):number|undefined{
  const expected=req.body?.expected_updated_at;
  if(!Number.isSafeInteger(expected)||expected<1){
    res.status(400).json({error:'Inspect the exact receipt and supply its updated_at review revision.'});return undefined;
  }
  if(expected!==row.updated_at){
    res.status(409).json({error:'Review changed. Inspect it again before deciding.',status:row.status});return undefined;
  }
  return expected;
}
export function registerDmReviewApi(app:Express){
  // Poll this lightweight endpoint. It returns no message text or sender identity.
  app.get('/api/dm-review/summary',(req,res)=>{
    const scope=ownerScope(req,res);if(!scope)return;
    res.json({review_scope_count:scope.users.length,...dmReviewQueue.ownerSummary(scope.guild,scope.users)});
  });
  app.get('/api/dm-review/pending',(req,res)=>{
    const scope=ownerScope(req,res);if(!scope)return;
    // Bulk safe-text access is deliberately removed. Only exact detail exposes permitted text.
    res.json({reviews:dmReviewQueue.ownerPending(scope.guild,scope.users).map(row=>ownerView(row,true))});
  });
  // Read a single scoped receipt only when the owner's reviewer needs its safe detail.
  app.get('/api/dm-review/:id',(req,res)=>{
    const scope=ownerScope(req,res);if(!scope)return;
    const row=exactReview(req,res,scope);if(!row)return;
    const routes=(db.prepare('SELECT id,name FROM categories WHERE enabled=1 ORDER BY name,id LIMIT 100').all() as {id:string;name:string}[]);
    res.json({review:ownerView(row),categories:routes});
  });
  app.post('/api/dm-review/:id/resolve',async(req,res)=>{
    const scope=ownerScope(req,res);if(!scope)return;
    const row=exactReview(req,res,scope);if(!row)return;
    if(row.status!=='pending')return res.status(409).json({error:'Review is not pending. An uncertain ticket creation must be investigated before any further creation.',status:row.status});
    const expected=expectedRevision(req,res,row);if(expected===undefined)return;
    const decision=req.body?.decision;
    if(decision==='dismiss'){
      const result=dmReviewQueue.dismissDecision(scope.guild,row.message_id,'dm-review-owner',expected);
      if(result.outcome!=='applied'||!result.review)return res.status(409).json({error:'Review changed. Inspect it again before deciding.',status:result.review?.status});
      return res.json({review:{...ownerView(result.review,true),safe_text:''},decision_applied:true,outcome:result.outcome});
    }
    if(decision!=='approve'||typeof req.body?.topic!=='string'||req.body.topic.length>1000)return res.status(400).json({error:'Supply an explicit approve decision and a safe support topic, or dismiss.'});
    const requestedCategory=req.body?.category_id;
    if(requestedCategory!==undefined&&(typeof requestedCategory!=='string'||!requestedCategory||requestedCategory.length>100))return res.status(400).json({error:'Invalid support category.'});
    // Resolve the default to one enabled ID before preflight; do not silently
    // switch routes if categories change while a review is in progress.
    const category=(requestedCategory===undefined
      ? db.prepare('SELECT id FROM categories WHERE enabled=1 LIMIT 1').get()
      : db.prepare('SELECT id FROM categories WHERE enabled=1 AND id=?').get(requestedCategory)) as {id:string}|undefined;
    if(!category)return res.status(400).json({error:'That support category is unavailable.'});
    try{
      const result=await dmReviewQueue.approveDecision(scope.guild,row.message_id,req.body.topic,dmReviewDependencies,'dm-review-owner',category.id,expected);
      // Authorization can change while Discord membership/channel work awaits.
      if(configuredGuildId()!==scope.guild||!dmReviewEnabledFor(setting('dm_review_user_ids')?.value,row.user_id))
        return res.status(404).json({error:'Review not found.'});
      if(result.outcome==='not_applied'||!result.review)
        return res.status(409).json({error:'Review changed or the route is no longer available. Inspect it again before deciding.',status:result.review?.status});
      return res.json({review:{...ownerView(result.review,true),safe_text:''},decision_applied:result.outcome==='applied',outcome:result.outcome});
    }catch{
      return res.status(400).json({error:'Could not approve review. Use a concrete safe support topic without credentials, links or attachments.'});
    }
  });
}
