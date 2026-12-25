import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30_000;
/** A reclaim marker older than this, whose process is gone, was left by a reclaimer that died mid-reclaim. */
const RECLAIM_STALE_MS = 10_000;
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Windows refuses to rename a directory while another handle has a file inside it open (a concurrent reclaimer
 * reading its owner or token, an antivirus or indexer): EPERM, EBUSY or EACCES that clears in milliseconds.
 */
const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);
/** Backoff for those, ~1 s in total. */
const TRANSIENT_RETRY_MS = [10, 20, 40, 80, 160, 320, 400];

/** Runs `op`, retrying it with backoff while it fails with a transient Windows sharing error. */
async function whileBusy<T>(op: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await op(); }
    catch (error) {
      const delay = TRANSIENT_RETRY_MS[attempt];
      if (!TRANSIENT.has(String((error as NodeJS.ErrnoException).code)) || delay === undefined) throw error;
      await pause(delay);
    }
  }
}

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
    // A reclaim that cannot proceed (marker held, rename refused) counts against the deadline and backs off.
    if (await staleLock(dir) && await reclaimStaleLock(dir, staleLock)) continue;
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
    const pid = Number(await readOwnerText(dir));
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false; // vanished or unreadable: retry mkdir / keep waiting, never delete blindly
  }
}

/**
 * The `owner` file of a lock directory; empty when it does not exist (a crash between `mkdir` and the write).
 * Any other read failure (EIO, EACCES, …) throws: ownership that cannot be read is indeterminate, never "gone",
 * so callers keep waiting within their deadline instead of reclaiming a lock a live process may hold.
 */
export async function readOwnerText(dir: string): Promise<string> {
  try { return (await readFile(join(dir, 'owner'), 'utf8')).trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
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

/** Test seams: between judging a reclaim marker abandoned (or a lock stale) and removing it. Not public API. */
export const reclaimSeams: { afterAbandonedCheck?: (marker: string) => Promise<void>; afterStaleCheck?: (dir: string) => Promise<void> } = {};

/**
 * Removes a stale lock directory, one reclaimer at a time, and reports whether it did. The reclaimer holds
 * `<lock>.reclaim` (an atomic `mkdir` carrying its own token) and asks `isStale` again under it, so a lock that
 * another contender reclaimed and a third process re-acquired after this one first looked is never removed. The
 * stale lock is removed, and the marker released, only while the marker still carries this reclaimer's token.
 * When another reclaimer holds the marker this returns false without touching anything. A marker left by a
 * reclaimer that died is cleared only if the directory claimed is the very one judged abandoned.
 */
export async function reclaimStaleLock(dir: string, isStale: (dir: string) => Promise<boolean>): Promise<boolean> {
  const marker = `${dir}.reclaim`;
  try { await mkdir(marker); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') await clearAbandonedMarker(marker);
    return false;
  }
  // The marker's device and inode, taken at creation and before anything is written into it: they identify this
  // reclaimer's marker even before its token exists. Without them no owner is ever published: an owner naming this
  // live pid that could not be removed by identity would keep every other reclaimer out until this process exits.
  // The marker is still empty, so `rmdir` (which refuses a directory with anything in it) removes only an empty one.
  let created: DirId;
  try { created = await whileBusy(() => dirId(marker)); }
  catch {
    await whileBusy(() => rmdir(marker)).catch(() => { /* not empty or gone: an ownerless marker is cleared once abandoned */ });
    return false;
  }
  let mine: string | undefined;
  try {
    try {
      await writeFile(join(marker, 'owner'), String(process.pid));
      mine = await writeLockToken(marker);
    } catch { return false; /* the marker could not be initialized (or vanished): retry */ }
    // The lock's identity is captured before it is judged, so what is removed is the very directory judged stale:
    // a lock replaced meanwhile (another process acquired it) has another inode or token and is left alone.
    const seen = await identity(dir).catch(() => undefined);
    if (!seen) return false;
    // isStale may throw (a containment check): that refusal reaches the caller.
    if (!await holdsLock(marker, mine) || !await isStale(dir)) return false;
    // The marker could have been taken from this reclaimer while it asked; only its owner removes the lock.
    if (!await holdsLock(marker, mine)) return false;
    await reclaimSeams.afterStaleCheck?.(dir);
    return await removeIfSame(dir, seen, seen.token);
  } finally {
    // The marker always goes: a sharing error (Windows) is retried, so no `.reclaim` outlives its reclaimer. One whose
    // owner or token write failed still goes, by the device and inode it had at creation alone (its token, partial
    // or missing, is never read): its live pid would otherwise keep every other reclaimer out until this process exits.
    if (mine) await removeIfSame(marker, await whileBusy(() => identity(marker)).catch(() => undefined), mine).catch(() => false);
    else await removeIfCreated(marker, created).catch(() => false);
  }
}

/** A directory's device and inode. */
interface DirId { dev: bigint; ino: bigint }

async function dirId(path: string): Promise<DirId> {
  const { dev, ino } = await stat(path, { bigint: true });
  return { dev, ino };
}

interface DirIdentity { ino: bigint; token: string }

/** Inode and token of a lock directory. A token that exists but cannot be read throws (indeterminate). */
async function identity(path: string): Promise<DirIdentity> {
  const { ino } = await stat(path, { bigint: true });
  try { return { ino, token: (await readFile(join(path, 'token'), 'utf8')).trim() }; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ino, token: '' };
    throw error;
  }
}

/**
 * Clears a marker whose reclaimer died. Its identity is captured first and the abandonment is judged on that
 * very directory, so a live marker that replaced it at any point is never removed (restored or left alone).
 */
async function clearAbandonedMarker(marker: string): Promise<void> {
  let seen: DirIdentity;
  try {
    seen = await identity(marker);
    if (!await abandoned(marker, seen.ino)) return;
  } catch { return; }
  await reclaimSeams.afterAbandonedCheck?.(marker);
  await removeIfSame(marker, seen, seen.token);
}

/**
 * Removes `path` only if it is still the directory identified by `seen` (same inode, carrying `token`). It is
 * renamed to a unique tombstone first, so the path is free at once; a tombstone that turns out to be another
 * directory is moved back, or, when its path was taken again meanwhile, left in place (a tombstone holds no lock).
 */
async function removeIfSame(path: string, seen: DirIdentity | undefined, token: string): Promise<boolean> {
  if (!seen || seen.token !== token) return false;
  return removeVerified(path, async claimed => {
    const got = await whileBusy(() => identity(claimed));
    return got.ino === seen.ino && got.token === token;
  });
}

/**
 * Removes `path` only if it is still the directory this process created (same device and inode), verified by stat
 * alone: nothing inside it is read.
 */
async function removeIfCreated(path: string, created: DirId): Promise<boolean> {
  return removeVerified(path, async claimed => {
    const got = await whileBusy(() => dirId(claimed));
    return got.dev === created.dev && got.ino === created.ino;
  });
}

/** Renames `path` to a unique tombstone, then removes it if `same` holds for it; otherwise moves it back. */
async function removeVerified(path: string, same: (claimed: string) => Promise<boolean>): Promise<boolean> {
  const claimed = `${path}.stale-${process.pid}-${randomUUID()}`;
  try { await whileBusy(() => rename(path, claimed)); } catch { return false; }
  if (!await same(claimed).catch(() => false)) {
    await whileBusy(() => rename(claimed, path)).catch(() => { /* the path was taken again: leave the tombstone */ });
    return false;
  }
  await rm(claimed, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => { /* a leftover tombstone holds no lock */ });
  return true;
}

/** Old, the directory still the one identified by `ino` around the owner read, and its owner provably gone. */
async function abandoned(marker: string, ino: bigint): Promise<boolean> {
  try {
    const info = await stat(marker, { bigint: true });
    if (info.ino !== ino || Date.now() - Number(info.mtimeMs) < RECLAIM_STALE_MS) return false;
    const pid = Number(await readOwnerText(marker));
    if ((await stat(marker, { bigint: true })).ino !== ino) return false;
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch { return false; }
}
