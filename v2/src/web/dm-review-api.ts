import { createHash, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { configuredGuildId } from '../bot/guild-scope.js';
import { dmReviewQueue } from '../bot/dm-review.js';
import { dmReviewDependencies } from '../bot/discord.js';

export function authorizeDmReview(req:Request,res:Response):boolean {
  res.setHeader('Cache-Control','no-store');
  // Deliberately distinct from the community/staff portal login. Only a separately configured owner secret enables access.
  const secret=process.env.DM_REVIEW_OWNER_TOKEN||'';
  if(!/^[A-Za-z0-9_-]{43,128}$/.test(secret)||secret===process.env.PORTAL_ACCESS_CODE||!configuredGuildId()){
    res.status(503).json({error:'Owner review access is not configured.'});return false;
  }
  const match=/^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(req.headers.authorization||'');
  const supplied=match?.[1]||'';
  const hash=(value:string)=>createHash('sha256').update(value).digest();
  if(!timingSafeEqual(hash(supplied),hash(secret))){
    res.status(401).json({error:'Owner review authorization required.'});return false;
  }
  return true;
}
export function registerDmReviewApi(app:Express){
  app.get('/api/dm-review/pending',(req,res)=>{
    if(!authorizeDmReview(req,res))return;
    const guild=configuredGuildId();
    if(!guild)return res.status(503).json({error:'Guild unavailable.'});
    res.json({reviews:dmReviewQueue.pending(guild)});
  });
  app.post('/api/dm-review/:id/resolve',async(req,res)=>{
    if(!authorizeDmReview(req,res))return;
    const guild=configuredGuildId(),id=String(req.params.id);
    if(!guild||!/^\d{17,20}$/.test(id))return res.status(400).json({error:'Invalid review identifier.'});
    const row=dmReviewQueue.get(guild,id);
    if(!row)return res.status(404).json({error:'Review not found.'});
    if(row.status!=='pending')return res.status(409).json({error:'Review is not pending. An uncertain ticket creation must be investigated before any further creation.',status:row.status});
    const decision=req.body?.decision;
    if(decision==='dismiss'){const updated=dmReviewQueue.dismiss(guild,id,'dm-review-owner');return res.json({review:updated});}
    if(decision!=='approve'||typeof req.body?.topic!=='string'||req.body.topic.length>1000)return res.status(400).json({error:'Supply an explicit approve decision and a safe support topic, or dismiss.'});
    const category=req.body?.category_id;
    if(category!==undefined&&(typeof category!=='string'||category.length>100))return res.status(400).json({error:'Invalid support category.'});
    try{
      const updated=await dmReviewQueue.approve(guild,id,req.body.topic,dmReviewDependencies,'dm-review-owner',category);
      return res.json({review:updated});
    }catch{
      return res.status(400).json({error:'Could not approve review. Use a safe support topic without credentials, links or attachments.'});
    }
  });
}
