import {cleanWelcomeName,type WelcomeRenderer} from './welcome-events.js';
import {rasterizeInWorker} from './status-card-renderer.js';

/** Original approved-photo composition developed by visual designer. All PNGs are supplied by the local pinned pool. */
export const WELCOME_TEMPLATE_VERSION='wcsmp-photo-welcome-v2';
type Input=Parameters<WelcomeRenderer>[0];
type Assets=Parameters<WelcomeRenderer>[1];
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
function pinnedPng(value:Buffer,label:string){
 if(!Buffer.isBuffer(value)||value.length<24||value.length>8_000_000||value.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error(label+' must be a bounded local PNG');
 const w=value.readUInt32BE(16),h=value.readUInt32BE(20);if(w<32||h<32||w>4096||h>4096)throw Error(label+' dimensions invalid');
 return value;
}
export function buildWelcomeSvg(input:Input,{backgroundPng,wordmarkPng}:Assets){
 const displayName=cleanWelcomeName(input.displayName),name=escape(displayName);
 pinnedPng(backgroundPng,'background');pinnedPng(wordmarkPng,'wordmark');pinnedPng(input.skinPng,'decorative character');
 if(input.memberCount!==undefined&&(!Number.isSafeInteger(input.memberCount)||input.memberCount<1||input.memberCount>100_000_000))throw Error('Only verified positive member count can be shown');
 const len=Array.from(new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(displayName)).length;
 const size=Math.max(54,Math.min(100,Math.floor(750/Math.max(1,len*.62))));
 const uri=(b:Buffer)=>'data:image/png;base64,'+b.toString('base64');
 const count=input.memberCount===undefined?'':`<text x="105" y="635" font-family="DejaVu Sans,sans-serif" font-weight="bold" font-size="31" fill="#e9a737">Members: ${input.memberCount}</text>`;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">`+
 `<defs><linearGradient id="shade"><stop offset="0" stop-color="#090b11" stop-opacity=".82"/><stop offset=".48" stop-color="#090b11" stop-opacity=".60"/><stop offset=".75" stop-color="#090b11" stop-opacity=".13"/><stop offset="1" stop-color="#090b11" stop-opacity=".08"/></linearGradient></defs>`+
 `<image href="${uri(backgroundPng)}" width="1600" height="900" preserveAspectRatio="xMidYMid slice"/><rect width="1600" height="900" fill="#090b11" opacity=".20"/><rect width="1600" height="900" fill="url(#shade)"/>`+
 `<image href="${uri(wordmarkPng)}" x="105" y="72" width="480" height="162" preserveAspectRatio="xMinYMin meet"/>`+
 `<text x="108" y="445" font-family="DejaVu Sans Mono,monospace" font-size="32" letter-spacing="7" font-weight="bold" fill="#e9a737">WELCOME</text>`+
 `<text x="103" y="555" font-family="DejaVu Sans,sans-serif" font-size="${size}" font-weight="bold" fill="#f8f7f4" stroke="#17130f" stroke-width="1.3" paint-order="stroke">${name}</text>${count}`+
 `<image href="${uri(input.skinPng)}" x="980" y="124" width="560" height="720" preserveAspectRatio="xMidYMid meet"/></svg>`;
 const alt='Welcome '+displayName+'. Decorative Minecraft engineer artwork on the right.'+(input.memberCount===undefined?'':' Member count at welcome: '+input.memberCount+'.');
 return{svg,alt,displayName};
}
export async function renderWelcomeEvent(input:Input,assets:Assets,rasterize=rasterizeInWorker){
 const built=buildWelcomeSvg(input,assets),png=pinnedPng(await rasterize(built.svg),'rendered PNG');
 return {png,alt:built.alt,displayName:built.displayName};
}
