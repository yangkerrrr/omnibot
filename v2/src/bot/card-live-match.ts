import { createHash } from 'node:crypto';
import type { CardPayload,CardImage } from './community-cards.js';

type Attachment={filename:string;size:number;url:string;description?:string|null;proxy_url?:string};
type ActualCard={components:any[];attachments:Attachment[]};
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
function cdn(value:unknown):URL|null{
 if(typeof value!=='string')return null;
 try{const u=new URL(value);return u.protocol==='https:'&&['cdn.discordapp.com','media.discordapp.net'].includes(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname.startsWith('/attachments/')?u:null;}catch{return null;}
}
function sameMedia(actual:unknown,attachment:Attachment){
 if(actual==='attachment://'+attachment.filename)return true;
 const a=cdn(actual),b=cdn(attachment.url),p=cdn(attachment.proxy_url);
 return !!a&&!!b&&((a.pathname===b.pathname)||(!!p&&a.pathname===p.pathname));
}
async function fetchAttachment(url:string,expectedBytes:number):Promise<Buffer>{
 const parsed=cdn(url);if(!parsed)throw Error('Unexpected card CDN attachment');
 const r=await fetch(parsed,{redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok||!r.body)throw Error('Card attachment unavailable');
 const chunks:Buffer[]=[];let total=0;
 for await(const chunk of r.body){total+=chunk.length;if(total>expectedBytes||total>8*1024*1024)throw Error('Card attachment exceeds expected size');chunks.push(Buffer.from(chunk));}
 return Buffer.concat(chunks,total);
}
/** Compare all rendered component fields, excluding Discord-generated component IDs/CDN metadata. */
function equalComponent(a:any,b:any,attachment:Attachment|undefined):boolean{
 if(!a||!b||a.type!==b.type)return false;
 const children=()=>Array.isArray(a.components)&&Array.isArray(b.components)&&a.components.length===b.components.length&&a.components.every((c:any,i:number)=>equalComponent(c,b.components[i],attachment));
 switch(b.type){
  case 17:return (a.accent_color??null)===(b.accent_color??null)&&!!a.spoiler===!!b.spoiler&&children();
  case 10:return a.content===b.content;
  case 14:return (a.divider??true)===(b.divider??true)&&(a.spacing??1)===(b.spacing??1);
  case 1:return children();
  case 2:return a.style===b.style&&a.label===b.label&&a.url===b.url&&!!a.disabled===!!b.disabled&&a.emoji==null&&a.custom_id==null;
  case 12:return !!attachment&&Array.isArray(a.items)&&Array.isArray(b.items)&&a.items.length===b.items.length&&a.items.every((item:any,i:number)=>item.description===b.items[i].description&&!!item.spoiler===!!b.items[i].spoiler&&sameMedia(item.media?.url,attachment!));
  default:return false;
 }
}
export async function liveCardMatches(actual:ActualCard,payload:CardPayload,image:CardImage|undefined,download=fetchAttachment){
 if(!Array.isArray(actual.components)||actual.components.length!==payload.components.length||!Array.isArray(actual.attachments)||actual.attachments.length!==(image?1:0))return false;
 const attachment=actual.attachments[0];
 if(image&&(!attachment||attachment.filename!==image.filename||attachment.size!==image.data.length||attachment.description!==image.alt||!cdn(attachment.url)))return false;
 if(!actual.components.every((c,i)=>equalComponent(c,payload.components[i],attachment)))return false;
 // A matching filename or saved hash is not proof of matching artwork.
 if(image){const bytes=await download(attachment.url,image.data.length);if(bytes.length!==image.data.length||sha(bytes)!==sha(image.data))return false;}
 return true;
}
