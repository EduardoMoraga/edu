/**
 * Crash recovery for `move`: a move is copy, carry exposure, remove the source. Its intent is recorded first
 * (machine-local, in the source brain's `.edu-local/moves/`), so a move a crash interrupted is completed or rolled
 * back by the next `move` or `maintain` instead of leaving one note id in two locations.
 */
import { createHash } from 'node:crypto';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrainLocation } from '../core/contracts.js';
import type { BrainCore } from './brain-core.js';
import { readLedger, updateLedger } from './ledger.js';
import { brainPath, isInside } from './location.js';
import { assertInsideBrain, isUnsafeBrainPath } from './safe-path.js';
import { atomicWrite, contentHash, readNote } from './store.js';

export interface MoveIntent { id: string; from: string; to: string; at: string }

const movesDir = (loc: BrainLocation) => join(brainPath(loc), '.edu-local', 'moves');
const intentPath = (loc: BrainLocation, id: string) => join(movesDir(loc), `${createHash('sha256').update(id).digest('hex').slice(0, 16)}.json`);

/** Records a move before its first step; returns the intent file, removed once the move is done. */
export async function recordMove(source: BrainLocation, intent: MoveIntent): Promise<string> {
  const path = intentPath(source, intent.id);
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
    return typeof value.id === 'string' && typeof value.from === 'string' && typeof value.to === 'string' ? value as MoveIntent : undefined;
  } catch { return undefined; }
};

/**
 * Settles every move a crash interrupted; returns the files it changed. When both copies are there, the move is
 * completed (the source removed), unless readers saw the source (the higher-priority location) and it changed
 * since the copy: then that newer source is kept and the copy removed. Only a file holding the intent's note id,
 * inside a location of this brain, is ever removed. Runs outside every root lock (it takes them).
 */
export async function settleMoves(core: Pick<BrainCore, 'locations' | 'withRoots'>): Promise<string[]> {
  const changed: string[] = [];
  const owner = (path: string) => core.locations.find(loc => isInside(brainPath(loc), path));
  for (const loc of core.locations) {
    const dir = movesDir(loc);
    let names: string[];
    try { await assertInsideBrain(brainPath(loc), join(dir, 'intent.json')); names = await readdir(dir); }
    catch (error) {
      if (isUnsafeBrainPath(error)) process.emitWarning(`${error.message}; interrupted moves not checked`, 'EduWarning');
      else if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      continue;
    }
    for (const name of names.filter(entry => entry.endsWith('.json'))) {
      const file = join(dir, name);
      const intent = parse(await readFile(file, 'utf8').catch(() => ''));
      const fromLoc = intent && owner(intent.from), toLoc = intent && owner(intent.to);
      if (!intent || !fromLoc || !toLoc || fromLoc === toLoc) {
        process.emitWarning(`${file} is not a move Edu recorded; it was left untouched`, 'EduWarning');
        continue;
      }
      await core.withRoots([fromLoc.root, toLoc.root], async () => {
        const [from, to] = await Promise.all([readNote(intent.from), readNote(intent.to)]);
        const hasFrom = from?.meta.id === intent.id, hasTo = to?.meta.id === intent.id;
        const keepSource = hasFrom && (!hasTo || (core.locations.indexOf(fromLoc) < core.locations.indexOf(toLoc) && contentHash(from!) !== contentHash(to!)));
        if (keepSource) {
          if (hasTo) { await assertInsideBrain(brainPath(toLoc), intent.to); await rm(intent.to); changed.push(intent.to); }
          await carryExposure(intent.id, toLoc.root, fromLoc.root);
        } else if (hasTo) {
          await carryExposure(intent.id, fromLoc.root, toLoc.root);
          if (hasFrom) { await assertInsideBrain(brainPath(fromLoc), intent.from); await rm(intent.from); changed.push(intent.from); }
        }
        await rm(file, { force: true });
      });
    }
  }
  return changed;
}
