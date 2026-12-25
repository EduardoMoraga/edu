import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30_000;
/** A reclaim marker older than this, whose process is gone, was left by a reclaimer that died mid-reclaim. */
const RECLAIM_STALE_MS = 10_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

/**
 * Cross-process exclusion per host id: `mkdir` is atomic. The directory is named by a digest, so host ids
 * and sources never reach the file system. A lock is stale only when it is old AND its owner process is gone;
 * a live owner is never evicted, so after LOCK_WAIT_MS the caller fails (the hook reports it and the host goes on).
 */
export async function withHostLock<T>(root: string, source: string, key: string, body: () => Promise<T>, waitMs = LOCK_WAIT_MS): Promise<T> {
  const dir = join(root, 'state', 'locks', `${createHash('sha256').update(`${source}\0${key}`).digest('hex').slice(0, 32)}.lock`);
  await mkdir(join(root, 'state', 'locks'), { recursive: true });
  const deadline = Date.now() + waitMs;
  let token: string | undefined;
  for (;;) {
    let created = false;
    try {
      await mkdir(dir);
      created = true;
      await writeFile(join(dir, 'owner'), String(process.pid));
      token = await writeLockToken(dir);
    } catch (error) {
      // A directory this call just created holds nobody else's lock yet: a failed owner write removes it.
      if (created) { await rm(dir, { recursive: true, force: true }); throw error; }
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if (token) {
      if (await holdsLock(dir, token)) break;
      token = undefined;
      continue;
    }
    if (await staleLock(dir)) {
      await reclaimStaleLock(dir, staleLock);
      continue;
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for the ${source} session lock`);
    await pause(25);
  }
  try {
    return await body();
  } finally {
    await releaseLock(dir, token!, () => rm(dir, { recursive: true, force: true }));
  }
}

async function staleLock(dir: string): Promise<boolean> {
  try {
    const age = Date.now() - (await stat(dir)).mtimeMs;
    if (age < LOCK_STALE_MS) return false;
    const pid = Number((await readFile(join(dir, 'owner'), 'utf8').catch(() => '')).trim());
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false; // vanished or unreadable: retry mkdir / keep waiting, never delete blindly
  }
}

/**
 * The identity of one acquisition, written as `<lock>/token`. The owner file names a process, which a second
 * acquisition by the same process (or a reused pid) shares; release compares this token instead.
 */
export async function writeLockToken(dir: string): Promise<string> {
  const token = randomUUID();
  await writeFile(join(dir, 'token'), token);
  return token;
}

/** Whether the lock directory still carries this acquisition's token. */
export async function holdsLock(dir: string, token: string): Promise<boolean> {
  return (await readFile(join(dir, 'token'), 'utf8').catch(() => '')).trim() === token;
}

/**
 * Runs `remove` only while the lock still carries `token`. A lock that was reclaimed and re-acquired by another
 * process while this one held it belongs to that process now: it is left in place and a warning is emitted.
 */
export async function releaseLock(dir: string, token: string, remove: () => Promise<void>): Promise<void> {
  if (await holdsLock(dir, token)) { await remove(); return; }
  process.emitWarning(`lock ${dir} is no longer held by this process; left in place`, 'EduWarning');
}

/**
 * Removes a stale lock directory, one reclaimer at a time. The reclaimer holds `<lock>.reclaim` (an atomic
 * `mkdir`) and asks `isStale` again under it, so a lock that another contender reclaimed and a third process
 * re-acquired after this one first looked is never removed. When another reclaimer holds the marker this returns
 * without touching anything, and the caller retries. A marker left by a reclaimer that died is cleared.
 */
export async function reclaimStaleLock(dir: string, isStale: (dir: string) => Promise<boolean>): Promise<void> {
  const marker = `${dir}.reclaim`;
  try { await mkdir(marker); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST' && await abandoned(marker)) await removeByRename(marker);
    return;
  }
  try {
    await writeFile(join(marker, 'owner'), String(process.pid));
    if (await isStale(dir)) await removeByRename(dir);
  } finally {
    await rm(marker, { recursive: true, force: true }).catch(() => { /* an old marker is cleared by the next reclaimer */ });
  }
}

async function abandoned(marker: string): Promise<boolean> {
  try {
    if (Date.now() - (await stat(marker)).mtimeMs < RECLAIM_STALE_MS) return false;
    const pid = Number((await readFile(join(marker, 'owner'), 'utf8').catch(() => '')).trim());
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch { return false; }
}

/** Rename first, so the path is free at once and two removers cannot both act on whatever appears there next. */
async function removeByRename(path: string): Promise<void> {
  const claimed = `${path}.stale-${process.pid}-${randomUUID()}`;
  try { await rename(path, claimed); } catch { return; /* already gone or held: the caller retries */ }
  await rm(claimed, { recursive: true, force: true }).catch(() => { /* a leftover tombstone holds no lock */ });
}
