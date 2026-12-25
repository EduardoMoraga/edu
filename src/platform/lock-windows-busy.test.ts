import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reclaimStaleLock } from './file-lock.js';

// Windows refuses to rename a directory while another handle has a file in it open (a concurrent reclaimer reading
// its owner or token): EPERM for a few milliseconds. Simulated on every OS.
const busy = vi.hoisted(() => ({ left: new Map<string, number>() }));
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
  return { ...actual, rename, default: { ...actual, rename } };
});

const temps: string[] = [];
afterEach(async () => {
  busy.left.clear();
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
});
