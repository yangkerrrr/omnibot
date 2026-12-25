import {createHash,randomInt,randomBytes} from 'node:crypto';
import {mkdir,open,readFile,rename,rm,stat,lstat} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {validateTarget,unsupportedDirectorySync,type Target,type CardPayload,type CardImage,type CardTransport} from './community-cards.js';
import {restCardTransport,type CardRest} from './community-cards-rest.js';

const snowflake=(v:unknown):v is string=>typeof v==='string'&&/^\d{17,20}$/.test(v);
const hash=(v:Buffer|string)=>createHash('sha256').update(v).digest('hex');
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const png=(data:Buffer)=>data.length>=24&&data.length<=8*1024*1024&&data.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&data.readUInt32BE(16)>0&&data.readUInt32BE(16)<=4096&&data.readUInt32BE(20)>0&&data.readUInt32BE(20)<=4096;
const FRESH=60_000;
type Asset={file:string;sha256:string};
type Decorative=Asset&{id:string;pose:string};
export type WelcomePolicy={target:Target;roleId:string;templateVersion:string;rendererSha256:string;communityName:string;background:Asset;wordmark:Asset;pool:Decorative[]};
export type VerifiedGrant={kind:'verified-member-grant';appId:string;guildId:string;roleId:string;memberId:string;confirmedAt:number;newGrant:true};
export type WelcomeMember={displayName:string;memberCount?:number;memberCountVerified?:true};
export type WelcomeRenderer=(input:{displayName:string;memberCount?:number;skinPng:Buffer},assets:{backgroundPng:Buffer;wordmarkPng:Buffer})=>Promise<{png:Buffer;alt:string;displayName:string}>|{png:Buffer;alt:string;displayName:string};
type Receipt={version:1;key:string;target:Target;pending:boolean;messageId:string|null};
function asset(value:any):Asset{if(!value||typeof value.file!=='string'||!/^[-a-zA-Z0-9_]{1,80}\.png$/.test(value.file)||!digest(value.sha256))throw Error('Invalid pinned welcome asset');return{file:value.file,sha256:value.sha256};}
export function validateWelcomePolicy(value:any):WelcomePolicy{
 const target=validateTarget(value?.target);
 if(!snowflake(value?.roleId)||value.roleId===target.guildId||value.roleId===target.appId||typeof value.templateVersion!=='string'||!/^[a-z0-9-]{1,64}$/.test(value.templateVersion)||!digest(value.rendererSha256)||typeof value.communityName!=='string'||!/^[a-zA-Z0-9 -]{1,60}$/.test(value.communityName))throw Error('Invalid welcome policy');
 if(!Array.isArray(value.pool)||value.pool.length<2||value.pool.length>32)throw Error('Approved decorative pool must have 2–32 variants');
 const pool:Decorative[]=value.pool.map((v:any)=>{if(typeof v?.id!=='string'||!/^[a-z0-9-]{1,40}$/.test(v.id)||typeof v.pose!=='string'||!/^[a-z0-9-]{1,40}$/.test(v.pose))throw Error('Invalid decorative variant');return{...asset(v),id:v.id,pose:v.pose};});
 if(new Set(pool.map(v=>v.id)).size!==pool.length||new Set(pool.map(v=>v.sha256)).size!==pool.length||new Set(pool.map(v=>v.pose)).size<2)throw Error('Distinct approved decorative skins/poses required');
 return{target,roleId:value.roleId,templateVersion:value.templateVersion,rendererSha256:value.rendererSha256,communityName:value.communityName,background:asset(value.background),wordmark:asset(value.wordmark),pool};
}
export function welcomeApproval(value:WelcomePolicy){return hash(JSON.stringify(validateWelcomePolicy(value)));}
export function cleanWelcomeName(value:unknown){
 if(typeof value!=='string')return 'New member';
 const normalized=value.normalize('NFKC').replace(/[^\p{L}\p{N}\p{M} .'-]/gu,' ').replace(/\s+/g,' ').trim();
 const clusters=Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(normalized),part=>part.segment);
 const clean=clusters.length>20?clusters.slice(0,19).join('').trimEnd()+'.':normalized;
 return clean&&/[\p{L}\p{N}]/u.test(clean)?clean:'New member';
}
function markdownName(value:string){return value.replace(/[\\*_`~|]/g,'\\$&');}
function fresh(event:VerifiedGrant,policy:WelcomePolicy,now:number){
 return event?.kind==='verified-member-grant'&&event.newGrant===true&&event.appId===policy.target.appId&&event.guildId===policy.target.guildId&&event.roleId===policy.roleId&&snowflake(event.memberId)&&event.memberId!==policy.target.appId&&Number.isSafeInteger(event.confirmedAt)&&now>=event.confirmedAt&&now-event.confirmedAt<FRESH;
}
async function save(path:string,receipt:Receipt){
 const tmp=path+'.'+randomBytes(6).toString('hex')+'.tmp';let h;
 try{h=await open(tmp,'wx',0o600);await h.writeFile(JSON.stringify(receipt)+'\n');await h.sync();await h.close();h=undefined;await rename(tmp,path);try{const d=await open(dirname(path),'r');try{await d.sync();}finally{await d.close();}}catch(e){if(!unsupportedDirectorySync(e))throw e;}}
 finally{await h?.close();await rm(tmp,{force:true});}
}
async function receiptAt(path:string,key:string,target:Target):Promise<Receipt|null>{
 let r:any;try{r=JSON.parse(await readFile(path,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw Error('Welcome receipt unreadable; no replacement');}
 if(r?.version!==1||r.key!==key||JSON.stringify(validateTarget(r.target))!==JSON.stringify(target)||typeof r.pending!=='boolean'||(r.pending?r.messageId!==null:!snowflake(r.messageId)))throw Error('Welcome receipt mismatch; no replacement');
 return r;
}
async function readPinned(dir:string,a:Asset){
 const path=join(dir,a.file);const info=await lstat(path);
 if(!info.isFile()||info.isSymbolicLink()||info.size>8*1024*1024)throw Error('Invalid welcome asset');
 const data=await readFile(path);
 if(!png(data)||hash(data)!==a.sha256)throw Error('Pinned welcome asset changed');
 return data;
}
export function selectDecorative(policy:WelcomePolicy,choose=randomInt){const i=choose(policy.pool.length);if(!Number.isInteger(i)||i<0||i>=policy.pool.length)throw Error('Invalid decorative selection');return policy.pool[i];}
export type WelcomeOptions={policy:WelcomePolicy;approval:string;assetsDir:string;stateDir:string;transport:CardTransport;member:(event:VerifiedGrant)=>Promise<WelcomeMember|null>;render:WelcomeRenderer;rendererSha256:string;now?:()=>number;choose?:(length:number)=>number};

/** A fresh server-internal grant notification is the only producer. No historical member sweep or automatic recovery send. */
export async function publishVerifiedWelcome(event:VerifiedGrant,opts:WelcomeOptions):Promise<'created'|'already-welcomed'|'ignored'|'recovered'>{
 const p=validateWelcomePolicy(opts.policy),now=opts.now??Date.now;
 if(!fresh(event,p,now()))return 'ignored';
 if(opts.approval!==welcomeApproval(p)||opts.rendererSha256!==p.rendererSha256||JSON.stringify(validateTarget(opts.transport.target))!==JSON.stringify(p.target))throw Error('Welcome policy not approved');
 const dir=resolve(opts.stateDir);if(!(await stat(dir)).isDirectory())throw Error('Provision private welcome state first');
 const key=hash('welcome-v1:'+event.guildId+':'+event.memberId),marker='-# OmniBot welcome-event:'+key.slice(0,32),path=join(dir,key+'.json'),lock=path+'.lock';
 try{await mkdir(lock,{mode:0o700});}catch{throw Error('Welcome publication locked; reconcile before retry');}
 try{
  await opts.transport.validate();
  const prior=await receiptAt(path,key,p.target);
  if(prior&&!prior.pending)return 'already-welcomed';
  const existing=await opts.transport.find(marker);
  if(existing){if(!snowflake(existing))throw Error('Invalid recovered welcome');await opts.transport.verify(existing,marker);await save(path,{version:1,key,target:p.target,pending:false,messageId:existing});return 'recovered';}
  if(prior?.pending)throw Error('Previous welcome send uncertain; no automatic repeat');
  if(!fresh(event,p,now()))return 'ignored';
  const member=await opts.member(event);
  if(!member)return 'ignored';
  const displayName=cleanWelcomeName(member.displayName),memberCount=member.memberCountVerified===true&&Number.isSafeInteger(member.memberCount)&&member.memberCount!>0&&member.memberCount!<=100_000_000?member.memberCount:undefined;
  const selected=selectDecorative(p,opts.choose);
  const [backgroundPng,wordmarkPng,skinPng]=await Promise.all([readPinned(opts.assetsDir,p.background),readPinned(opts.assetsDir,p.wordmark),readPinned(opts.assetsDir,selected)]);
  const result=await opts.render({displayName,...(memberCount===undefined?{}:{memberCount}),skinPng},{backgroundPng,wordmarkPng});
  if(!Buffer.isBuffer(result.png)||!png(result.png)||result.displayName!==displayName)throw Error('Invalid welcome render');
  // The name/count also appear as accessible native text. Never claim the decorative art is the member's Minecraft skin.
  const alt='Welcome '+displayName+' to '+p.communityName+'. Decorative Minecraft character.'+(memberCount===undefined?'':' Member count at welcome: '+memberCount+'.');
  const image:CardImage={data:result.png,filename:'welcome-member.png',alt};
  const payload:CardPayload={flags:32768,allowed_mentions:{parse:[]},attachments:[{id:'0',filename:image.filename,description:alt}],components:[{type:17,accent_color:0xe28941,components:[{type:12,items:[{media:{url:'attachment://'+image.filename},description:alt}]},{type:10,content:'## Welcome, '+markdownName(displayName)+'!'},{type:10,content:'Welcome to '+p.communityName+'.'+(memberCount===undefined?'':' Member count at welcome: '+memberCount+'.')},{type:10,content:marker}]}]};
  if(!fresh(event,p,now()))return 'ignored';
  await opts.transport.validate();
  if(!await opts.member(event)||!fresh(event,p,now()))return 'ignored';
  await save(path,{version:1,key,target:p.target,pending:true,messageId:null});
  const id=await opts.transport.send(payload,image,key.slice(0,24));if(!snowflake(id))throw Error('Welcome send outcome uncertain');await opts.transport.verify(id,marker);
  await save(path,{version:1,key,target:p.target,pending:false,messageId:id});return 'created';
 }finally{await rm(lock,{recursive:true});}
}

/** Only GET the individual verified member. REST approximate member counts are not treated as exact. */
export async function lookupWelcomedMember(rest:CardRest,event:VerifiedGrant):Promise<WelcomeMember|null>{
 const m=await rest.get(`/guilds/${event.guildId}/members/${event.memberId}`);
 if(m?.user?.id!==event.memberId||m.user.bot===true||m.pending!==false||!Array.isArray(m.roles)||!m.roles.includes(event.roleId))return null;
 return{displayName:cleanWelcomeName(m.nick??m.user.global_name??m.user.username)};
}
/** Gate-owned callback only. Call after a newly applied and confirmed Member grant, never from a public route independently. */
export function verifiedWelcomeNotifier(rest:CardRest,render:WelcomeRenderer,rendererSha256:string,env=process.env){
 let tail:Promise<unknown>=Promise.resolve(),pending=0;
 return async(event:VerifiedGrant)=>{
  if(env.COMMUNITY_WELCOME_ENABLED!=='true')return 'ignored' as const;
  if(!env.COMMUNITY_WELCOME_POLICY_JSON||!env.COMMUNITY_WELCOME_ASSETS_DIR||!env.COMMUNITY_WELCOME_STATE_DIR||!env.COMMUNITY_WELCOME_APPROVAL)throw Error('Welcome configuration incomplete');
  const policy=validateWelcomePolicy(JSON.parse(env.COMMUNITY_WELCOME_POLICY_JSON));
  if(policy.target.guildId!==env.DISCORD_GUILD_ID||policy.target.guildId!==env.JOIN_GATE_GUILD_ID||policy.target.appId!==env.DISCORD_CLIENT_ID||policy.target.appId!==env.JOIN_GATE_APP_ID||policy.roleId!==env.JOIN_GATE_MEMBER_ROLE_ID)throw Error('Welcome gate pin mismatch');
  if(pending>=8)return 'ignored' as const;
  pending++;const run=tail.then(()=>publishVerifiedWelcome(event,{policy,approval:env.COMMUNITY_WELCOME_APPROVAL!,assetsDir:resolve(env.COMMUNITY_WELCOME_ASSETS_DIR!),stateDir:resolve(env.COMMUNITY_WELCOME_STATE_DIR!),transport:restCardTransport(rest,policy.target),member:e=>lookupWelcomedMember(rest,e),render,rendererSha256}));
  tail=run.catch(()=>{});try{return await run;}finally{pending--;}
 };
}
