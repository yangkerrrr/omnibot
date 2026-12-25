import type { ResvgRenderOptions } from '@resvg/resvg-js';
export const DEFAULT_ROADMAP_FONT_DIR: string;
export const ROADMAP_FONT_NAMES: readonly string[];
export function loadRoadmapFonts(directory?: string): Promise<{fontFiles: string[]; digest: string}>;
export function roadmapFontOptions(fontFiles: string[]): NonNullable<ResvgRenderOptions['font']>;
export function verifyRoadmapTextRendering(font: NonNullable<ResvgRenderOptions['font']>): Promise<void>;
export function roadmapRendererRevision(scriptPath?: string): Promise<string>;
