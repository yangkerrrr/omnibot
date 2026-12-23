import { createHash } from 'node:crypto';
import type { CardPayload,CardImage } from './community-cards.js';

type Context={channelId:string;messageId:string};
type Attachment={id:string;filename:string;size?:number;url:string;description?:string|null;proxy_url?:string};
type ActualCard={id:string;channel_id:string;components:any[];attachments:Attachment[]};
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex');
const snowflake=(value:unknown):value is string=>typeof value==='string'&&/^\d{17,20}$/.test(value);
function cdn(value:unknown):URL|null{
 if(typeof value!=='string')return null;
 try{const u=new URL(value);return u.protocol==='https:'&&['cdn.discordapp.com','media.discordapp.net'].includes(u.hostname)&&!u.username&&!u.password&&!u.port&&!u.hash?u:null;}catch{return null;}
}
function attachmentUrl(value:unknown,context:Context,id:string,filename:string,original=false):URL|null{
 const url=cdn(value);
 if(!url||original&&url.hostname!=='cdn.discordapp.com'||!snowflake(id)||url.pathname!==`/attachments/${context.channelId}/${id}/${filename}`)return null;
 return url;
}
function sameMedia(media:any,attachment:Attachment,context:Context){
 if(!media||typeof media!=='object'||media.attachment_id!==undefined&&media.attachment_id!==attachment.id)return false;
 if(media.proxy_url!==undefined&&media.proxy_url!==null&&!attachmentUrl(media.proxy_url,context,attachment.id,attachment.filename))return false;
 if(media.url==='attachment://'+attachment.filename)return true;
 return !!attachmentUrl(media.url,context,attachment.id,attachment.filename);
}
async function fetchAttachment(url:string,expectedBytes:number):Promise<Buffer>{
 const parsed=cdn(url);if(!parsed||parsed.hostname!=='cdn.discordapp.com')throw Error('Unexpected card CDN attachment');
 const r=await fetch(parsed,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{'User-Agent':'Mozilla/5.0','Referer':'https://discord.com/','Accept':'image/png'}});
 if(!r.ok||!r.body)throw Error('Card attachment unavailable');
 const chunks:Buffer[]=[];let total=0;
 for await(const chunk of r.body){total+=chunk.length;if(total>expectedBytes||total>8*1024*1024)throw Error('Card attachment exceeds expected size');chunks.push(Buffer.from(chunk));}
 return Buffer.concat(chunks,total);
}
function canonicalGallery(components:any[]):any|null{
 // Only the single gallery at the exact location produced by cardPayload is
 // accepted as attachment evidence. Recursive searches can select other media.
 if(components.length!==1||components[0]?.type!==17||!Array.isArray(components[0].components))return null;
 const children=components[0].components,first=children[0];
 if(first?.type!==12||!Array.isArray(first.items)||first.items.length!==1||children.filter((c:any)=>c?.type===12).length!==1)return null;
 return first.items[0]??null;
}
function uploadedImage(actual:ActualCard,payload:CardPayload,image:CardImage,context:Context):Attachment|null{
 const expected=canonicalGallery(payload.components),item=canonicalGallery(actual.components);
 if(!expected||expected.media?.url!=='attachment://'+image.filename||expected.description!==image.alt||!item||item.description!==image.alt||!!item.spoiler!==!!expected.spoiler)return null;
 if(!/^[A-Za-z0-9_-]{1,70}\.png$/.test(image.filename)||image.data.length<24||image.data.length>8*1024*1024||image.data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')return null;
 if(actual.attachments.length===1){
  const a=actual.attachments[0];
  if(!a||a.filename!==image.filename||a.size!==image.data.length||a.description!==image.alt||!attachmentUrl(a.url,context,a.id,image.filename,true))return null;
  if(a.proxy_url!==undefined&&a.proxy_url!==null&&!attachmentUrl(a.proxy_url,context,a.id,image.filename))return null;
  return sameMedia(item.media,a,context)?a:null;
 }
 if(actual.attachments.length!==0)return null;
 // Discord Components V2 returns uploaded gallery media in-place rather than
 // duplicating it in the top-level attachments array. Require its actual
 // attachment_id and matching original CDN path, not just a filename or URL.
 const media=item.media,id=media?.attachment_id;
 if(!snowflake(id)||media.content_type!=='image/png'||media.width!==image.data.readUInt32BE(16)||media.height!==image.data.readUInt32BE(20)||media.size!==undefined&&media.size!==image.data.length)return null;
 if(!attachmentUrl(media.url,context,id,image.filename,true))return null;
 if(media.proxy_url!==undefined&&media.proxy_url!==null&&!attachmentUrl(media.proxy_url,context,id,image.filename))return null;
 return {id,filename:image.filename,size:media.size,url:media.url,proxy_url:media.proxy_url,description:item.description};
}
/** Compare all rendered component fields, excluding Discord-generated component IDs/CDN metadata. */
function equalComponent(a:any,b:any,attachment:Attachment|undefined,context:Context):boolean{
 if(!a||!b||a.type!==b.type)return false;
 const children=()=>Array.isArray(a.components)&&Array.isArray(b.components)&&a.components.length===b.components.length&&a.components.every((c:any,i:number)=>equalComponent(c,b.components[i],attachment,context));
 switch(b.type){
  case 17:return (a.accent_color??null)===(b.accent_color??null)&&!!a.spoiler===!!b.spoiler&&children();
  case 10:return a.content===b.content;
  case 14:return (a.divider??true)===(b.divider??true)&&(a.spacing??1)===(b.spacing??1);
  case 1:return children();
  case 2:return a.style===b.style&&a.label===b.label&&a.url===b.url&&!!a.disabled===!!b.disabled&&a.emoji==null&&a.custom_id==null;
  case 12:return !!attachment&&Array.isArray(a.items)&&Array.isArray(b.items)&&a.items.length===b.items.length&&a.items.every((item:any,i:number)=>item.description===b.items[i].description&&!!item.spoiler===!!b.items[i].spoiler&&sameMedia(item.media,attachment!,context));
  default:return false;
 }
}
export async function liveCardMatches(actual:ActualCard,payload:CardPayload,image:CardImage|undefined,context:Context,download=fetchAttachment){
 // Context comes from the already ownership/marker/ACL-validated transport GET;
 // independently require the returned message/channel and pin CDN paths to it.
 if(!snowflake(context?.channelId)||!snowflake(context?.messageId)||actual?.id!==context.messageId||actual.channel_id!==context.channelId)return false;
 if(!Array.isArray(actual.components)||actual.components.length!==payload.components.length||!Array.isArray(actual.attachments))return false;
 const attachment=image?uploadedImage(actual,payload,image,context):undefined;
 if(image&&!attachment||!image&&actual.attachments.length!==0)return false;
 if(!actual.components.every((c,i)=>equalComponent(c,payload.components[i],attachment??undefined,context)))return false;
 // A matching filename, attachment ID, or saved hash is not proof of matching artwork.
 if(image&&attachment){const bytes=await download(attachment.url,image.data.length);if(bytes.length!==image.data.length||sha(bytes)!==sha(image.data))return false;}
 return true;
}
