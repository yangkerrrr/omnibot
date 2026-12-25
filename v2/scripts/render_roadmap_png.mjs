import fs from 'node:fs/promises';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { renderRoadmapPages } from './render_roadmap.mjs';
import { loadRoadmapFonts, roadmapFontOptions, verifyRoadmapTextRendering } from './roadmap_fonts.mjs';

if (process.argv.length !== 4) throw new Error('Usage: node scripts/render_roadmap_png.mjs source.json output-manifest.json');
const [, , source, destination] = process.argv;
const input = JSON.parse(await fs.readFile(source, 'utf8'));
const pages = renderRoadmapPages(input);
if(!Array.isArray(pages)||pages.length<1||pages.length>10)throw new Error('Roadmap must contain one to ten pages.');
const { fontFiles } = await loadRoadmapFonts();
const font = roadmapFontOptions(fontFiles);
await verifyRoadmapTextRendering(font);
const seen=new Set();
const manifest=[];
for(const page of pages){
  if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,90}\.png$/.test(page.filename)||seen.has(page.filename))throw new Error('Invalid roadmap page file name.');
  seen.add(page.filename);
  if(typeof page.alt!=='string'||page.alt.length>1024)throw new Error('Invalid alt text.');
  const png = new Resvg(page.svg, { font }).render().asPng();
  await fs.writeFile(path.join(path.dirname(destination),page.filename), png);
  manifest.push({filename:page.filename,alt:page.alt});
}
await fs.writeFile(destination,JSON.stringify({pages:manifest},null,2)+'\n');
