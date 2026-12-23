/** Native rasterization is confined to this short-lived child. Never import it in the bot process. */
import { Resvg } from '@resvg/resvg-js';
const MAX_SVG=12*1024*1024,MAX_PNG=8*1024*1024;
const chunks:Buffer[]=[];let total=0;
try {
 for await(const raw of process.stdin){const chunk=Buffer.from(raw);total+=chunk.length;if(total>MAX_SVG)throw Error('Oversized status image request');chunks.push(chunk);}
 const svg=Buffer.concat(chunks,total);
 // The Dockerfile installs these exact font families; don't enumerate all system fonts
 // on the long-running host. Windows dev-only preview falls back to local fonts in
 // this isolated short-lived process, never in the bot.
 const font=process.platform==='linux'?{
  loadSystemFonts:false,
  fontFiles:['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf','/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf'],
  defaultFontFamily:'DejaVu Sans',sansSerifFamily:'DejaVu Sans',monospaceFamily:'DejaVu Sans Mono'
 }:{loadSystemFonts:true,defaultFontFamily:'DejaVu Sans'};
 const image=new Resvg(svg,{font}).render().asPng();
 if(image.length>MAX_PNG)throw Error('Oversized status image result');
 await new Promise<void>((resolve,reject)=>process.stdout.write(image,error=>error?reject(error):resolve()));
}catch {process.exitCode=1;}
