/**
 * Crash recovery for `move`: a move is copy, carry exposure, remove the source. Its intent is recorded first
 * (machine-local, in the source brain's `.edu-local/moves/`), so a move a crash interrupted is completed or rolled
 * back by the next `move` or `maintain` instead of leaving one note id in two locations.
 */
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, rm } from 'node:fs/promises';
import * as nodePath from 'node:path';
import type { BrainLocation } from '../core/contracts.js';
import type { BrainCore } from './brain-core.js';
import { readLedger, updateLedger } from './ledger.js';
import { brainPath } from './location.js';
import { assertInsideBrain, isUnsafeBrainPath } from './safe-path.js';
import { readNoteSource } from './note-schema.js';
import { atomicWrite } from './store.js';

/**
 * What a move intent stores. Paths are relative to their brain folder and `/`-separated, never absolute: on
 * Windows one folder has several spellings (8.3 short names, drive-letter case, junctions), and an absolute path
 * recorded under one of them would not match a brain opened under another. The source is the brain holding the
 * intent; the target is named by its scope.
 */
export interface MoveIntent {
  id: string; from: string; to: string; target: BrainLocation['scope']; at: string;
  /** sha256 of the exact bytes copied (frontmatter feedback included): what an untouched duplicate still holds. */
  fingerprint: string;
}

/** The fingerprint a move records: sha256 of the note's bytes as written to the copy. */
export const fingerprintOf = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The path operations intents use; `path.win32` in tests exercises Windows semantics on any OS. */
export type PathApi = Pick<typeof nodePath, 'isAbsolute' | 'join' | 'relative' | 'resolve' | 'sep'>;

/** `file` relative to `brain`, `/`-separated; undefined when it is not strictly inside it. */
export function toIntentPath(brain: string, file: string, path: PathApi = nodePath): string | undefined {
  const rel = path.relative(path.resolve(brain), path.resolve(file));
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith(`..${path.sep}`)) return undefined;
  return rel.split(path.sep).join('/');
}

/**
 * The file a stored intent path names inside `brain`, or undefined when it could leave it: absolute (`/x`,
 * `C:\x`, `C:x`, `\\server\share`), a `..` segment, an empty segment, a backslash or a NUL.
 */
export function fromIntentPath(brain: string, stored: unknown, path: PathApi = nodePath): string | undefined {
  if (typeof stored !== 'string' || !stored || /[\\\0]|^[A-Za-z]:/.test(stored) || path.isAbsolute(stored)) return undefined;
  const parts = stored.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) return undefined;
  const file = path.join(path.resolve(brain), ...parts);
  return toIntentPath(brain, file, path) === stored ? file : undefined;
}

const movesDir = (loc: BrainLocation) => nodePath.join(brainPath(loc), '.edu-local', 'moves');
const intentPath = (loc: BrainLocation, id: string) => nodePath.join(movesDir(loc), `${createHash('sha256').update(id).digest('hex').slice(0, 16)}.json`);

/** Records a move before its first step; returns the intent file, removed once the move is done. */
export async function recordMove(source: BrainLocation, target: BrainLocation, move: { id: string; from: string; to: string; at: string; fingerprint: string }): Promise<string> {
  const from = toIntentPath(brainPath(source), move.from), to = toIntentPath(brainPath(target), move.to);
  if (!from || !to) throw new Error(`A move must stay inside the brains it moves between: ${move.id}`);
  const path = intentPath(source, move.id);
  const intent: MoveIntent = { id: move.id, from, to, target: target.scope, at: move.at, fingerprint: move.fingerprint };
  await atomicWrite(path, `${JSON.stringify(intent)}\n`, { root: brainPath(source) });
  return path;
}

/** Moves the ledger exposure of a note between roots; idempotent. The caller holds both roots' locks. */
export async function carryExposure(id: string, fromRoot: string, toRoot: string): Promise<void> {
  const exposure = (await readLedger(fromRoot)).notes[id];
  if (!exposure) return;
  await updateLedger(toRoot, ledger => { if (ledger.notes[id]) return false; ledger.notes[id] = exposure; return true; });
  await updateLedger(fromRoot, ledger => { delete ledger.notes[id]; return true; });
}

const parse = (text: string): MoveIntent | undefined => {
  try {
    const value = JSON.parse(text) as Partial<MoveIntent>;
    return typeof value.id === 'string' && typeof value.from === 'string' && typeof value.to === 'string' && typeof value.target === 'string'
      && typeof value.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(value.fingerprint) ? value as MoveIntent : undefined;
  } catch { return undefined; }
};

/**
 * What is at one side of a move: nothing (`absent`, confirmed), something confirmed not to be this note (`other`:
 * a valid note with another id, a link, a folder), this note with its bytes' digest, or `unknown` when it could not
 * be classified: a failed read (EIO, EACCES, …) or frontmatter that does not validate (a half-edited copy may still
 * be this note). Only a confirmed absence counts as absent, and only a valid note counts as unrelated.
 */
type Side = { state: 'absent' } | { state: 'other' } | { state: 'unknown' } | { state: 'note'; digest: string };

async function inspectSide(path: string, id: string): Promise<Side> {
  const gone = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');
  let bytes: Buffer;
  try {
    const info = await lstat(path);
    if (!info.isFile()) return { state: 'other' };
    bytes = await readFile(path);
  } catch (error) { return gone(error) ? { state: 'absent' } : { state: 'unknown' }; }
  const read = readNoteSource(bytes.toString('utf8'), new Date(0).toISOString());
  if ('problem' in read) return { state: 'unknown' };
  if (read.meta.id !== id) return { state: 'other' };
  return { state: 'note', digest: fingerprintOf(bytes) };
}

/**
 * Settles every move a crash interrupted; returns the files it removed. A file is removed only while it still holds
 * exactly the bytes the move copied (an untouched duplicate), checked again just before: when the copy is
 * untouched the move is undone if the source was edited since and completed otherwise; when only the copy was
 * edited the untouched source goes. Edits on both sides are a conflict: both files and the intent stay, with a
 * warning. Anything that cannot be read keeps the intent for a later run. Only notes inside a location of this
 * brain are touched. An intent whose target this brain does not open is left for one that does. Runs outside
 * every root lock (it takes them).
 */
export async function settleMoves(core: Pick<BrainCore, 'locations' | 'withRoots'>): Promise<string[]> {
  const changed: string[] = [];
  for (const fromLoc of core.locations) {
    const dir = movesDir(fromLoc);
    let names: string[];
    try { await assertInsideBrain(brainPath(fromLoc), nodePath.join(dir, 'intent.json')); names = await readdir(dir); }
    catch (error) {
      if (isUnsafeBrainPath(error)) process.emitWarning(`${error.message}; interrupted moves not checked`, 'EduWarning');
      else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      continue;
    }
    for (const name of names.filter(entry => entry.endsWith('.json'))) {
      const file = nodePath.join(dir, name);
      const intent = parse(await readFile(file, 'utf8').catch(() => ''));
      const toLoc = intent && core.locations.find(loc => loc !== fromLoc && loc.scope === intent.target);
      // A real target this brain does not open (a project brain alone): left for a brain that opens both.
      if (intent && !toLoc && (intent.target === 'project' || intent.target === 'global') && intent.target !== fromLoc.scope) continue;
      const fromPath = intent && fromIntentPath(brainPath(fromLoc), intent.from);
      const toPath = intent && toLoc && fromIntentPath(brainPath(toLoc), intent.to);
      if (!intent || !toLoc || !fromPath || !toPath) {
        process.emitWarning(`${file} is not a move Edu recorded; it was left untouched`, 'EduWarning');
        continue;
      }
      await core.withRoots([fromLoc.root, toLoc.root], async () => {
        const [from, to] = await Promise.all([inspectSide(fromPath, intent.id), inspectSide(toPath, intent.id)]);
        const keep = (why: string) => process.emitWarning(`interrupted move of ${intent.id} left as it is (${why}); ${file} kept for a later run`, 'EduWarning');
        if (from.state === 'unknown' || to.state === 'unknown') return keep('a copy could not be read or is not a valid note');
        /** Removes an untouched duplicate: only while it still holds exactly the copied bytes. */
        const removeDuplicate = async (loc: BrainLocation, path: string) => {
          const now = await inspectSide(path, intent.id);
          if (now.state !== 'note' || now.digest !== intent.fingerprint) return false;
          await assertInsideBrain(brainPath(loc), path);
          await rm(path);
          changed.push(path);
          return true;
        };
        if (from.state === 'note' && to.state === 'note') {
          const fromSame = from.digest === intent.fingerprint, toSame = to.digest === intent.fingerprint;
          if (!fromSame && !toSame) return keep(`both ${fromPath} and ${toPath} changed since the copy; resolve the duplicate by hand`);
          // Untouched copy and edited source: undo the move (the edit stays). Otherwise the untouched source goes.
          const undo = toSame && !fromSame;
          if (!await removeDuplicate(undo ? toLoc : fromLoc, undo ? toPath : fromPath)) return keep('a copy changed while it was settled');
          if (undo) await carryExposure(intent.id, toLoc.root, fromLoc.root);
          else await carryExposure(intent.id, fromLoc.root, toLoc.root);
        } else if (to.state === 'note') {
          await carryExposure(intent.id, fromLoc.root, toLoc.root); // the source is already gone: only the ledger is left
        } else if (from.state === 'note') {
          await carryExposure(intent.id, toLoc.root, fromLoc.root); // the copy was never published: nothing to undo
        }
        await rm(file, { force: true });
      });
    }
  }
  return changed;
}
