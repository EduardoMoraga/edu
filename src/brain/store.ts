import { link, lstat, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { INDEX_DIR, TRANSITIVE_PREFIX, TIER_DIRS, type BrainLocation, type Note, type NoteMeta, type TransitiveKind } from '../core/contracts.js';
import { serializeMarkdown } from './frontmatter.js';
import { brainPath } from './location.js';
import { assertInsideBrain } from './safe-path.js';
import { readNoteSource } from './note-schema.js';
import { loadNoteCache, saveNoteCache, type CachedFile } from './note-cache.js';
import { holdsLock, readOwnerText, reclaimStaleLock, releaseLock } from '../platform/file-lock.js';

/** Longest slug (file names and ids stay far below every platform's name limit). */
export const MAX_SLUG = 80;
/** Latin letters that Unicode does not decompose into a base letter plus an accent. */
const LATIN_LETTERS: Record<string, string> = { ß: 'ss', æ: 'ae', ø: 'o', œ: 'oe', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i', ħ: 'h', ŧ: 't', ŋ: 'n' };
/** Device names Windows reserves in every folder, with any extension. */
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/**
 * ASCII slug for ids and file names: accents dropped, lowercase, `-` between words, at most MAX_SLUG characters.
 * When the title has letters ASCII cannot spell (CJK, Cyrillic, …) or is cut to fit, a short hash of the whole
 * title is appended (or is the slug), so distinct titles keep distinct ids instead of all becoming `note`.
 */
export function slugify(value: string): string {
  const folded = value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[ßæøœłđðþıħŧŋ]/g, letter => LATIN_LETTERS[letter]!);
  const slug = folded.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const unspelled = /[\p{L}\p{N}]/u.test(folded.replace(/[\x00-\x7f]+/g, ''));
  if (!unspelled && slug.length <= MAX_SLUG) return !slug ? 'note' : WINDOWS_RESERVED.test(slug) ? `${slug}-note` : slug;
  const hash = createHash('sha256').update(value.normalize('NFC')).digest('hex').slice(0, 8);
  const head = slug.slice(0, MAX_SLUG - hash.length - 1).replace(/-+$/, '');
  return head ? `${head}-${hash}` : hash;
}

/**
 * `D-010-slug` when a transitive note carries a legacy correlative with the same letter as its Edu prefix
 * (Albert `D-010` → Edu decision): the correlative stays visible in the id and the filename, ids stay unique
 * where titles repeat, and the id is deterministic so re-imports find the same note.
 */
export function legacyStem(meta: Pick<NoteMeta, 'tier' | 'kind' | 'title' | 'legacy_id'>): string | undefined {
  if (meta.tier !== 'transitive' || !meta.legacy_id) return undefined;
  const prefix = TRANSITIVE_PREFIX[(meta.kind as TransitiveKind) ?? 'lesson'];
  const match = /^([A-Z])-(\d+)$/.exec(meta.legacy_id);
  if (!prefix || !match || `${match[1]}-` !== prefix) return undefined;
  return `${prefix}${match[2]}-${slugify(meta.title)}`;
}

export function createId(meta: Pick<NoteMeta, 'tier' | 'kind' | 'title'> & Partial<Pick<NoteMeta, 'legacy_id'>>, date = new Date()): string {
  if (meta.tier === 'episodic') return `${date.toISOString().slice(0, 10)}-${slugify(meta.title)}-${randomUUID().slice(0, 8)}`;
  const legacy = legacyStem(meta);
  if (legacy) return legacy;
  const prefix = meta.tier === 'canonical' ? 'K-' : TRANSITIVE_PREFIX[(meta.kind as TransitiveKind) ?? 'lesson'];
  return `${prefix}${slugify(meta.title)}`;
}

/** `brain` is the brain folder itself (see `brainPath()`); the note must stay inside it. */
export function notePath(brain: string, meta: NoteMeta, now = new Date()): string {
  let path: string;
  if (meta.tier === 'canonical') {
    const canonicalKinds = ['identity', 'standard', 'lexicon', 'domain', 'person', 'preference'];
    if (meta.kind && !canonicalKinds.includes(meta.kind)) throw new Error(`Invalid canonical kind: ${meta.kind}`);
    path = join(brain, TIER_DIRS.canonical, slugify(String(meta.kind ?? 'domain')), `${slugify(meta.title)}.md`);
  }
  else if (meta.tier === 'episodic') {
    const stamp = `${now.toISOString().slice(0, 10)}_${now.toISOString().slice(11, 16).replace(':', '')}`;
    const suffix = /-([a-f0-9]{8})$/.exec(meta.id)?.[1];
    path = join(brain, TIER_DIRS.episodic, `${stamp}_${slugify(meta.title)}${suffix ? `-${suffix}` : ''}.md`);
  } else {
    const prefix = TRANSITIVE_PREFIX[meta.kind as TransitiveKind];
    if (!prefix) throw new Error(`Invalid transitive kind: ${String(meta.kind)}`);
    path = join(brain, TIER_DIRS.transitive, `${legacyStem(meta) === meta.id ? meta.id : `${prefix}${slugify(meta.title)}`}.md`);
  }
  const base = resolve(brain);
  const resolved = resolve(path);
  const rel = relative(base, resolved);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)) throw new Error('Brain note path escapes the brain root');
  return resolved;
}

/**
 * File operations behind `atomicWrite`, as an object so tests can simulate a locked target with vi.spyOn.
 * Not part of the public API.
 */
export const atomicFs = {
  mkdir, writeFile, rename, rm, link,
  /** Flushes a written file to disk, so a rename after it never publishes a file whose bytes are still in flight. */
  fsync: async (path: string) => { const handle = await open(path, 'r+'); try { await handle.sync(); } finally { await handle.close(); } },
  sleep: (ms: number) => new Promise<void>(done => setTimeout(done, ms)),
  /** Creates `path` empty and exclusively (`wx`: fails with EEXIST when anything is there); returns its identity. */
  createEmpty: async (path: string): Promise<PlaceholderId> => {
    const handle = await open(path, 'wx');
    try { const { dev, ino } = await handle.stat({ bigint: true }); return { dev: String(dev), ino: String(ino) }; }
    finally { await handle.close(); }
  },
};
interface PlaceholderId { dev: string; ino: string }
/**
 * What a claim records about the empty placeholder at its path: written durably before the exclusive create as
 * `{ pendingAt }` (epoch ms: it is about to be created), then replaced by its identity once it exists. Only the
 * identity is proof: a pending record whose writer died leaves an empty file at the path that may be anyone's,
 * so it is never removed (the next write reports EEXIST and a warning names the file).
 */
type PlaceholderRecord = PlaceholderId | { pendingAt: number };

/** Windows reports a target held open by another process (Obsidian, antivirus, an indexer) with these codes. */
const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** Backoff between rename attempts, ~1.8 s in total (graceful-fs style). */
export const RENAME_BACKOFF_MS = [10, 20, 40, 80, 160, 320, 400, 400, 400];

const isLocked = (error: unknown) => LOCKED.has(String((error as NodeJS.ErrnoException | undefined)?.code));

/**
 * Writes through a temp file renamed over the target. When the rename keeps failing because another process
 * holds the target (common on Windows), it retries with backoff and then throws. The target is never written in
 * place: a crash or a full disk mid-write leaves the previous valid file. The temp file never survives.
 *
 * With `root`, the target must stay inside that brain root with no symbolic link on the way or as the file
 * itself (see `assertInsideBrain`); otherwise an `UnsafeBrainPathError` is thrown before anything is written.
 * Without it the rename still never follows a symlinked target: it replaces the link itself.
 */
export async function atomicWrite(path: string, content: string, options: { root?: string } = {}): Promise<void> {
  if (options.root !== undefined) await assertInsideBrain(options.root, path);
  noteCache.delete(resolve(path));
  await atomicFs.mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await atomicFs.writeFile(temp, content, 'utf8');
    for (let attempt = 0; ; attempt++) {
      try { await atomicFs.rename(temp, path); return; }
      catch (error) {
        const delay = RENAME_BACKOFF_MS[attempt];
        if (!isLocked(error) || delay === undefined) throw error;
        await atomicFs.sleep(delay);
      }
    }
  } finally {
    await atomicFs.rm(temp, { force: true }).catch(() => { /* best effort: nothing else to clean */ });
  }
}

/** `link` failures that mean "no hard links on this file system" (FAT, exFAT, some network shares), not "exists". */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EACCES']);

/**
 * Creates `path` with `content` only if nothing exists there yet: throws an `EEXIST` error otherwise, so a new note
 * can never replace another file (a note with a different id, a quarantined file, a file a user just created).
 * The content is written to a temp file first and hard-linked into place (atomic and exclusive on POSIX and NTFS).
 * Where hard links are unsupported (FAT, exFAT, some network shares) the complete, flushed temp file is renamed into
 * place under an exclusive claim (see `publishWithoutLinks`): the final path never shows partial content. Leftover
 * `.tmp` and `.claim` files are not notes, so listings ignore them. Same containment as `atomicWrite`.
 */
export async function exclusiveWrite(path: string, content: string, options: { root?: string } = {}): Promise<void> {
  if (options.root !== undefined) await assertInsideBrain(options.root, path);
  noteCache.delete(resolve(path));
  await atomicFs.mkdir(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await atomicFs.writeFile(temp, content, 'utf8');
    try { await atomicFs.link(temp, path); }
    catch (error) {
      if (!NO_HARD_LINKS.has(String((error as NodeJS.ErrnoException).code))) throw error;
      await publishWithoutLinks(temp, path);
    }
  } finally {
    await atomicFs.rm(temp, { force: true }).catch(() => { /* best effort: nothing else to clean */ });
  }
}

/** A claim whose owner record was never completed (a crash right after `mkdir`) reserves nothing after this. */
const CLAIM_GRACE_MS = 30_000;
const CLAIM_WAIT_MS = [10, 20, 40, 80, 160, 320];
/**
 * Every claim token this process issued, `live` until its writer released it (one entry per publish, never
 * forgotten: a reader may judge a claim on an owner record it read just before the claim was released). It lives
 * on `globalThis` under `Symbol.for`, so every copy of this module in the realm (a second bundle chunk, a test's
 * module reset) shares one registry and never judges another copy's live writer stale.
 */
const CLAIM_TOKENS = Symbol.for('edu.brain.store.claimTokens');
const claimTokens: Map<string, 'live' | 'released'> = (() => {
  const shared = globalThis as typeof globalThis & { [CLAIM_TOKENS]?: Map<string, 'live' | 'released'> };
  return (shared[CLAIM_TOKENS] ??= new Map());
})();
/** When this process started. A claim with this pid made before it is a previous process's (a reused pid). */
const PROCESS_STARTED_MS = Date.now() - process.uptime() * 1000;
/** Clock slack around the process start: a claim this close to it is never judged a previous process's. */
const PROCESS_START_SLACK_MS = 1_000;

const pathTaken = (path: string) => Object.assign(new Error(`EEXIST: file already exists, exclusive write '${path}'`), { code: 'EEXIST' });

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

interface ClaimOwner { pid: number; host: string; token: string; at: string }

/**
 * Whether a claim's writer is proven gone, so the claim reserves nothing. Only proof counts: a dead pid on this
 * host, or this pid with a token this process never issued (a reused pid). A live pid never loses its claim,
 * however old; another host's writer cannot be checked and keeps it; an owner file that cannot be read is
 * indeterminate. A claim with no complete owner record (a crash right after `mkdir`) is reclaimed only after
 * CLAIM_GRACE_MS. The placeholder a dead writer recorded is handed to `seen`, for the new owner to clear.
 */
async function claimAbandoned(dir: string, seen: { placeholder?: PlaceholderId; pending?: boolean }): Promise<boolean> {
  let info: Stats;
  let text: string;
  try { info = await stat(dir); text = await readOwnerText(dir); } catch { return false; }
  let owner: Partial<ClaimOwner> | undefined;
  try { owner = JSON.parse(text) as Partial<ClaimOwner>; } catch { owner = undefined; }
  if (!owner || !Number.isInteger(owner.pid) || owner.pid! <= 0 || typeof owner.host !== 'string' || typeof owner.token !== 'string') {
    return Date.now() - info.mtimeMs >= CLAIM_GRACE_MS;
  }
  if (owner.host !== hostname()) return false;
  if (owner.pid === process.pid ? !samePidGone(owner as ClaimOwner) : alive(owner.pid!)) return false;
  // The placeholder record is what lets the next writer clear the dead writer's empty file: a record that cannot
  // be read or understood keeps the claim (and the identity in it) for a later attempt. Only ENOENT means none.
  let record: string;
  try { record = await readFile(join(dir, 'placeholder'), 'utf8'); }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
  let recorded: Partial<PlaceholderId & { pendingAt: unknown }>;
  try { recorded = JSON.parse(record) as typeof recorded; } catch { return false; }
  if (typeof recorded.dev === 'string' && typeof recorded.ino === 'string') seen.placeholder = { dev: recorded.dev, ino: recorded.ino };
  else if (typeof recorded.pendingAt === 'number' && Number.isFinite(recorded.pendingAt)) seen.pending = true;
  else return false;
  return true;
}

/**
 * Whether a claim naming this pid is provably no live writer's. A token in the registry is live until released.
 * An unknown token may be another thread's (a worker shares the pid, not the registry): it is gone only when the
 * claim was made before this process started, by a previous process with the same pid. Anything else stays live.
 */
function samePidGone(owner: ClaimOwner): boolean {
  const state = claimTokens.get(owner.token);
  if (state) return state === 'released';
  const at = Date.parse(owner.at);
  return Number.isFinite(at) && at < PROCESS_STARTED_MS - PROCESS_START_SLACK_MS;
}

/**
 * Takes `<path>.claim`, a directory (`mkdir` is atomic and exclusive on every file system, FAT included) holding
 * its owner record and token. An abandoned claim is reclaimed through `reclaimStaleLock`: one reclaimer at a time,
 * identity-checked, so a live claim that replaced it is never removed. A live claim after a short wait is EEXIST.
 */
async function takeClaim(path: string): Promise<{ dir: string; token: string; recovered?: PlaceholderId; pending?: boolean }> {
  const dir = `${path}.claim`;
  let recovered: PlaceholderId | undefined;
  let pending = false;
  for (let attempt = 0; ; attempt++) {
    try { await mkdir(dir); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const seen: { placeholder?: PlaceholderId; pending?: boolean } = {};
      if (await reclaimStaleLock(dir, candidate => claimAbandoned(candidate, seen))) { recovered = seen.placeholder ?? recovered; pending ||= !!seen.pending; continue; }
      const delay = CLAIM_WAIT_MS[attempt];
      if (delay === undefined) throw pathTaken(path);
      await atomicFs.sleep(delay);
      continue;
    }
    // Registered before the owner record exists: a concurrent writer in this process that reads the record must
    // see a claim this process issued, never "this pid with an unknown token" (a reused pid's leftover).
    const token = randomUUID();
    claimTokens.set(token, 'live');
    try {
      const owner: ClaimOwner = { pid: process.pid, host: hostname(), token, at: new Date().toISOString() };
      await writeFile(join(dir, 'owner'), JSON.stringify(owner));
      await writeFile(join(dir, 'token'), token);
    } catch (error) { claimTokens.set(token, 'released'); await rm(dir, { recursive: true, force: true }); throw error; }
    if (!await holdsLock(dir, token)) { claimTokens.set(token, 'released'); continue; }
    return { dir, token, ...(recovered ? { recovered } : {}), ...(pending ? { pending } : {}) };
  }
}

/**
 * Removes the empty placeholder a writer that died left at `path`: only while it is still an empty regular file
 * with the recorded device and inode (no other proof counts). Renamed aside and checked again first, so nothing
 * else is ever deleted.
 */
async function clearPlaceholder(path: string, placeholder: PlaceholderId): Promise<void> {
  const same = async (file: string) => {
    const info = await stat(file, { bigint: true }).catch(() => undefined);
    return !!info && info.isFile() && info.size === 0n && String(info.dev) === placeholder.dev && String(info.ino) === placeholder.ino;
  };
  if (!await same(path)) return;
  const aside = `${path}.${randomUUID()}.tmp`;
  try { await rename(path, aside); } catch { return; }
  if (await same(aside)) { await rm(aside, { force: true }); return; }
  await rename(aside, path).catch(() => { /* the path was taken again: the file stays beside it as a .tmp */ });
}

/**
 * Exclusive publish without hard links. Under `<path>.claim` (one Edu writer per path, crash-recoverable), the
 * final path itself is reserved with an exclusive create of an empty placeholder, so any other create, Edu's or
 * not, either already won (EEXIST here) or loses to it. The complete, flushed temp file then replaces that
 * placeholder by rename: readers never see partial content, and listings skip an empty note that is still
 * claimed. A crash leaves at worst the claim and an empty placeholder, which the next writer of the path clears
 * once the claim is proven abandoned. The claim is released only while it still carries this writer's token.
 */
async function publishWithoutLinks(temp: string, path: string): Promise<void> {
  await atomicFs.fsync(temp);
  const claim = await takeClaim(path);
  let placeholder: PlaceholderId | undefined;
  try {
    if (claim.recovered) await clearPlaceholder(path, claim.recovered);
    // Recorded durably before the destination exists: a crash right after the create still leaves proof of it.
    // A record that cannot be written throws here, before anything is created at `path`.
    await recordPlaceholder(claim.dir, { pendingAt: Date.now() });
    try { placeholder = await atomicFs.createEmpty(path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // A writer died between recording it was about to create the placeholder and recording its identity: the
      // empty file here may be its placeholder or anyone's, so it stays and the write is refused.
      if (claim.pending) process.emitWarning(`${path} may be an empty placeholder a crashed Edu write left; it was not removed (delete it if it is empty and unused)`, 'EduWarning');
      throw pathTaken(path);
    }
    await recordPlaceholder(claim.dir, placeholder);
    await atomicFs.rename(temp, path);
    placeholder = undefined;
  } finally {
    if (placeholder) await clearPlaceholder(path, placeholder).catch(() => { /* left for the next writer */ });
    await releaseLock(claim.dir, claim.token, () => rm(claim.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 })).catch(() => { /* reclaimed by the next writer */ });
    claimTokens.set(claim.token, 'released');
  }
}

/** Replaces the claim's placeholder record whole (temp file flushed, then renamed): never a torn record. */
async function recordPlaceholder(dir: string, record: PlaceholderRecord): Promise<void> {
  const file = join(dir, 'placeholder');
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temp, 'wx');
    try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); } finally { await handle.close(); }
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => { /* renamed into place, or left inside the claim */ });
  }
}

/** A write refused because its path holds something else: another note, or a file that is not a valid note. */
export class PathTakenError extends Error {
  readonly code = 'EEXIST' as const;
  constructor(message: string) { super(message); this.name = 'PathTakenError'; }
}

/** True when a write failed because the target path is taken (`exclusiveWrite`'s EEXIST or a `PathTakenError`). */
export const isAlreadyExists = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST';

/**
 * Per-process cache of parsed notes keyed by absolute path and validated by mtime, size and inode, so a
 * process that lists the brain several times (brief + usage tracking, maintenance) reads and parses each
 * file once. `atomicWrite` evicts the path it writes; an external edit changes the stat and is re-read.
 * A listing also consults the persistent cache of its root (`note-cache.ts`), so a new process skips files
 * an earlier process already parsed, and saves it back when anything changed.
 */
const noteCache = new Map<string, CachedFile>();
/** Persistent caches loaded by this process, by brain root. */
const diskCaches = new Map<string, Map<string, CachedFile>>();
/**
 * Roots whose persistent cache this process already saved. One save per process and root: a long-lived process
 * (an MCP server, an import) that keeps changing notes does not rewrite the whole cache after every write; the next
 * new process re-parses only the files changed since and saves once itself.
 */
const savedCaches = new Set<string>();
/** Holders that need this process to write nothing to disk on reads (a read-only MCP server). */
let readOnlyHolds = 0;
let noteParses = 0;
let locationListings = 0;

/**
 * Test hooks: forget everything this process cached (as a new process would); count note files read and parsed,
 * and completed location listings.
 */
export function resetNoteCache(): void { noteCache.clear(); diskCaches.clear(); savedCaches.clear(); noteParses = 0; locationListings = 0; }
/**
 * Stops saving the persistent note cache while the returned release has not been called: listings still use and
 * fill the in-memory cache, and still read the saved one, but write nothing. Holds nest; releasing twice is a no-op.
 */
export function suspendNoteCacheSaves(): () => void {
  readOnlyHolds++;
  let released = false;
  return () => { if (!released) { released = true; readOnlyHolds--; } };
}
/** Whether a read-only holder currently suspends note-cache saves. */
export function noteCacheSavesSuspended(): boolean { return readOnlyHolds > 0; }
export function noteCacheStats(): { entries: number; parses: number; listings: number } { return { entries: noteCache.size, parses: noteParses, listings: locationListings }; }

// Callers spread and patch notes freely, so every hit hands out its own meta (including tags/links/usage).
const handOut = (entry: CachedFile, path: string): NoteInspection => entry.note
  ? { note: { meta: structuredClone(entry.note.meta), body: entry.note.body, path } }
  : { problem: entry.problem ?? 'unreadable' };
type FileIdentity = Pick<Stats, 'mtimeMs' | 'size' | 'ino'>;
const sameFile = (entry: CachedFile | undefined, info: FileIdentity) => entry !== undefined && entry.mtimeMs === info.mtimeMs && entry.size === info.size && entry.ino === info.ino;

/**
 * Before 5.0 a reverted decision stored its successor in `supersedes`, so it read as if it replaced the decision
 * that actually replaced it. Read it as `superseded_by`, the field every other replaced note uses; the file is
 * rewritten in the new form only when something else changes it.
 */
export function normalizeLegacyMeta(meta: NoteMeta): NoteMeta {
  if (meta.kind !== 'decision' || meta.status !== 'reverted' || !meta.supersedes || meta.superseded_by) return meta;
  const { supersedes, ...rest } = meta;
  return { ...rest, superseded_by: supersedes };
}

/** A file read as a note, or why it could not be (it is quarantined: reported, never loaded, never overwritten). */
export type NoteInspection = { note: Note } | { problem: string };
/** A quarantined file of a brain location. */
export interface NoteProblem { path: string; problem: string; scope: BrainLocation['scope'] }

/** A read failure that is not "nothing there": EIO, EBUSY, EPERM, EACCES… The file may well exist. */
const unreadable = (error: unknown) => !['ENOENT', 'ENOTDIR'].includes(String((error as NodeJS.ErrnoException | undefined)?.code));

/**
 * Reads and validates one note file. Undefined when there is no readable file at `path` (missing, a folder,
 * no permission); `{ problem }` when the file exists but is not a valid note (see `note-schema.ts`). With
 * `failures`, every path that was not confirmed missing but could not be read (EIO, EBUSY, EPERM, a publish still
 * in flight) is added to it, so a caller can tell "no note" from "could not tell".
 */
export async function inspectNote(path: string, disk?: ReadonlyMap<string, CachedFile>, failures?: string[]): Promise<NoteInspection | undefined> {
  const key = resolve(path);
  try {
    // A symlinked note is not read: readFile would follow it out of the brain. Writes already refuse the same link.
    const linked = await lstat(path);
    if (linked.isSymbolicLink()) return undefined;
    const info = await stat(path);
    // An empty note that is still claimed is a publish in flight (or one a crash interrupted): not a note yet.
    if (info.size === 0 && await stat(`${path}.claim`).then(() => true, () => false)) { failures?.push(path); return undefined; }
    const cached = noteCache.get(key);
    if (sameFile(cached, info)) return handOut(cached!, path);
    const stored = disk?.get(key);
    if (sameFile(stored, info)) { noteCache.set(key, stored!); return handOut(stored!, path); }
    const source = await readFile(path, 'utf8');
    noteParses++;
    const read = readNoteSource(source, new Date(info.mtimeMs).toISOString());
    const entry: CachedFile = { mtimeMs: info.mtimeMs, size: info.size, ino: info.ino,
      ...('problem' in read ? { problem: read.problem } : { note: { meta: normalizeLegacyMeta(read.meta), body: read.body } }) };
    noteCache.set(key, entry);
    return handOut(entry, path);
  } catch (error) {
    noteCache.delete(key);
    if (unreadable(error)) failures?.push(path);
    return undefined;
  }
}

/** The note at `path`, or undefined when there is none or the file is quarantined. */
export async function readNote(path: string): Promise<Note | undefined> {
  const read = await inspectNote(path);
  return read && 'note' in read ? read.note : undefined;
}

async function markdownFiles(dir: string, failures?: string[]): Promise<string[]> {
  // readdir follows a directory symlink. A tier folder (or one under it) that is a link would import the target's notes.
  let own;
  try { own = await lstat(dir); }
  catch (error) { if (unreadable(error)) failures?.push(dir); return []; }
  if (own.isSymbolicLink() || !own.isDirectory()) return [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (unreadable(error)) failures?.push(dir); return []; }
  const paths: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) paths.push(...await markdownFiles(path, failures));
    else if (entry.isFile() && entry.name.endsWith('.md') && !entry.name.endsWith('.base.md')) paths.push(path);
  }
  return paths;
}

/** Inspects files with bounded concurrency, keeping their order. */
async function inspectAll(paths: string[], disk: ReadonlyMap<string, CachedFile>, failures: string[]): Promise<(NoteInspection | undefined)[]> {
  const results = new Array<NoteInspection | undefined>(paths.length);
  let next = 0;
  const worker = async () => { for (let index = next++; index < paths.length; index = next++) results[index] = await inspectNote(paths[index]!, disk, failures); };
  await Promise.all(Array.from({ length: Math.min(32, paths.length) }, worker));
  return results;
}

/**
 * Every note of one location, plus the files quarantined there, and the files and folders that could not be read
 * (`unreadable`: a note there may exist but was not listed).
 */
export async function scanLocation(location: BrainLocation): Promise<{ notes: Note[]; problems: NoteProblem[]; unreadable: string[] }> {
  const brain = brainPath(location);
  const unreadablePaths: string[] = [];
  const paths = (await Promise.all([TIER_DIRS.canonical, TIER_DIRS.episodic, TIER_DIRS.transitive].map(dir => markdownFiles(join(brain, dir), unreadablePaths)))).flat();
  const root = resolve(location.root);
  let disk = diskCaches.get(root);
  if (!disk) { disk = await loadNoteCache(root); diskCaches.set(root, disk); }
  const read = await inspectAll(paths, disk, unreadablePaths);
  const notes: Note[] = [], problems: NoteProblem[] = [];
  const current = new Map<string, CachedFile>();
  read.forEach((result, index) => {
    const path = paths[index]!;
    if (!result) return;
    if ('note' in result) notes.push(result.note); else problems.push({ path, problem: result.problem, scope: location.scope });
    const entry = noteCache.get(resolve(path));
    if (entry) current.set(resolve(path), entry);
  });
  // Save the persistent cache when this listing differs from it (a file was added, changed or removed).
  if (!readOnlyHolds && !savedCaches.has(root) && (current.size || disk.size) && (current.size !== disk.size || [...current].some(([key, entry]) => !sameFile(disk.get(key), entry)))) {
    savedCaches.add(root);
    if (await saveNoteCache(root, current)) diskCaches.set(root, current);
  }
  locationListings++;
  return { notes, problems, unreadable: unreadablePaths };
}

export async function listLocation(location: BrainLocation): Promise<Note[]> {
  return (await scanLocation(location)).notes;
}

/** The notes of several locations, the first location winning on a shared id, plus every quarantined file. */
export async function overlayScan(locations: BrainLocation[]): Promise<{ notes: Note[]; problems: NoteProblem[] }> {
  const lists: Note[][] = [];
  const problems: NoteProblem[] = [];
  for (const location of locations) {
    const scan = await scanLocation(location);
    lists.push(scan.notes);
    problems.push(...scan.problems);
  }
  return { notes: overlay(lists, await recordedSupersessions(locations)), problems };
}

/** Overlay as it is on disk (highest priority first, the first list winning on a shared id), with nothing settled. */
export function rawOverlay(lists: readonly Note[][]): Note[] {
  const byId = new Map<string, Note>();
  for (const list of [...lists].reverse()) for (const note of list) byId.set(note.meta.id, note);
  return [...byId.values()];
}

/** Where a supersession records its intent before its first step: machine-local, in the successor's brain. */
const SUPERSESSIONS_DIR = ['.edu-local', 'supersessions'];

/** A supersession in flight: `successor` (a new decision) replaces `old`, which is reverted by the second step. */
export interface SupersessionIntent { old: string; successor: string; at: string }

/** Records a supersession before the successor is created; returns the intent file, removed once it is done. */
export async function recordSupersession(location: BrainLocation, intent: SupersessionIntent): Promise<string> {
  const brain = brainPath(location);
  const path = join(brain, ...SUPERSESSIONS_DIR, `${createHash('sha256').update(intent.successor).digest('hex').slice(0, 16)}.json`);
  await atomicWrite(path, `${JSON.stringify(intent)}\n`, { root: brain });
  return path;
}

/** The supersession intents recorded in these locations, with their files. A folder that is a link is not read. */
export async function supersessionIntents(locations: readonly BrainLocation[]): Promise<(SupersessionIntent & { file: string })[]> {
  const found: (SupersessionIntent & { file: string })[] = [];
  for (const location of locations) {
    const dir = join(brainPath(location), ...SUPERSESSIONS_DIR);
    const own = await lstat(dir).catch(() => undefined);
    if (!own?.isDirectory()) continue;
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith('.json')) continue;
      const file = join(dir, name);
      try {
        const value = JSON.parse(await readFile(file, 'utf8')) as Partial<SupersessionIntent>;
        if (typeof value.old === 'string' && typeof value.successor === 'string' && value.old !== value.successor) found.push({ old: value.old, successor: value.successor, at: String(value.at ?? ''), file });
      } catch { /* torn or foreign: not an intent Edu recorded */ }
    }
  }
  return found;
}

/**
 * Overlay of per-location note lists (highest priority first): the first list wins on a shared id. Only a
 * supersession Edu itself recorded (`recorded`: old id → successor id) is settled for readers, so they never see
 * two active decisions after a crash between its two steps: while its successor exists and supersedes it, the
 * old decision reads as reverted (a copy; the file and the cached note are untouched) until `maintain` writes
 * it. Decisions merely linked by `supersedes` (imported history) are shown exactly as they are.
 */
export function overlay(lists: readonly Note[][], recorded: ReadonlyMap<string, string> = new Map()): Note[] {
  const notes = rawOverlay(lists);
  if (!recorded.size) return notes;
  const byId = new Map(notes.map(note => [note.meta.id, note]));
  return notes.map(note => {
    const successor = byId.get(recorded.get(note.meta.id) ?? '');
    if (!successor || note.meta.kind !== 'decision' || note.meta.status !== 'active' || successor.meta.kind !== 'decision' || successor.meta.supersedes !== note.meta.id) return note;
    return { ...note, meta: { ...note.meta, status: 'reverted' as const, superseded_by: successor.meta.id } };
  });
}

/** Old id → successor id for every recorded supersession in these locations. */
export async function recordedSupersessions(locations: readonly BrainLocation[]): Promise<Map<string, string>> {
  return new Map((await supersessionIntents(locations)).map(intent => [intent.old, intent.successor]));
}

export async function overlayNotes(locations: BrainLocation[]): Promise<Note[]> {
  return (await overlayScan(locations)).notes;
}

export function encodeNote(note: Note): string { return serializeMarkdown(note.meta as unknown as Record<string, unknown>, note.body); }

/** Frontmatter keys that are not content: learning signal (`usage`) and the write timestamp (`updated`). */
const VOLATILE_KEYS = new Set(['usage', 'updated']);
const canonicalJson = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => [key, canonicalJson(item)]));
  }
  return value;
};

/**
 * Stable 12-hex content hash of a note: sha256 over its frontmatter (keys sorted, undefined dropped, without
 * `usage` and `updated`) and its normalized body. Recall, exposure and feedback never change it; any edit
 * of title, body, status, links, tags or provenance does. Used for hash-guarded writes (`expectedHash`).
 */
export function contentHash(note: Pick<Note, 'meta' | 'body'>): string {
  const meta = Object.fromEntries(Object.entries(note.meta).filter(([key]) => !VOLATILE_KEYS.has(key)));
  const body = note.body.replace(/\r\n/g, '\n').trim();
  return createHash('sha256').update(JSON.stringify({ meta: canonicalJson(meta), body })).digest('hex').slice(0, 12);
}

/** Thrown by a hash-guarded update when the note changed since the caller read it. */
export class NoteConflictError extends Error {
  readonly code = 'note-conflict' as const;
  constructor(readonly id: string, readonly expectedHash: string, readonly currentHash: string) {
    super(`Note ${id} changed since it was read (expected ${expectedHash}, current ${currentHash}); re-read it and retry`);
    this.name = 'NoteConflictError';
  }
}
export { INDEX_DIR };
