import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { MessageFlags, Routes, type Client, type TextChannel, type Webhook } from 'discord.js';

const hookName = 'OmniBot Minecraft';
const api = process.env.YINGID_SKIN_ORIGIN?.trim();
const recent = new Map<string, { until:number; url?:string }>();
const icons = new Map<string,string>();
let loaded = false;
let hook: Webhook | undefined;

// Render the head and its transparent second layer from the vanilla skin UV layout.
export function renderHead(raw: Buffer) {
  if (raw.length < 33 || raw.readUInt32BE(16) !== 64 || ![32,64].includes(raw.readUInt32BE(20))) {
    throw Error('Invalid Minecraft skin dimensions');
  }
  const skin = PNG.sync.read(raw);
  const image = new PNG({width:128,height:128});
  image.data.fill(0);
  const legacy = skin.height === 32 && !skin.data.some((v,i) =>
    i%4 === 3 && i<64*16*4 && i%(64*4)>=32*4 && v<128);
  // Each face maps an 8 by 8 texture onto a parallelogram.
  function face(u:number,v:number,x:number,y:number,ax:number,ay:number,bx:number,by:number,light:number) {
    const det = ax*by-ay*bx;
    for (let py=0;py<128;py++) for (let px=0;px<128;px++) {
      const dx=px+.5-x, dy=py+.5-y;
      const s=(dx*by-dy*bx)/det, t=(dy*ax-dx*ay)/det;
      if (s<0 || s>=1 || t<0 || t>=1) continue;
      const pos=4*((v+Math.floor(8*t))*64+u+Math.floor(8*s));
      const alpha=legacy?0:skin.data[pos+131]/255;
      const dest=4*(py*128+px);
      for(let c=0;c<3;c++) image.data[dest+c]=Math.round(light*(skin.data[pos+c]*(1-alpha)+skin.data[pos+128+c]*alpha));
      image.data[dest+3]=255;
    }
  }
  face(8,0,55,6,65,24,-47,23,1);
  // The visible right side runs from the front edge to the back.
  face(16,8,73,53,47,-23,0,68,.76);
  face(8,8,8,29,65,24,0,68,.98);
  return PNG.sync.write(image);
}

async function download(url: URL, limit: number) {
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3500)});
  if (!response.ok || !response.body) throw Error('Skin unavailable');
  const parts:Buffer[]=[];
  let size=0;
  for await (const chunk of response.body) {
    size+=chunk.length;
    if(size>limit) throw Error('Skin too large');
    parts.push(Buffer.from(chunk));
  }
  return Buffer.concat(parts);
}

export async function playerHead(client: Client, name: string) {
  if (!api || !client.user || !/^\w{1,16}$/.test(name)) return;
  const cached=recent.get(name);
  if(cached && cached.until>Date.now()) return cached.url;
  if(recent.size>=512) recent.delete(recent.keys().next().value!);
  recent.set(name,{until:Date.now()+30_000});
  const profile=new URL('/api/v1/cosmetics/players/by-name/'+name,api);
  const data=JSON.parse((await download(profile,65536)).toString());
  if(!data.skin?.url || data.username?.toLowerCase()!==name.toLowerCase()) return;
  const skin=new URL(data.skin.url,profile);
  if(skin.origin!==profile.origin || !skin.pathname.startsWith('/files/cosmetics/skins/')) return;
  const hash='mc_'+createHash('sha256').update(skin.href).digest('hex').slice(0,24);
  const route=Routes.applicationEmojis(client.user.id);
  if(!loaded){
    const existing=await client.rest.get(route) as {items:{name:string;id:string}[]};
    for(const item of existing.items) if(item.name?.startsWith('mc_')) icons.set(item.name,item.id);
    loaded=true;
  }
  let id=icons.get(hash);
  if(!id){
    const head=renderHead(await download(skin,262144));
    const icon=await client.rest.post(route,{body:{name:hash,image:'data:image/png;base64,'+head.toString('base64')}}) as {id:string};
    icons.set(hash,id=icon.id);
  }
  const url='https://cdn.discordapp.com/emojis/'+id+'.png?size=128&quality=lossless';
  recent.set(name,{url,until:Date.now()+300_000});
  return url;
}

export async function chatWebhook(channel:TextChannel) {
  if(hook?.channelId===channel.id) return hook;
  const hooks=await channel.fetchWebhooks();
  hook=hooks.find(w=>w.name===hookName && w.owner?.id===channel.client.user.id && !!w.token)
    ?? await channel.createWebhook({name:hookName,reason:'WE Create SMP player chat relay'});
  return hook;
}

export async function postChat(channel:TextChannel, name:string, content:string) {
  const avatarURL=await playerHead(channel.client,name).catch(()=>undefined);
  const payload={content,allowedMentions:{parse:[]},flags:MessageFlags.SuppressEmbeds as const};
  try {
    const webhook=await chatWebhook(channel);
    await webhook.send({...payload,username:name,avatarURL});
  } catch(error:any) {
    hook=undefined;
    // Discord rejected this webhook. Avoid resending on ambiguous transport failures.
    if (![400,401,403,404].includes(error.status)) throw error;
    await channel.send({...payload,content:'**'+name+'**  '+content});
  }
}
