import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reclaimStaleLock } from './file-lock.js';

// Windows refuses to rename a directory while another handle has a file in it open (a concurrent reclaimer reading
// its owner or token): EPERM for a few milliseconds. Simulated on every OS.
const busy = vi.hoisted(() => ({
  left: new Map<string, number>(),
  failWrite: undefined as undefined | ((path: string) => boolean),
  failStat: undefined as undefined | ((path: string) => boolean),
  failRead: undefined as undefined | ((path: string) => boolean),
  written: [] as string[],
}));
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rename = (async (from: Parameters<typeof actual.rename>[0], to: Parameters<typeof actual.rename>[1]) => {
    for (const [suffix, left] of busy.left) {
      if (typeof from === 'string' && from.endsWith(suffix) && left > 0) {
        busy.left.set(suffix, left - 1);
        throw Object.assign(new Error(`EPERM: operation not permitted, rename '${from}'`), { code: 'EPERM' });
      }
    }
    return actual.rename(from, to);
  }) as typeof actual.rename;
  // A write that fails (disk full, a share dropping): only for the paths a test names.
  const writeFile = (async (path: Parameters<typeof actual.writeFile>[0], data: Parameters<typeof actual.writeFile>[1], options?: Parameters<typeof actual.writeFile>[2]) => {
    if (typeof path === 'string') busy.written.push(path);
    if (typeof path === 'string' && busy.failWrite?.(path)) {
      // Half the bytes land before the failure: a partial token file.
      await actual.writeFile(path, 'part');
      throw Object.assign(new Error(`ENOSPC: no space left on device, write '${path}'`), { code: 'ENOSPC' });
    }
    return actual.writeFile(path, data, options);
  }) as typeof actual.writeFile;
  const eio = (path: string) => Object.assign(new Error(`EIO: i/o error, '${path}'`), { code: 'EIO' });
  const stat = (async (path: Parameters<typeof actual.stat>[0], options?: Parameters<typeof actual.stat>[1]) => {
    if (typeof path === 'string' && busy.failStat?.(path)) throw eio(path);
    return actual.stat(path, options as never);
  }) as typeof actual.stat;
  const readFile = (async (path: Parameters<typeof actual.readFile>[0], options?: Parameters<typeof actual.readFile>[1]) => {
    if (typeof path === 'string' && busy.failRead?.(path)) throw eio(path);
    return actual.readFile(path, options);
  }) as typeof actual.readFile;
  const all = { rename, writeFile, stat, readFile };
  return { ...actual, ...all, default: { ...actual, ...all } };
});

const temps: string[] = [];
afterEach(async () => {
  busy.left.clear();
  busy.failWrite = undefined;
  busy.failStat = undefined;
  busy.failRead = undefined;
  busy.written = [];
  await Promise.all(temps.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function staleLock(): Promise<{ root: string; dir: string }> {
  const root = await mkdtemp(join(tmpdir(), 'edu-lock-busy-'));
  temps.push(root);
  const dir = join(root, 'L.md.claim');
  await mkdir(dir);
  await writeFile(join(dir, 'token'), 'old-token');
  const old = new Date(Date.now() - 10 * 60_000);
  await utimes(dir, old, old);
  return { root, dir };
}

describe('reclaimStaleLock under Windows sharing errors', () => {
  it('removes its .reclaim marker even when the first renames are refused', async () => {
    const { root, dir } = await staleLock();
    busy.left.set('.claim.reclaim', 3);
    expect(await reclaimStaleLock(dir, async () => true)).toBe(true);
    expect(busy.left.get('.claim.reclaim')).toBe(0);
    expect(await readdir(root)).toEqual([]);
  });

  it('still reclaims the stale lock when its rename is refused at first', async () => {
    const { root, dir } = await staleLock();
    busy.left.set('L.md.claim', 2);
    expect(await reclaimStaleLock(dir, async () => true)).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it('removes a marker whose token write failed, so the next reclaimer is not locked out by this live pid', async () => {
    const { root, dir } = await staleLock();
    // The owner record lands, the token write fails: the marker names this (live) process and has no token.
    let failed = false;
    busy.failWrite = path => { if (failed || !path.endsWith(join('L.md.claim.reclaim', 'token'))) return false; failed = true; return true; };
    // Cleanup verifies the marker by device and inode alone: its partial token is never read.
    busy.failRead = path => path.includes('.reclaim.stale-') && path.endsWith('token');
    expect(await reclaimStaleLock(dir, async () => true)).toBe(false);
    expect(failed).toBe(true);
    expect((await readdir(root)).filter(name => name.includes('.reclaim'))).toEqual([]);
    busy.failRead = undefined;
    // The very next attempt takes the marker and reclaims the stale lock.
    expect(await reclaimStaleLock(dir, async () => true)).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it('publishes no live owner when the new marker\'s identity cannot be captured, and leaves no marker', async () => {
    const { root, dir } = await staleLock();
    const marker = `${dir}.reclaim`;
    let failed = false;
    // The stat right after mkdir fails (EIO): the marker cannot be identified for a later cleanup.
    busy.failStat = path => { if (failed || path !== marker) return false; failed = true; return true; };
    expect(await reclaimStaleLock(dir, async () => true)).toBe(false);
    expect(failed).toBe(true);
    expect(busy.written.filter(path => path.startsWith(marker))).toEqual([]);
    expect((await readdir(root)).filter(name => name.includes('.reclaim'))).toEqual([]);
    // Nothing is left to lock the next reclaimer out.
    expect(await reclaimStaleLock(dir, async () => true)).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });
});
