import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { freshGameStatus, type GameStatus } from './minecraft-status.js';

export const STATUS_TEMPLATE_VERSION='brass-status-v2-isolated-raster';
export type StatusSnapshot={sourceVerified?:boolean;checkedAt?:string;botReady?:boolean;minecraft?:{connected?:boolean;lastSeen?:string;online?:number;max?:number};game?:GameStatus};
const UNKNOWN='UNKNOWN';
const parseTime=(value:unknown):number|null=>{
 if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value))return null;
 const n=Date.parse(value);return Number.isFinite(n)?n:null;
};
const safeCount=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=1_000_000;
const timeLabel=(n:number)=>new Intl.DateTimeFormat('en-ZA',{timeZone:'Africa/Johannesburg',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(n).toUpperCase()+' SAST';

/** Based on Sol's pure Brass renderer. Only verified in-process observations can claim readiness/heartbeat. */
export function normalizeStatus(input:StatusSnapshot,nowMs=Date.now()){
 const checked=parseTime(input?.checkedAt);
 const verified=input?.sourceVerified===true&&checked!==null&&Number.isFinite(nowMs)&&checked<=nowMs&&nowMs-checked<=60_000;
 const minecraft=input?.minecraft??{},seen=parseTime(minecraft.lastSeen);
 const knownSeen=verified&&seen!==null&&seen<=checked!;
 const heartbeat=knownSeen&&checked!-seen!<15_000&&nowMs-seen!<60_000;
 const bot=verified&&input.botReady===true?'READY':verified&&input.botReady===false?'NOT READY':UNKNOWN;
 // The bridge never proves game-server reachability; stale/missing heartbeat is unknown.
 const bridge=heartbeat&&minecraft.connected===true?'CONNECTED':heartbeat&&minecraft.connected===false?'DISCONNECTED':UNKNOWN;
 const players=bridge==='CONNECTED'&&safeCount(minecraft.online)&&safeCount(minecraft.max)&&minecraft.max>0&&minecraft.online<=minecraft.max?`${minecraft.online} / ${minecraft.max}`:'-';
 const checkedLabel=verified?timeLabel(checked!):checked!==null&&checked<=nowMs&&input.sourceVerified===true?timeLabel(checked)+' (STALE)':'NO VERIFIED CHECK';
 const game=verified?freshGameStatus(input.game,nowMs):{responded:false} as const;
 return Object.freeze({bot,bridge,players,game,checkedLabel,seenLabel:knownSeen?timeLabel(seen!):'NO VERIFIED HEARTBEAT',verified});
}
function escapeXml(value:unknown){return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]!));}
export function statusPresentation(input:StatusSnapshot,nowMs=Date.now()){
 const state=normalizeStatus(input,nowMs);
 const game=state.game.responded?`ONLINE (Java status response), ${state.game.online} / ${state.game.max} players, ${state.game.version}, observed ${timeLabel(state.game.checkedAt)}`:'UNKNOWN (no fresh direct status response)';
 const alt=`We Create SMP status. OmniBot: ${state.bot}. Minecraft bridge: ${state.bridge}. Players: ${state.players}. Last heartbeat: ${state.seenLabel}. Last check: ${state.checkedLabel}. Direct game status: ${game}. Bridge health does not prove Minecraft server uptime. Status response does not verify playability.`;
 const text=`Last observed OmniBot: ${state.bot}.\nLast observed Minecraft bridge: ${state.bridge}.\nPlayers at observation: ${state.players} (bridge).\nLast heartbeat: ${state.seenLabel}.\nLast check: ${state.checkedLabel}.\nDirect game status: ${game}.\nBridge health does not prove Minecraft server uptime. Status response does not verify playability.`;
 return {alt,text,state};
}
export function renderStatusCard(input:StatusSnapshot,{backgroundDataUri,nowMs=Date.now()}:{backgroundDataUri:string;nowMs?:number}){
 if(!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(backgroundDataUri))throw Error('Trusted local PNG data URI required');
 const presentation=statusPresentation(input,nowMs),state=presentation.state;
 const rows=[['OMNIBOT',state.bot],['MINECRAFT BRIDGE',state.bridge],['PLAYERS',state.players],['LAST HEARTBEAT',state.seenLabel],['LAST CHECK',state.checkedLabel],['DIRECT GAME',state.game.responded?'ONLINE (STATUS RESPONSE)':'UNKNOWN']];
 const fills:Record<string,string>={READY:'#45d6bf',CONNECTED:'#45d6bf','NOT READY':'#e28941',DISCONNECTED:'#e28941',UNKNOWN:'#cbbda9'};
 const content=rows.map(([label,value],i)=>{const y=365+i*66;return `<rect x="68" y="${y}" width="1100" height="58" fill="#101111" fill-opacity=".83" stroke="#6c5338" stroke-width="2"/><rect x="68" y="${y}" width="7" height="58" fill="${fills[value]??'#e28941'}"/><text x="94" y="${y+39}" font-size="26" fill="#cbbda9">${escapeXml(label)}</text><text x="1140" y="${y+39}" font-size="26" fill="${fills[value]??'#f2e8d5'}" text-anchor="end">${escapeXml(value)}</text>`;}).join('');
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900"><image href="${backgroundDataUri}" width="1600" height="900"/><g font-family="DejaVu Sans Mono,monospace"><text x="70" y="300" font-family="DejaVu Sans,sans-serif" font-size="112" font-weight="bold" fill="#171512" transform="translate(9 9)">STATUS</text><text x="70" y="300" font-family="DejaVu Sans,sans-serif" font-size="112" font-weight="bold" fill="#f0b66d" stroke="#1c1816" stroke-width="2">STATUS</text><text x="77" y="349" font-size="27" fill="#e28941">TRUSTED SERVICE OBSERVATIONS</text>${content}<text x="77" y="785" font-size="21" fill="#f2e8d5">Bridge health does not prove Minecraft server uptime.</text></g></svg>`;
 return {svg,...presentation};
}
export function statusTemplateHash(baseHash:string,background:Buffer){
 if(!/^[a-f0-9]{64}$/.test(baseHash)||background.length<24||background.length>8*1024*1024||background.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||background.readUInt32BE(16)!==1600||background.readUInt32BE(20)!==900)throw Error('Status requires a pinned 1600×900 PNG background and approved base card');
 // Pin the renderer implementation as well as the version and exact background.
 // Hashing runtime function source is stable between preview and publish from the same compiled build.
 const renderer=[normalizeStatus,statusPresentation,renderStatusCard,renderStatusPng,rasterizeInWorker,runtimeSnapshot,freshGameStatus,parseTime,safeCount,timeLabel,escapeXml].map(fn=>fn.toString().replace(/\r\n/g,'\n')).join('\n');
 const workerSource=readFileSync(new URL(import.meta.url.endsWith('.ts')?'./status-render-worker.ts':'./status-render-worker.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 return createHash('sha256').update(JSON.stringify({version:STATUS_TEMPLATE_VERSION,baseHash,background:createHash('sha256').update(background).digest('hex'),renderer,workerSource})).digest('hex');
}
// A native allocation abort or leak must not kill or accumulate in the long-running
// bot. A bounded subprocess owns Resvg and exits after every PNG.
export function rasterWorkerEnv(env:NodeJS.ProcessEnv=process.env,platform=process.platform):NodeJS.ProcessEnv{
 const clean:NodeJS.ProcessEnv={LANG:'C.UTF-8'};
 const keys=platform==='win32'?['SystemRoot','WINDIR','TEMP','TMP','PATH']:['TMPDIR'];
 for(const key of keys)if(env[key]!==undefined)clean[key]=env[key];
 return clean;
}
export async function rasterizeInWorker(svg:string):Promise<Buffer>{
 if(Buffer.byteLength(svg)>12*1024*1024)throw Error('Status SVG too large');
 const source=import.meta.url.endsWith('.ts');
 const worker=fileURLToPath(new URL(source?'./status-render-worker.ts':'./status-render-worker.js',import.meta.url));
 return await new Promise<Buffer>((resolve,reject)=>{
  const child=spawn(process.execPath,['--max-old-space-size=128',...(source?['--import','tsx']:[]),worker],{stdio:['pipe','pipe','ignore'],windowsHide:true,env:rasterWorkerEnv()});
  const chunks:Buffer[]=[];let bytes=0,error:Error|undefined;
  const fail=(message:string)=>{error??=Error(message);child.kill();};
  const timer=setTimeout(()=>fail('Status renderer timed out'),20_000);
  child.stdout.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>8*1024*1024)fail('Status renderer output too large');else if(!error)chunks.push(chunk);});
  child.stdin.on('error',()=>fail('Status renderer input failed'));
  child.on('error',()=>fail('Status renderer failed to start'));
  child.once('close',(code)=>{clearTimeout(timer);if(error||code!==0||bytes<24)return reject(error??Error('Status renderer failed'));resolve(Buffer.concat(chunks,bytes));});
  child.stdin.end(svg);
 });
}
export async function renderStatusPng(snapshot:StatusSnapshot,background:Buffer,nowMs=Date.now(),rasterize=rasterizeInWorker){
 const result=renderStatusCard(snapshot,{backgroundDataUri:'data:image/png;base64,'+background.toString('base64'),nowMs});
 const data=await rasterize(result.svg);
 const filename='status-observed-'+createHash('sha256').update(data).digest('hex').slice(0,24)+'.png';
 return {image:{filename,data,alt:result.alt},status:result.text,state:result.state};
}
export function runtimeSnapshot(botReady:boolean,minecraft:{connected?:boolean;lastSync?:number;status?:{online:number;max:number}|null},nowMs=Date.now(),game?:GameStatus):StatusSnapshot{
 const seen=minecraft.lastSync;
 const lastSeen=typeof seen==='number'&&Number.isFinite(seen)&&seen>0&&seen<=nowMs?new Date(seen).toISOString():undefined;
 return {sourceVerified:true,checkedAt:new Date(nowMs).toISOString(),botReady,game,minecraft:{connected:minecraft.connected===true,lastSeen,online:minecraft.status?.online,max:minecraft.status?.max}};
}
