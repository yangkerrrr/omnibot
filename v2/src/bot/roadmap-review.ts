import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, rename, rm } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { validateRoadmap, withRoadmapDataWriteLock, type Roadmap, type RoadmapImage } from './roadmap.js';

const MAX_BYTES = 1024 * 1024;
const ROOT_FIELDS = new Set(['title', 'updated_at', 'items']);
const ITEM_FIELDS = new Set(['id', 'title', 'detail', 'project', 'status', 'link', 'page', 'projectLabel']);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const canonical = (data: Roadmap) => Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf8');

function absolute(file: string): string {
  if (!isAbsolute(file)) throw new Error('All roadmap file paths must be absolute.');
  return resolve(file);
}

function objectFields(value: unknown, fields: Set<string>) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !fields.has(key))) {
    throw new Error('Roadmap draft contains an unexpected field or invalid object.');
  }
}

// A reviewed input/output directory must be protected and locally writable only
// by the operator/bot. Do not follow a symlink or edit another hardlinked file.
async function readBounded(file: string) {
  const path = absolute(file);
  const initial = await lstat(path);
  if (!initial.isFile() || initial.isSymbolicLink() || initial.nlink !== 1 || initial.size > MAX_BYTES) {
    throw new Error('Roadmap input must be a bounded, regular, singly linked file.');
  }
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== initial.dev || info.ino !== initial.ino || info.nlink !== 1 || info.size > MAX_BYTES) {
      throw new Error('Roadmap input changed while opening.');
    }
    const buffer = Buffer.alloc(info.size + 1);
    let read = 0;
    while (read < buffer.length) {
      const result = await handle.read(buffer, read, buffer.length - read, read);
      if (!result.bytesRead) break;
      read += result.bytesRead;
    }
    const final = await handle.stat();
    if (read !== info.size || final.size !== info.size || final.mtimeMs !== info.mtimeMs || final.ctimeMs !== info.ctimeMs) {
      throw new Error('Roadmap input changed while reading.');
    }
    const bytes = buffer.subarray(0, read);
    return { path, bytes, sha256: sha(bytes) };
  } finally { await handle.close(); }
}

function parse(bytes: Buffer, strict: boolean): Roadmap {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('Roadmap input must be valid UTF-8 JSON.'); }
  if (strict) {
    objectFields(raw, ROOT_FIELDS);
    const items = (raw as {items?: unknown}).items;
    if (Array.isArray(items)) items.forEach(item => objectFields(item, ITEM_FIELDS));
  }
  return validateRoadmap(raw);
}

async function writeExclusive(path: string, bytes: Buffer) {
  const handle = await open(absolute(path), 'wx', 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

// Persist the directory entries on the Linux Xeon as well as the file bytes.
// Windows development fixtures use atomic rename but do not support directory fsync.
async function syncParentDirectory(path: string) {
  if (process.platform === 'win32') return;
  const handle = await open(dirname(path), 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

/** Normalize only known public-roadmap fields into a new operator review file.
 * Preparation never changes the live snapshot and does not imply approval. */
export async function prepareRoadmapReview(inputPath: string, reviewPath: string) {
  const draft = await readBounded(inputPath);
  const bytes = canonical(parse(draft.bytes, true));
  await writeExclusive(reviewPath, bytes);
  return { candidateSha256: sha(bytes), reviewPath: absolute(reviewPath) };
}

async function readCanonicalCandidate(candidatePath: string) {
  const candidate = await readBounded(candidatePath);
  const data = parse(candidate.bytes, true);
  // Unique canonical serialization rules out duplicate-key ambiguity and
  // ensures the inspected file is the exact document applied afterwards.
  if (!candidate.bytes.equals(canonical(data))) throw new Error('Candidate is not canonical review JSON; prepare and inspect a new review file first.');
  return { ...candidate, data };
}

function diff(current: Roadmap, candidate: Roadmap) {
  const old = new Map(current.items.map(item => [item.id, item]));
  const next = new Map(candidate.items.map(item => [item.id, item]));
  const changed = candidate.items.filter(item => old.has(item.id) && JSON.stringify(old.get(item.id)) !== JSON.stringify(item)).map(item => item.id);
  const added = candidate.items.filter(item => !old.has(item.id)).map(item => item.id);
  const removed = current.items.filter(item => !next.has(item.id)).map(item => item.id);
  const sameOrder = current.items.map(item => item.id).join('\0') === candidate.items.map(item => item.id).join('\0');
  return {
    titleChanged: current.title !== candidate.title,
    orderChanged: !sameOrder,
    added, removed, changed,
    contentChanged: current.title !== candidate.title || !sameOrder || changed.length > 0,
  };
}

function checkVersion(current: Roadmap, candidate: Roadmap) {
  const currentTime = Date.parse(current.updated_at), candidateTime = Date.parse(candidate.updated_at);
  const normalized = candidate.updated_at.length === 20 ? candidate.updated_at.slice(0, -1) + '.000Z' : candidate.updated_at;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(candidate.updated_at) ||
    new Date(candidateTime).toISOString() !== normalized || candidateTime <= currentTime || candidateTime > Date.now() + 5 * 60_000) {
    throw new Error('Candidate updated_at must be a newer, valid UTC timestamp, not more than five minutes ahead.');
  }
  if (!diff(current, candidate).contentChanged) throw new Error('Timestamp-only changes are not a reviewed roadmap update.');
}

function ensureDifferentPaths(current: string, candidate: string) {
  if (resolve(current) === resolve(candidate)) throw new Error('Candidate and live roadmap must be separate files.');
}

export async function previewRoadmapReview(dataPath: string, candidatePath: string) {
  ensureDifferentPaths(dataPath, candidatePath);
  const current = await readBounded(dataPath);
  const candidate = await readCanonicalCandidate(candidatePath);
  const currentData = parse(current.bytes, false);
  checkVersion(currentData, candidate.data);
  return {
    currentSha256: current.sha256,
    candidateSha256: candidate.sha256,
    currentUpdatedAt: currentData.updated_at,
    candidateUpdatedAt: candidate.data.updated_at,
    currentItems: currentData.items.length,
    candidateItems: candidate.data.items.length,
    ...diff(currentData, candidate.data),
  };
}

type ApplyReview = {
  dataPath: string;
  candidatePath: string;
  expectedCurrentSha256: string;
  expectedCandidateSha256: string;
  render: (roadmap: Roadmap) => Promise<RoadmapImage[]>;
};

/** Only an explicitly digest-bound, reviewed snapshot can be applied. The
 * existing Xeon publisher observes the atomically replaced file on its next
 * timer run; this command never sees a token or calls Discord. */
export async function applyRoadmapReview(options: ApplyReview) {
  const dataPath = absolute(options.dataPath);
  ensureDifferentPaths(dataPath, options.candidatePath);
  if (![options.expectedCurrentSha256, options.expectedCandidateSha256].every(value => /^[a-f0-9]{64}$/.test(value))) {
    throw new Error('Both exact lowercase SHA-256 digests are required.');
  }
  const candidate = await readCanonicalCandidate(options.candidatePath);
  if (candidate.sha256 !== options.expectedCandidateSha256) throw new Error('Reviewed candidate digest mismatch.');
  return withRoadmapDataWriteLock(dataPath, async () => {
    const current = await readBounded(dataPath);
    if (current.sha256 !== options.expectedCurrentSha256) throw new Error('Live roadmap changed; review a fresh diff.');
    const currentData = parse(current.bytes, false);
    checkVersion(currentData, candidate.data);

    // Real renderer must succeed with the exact candidate; invalid capacity or
    // font/render failure leaves the live file and saved Discord state untouched.
    const images = await options.render(candidate.data);
    const unchanged = await readBounded(dataPath);
    if (unchanged.sha256 !== current.sha256) throw new Error('Live roadmap changed during preflight; review again.');

    const suffix = Date.now() + '-' + randomUUID();
    const backupPath = join(dirname(dataPath), basename(dataPath) + '.before-' + suffix);
    const pendingPath = join(dirname(dataPath), basename(dataPath) + '.next-' + suffix);
    await writeExclusive(backupPath, current.bytes);
    if ((await readBounded(backupPath)).sha256 !== current.sha256) throw new Error('Roadmap backup verification failed.');
    await syncParentDirectory(backupPath);
    try {
      await writeExclusive(pendingPath, candidate.bytes);
      if ((await readBounded(pendingPath)).sha256 !== candidate.sha256) throw new Error('Roadmap pending snapshot verification failed.');
      if ((await readBounded(dataPath)).sha256 !== current.sha256) throw new Error('Live roadmap changed just before replacement.');
      await rename(pendingPath, dataPath);
      await syncParentDirectory(dataPath);
      if ((await readBounded(dataPath)).sha256 !== candidate.sha256) throw new Error('Roadmap replacement verification failed; inspect the backup before retrying.');
    } finally { await rm(pendingPath, { force: true }); }
    return {
      result: 'applied', backupPath,
      previousSha256: current.sha256, appliedSha256: candidate.sha256,
      itemCount: candidate.data.items.length,
      pageCount: images.length,
    };
  });
}
