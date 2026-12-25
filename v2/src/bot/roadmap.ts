import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, open, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

export const STATUSES = ['done', 'busy', 'next', 'planned'] as const;
export type RoadmapStatus = typeof STATUSES[number];
export type RoadmapItem = { id: string; title: string; detail: string; project: string; status: RoadmapStatus; link?: string; page?: string; projectLabel?: string };
export type Roadmap = { title: string; updated_at: string; items: RoadmapItem[] };
export type RoadmapState = { channelId: string; messageId: string | null; hash: string | null; pending: boolean };
export type PublishResult = 'created' | 'updated' | 'unchanged';
export const ROADMAP_MARKER = '-# OmniBot • WCSMP live roadmap';
const execFileAsync = promisify(execFile);
const MAX_PNG = 8 * 1024 * 1024;
export type RoadmapImage = { filename: string; png: Buffer; alt?: string };
export type RoadmapTransport = {
  channelId: string;
  find(): Promise<string | null>;
  verify(messageId: string): Promise<void>;
  send(content: string, images: RoadmapImage[]): Promise<string>;
  edit(messageId: string, content: string, images: RoadmapImage[]): Promise<void>;
};
export type RoadmapOptions = {
  dataPath: string; statePath: string; render: (roadmap: Roadmap) => Promise<RoadmapImage[]>;
  rendererRevision?: () => Promise<string>;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a JSON object.');
  return value as Record<string, unknown>;
}
function str(value: unknown, name: string, limit: number, empty = false): string {
  if (typeof value !== 'string' || value.length > limit || (!empty && !value.trim())) throw new Error(`Invalid ${name} (max ${limit} characters).`);
  return value.trim();
}
function url(value: unknown): string | undefined {
  if (value === undefined || value === '') return;
  const raw = str(value, 'link', 300);
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Roadmap links must use HTTPS without credentials.');
  return raw;
}
export function validateRoadmap(value: unknown): Roadmap {
  const root = object(value);
  const title = str(root.title, 'title', 100);
  const updated_at = str(root.updated_at, 'updated_at', 40);
  if (!Number.isFinite(Date.parse(updated_at))) throw new Error('Invalid updated_at.');
  if (!Array.isArray(root.items) || root.items.length > 120) throw new Error('Roadmap must contain at most 120 items.');
  const seen = new Set<string>();
  const items = root.items.map((raw): RoadmapItem => {
    const item = object(raw);
    const id = str(item.id, 'id', 50);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id)) throw new Error('Roadmap IDs must be unique lowercase slugs.');
    seen.add(id);
    if (!STATUSES.includes(item.status as RoadmapStatus)) throw new Error('Invalid roadmap status.');
    const link = url(item.link);
    const page = item.page === undefined ? undefined : str(item.page,'page',70);
    const projectLabel = item.projectLabel === undefined ? undefined : str(item.projectLabel,'project label',60);
    return { id, title: str(item.title,'item title',80), detail: str(item.detail,'detail',240), project: str(item.project,'project',40), status:item.status as RoadmapStatus, ...(link ? { link } : {}), ...(page ? { page } : {}), ...(projectLabel ? { projectLabel } : {}) };
  });
  return { title, updated_at, items };
}
async function readJson(path: string): Promise<unknown> { return JSON.parse(await readFile(path, 'utf8')); }
async function writeJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}
/** Shared cross-process writer lock for the bot's staff edits and the
 * reviewed host-side snapshot importer. Readers see whole atomic snapshots.
 * A crash leaves the lock for an operator to reconcile; never steal it. */
export async function withRoadmapDataWriteLock<T>(dataPath: string, operation: () => Promise<T>): Promise<T> {
  const lockPath = resolve(dataPath) + '.write.lock';
  let handle;
  try { handle = await open(lockPath, 'wx', 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('Roadmap writer lock exists; wait or reconcile the interrupted writer.');
    throw error;
  }
  let identity;
  try {
    identity = await handle.stat();
    await handle.writeFile(String(process.pid) + '\n');
    return await operation();
  } finally {
    await handle.close();
    const current = await lstat(lockPath).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    // Do not unlink someone else's replacement if an operator interfered.
    if (identity && current?.dev === identity.dev && current.ino === identity.ino) await unlink(lockPath);
  }
}
async function readState(path: string): Promise<RoadmapState | null> {
  let data: unknown;
  try { data = await readJson(path); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error('Roadmap state unreadable; refusing to post a replacement.');
  }
  const state = object(data);
  if (typeof state.channelId !== 'string' || !/^\d{17,20}$/.test(state.channelId) ||
    !(state.messageId === null || typeof state.messageId === 'string' && /^\d{17,20}$/.test(state.messageId)) ||
    !(state.hash === null || typeof state.hash === 'string' && /^[a-f0-9]{64}$/.test(state.hash)) ||
    typeof state.pending !== 'boolean' || state.messageId === null && !state.pending) {
    throw new Error('Roadmap state invalid; refusing to post a replacement.');
  }
  return state as RoadmapState;
}
function content(roadmap: Roadmap) {
  const counts = STATUSES.map(status => `${status[0].toUpperCase()+status.slice(1)}: ${roadmap.items.filter(item=>item.status===status).length}`).join(' · ');
  return `## ${roadmap.title} • Development roadmap\n${counts}\n${ROADMAP_MARKER}`;
}
function checkImages(images: RoadmapImage[]) {
  if (!Array.isArray(images) || images.length<1 || images.length>10) throw new Error('Roadmap must render between one and ten PNG pages.');
  const seen = new Set<string>(); let bytes=0;
  for (const image of images) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,90}\.png$/.test(image.filename) || seen.has(image.filename)) throw new Error('Invalid or duplicate roadmap image filename.');
    seen.add(image.filename);
    const png=image.png; bytes+=png.length;
    if (png.length < 24 || png.length > MAX_PNG || png.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('Roadmap renderer did not produce a valid-size PNG.');
    if (image.alt !== undefined && (typeof image.alt !== 'string'||image.alt.length>1024)) throw new Error('Roadmap image description exceeds allowed size.');
  }
  if(bytes>20*1024*1024) throw new Error('Roadmap attachment total too large.');
}
/** Call a trusted local renderer with snapshot JSON + destination PNG; never a shell. */
export function scriptRenderer(scriptPath: string) {
  return async (roadmap: Roadmap): Promise<RoadmapImage[]> => {
    const directory = await mkdtemp(join(tmpdir(), 'omnibot-roadmap-'));
    try {
      const input = join(directory, 'roadmap.json'), output = join(directory, 'manifest.json');
      await writeFile(input, JSON.stringify(roadmap), 'utf8');
      await execFileAsync(process.execPath, [resolve(scriptPath), input, output], { timeout: 30_000, maxBuffer: 256 * 1024, windowsHide: true });
      const manifest=object(await readJson(output));
      if (!Array.isArray(manifest.pages)||manifest.pages.length<1||manifest.pages.length>10) throw new Error('Invalid roadmap page manifest.');
      const result: RoadmapImage[]=[];
      for (const raw of manifest.pages) { const entry=object(raw); const filename=str(entry.filename,'image filename',95); if(!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,90}\.png$/.test(filename))throw new Error('Invalid image filename.'); const alt=entry.alt===undefined?undefined:str(entry.alt,'alt',1024,true); result.push({filename,png:await readFile(join(directory,filename)),alt}); }
      checkImages(result);
      return result;
    } finally { await rm(directory, { recursive: true, force: true }); }
  };
}
export class RoadmapPublisher {
  private queue: Promise<void> = Promise.resolve();
  constructor(readonly options: RoadmapOptions) {}
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.then(() => {}, () => {});
    return next;
  }
  async read(): Promise<Roadmap> { return validateRoadmap(await readJson(this.options.dataPath)); }
  /** Staff edit; does not publish until explicit call/poll, and preserves item order. */
  upsert(item: RoadmapItem): Promise<void> {
    return this.serial(() => withRoadmapDataWriteLock(this.options.dataPath, async () => {
      const data = await this.read();
      const index = data.items.findIndex(existing => existing.id === item.id);
      const existing = index>=0 ? data.items[index] : data.items.find(row=>row.project===item.project);
      const validated = validateRoadmap({ ...data, items: [{...item,page:item.page??existing?.page,projectLabel:item.projectLabel??existing?.projectLabel}] }).items[0];
      if (index >= 0 && JSON.stringify(data.items[index]) === JSON.stringify(validated)) return;
      if (index >= 0) data.items[index] = validated;
      else data.items.push(validated);
      data.updated_at = new Date(Math.max(Date.now(), Date.parse(data.updated_at) + 1)).toISOString();
      await writeJson(this.options.dataPath, validateRoadmap(data));
    }));
  }
  remove(id: string): Promise<boolean> {
    return this.serial(() => withRoadmapDataWriteLock(this.options.dataPath, async () => {
      const data = await this.read();
      const items = data.items.filter(item => item.id !== id);
      if (items.length === data.items.length) return false;
      await writeJson(this.options.dataPath, { ...data, items, updated_at: new Date(Math.max(Date.now(), Date.parse(data.updated_at) + 1)).toISOString() });
      return true;
    }));
  }
  publish(transport: RoadmapTransport): Promise<PublishResult> {
    return this.serial(async () => {
      if (!/^\d{17,20}$/.test(transport.channelId)) throw new Error('Configured roadmap channel is invalid.');
      const data = await this.read();
      const revision = await this.options.rendererRevision?.() || '';
      const hash = createHash('sha256').update(JSON.stringify(data)).update(revision).digest('hex');
      let state = await readState(this.options.statePath);
      if (state && state.channelId !== transport.channelId) throw new Error('Roadmap state belongs to a different channel; explicit migration required.');
      if (state?.messageId && state.hash === hash && !state.pending) {
        await transport.verify(state.messageId);
        return 'unchanged';
      }
      // A lost state write or ambiguous send may have left the bot's message in Discord.
      if (!state || state.pending && !state.messageId) {
        const recovered = await transport.find();
        if (recovered) {
          state = { channelId: transport.channelId, messageId: recovered, hash: null, pending: false };
          await writeJson(this.options.statePath, state);
        } else if (state?.pending) {
          throw new Error('Previous post outcome is uncertain; refusing to create a second roadmap message.');
        }
      }
      const images = await this.options.render(data);
      checkImages(images);
      if (state?.messageId) {
        await transport.verify(state.messageId);
        await transport.edit(state.messageId, content(data), images);
        await writeJson(this.options.statePath, { ...state, hash, pending:false });
        return 'updated';
      }
      // Write intent before network call. A crash/timeout cannot trigger blind resend.
      const pending = { channelId: transport.channelId, messageId: null, hash:null, pending:true };
      await writeJson(this.options.statePath, pending);
      const id = await transport.send(content(data), images);
      if (!/^\d{17,20}$/.test(id)) throw new Error('Roadmap post returned an invalid message ID; status uncertain.');
      await writeJson(this.options.statePath, { channelId:transport.channelId,messageId:id,hash,pending:false });
      return 'created';
    });
  }
}
