import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The image installs fonts-dejavu-core at this exact in-container location.
// Never ask resvg to discover host/system fonts; discovery can silently render
// all ordinary text as blank, even when a font package happens to be present.
export const DEFAULT_ROADMAP_FONT_DIR = '/usr/share/fonts/truetype/dejavu';
export const ROADMAP_FONT_NAMES = Object.freeze([
  'DejaVuSans.ttf', 'DejaVuSans-Bold.ttf',
  'DejaVuSansMono.ttf', 'DejaVuSansMono-Bold.ttf',
]);
const helperPath = fileURLToPath(import.meta.url);
const builtinRenderer = fileURLToPath(new URL('./render_roadmap_png.mjs', import.meta.url));

export async function loadRoadmapFonts(directory = process.env.ROADMAP_FONT_DIR || DEFAULT_ROADMAP_FONT_DIR) {
  if (!isAbsolute(directory)) throw new Error('ROADMAP_FONT_DIR must be an absolute directory.');
  const fontFiles = [];
  const digest = createHash('sha256');
  for (const name of ROADMAP_FONT_NAMES) {
    const file = join(directory, name);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size < 1024 || info.size > 8 * 1024 * 1024) throw new Error('Invalid font file size.');
      const bytes = await readFile(file);
      // These four named font faces are TrueType files. Reject empty, missing
      // or obviously corrupt inputs instead of falling back to host fonts.
      if (bytes.length !== info.size || bytes.readUInt32BE(0) !== 0x00010000) throw new Error('Invalid TrueType font file.');
      fontFiles.push(file);
      digest.update(name + '\0').update(bytes);
    } catch {
      throw new Error('Required roadmap font unavailable: ' + name + '. Install fonts-dejavu-core or set ROADMAP_FONT_DIR for local development.');
    }
  }
  return { fontFiles, digest: digest.digest('hex') };
}

export function roadmapFontOptions(fontFiles) {
  return {
    loadSystemFonts: false,
    fontFiles,
    defaultFontFamily: 'DejaVu Sans',
    sansSerifFamily: 'DejaVu Sans',
    monospaceFamily: 'DejaVu Sans Mono',
  };
}

// Rendering success alone is not enough: missing glyphs yielded valid PNGs
// with only static panels and logos. Check real alpha from all four font faces
// before any roadmap page is written.
export async function verifyRoadmapTextRendering(font) {
  // The revision helper is imported by the bot even with the roadmap disabled.
  // Load native rendering only in the explicit render process, not bot startup.
  const { Resvg } = await import('@resvg/resvg-js');
  for (const family of ['DejaVu Sans', 'DejaVu Sans Mono']) {
    for (const weight of ['400', '700']) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="40"><text x="3" y="30" font-family="' + family + '" font-weight="' + weight + '" font-size="24">Roadmap 97</text></svg>';
      const { pixels } = new Resvg(svg, { font }).render();
      let ink = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i] >= 32) ink++;
      if (ink < 30) throw new Error('Roadmap font health check failed; refusing textless PNG output.');
    }
  }
}

/** Hash actual inputs, not the host font path or discovery order. Custom
 * renderers retain the existing script-and-adjacent-SVG revision behavior;
 * they must independently own and fingerprint their own extra dependencies. */
export async function roadmapRendererRevision(scriptPath = builtinRenderer) {
  const script = resolve(scriptPath);
  const hash = createHash('sha256').update(await readFile(script));
  const svg = resolve(dirname(script), 'render_roadmap.mjs');
  if (svg !== script) {
    try { hash.update(await readFile(svg)); }
    catch (error) {
      if (error.code !== 'ENOENT' || script === builtinRenderer) throw error;
    }
  }
  if (script === builtinRenderer) {
    const fonts = await loadRoadmapFonts();
    hash.update(await readFile(helperPath)).update(fonts.digest);
  }
  return hash.digest('hex');
}
