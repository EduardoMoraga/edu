import { AsyncLocalStorage } from 'node:async_hooks';
import { realpathSync } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { AgentId } from '../core/agent.js';
import { holdsLock, readOwnerText, reclaimStaleLock, releaseLock, writeLockToken } from '../platform/file-lock.js';
import { assertInsideBrain, isUnsafeBrainPath } from './safe-path.js';

/** Lock wait; `lockTiming` lets tests shorten it. Not part of the public API. */
export const lockTiming = { waitMs: 15_000 };
const STALE_MS = 30_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/**
 * Exclusion for read-modify-write of note usage (feedback, exposure, lifecycle writes) across processes and
 * brain instances sharing one `.edu` root. `mkdir` is atomic; a lock is stale only when old AND its owner is gone.
 * Deliberately independent of the CLI/session locks.
 */
export async function withUsageLock<T>(root: string, body: () => Promise<T>): Promise<T> {
  return withDirLock(join(root, 'state', 'locks'), 'brain-usage.lock', body, { label: 'usage lock' });
}

/** Directory of the append lock of a brain folder's journal (machine-local, never published). */
export function logLockDir(brainDir: string): string {
  return join(brainDir, '.edu-local', 'locks', 'log.lock');
}

/**
 * Exclusion for writes to a brain folder's append-only journal (`0-index/journal/*.md`): journal writers and
 * `edu sync` (which rewrites a journal while resolving a merge) take it. Keyed on the physical folder, so every
 * spelling of the brain (a link, a junction) contends on the same lock. Innermost: nothing else is acquired
 * while it is held.
 */
export async function withLogLock<T>(brainDir: string, body: () => Promise<T>): Promise<T> {
  const dir = logLockDir(brainDir);
  // The brain folder is synced content: a remote could track `.edu-local` (or `locks`) as a link to an outside
  // folder, and lock creation or stale-lock removal would then act there. Refuse before touching anything.
  await assertInsideBrain(brainDir, join(dir, 'owner'));
  return withDirLock(dirname(dir), basename(dir), body, { label: 'log lock', recheck: () => assertInsideBrain(brainDir, join(dir, 'owner')) });
}

/** Who holds a brain's turn; written as the lock's `owner` file so a waiter can name it. */
export interface TurnOwner { agent: AgentId; pid: number; host: string; at: string }

/** Directory of a brain folder's turn lock (machine-local, never published). */
export function turnLockDir(brainDir: string): string {
  return join(brainDir, '.edu-local', 'locks', 'turn.lock');
}

/** Physical brain folders whose turn this async call chain already holds. */
const heldTurns = new AsyncLocalStorage<ReadonlySet<string>>();

/**
 * One agent's turn to write a brain folder. The outermost lock: usage and log locks are taken inside it, never
 * around it. Re-entrant within one async call chain (keyed on the physical folder, so a link or an 8.3 name does
 * not make a nested write wait on itself). A waiter that times out is told which agent holds the turn. If the
 * lock folder sits behind a link in a hostile brain, the body runs without the turn and a warning is emitted.
 */
export async function withTurn<T>(brainDir: string, agent: AgentId, body: () => Promise<T>): Promise<T> {
  await mkdir(brainDir, { recursive: true });
  const key = realpathSync.native(brainDir);
  const held = heldTurns.getStore();
  if (held?.has(key)) return body();
  const dir = turnLockDir(key);
  const owner: TurnOwner = { agent, pid: process.pid, host: hostname(), at: new Date().toISOString() };
  const contained = () => assertInsideBrain(key, join(dir, 'owner'));
  let entered = false;
  try {
    await contained();
    return await withDirLock(dirname(dir), basename(dir), () => { entered = true; return heldTurns.run(new Set(held).add(key), body); }, { label: 'turn', recheck: contained, owner });
  } catch (error) {
    if (entered || !isUnsafeBrainPath(error)) throw error;
    process.emitWarning(`${error.message}; skipped`, 'EduWarning');
    return body();
  }
}

/** The turn of every brain folder, taken in physical-path order so two processes never wait on each other in a cycle. */
export async function withTurns<T>(brainDirs: string[], agent: AgentId, body: () => Promise<T>): Promise<T> {
  await Promise.all(brainDirs.map(dir => mkdir(dir, { recursive: true })));
  const ordered = [...new Set(brainDirs.map(dir => realpathSync.native(dir)))].sort();
  return ordered.reduceRight<() => Promise<T>>((inner, dir) => () => withTurn(dir, agent, inner), body)();
}

interface LockOptions {
  /** Names the lock in a timeout error: `timed out waiting for the brain <label>`. */
  label: string;
  recheck?: () => Promise<void>;
  /** Written as the `owner` file; without it the file holds the owning process id. */
  owner?: TurnOwner;
}

async function withDirLock<T>(locks: string, name: string, body: () => Promise<T>, { label, recheck, owner }: LockOptions): Promise<T> {
  const dir = join(locks, name);
  await mkdir(locks, { recursive: true });
  const deadline = Date.now() + lockTiming.waitMs;
  let token: string | undefined;
  for (;;) {
    let acquired = false;
    let contention: unknown;
    try { await mkdir(dir); acquired = true; }
    catch (error) {
      contention = error;
      // Windows can report EPERM while the previous owner's directory is delete-pending.
      // Retry within the same deadline; a permission error is never evidence of a stale owner.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' && !transientDirectoryError(error)) throw error;
    }
    if (acquired) {
      try {
        await writeFile(join(dir, 'owner'), owner ? JSON.stringify(owner) : String(process.pid));
        token = await writeLockToken(dir);
      } catch (error) { await removeOwnedLock(dir); throw error; }
      // Revalidate before entering: the directory must still carry this acquisition's token.
      if (await holdsLock(dir, token)) break;
      token = undefined;
      continue;
    }
    // One reclaimer at a time; staleness is asked again under the reclaim marker, after the containment check,
    // so a lock re-acquired meanwhile (or a path that became a link) is never removed. A reclaim that cannot
    // proceed counts against the deadline and backs off like any other wait.
    if ((contention as NodeJS.ErrnoException)?.code === 'EEXIST' && await stale(dir)
      && await reclaimStaleLock(dir, async candidate => { await recheck?.(); return stale(candidate); })) continue;
    if (Date.now() > deadline) throw new Error(`timed out waiting for the brain ${label}${await heldBy(dir)}`);
    await pause(10);
  }
  try { return await body(); }
  finally { await releaseLock(dir, token, () => removeOwnedLock(dir)); }
}

function transientDirectoryError(error: unknown): boolean {
  return ['EPERM', 'EBUSY', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '');
}

/** Retry only cleanup of a directory this invocation acquired, never replay the body. */
async function removeOwnedLock(dir: string): Promise<void> {
  const deadline = Date.now() + 1000;
  for (;;) {
    try { await rm(dir, { recursive: true, force: true }); return; }
    catch (error) {
      if (!transientDirectoryError(error) || Date.now() >= deadline) throw error;
      await pause(10);
    }
  }
}

/**
 * The owner file: a bare process id, or a turn's JSON record. Malformed fields come back absent; a missing file
 * reads as empty. A file that exists but cannot be read throws: that ownership is indeterminate, not gone.
 */
async function readOwner(dir: string): Promise<Partial<TurnOwner>> {
  const text = await readOwnerText(dir);
  if (!text.startsWith('{')) return { pid: Number(text) };
  try { return JSON.parse(text) as Partial<TurnOwner>; } catch { return {}; }
}

async function heldBy(dir: string): Promise<string> {
  const { agent, pid, host, at } = await readOwner(dir).catch(() => ({} as Partial<TurnOwner>));
  return agent ? `, held by ${agent} (pid ${pid} on ${host} since ${at})` : '';
}

async function stale(dir: string): Promise<boolean> {
  try {
    if (Date.now() - (await stat(dir)).mtimeMs < STALE_MS) return false;
    const { pid } = await readOwner(dir);
    return !(Number.isInteger(pid) && pid! > 0 && alive(pid!));
  } catch { return false; }
}
