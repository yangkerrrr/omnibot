import { Client, ChannelType, MessageFlags, PermissionFlagsBits, type Message } from 'discord.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createMinecraftStatusReader } from './minecraft-status.js';
import { liveCardMatches } from './card-live-match.js';
import { runtimeSnapshot, statusPresentation, statusTemplateHash, type StatusSnapshot } from './status-card-renderer.js';
import { resolve, join } from 'node:path';
import { CARD_KEYS, CommunityCardPublisher, approvalHash, cardPayload, statusCopy, validateCard, validateTarget, type Card, type CardKey, type CardImage, type Target, type CardTransport, type CardPayload } from './community-cards.js';

export function audienceHash(channel:{guildId:string;id:string;type:number;parentId:string|null;permissionOverwrites:{cache:Map<string,{id:string;type:number;allow:{bitfield:bigint};deny:{bitfield:bigint}}>}},roles:Iterable<[string,{id:string;permissions:{bitfield:bigint}}]>):string{
 const overwrites=Array.from(channel.permissionOverwrites.cache.values()).map(o=>[o.id,o.type,o.allow.bitfield.toString(),o.deny.bitfield.toString()]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const permissions=Array.from(roles).map(([,r])=>[r.id,r.permissions.bitfield.toString()]).sort((a,b)=>a[0].localeCompare(b[0]));
 return createHash('sha256').update(JSON.stringify({guild:channel.guildId,channel:channel.id,type:channel.type,parent:channel.parentId,overwrites,permissions})).digest('hex');
}
function markerIn(components:any[],marker:string):boolean{const container=components.length===1?components[0]:null;const last=container?.type===17&&Array.isArray(container.components)?container.components.at(-1):null;return last?.type===10&&last.content===marker;}
async function targetChannel(client:Client,target:Omit<Target,'aclHash'>){
 if(!client.isReady()||client.user.id!==target.appId||client.application?.id!==target.appId)throw Error('Unexpected bot application');
 const channel=await client.channels.fetch(target.channelId,{force:true});
 if(!channel||(channel.type!==ChannelType.GuildText&&channel.type!==ChannelType.GuildAnnouncement)||channel.guildId!==target.guildId||channel.type!==target.type)throw Error('Card destination differs from configured guild/type');
 const member=await channel.guild.members.fetchMe();
 if(!channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory,PermissionFlagsBits.AttachFiles]))throw Error('Missing card channel permissions');
 return channel;
}
export async function inspectCardTarget(client:Client,target:Omit<Target,'aclHash'>):Promise<Target>{const channel=await targetChannel(client,target);const roles=await channel.guild.roles.fetch();return {...target,aclHash:audienceHash(channel,roles)};}
export function discordCardTransport(client:Client,target:Target):CardTransport{
 target=validateTarget(target);
 const channel=async()=>{const channel=await targetChannel(client,target);const roles=await channel.guild.roles.fetch();if(audienceHash(channel,roles)!==target.aclHash)throw Error('Card audience changed; inspect and approve again');return channel;};
 const matches=(m:Message,marker:string)=>m.author.id===target.appId&&m.guildId===target.guildId&&m.channelId===target.channelId&&m.flags.has(MessageFlags.IsComponentsV2)&&markerIn(m.components.map(c=>c.toJSON()),marker);
 const get=async(id:string,marker:string)=>{const c=await channel(),m=await c.messages.fetch({message:id,force:true,cache:false});if(m.id!==id||!matches(m,marker))throw Error('Saved card ownership or marker mismatch');return m;};
 const options=(p:CardPayload,image?:CardImage)=>({flags:MessageFlags.IsComponentsV2 as const,components:p.components,allowedMentions:{parse:[] as ('roles'|'users'|'everyone')[]},files:image?[{attachment:image.data,name:image.filename,description:image.alt}]:[]});
 return {
  target,validate:async()=>{await channel();},
  find:async marker=>{const c=await channel();let before:string|undefined;const matchesFound:string[]=[];
   for(let page=0;page<50;page++){const batch=await c.messages.fetch({limit:100,...(before?{before}:{})});for(const m of batch.values())if(matches(m,marker))matchesFound.push(m.id);if(matchesFound.length>1)throw Error('Multiple card markers; manual reconciliation required');if(batch.size<100)return matchesFound[0]??null;before=batch.last()?.id;}
   throw Error('History scan incomplete; refusing possible duplicate');
  },
  verify:async(id,marker)=>{await get(id,marker);},
  matches:async(id,marker,payload,image)=>{const m=await get(id,marker);return liveCardMatches({id:m.id,channel_id:m.channelId,components:m.components.map(c=>c.toJSON()),attachments:[...m.attachments.values()].map(a=>({id:a.id,filename:a.name,size:a.size,url:a.url,description:a.description,proxy_url:a.proxyURL}))},payload,image,{channelId:target.channelId,messageId:id});},
  send:async(payload,image,nonce)=>{const c=await channel();return (await c.send({...options(payload,image),nonce,enforceNonce:true})).id;},
  edit:async(id,payload,image)=>{const marker=payload.components[0]?.components?.at(-1)?.content;if(typeof marker!=='string'||!CARD_KEYS.some(key=>marker===`-# OmniBot community-card:${key}`))throw Error('Missing card marker');const msg=await get(id,marker);await msg.edit({...options(payload,image),attachments:[]});},
 };
}
export function cardSettings(env=process.env){
 if(!env.COMMUNITY_CARDS_MANIFEST||!env.COMMUNITY_CARDS_STATE_DIR||!env.COMMUNITY_CARDS_TARGETS_JSON||!env.COMMUNITY_CARDS_APPROVALS_JSON)throw Error('Community cards are not configured');
 const targets=JSON.parse(env.COMMUNITY_CARDS_TARGETS_JSON),approvals=JSON.parse(env.COMMUNITY_CARDS_APPROVALS_JSON);
 if(!targets||typeof targets!=='object'||Array.isArray(targets)||!approvals||typeof approvals!=='object'||Array.isArray(approvals))throw Error('Invalid card pins');
 for(const key of Object.keys(targets)){if(!CARD_KEYS.includes(key as CardKey))throw Error('Unexpected card target');const t=validateTarget(targets[key]);if(t.guildId!==env.DISCORD_GUILD_ID||t.appId!==env.DISCORD_CLIENT_ID)throw Error('Card app/guild pin mismatch');}
 return {statusRenderImage:env.COMMUNITY_CARDS_STATUS_RENDER_IMAGE==='true',statusBackground:env.COMMUNITY_CARDS_STATUS_BACKGROUND?resolve(env.COMMUNITY_CARDS_STATUS_BACKGROUND):undefined,statusTemplateApproval:env.COMMUNITY_CARDS_STATUS_TEMPLATE_APPROVAL,manifest:resolve(env.COMMUNITY_CARDS_MANIFEST),state:resolve(env.COMMUNITY_CARDS_STATE_DIR),assets:resolve(env.COMMUNITY_CARDS_ASSETS_DIR||'.'),targets:targets as Partial<Record<CardKey,Target>>,approvals:approvals as Partial<Record<CardKey,string>>};
}
export async function loadCard(key:CardKey,settings:ReturnType<typeof cardSettings>):Promise<{card:Card;image?:CardImage}>{
 const root=JSON.parse(await readFile(settings.manifest,'utf8'));if(!Array.isArray(root.cards)||root.cards.length>5)throw Error('Invalid card manifest');
 const cards=root.cards.map(validateCard);if(new Set(cards.map((c:Card)=>c.key)).size!==cards.length)throw Error('Duplicate card keys');const card=cards.find((c:Card)=>c.key===key);if(!card)throw Error('Card absent');
 return {card,...(card.image?{image:{...card.image,data:await readFile(join(settings.assets,card.image.filename))}}:{})};
}
export async function statusTemplateOptions(key:CardKey,s:ReturnType<typeof cardSettings>,snapshot:StatusSnapshot|undefined){
 if(key!=='status'||!snapshot||!s.statusRenderImage)return undefined;
 if(!s.statusBackground||!s.statusTemplateApproval)throw Error('Approve the pinned dynamic status template before publishing');
 return {snapshot,background:await readFile(s.statusBackground),approvedTemplateHash:s.statusTemplateApproval};
}
export async function previewCommunityCard(key:CardKey,env=process.env){const s=cardSettings(env),{card,image}=await loadCard(key,s),target=s.targets[key];if(!target)throw Error('Target not pinned');const base=approvalHash(card,target,image);return {approvalHash:base,payload:cardPayload(card,image,key==='status'?statusPresentation({sourceVerified:false}).text:undefined),...(key==='status'&&s.statusBackground?{statusTemplateApproval:statusTemplateHash(base,await readFile(s.statusBackground))}:{})};}
export async function publishCommunityCard(client:Client,key:CardKey,options:{env?:NodeJS.ProcessEnv;status?:string;updateOnly?:boolean;allowCreate?:boolean;statusSnapshot?:StatusSnapshot}={}){
 const env=options.env??process.env;if(env.COMMUNITY_CARDS_PUBLISH_ENABLED!=='true')throw Error('Community card publication is disabled');
 const s=cardSettings(env),{card,image}=await loadCard(key,s),target=s.targets[key];if(!target)throw Error('Target not pinned');
 const dynamicStatus=await statusTemplateOptions(key,s,options.statusSnapshot);
 return new CommunityCardPublisher(s.state).publish(card,discordCardTransport(client,target),{approvedHash:s.approvals[key]??'',image,status:options.status,dynamicStatus,statusSnapshot:dynamicStatus?undefined:options.statusSnapshot,updateOnly:options.updateOnly,allowCreate:options.allowCreate});
}
let updating=false;
let gameReader:ReturnType<typeof createMinecraftStatusReader>|undefined;
/** Update existing status card only. Never creates a first message or sends welcome announcements. */
export async function refreshCommunityStatus(client:Client,minecraft:{connected?:boolean;lastSync?:number;status?:{online:number;max:number}|null}){
 if(process.env.COMMUNITY_CARDS_STATUS_ENABLED!=='true'||process.env.COMMUNITY_CARDS_PUBLISH_ENABLED!=='true'||updating)return;updating=true;
 try{gameReader??=createMinecraftStatusReader();const game=await gameReader.observe();await publishCommunityCard(client,'status',{updateOnly:true,statusSnapshot:runtimeSnapshot(client.isReady(),minecraft,Date.now(),game)});}
 catch{console.warn('Community status card update deferred; verify approved target, state, content and audience.');}finally{updating=false;}
}
