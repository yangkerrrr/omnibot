import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { liveCardMatches } from './card-live-match.js';
import type { StatusSnapshot } from './status-card-renderer.js';
import { audienceHash, cardSettings, loadCard, statusTemplateOptions } from './community-cards-discord.js';
import { CARD_KEYS, CommunityCardPublisher, validateTarget, type Target, type CardTransport, type CardPayload, type CardImage, type CardKey } from './community-cards.js';

/** Operator REST transport only: no Gateway login, command registration or background handlers. */
export type CardRest={get(route:`/${string}`,options?:any):Promise<any>;post(route:`/${string}`,options:any):Promise<any>;patch(route:`/${string}`,options:any):Promise<any>};
const needed=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.AttachFiles];
async function inspect(rest:CardRest,target:Target):Promise<Target>{
 const [user,app,channel,roles,member]=await Promise.all([rest.get('/users/@me'),rest.get('/oauth2/applications/@me'),rest.get(`/channels/${target.channelId}`),rest.get(`/guilds/${target.guildId}/roles`),rest.get(`/guilds/${target.guildId}/members/${target.appId}`)]);
 if(user.id!==target.appId||user.bot!==true||app.id!==target.appId||member.user?.id!==target.appId)throw Error('Unexpected bot application');
 if(channel.id!==target.channelId||channel.guild_id!==target.guildId||channel.type!==target.type||![0,5].includes(channel.type)||!Array.isArray(roles)||!Array.isArray(member.roles)||!Array.isArray(channel.permission_overwrites))throw Error('Unexpected card destination');
 const roleIds=new Set<string>([target.guildId,...member.roles]);let permissions=0n;
 for(const r of roles)if(roleIds.has(r.id))permissions|=BigInt(r.permissions);
 if(!(permissions&PermissionFlagsBits.Administrator)){
  const everyone=channel.permission_overwrites.find((o:any)=>o.type===0&&o.id===target.guildId);if(everyone)permissions=(permissions&~BigInt(everyone.deny))|BigInt(everyone.allow);
  let allow=0n,deny=0n;for(const o of channel.permission_overwrites)if(o.type===0&&o.id!==target.guildId&&roleIds.has(o.id)){allow|=BigInt(o.allow);deny|=BigInt(o.deny);}permissions=(permissions&~deny)|allow;
  const personal=channel.permission_overwrites.find((o:any)=>o.type===1&&o.id===target.appId);if(personal)permissions=(permissions&~BigInt(personal.deny))|BigInt(personal.allow);
 }
 if(!new PermissionsBitField(permissions).has(needed))throw Error('Missing card channel permissions');
 const normalized={guildId:channel.guild_id,id:channel.id,type:channel.type,parentId:channel.parent_id??null,permissionOverwrites:{cache:new Map<string,any>(channel.permission_overwrites.map((o:any)=>[o.id,{...o,allow:{bitfield:BigInt(o.allow)},deny:{bitfield:BigInt(o.deny)}}]))}};
 return {...target,aclHash:audienceHash(normalized,roles.map((r:any)=>[r.id,{id:r.id,permissions:{bitfield:BigInt(r.permissions)}}]))};
}
export async function inspectRestCardTarget(rest:CardRest,target:Target){return inspect(rest,validateTarget(target));}
function canonical(m:any,target:Target,marker:string){const outer=m.components?.length===1?m.components[0]:null;const last=outer?.type===17?outer.components?.at(-1):null;return m.author?.id===target.appId&&m.channel_id===target.channelId&&(!m.guild_id||m.guild_id===target.guildId)&&(m.flags&32768)===32768&&last?.type===10&&last.content===marker;}
export function restCardTransport(rest:CardRest,value:Target):CardTransport{
 const target=validateTarget(value),validate=async()=>{if((await inspect(rest,target)).aclHash!==target.aclHash)throw Error('Card audience changed; inspect and approve again');};
 const get=async(id:string,marker:string)=>{await validate();const m=await rest.get(`/channels/${target.channelId}/messages/${id}`);if(m.id!==id||!canonical(m,target,marker))throw Error('Card ownership or marker mismatch');return m;};
 const options=(payload:CardPayload,image?:CardImage)=>({body:payload,...(image?{files:[{data:image.data,name:image.filename,contentType:'image/png'}]}:{})});
 return {target,validate,verify:async(id,marker)=>{await get(id,marker);},matches:async(id,marker,payload,image)=>{const m=await get(id,marker);return liveCardMatches(m,payload,image,{channelId:target.channelId,messageId:id});},find:async marker=>{
  await validate();let before:string|undefined;const found:string[]=[];
  for(let page=0;page<50;page++){const query=new URLSearchParams({limit:'100',...(before?{before}:{})});const batch=await rest.get(`/channels/${target.channelId}/messages`,{query});if(!Array.isArray(batch)||batch.length>100)throw Error('Invalid message history');for(const m of batch)if(canonical(m,target,marker))found.push(m.id);if(found.length>1)throw Error('Duplicate card markers');if(batch.length<100)return found[0]??null;before=batch.at(-1)?.id;}
  throw Error('History scan incomplete');
 },send:async(payload,image,nonce)=>{await validate();const request=options(payload,image);return (await rest.post(`/channels/${target.channelId}/messages`,{...request,body:{...request.body,nonce,enforce_nonce:true}})).id;},edit:async(id,payload,image)=>{
  const marker=payload.components[0]?.components?.at(-1)?.content;if(!CARD_KEYS.some(key=>marker===`-# OmniBot community-card:${key}`))throw Error('Missing card marker');await get(id,marker);await rest.patch(`/channels/${target.channelId}/messages/${id}`,options({...payload,attachments:payload.attachments??[]},image));
 }};
}
export async function publishRestCard(rest:CardRest,key:CardKey,options:{env?:NodeJS.ProcessEnv;allowCreate?:boolean;status?:string;statusSnapshot?:StatusSnapshot}={}){
 const env=options.env??process.env;if(env.COMMUNITY_CARDS_PUBLISH_ENABLED!=='true')throw Error('Card publication disabled');
 const s=cardSettings(env),{card,image}=await loadCard(key,s),target=s.targets[key];if(!target)throw Error('Target not pinned');
 const dynamicStatus=await statusTemplateOptions(key,s,options.statusSnapshot);
 return new CommunityCardPublisher(s.state).publish(card,restCardTransport(rest,target),{approvedHash:s.approvals[key]??'',image,allowCreate:options.allowCreate,status:options.status,dynamicStatus,statusSnapshot:dynamicStatus?undefined:options.statusSnapshot});
}
