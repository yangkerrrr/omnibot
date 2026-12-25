import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isIP } from 'node:net';
import { renderStatusPng, rasterizeInWorker, statusPresentation, statusTemplateHash, type StatusSnapshot } from './status-card-renderer.js';

export const CARD_KEYS=['rules','verify','how-to-join','status','welcome'] as const;
export type CardKey=typeof CARD_KEYS[number];
export type Card={key:CardKey;title:string;body:string;sections?:{heading:string;body:string}[];image?:{filename:string;alt:string};buttons?:{label:string;url:string}[]};
export type CardImage={filename:string;data:Buffer;alt:string};
export type Target={guildId:string;channelId:string;appId:string;type:0|5;aclHash:string};
export type CardState={version:1;key:CardKey;guildId:string;channelId:string;appId:string;messageId:string|null;hash:string|null;pending:boolean;lastMutationAt?:number;pendingHash?:string;retryNotBefore?:number};
export type CardPayload={flags:32768;components:any[];allowed_mentions:{parse:[]};attachments?:{id:string;filename:string;description:string}[]};
export type CardTransport={target:Target;validate():Promise<void>;find(marker:string):Promise<string|null>;verify(id:string,marker:string):Promise<void>;matches?(id:string,marker:string,payload:CardPayload,image:CardImage|undefined):Promise<boolean>;send(payload:CardPayload,image:CardImage|undefined,nonce:string):Promise<string>;edit(id:string,payload:CardPayload,image:CardImage|undefined):Promise<void>};
const snowflake=(v:unknown):v is string=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const hash=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
function object(v:unknown):Record<string,any>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid card object');return v as Record<string,any>;}
function text(v:unknown,max:number,empty=false):string{if(typeof v!=='string'||v.length>max||(!empty&&!v.trim())||v.includes('OmniBot community-card:')||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw Error('Invalid card text');return v.trim();}
export function validateTarget(value:unknown):Target{
 const t=object(value);if(!snowflake(t.guildId)||!snowflake(t.channelId)||!snowflake(t.appId)||![0,5].includes(t.type)||typeof t.aclHash!=='string'||!/^[a-f0-9]{64}$/.test(t.aclHash))throw Error('Missing pinned card destination or audience');
 return {guildId:t.guildId,channelId:t.channelId,appId:t.appId,type:t.type,aclHash:t.aclHash};
}
export function validateCard(value:unknown):Card{
 const c=object(value);if(!CARD_KEYS.includes(c.key))throw Error('Unknown card key');
 const result:Card={key:c.key,title:text(c.title,100),body:text(c.body,2500,true)};
 if(c.sections!==undefined){if(!Array.isArray(c.sections)||c.sections.length>8)throw Error('Too many card sections');result.sections=c.sections.map((s:unknown)=>{const v=object(s);return {heading:text(v.heading,100),body:text(v.body,1500)};});}
 if(c.image!==undefined){const i=object(c.image);if(typeof i.filename!=='string'||!/^[-a-zA-Z0-9_]{1,70}\.png$/.test(i.filename))throw Error('Invalid image filename');result.image={filename:i.filename,alt:text(i.alt,1024)};}
 if(c.buttons!==undefined){if(!Array.isArray(c.buttons)||c.buttons.length>5)throw Error('Too many card buttons');result.buttons=c.buttons.map((b:unknown)=>{const v=object(b),url=new URL(text(v.url,512));if(url.protocol!=='https:'||url.username||url.password||url.hash||url.search||isIP(url.hostname.replace(/^\[|\]$/g,''))||!url.hostname.includes('.')||/\.(local|internal|localhost)$/i.test(url.hostname))throw Error('Card links require approved public HTTPS URLs without queries or credentials');return {label:text(v.label,38),url:url.href};});}
 if([result.title,result.body,...(result.sections??[]).flatMap(s=>[s.heading,s.body])].join('\n').length>3300)throw Error('Card copy exceeds safe message budget');
 return result;
}
function imageCheck(card:Card,image:CardImage|undefined){
 if(Boolean(card.image)!==Boolean(image))throw Error('Card image missing or unexpected');
 if(image&&(!card.image||image.filename!==card.image.filename||image.alt!==card.image.alt||image.data.length<24||image.data.length>8*1024*1024||image.data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||image.data.readUInt32BE(16)<1||image.data.readUInt32BE(20)<1||image.data.readUInt32BE(16)>4096||image.data.readUInt32BE(20)>4096))throw Error('Invalid card PNG');
}
export const cardMarker=(key:CardKey)=>`-# OmniBot community-card:${key}`;
export function approvalHash(card:Card,target:Target,image?:CardImage):string{const c=validateCard(card),t=validateTarget(target);imageCheck(c,image);return hash(JSON.stringify({card:c,target:t,image:image?hash(image.data):null}));}
export function cardPayload(value:Card,image?:CardImage,status?:string):CardPayload{
 const card=validateCard(value);imageCheck(card,image);const parts:any[]=[];
 if(image)parts.push({type:12,items:[{media:{url:`attachment://${image.filename}`},description:image.alt}]});
 parts.push({type:10,content:`## ${card.title}`});if(card.body)parts.push({type:10,content:card.body});
 for(const section of card.sections??[])parts.push({type:14,divider:true,spacing:1},{type:10,content:`### ${section.heading}\n${section.body}`});
 if(status!==undefined){if(card.key!=='status')throw Error('Dynamic status is only allowed on status card');parts.push({type:14,divider:true,spacing:1},{type:10,content:text(status,500)});}
 if(card.buttons?.length)parts.push({type:1,components:card.buttons.map(b=>({type:2,style:5,label:b.label,url:b.url}))});
 parts.push({type:10,content:cardMarker(card.key)});
 return {flags:32768,components:[{type:17,accent_color:0xe28941,components:parts}],allowed_mentions:{parse:[]},...(image?{attachments:[{id:'0',filename:image.filename,description:image.alt}]}:{})};
}
export function statusCopy(input:{botReady?:boolean;connected?:boolean;lastSync?:number;online?:number;max?:number},now=Date.now()):string{
 const lines=[`Last observed OmniBot: ${input.botReady===true?'connected to Discord':input.botReady===false?'connection unavailable':'unknown (runtime observation unavailable)'}`];
 const fresh=input.connected===true&&Number.isFinite(input.lastSync)&&now-input.lastSync!>=0&&now-input.lastSync!<15_000;
 if(fresh){lines.push('Last observed Minecraft: authenticated bridge heartbeat');if(Number.isSafeInteger(input.online)&&Number.isSafeInteger(input.max)&&input.online!>=0&&input.max!>=input.online!)lines.push(`Players at observation: ${input.online} / ${input.max}`);}else lines.push('Minecraft: unknown (no recent verified heartbeat)');
 lines.push(`Observation time: <t:${Math.floor(now/1000)}:F> (<t:${Math.floor(now/1000)}:R>). This is not a continuous availability guarantee.`);return lines.join('\n');
}
export function unsupportedDirectorySync(error:unknown,platform:string=process.platform){return platform==='win32'&&['EPERM','EISDIR','EINVAL','ENOTSUP'].includes((error as NodeJS.ErrnoException)?.code??'');}
async function save(path:string,value:CardState){
 const tmp=path+'.'+randomBytes(6).toString('hex')+'.tmp';let handle;
 try{handle=await open(tmp,'wx',0o600);await handle.writeFile(JSON.stringify(value)+'\n');await handle.sync();await handle.close();handle=undefined;await rename(tmp,path);try{const d=await open(dirname(path),'r');try{await d.sync();}finally{await d.close();}}catch(error){if(!unsupportedDirectorySync(error))throw error;/* Known unsupported Windows directory fsync only; file intent was synced. */}}
 finally{await handle?.close();await rm(tmp,{force:true});}
}
async function readState(path:string):Promise<CardState|null>{
 let v:any;try{v=JSON.parse(await readFile(path,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw Error('Card state unreadable; refusing replacement');}
 if(v?.version!==1||!CARD_KEYS.includes(v.key)||!snowflake(v.guildId)||!snowflake(v.channelId)||!snowflake(v.appId)||!(v.messageId===null||snowflake(v.messageId))||!(v.hash===null||typeof v.hash==='string'&&/^[a-f0-9]{64}$/.test(v.hash))||typeof v.pending!=='boolean'||v.retryNotBefore!==undefined&&(!v.pending||!Number.isSafeInteger(v.retryNotBefore)||v.retryNotBefore<0)||v.lastMutationAt!==undefined&&(!Number.isSafeInteger(v.lastMutationAt)||v.lastMutationAt<0)||v.pendingHash!==undefined&&(!v.pending||typeof v.pendingHash!=='string'||!/^[a-f0-9]{64}$/.test(v.pendingHash))||v.messageId===null&&!v.pending)throw Error('Invalid card state; refusing replacement');return v;
}
/** Durable intent + exclusive process lock. A stale lock or ambiguous send fails closed. */
export class CommunityCardPublisher{
 constructor(readonly stateDirectory:string,private readonly now:()=>number=Date.now,private readonly rasterize=rasterizeInWorker){}
 async publish(card:Card,transport:CardTransport,options:{approvedHash:string;image?:CardImage;status?:string;updateOnly?:boolean;allowCreate?:boolean;statusSnapshot?:StatusSnapshot;dynamicStatus?:{snapshot:StatusSnapshot;background:Buffer;approvedTemplateHash:string}}):Promise<'created'|'updated'|'unchanged'|'deferred'>{
  card=validateCard(card);const target=validateTarget(transport.target);if(options.approvedHash!==approvalHash(card,target,options.image))throw Error('Card content/destination has not been approved');
  if(options.status!==undefined)throw Error('Arbitrary status copy is not approved; use the pinned renderer');
  let image=options.image,status:string|undefined;
  const statusCard=card.key==='status';
  if(options.dynamicStatus){
   if(!statusCard||options.statusSnapshot!==undefined||!image||!card.image)throw Error('Dynamic status requires the approved base status image and no arbitrary status copy');
   const dynamic=options.dynamicStatus;
   if(dynamic.approvedTemplateHash!==statusTemplateHash(options.approvedHash,dynamic.background))throw Error('Dynamic status template/background has not been approved');
   const rendered=await renderStatusPng(dynamic.snapshot,dynamic.background,this.now(),this.rasterize);
   image=rendered.image;status=rendered.status;card={...card,image:{filename:image.filename,alt:image.alt}};
  }else if(options.statusSnapshot!==undefined){
   if(!statusCard)throw Error('Status snapshot belongs only to the status card');
   // The existing static header and all manifest copy/links retain their original
   // approval. Only validated runtime observations populate native V2 text.
   status=statusPresentation(options.statusSnapshot,this.now()).text;
  }
  if(statusCard&&!transport.matches)throw Error('Status requires fresh payload verification');
  const payload=cardPayload(card,image,status),marker=cardMarker(card.key),contentHash=hash(JSON.stringify(payload)+(image?hash(image.data):''));
  const dir=resolve(this.stateDirectory);if(!(await stat(dir)).isDirectory())throw Error('Provision a private persistent card state directory first');const path=join(dir,`${target.guildId}-${card.key}.json`),lock=path+'.lock';
  try{await mkdir(lock,{mode:0o700});}catch{throw Error('Card publication locked; reconcile stale/active writer before retry');}
  try{
   await transport.validate();let state=await readState(path);
   if(state&&(state.key!==card.key||state.guildId!==target.guildId||state.channelId!==target.channelId||state.appId!==target.appId))throw Error('Card state destination mismatch; explicit migration required');
   if(state?.messageId){await transport.verify(state.messageId,marker);// Explicit refresh reapplies approved copy; state hashes alone cannot prove live content.
   }
   if(!state||state.pending&&!state.messageId){const recovered=await transport.find(marker);if(recovered){if(!snowflake(recovered))throw Error('Invalid recovered message');state={...state,version:1,key:card.key,...target,messageId:recovered,hash:state?.hash??null,pending:state?.pending??false};await save(path,state);}else if(state?.pending||options.updateOnly||!options.allowCreate)throw Error('Previous card absent/uncertain; refusing duplicate or automatic first post');}
   await transport.validate();
   if(state?.messageId){
    const id=state.messageId;await transport.verify(id,marker);
    if(statusCard){
     // Fresh ownership AND exact live content check; saved hashes cannot authorize a no-op.
     if(await transport.matches!(id,marker,payload,image)){
      if(state.pending||state.hash!==contentHash||state.lastMutationAt===undefined){const {pendingHash:_pending,retryNotBefore:_retry,...prior}=state;await save(path,{...prior,hash:contentHash,pending:false,...(state.pending||state.lastMutationAt===undefined?{lastMutationAt:this.now()}:{})});}
      return 'unchanged';
     }
     // A failed/ambiguous edit also consumes this durable rate-limit slot.
     if(state.lastMutationAt===undefined&&!state.pending){await save(path,{...state,lastMutationAt:this.now()});return 'deferred';}
     if(state.pending&&state.retryNotBefore===undefined){await save(path,{...state,lastMutationAt:this.now(),retryNotBefore:this.now()+60_000});return 'deferred';}
     if((state.lastMutationAt!==undefined&&this.now()-state.lastMutationAt<60_000)||(state.retryNotBefore!==undefined&&this.now()<state.retryNotBefore))return 'deferred';
     const {retryNotBefore:_retry,...prior}=state;
     state={...prior,pending:true,pendingHash:contentHash,lastMutationAt:this.now()};await save(path,state);
    }
    try{
     await transport.edit(id,payload,image);
     if(statusCard&&!await transport.matches!(id,marker,payload,image))throw Error('Status edit could not be verified; saved pending intent retained');
    }catch(error){if(statusCard)await save(path,{...state,lastMutationAt:this.now(),retryNotBefore:this.now()+60_000});throw error;}
    const {pendingHash:_pending,retryNotBefore:_retry,...prior}=state;
    await save(path,{...prior,hash:contentHash,pending:false,...(statusCard?{lastMutationAt:this.now()}:{})});return 'updated';
   }
   state={version:1,key:card.key,guildId:target.guildId,channelId:target.channelId,appId:target.appId,messageId:null,hash:null,pending:true,...(statusCard?{lastMutationAt:this.now(),pendingHash:contentHash}:{})};await save(path,state);
   const nonce=createHash('sha256').update(`${target.guildId}:${target.channelId}:${card.key}`).digest('hex').slice(0,24);
   const id=await transport.send(payload,image,nonce);if(!snowflake(id))throw Error('Send outcome uncertain');
   await transport.verify(id,marker);
   if(statusCard&&!await transport.matches!(id,marker,payload,image))throw Error('Status creation could not be verified; saved pending intent retained');
   const {pendingHash:_pending,retryNotBefore:_retry,...prior}=state;await save(path,{...prior,messageId:id,hash:contentHash,pending:false,...(statusCard?{lastMutationAt:this.now()}:{})});return 'created';
  }finally{await rm(lock,{recursive:true});}
 }
}
