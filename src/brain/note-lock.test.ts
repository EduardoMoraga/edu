import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lockTiming, withUsageLock } from './note-lock.js';

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'edu-usage-lock-'));
  roots.push(root);
  return { root, locks: join(root, 'state', 'locks'), lock: join(root, 'state', 'locks', 'brain-usage.lock') };
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('brain usage lock reclamation and release', () => {
  it('serializes contenders of one stale lock: one body at a time, every body runs once', async () => {
    const { root, lock, locks } = await fixture();
    await mkdir(lock, { recursive: true });
    await writeFile(join(lock, 'owner'), String(spawnSync(process.execPath, ['-e', '']).pid));
    const old = new Date(Date.now() - 120_000);
    await utimes(lock, old, old);
    let active = 0;
    let most = 0;
    const ran = await Promise.all(Array.from({ length: 6 }, (_, index) => withUsageLock(root, async () => {
      most = Math.max(most, ++active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return index;
    })));
    expect(most).toBe(1);
    expect(ran).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await readdir(locks)).toEqual([]);
  });

  it('never removes a lock whose token is not its own at release', async () => {
    const { root, lock } = await fixture();
    vi.spyOn(process, 'emitWarning').mockImplementation((() => undefined) as typeof process.emitWarning);
    const foreign = randomUUID();
    await withUsageLock(root, async () => { await writeFile(join(lock, 'token'), foreign); });
    expect(await readFile(join(lock, 'token'), 'utf8')).toBe(foreign);
    expect(process.emitWarning).toHaveBeenCalledWith(expect.stringMatching(/no longer held/), 'EduWarning');
  });

  it('times out, with backoff, on a stale lock whose reclaim marker is held for good', async () => {
    const { root, lock } = await fixture();
    await mkdir(lock, { recursive: true });
    await writeFile(join(lock, 'owner'), String(spawnSync(process.execPath, ['-e', '']).pid));
    const old = new Date(Date.now() - 120_000);
    await utimes(lock, old, old);
    await mkdir(`${lock}.reclaim`);
    await writeFile(join(`${lock}.reclaim`, 'owner'), String(process.pid));
    const wait = lockTiming.waitMs;
    lockTiming.waitMs = 200;
    const started = Date.now();
    try {
      await expect(withUsageLock(root, async () => undefined)).rejects.toThrow('timed out waiting for the brain usage lock');
    } finally { lockTiming.waitMs = wait; }
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

