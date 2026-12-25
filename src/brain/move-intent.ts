/**
 * Crash recovery for `move`: a move is copy, carry exposure, remove the source. Its intent is recorded first
 * (machine-local, in the source brain's `.edu-local/moves/`), so a move a crash interrupted is completed or rolled
 * back by the next `move` or `maintain` instead of leaving one note id in two locations.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rm } from 'node:fs/promises';
import * as nodePath from 'node:path';
import type { BrainLocation } from '../core/contracts.js';
import type { BrainCore } from './brain-core.js';
import { readLedger, updateLedger } from './ledger.js';
import { brainPath } from './location.js';
import { assertInsideBrain, isUnsafeBrainPath } from './safe-path.js';
import { atomicWrite, contentHash, readNote } from './store.js';

/**
 * What a move intent stores. Paths are relative to their brain folder and `/`-separated, never absolute: on
 * Windows one folder has several spellings (8.3 short names, drive-letter case, junctions), and an absolute path
 * recorded under one of them would not match a brain opened under another. The source is the brain holding the
 * intent; the target is named by its scope.
 */
export interface MoveIntent { id: string; from: string; to: string; target: BrainLocation['scope']; at: string }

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
export async function recordMove(source: BrainLocation, target: BrainLocation, move: { id: string; from: string; to: string; at: string }): Promise<string> {
  const from = toIntentPath(brainPath(source), move.from), to = toIntentPath(brainPath(target), move.to);
  if (!from || !to) throw new Error(`A move must stay inside the brains it moves between: ${move.id}`);
  const path = intentPath(source, move.id);
  const intent: MoveIntent = { id: move.id, from, to, target: target.scope, at: move.at };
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
    return typeof value.id === 'string' && typeof value.from === 'string' && typeof value.to === 'string' && typeof value.target === 'string' ? value as MoveIntent : undefined;
  } catch { return undefined; }
};

/**
 * Settles every move a crash interrupted; returns the files it changed. When both copies are there, the move is
 * completed (the source removed), unless readers saw the source (the higher-priority location) and it changed
 * since the copy: then that newer source is kept and the copy removed. Only a file holding the intent's note id,
 * inside a location of this brain, is ever removed. An intent whose target this brain does not open is left for
 * one that does. Runs outside every root lock (it takes them).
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
        const [from, to] = await Promise.all([readNote(fromPath), readNote(toPath)]);
        const hasFrom = from?.meta.id === intent.id, hasTo = to?.meta.id === intent.id;
        const keepSource = hasFrom && (!hasTo || (core.locations.indexOf(fromLoc) < core.locations.indexOf(toLoc) && contentHash(from!) !== contentHash(to!)));
        if (keepSource) {
          if (hasTo) { await assertInsideBrain(brainPath(toLoc), toPath); await rm(toPath); changed.push(toPath); }
          await carryExposure(intent.id, toLoc.root, fromLoc.root);
        } else if (hasTo) {
          await carryExposure(intent.id, fromLoc.root, toLoc.root);
          if (hasFrom) { await assertInsideBrain(brainPath(fromLoc), fromPath); await rm(fromPath); changed.push(fromPath); }
        }
        await rm(file, { force: true });
      });
    }
  }
  return changed;
}
