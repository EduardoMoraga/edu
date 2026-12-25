import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reclaimSeams, reclaimStaleLock, withHostLock } from './file-lock.js';

const lockModule = new URL('./file-lock.ts', import.meta.url).href;

/** Worker: increments a shared counter file inside the lock (read, pause, write) so any overlap loses updates. */
const worker = (lock: string, root: string, counter: string, rounds: number) => `
import { readFile, writeFile } from 'node:fs/promises';
import { withHostLock } from ${JSON.stringify(lock)};
for (let i = 0; i < ${rounds}; i++) {
  await withHostLock(${JSON.stringify(root)}, 'test', 'shared', async () => {
    const n = Number(await readFile(${JSON.stringify(counter)}, 'utf8'));
    await new Promise(r => setTimeout(r, 5));
    await writeFile(${JSON.stringify(counter)}, String(n + 1));
  }, 20000);
}
`;

describe('withHostLock across real processes', () => {
  it('serializes a read-modify-write critical section over 4 node processes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'edu-lock-proc-'));
    try {
      const counter = join(dir, 'counter');
      await writeFile(counter, '0');
      const script = join(dir, 'worker.mts');
      await writeFile(script, worker(lockModule, join(dir, 'brain'), counter, 8));
      const children = Array.from({ length: 4 }, () => new Promise<{ code: number; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', code => resolve({ code: code ?? -1, stderr }));
      }));
      const results = await Promise.all(children);
      expect(results.map(result => result.code), results.map(result => result.stderr).join('\n')).toEqual([0, 0, 0, 0]);
      expect(Number(await readFile(counter, 'utf8'))).toBe(32);
      expect(await readdir(join(dir, 'brain', 'state', 'locks'))).toEqual([]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60_000);
});

/** A process id that is no longer running: a child that already exited. */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid!;
const hostLockDir = (root: string, source: string, key: string) =>
  join(root, 'state', 'locks', `${createHash('sha256').update(`${source}\0${key}`).digest('hex').slice(0, 32)}.lock`);
async function plantStale(dir: string, pid = deadPid()) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'owner'), String(pid));
  const old = new Date(Date.now() - 120_000);
  await utimes(dir, old, old);
}
const temps: string[] = [];
async function temp() { const dir = await mkdtemp(join(tmpdir(), 'edu-lock-reclaim-')); temps.push(dir); return dir; }
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('stale lock reclamation', () => {
  it('lets concurrent contenders of one stale lock through one at a time and leaves nothing behind', async () => {
    const root = await temp();
    await plantStale(hostLockDir(root, 'test', 'shared'));
    let active = 0;
    let most = 0;
    const entered: number[] = [];
    await Promise.all(Array.from({ length: 6 }, (_, index) => withHostLock(root, 'test', 'shared', async () => {
      most = Math.max(most, ++active);
      entered.push(index);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
    }, 20_000)));
    expect(most).toBe(1);
    expect(entered.sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(await readdir(join(root, 'state', 'locks'))).toEqual([]);
  });

  it('does not reclaim while another reclaimer holds the marker', async () => {
    const root = await temp();
    const dir = join(root, 'held.lock');
    await plantStale(dir);
    await mkdir(`${dir}.reclaim`);
    await writeFile(join(`${dir}.reclaim`, 'owner'), String(process.pid));
    const isStale = vi.fn(async () => true);
    await reclaimStaleLock(dir, isStale);
    expect(isStale).not.toHaveBeenCalled();
    expect((await stat(dir)).isDirectory()).toBe(true);
  });

  it('asks staleness again under the marker, so a lock re-acquired since the first look survives', async () => {
    const root = await temp();
    const dir = join(root, 'fresh.lock');
    // Another contender reclaimed the stale lock and a live process took it before this reclaimer got the marker.
    await mkdir(dir);
    await writeFile(join(dir, 'owner'), String(process.pid));
    await reclaimStaleLock(dir, async () => false);
    expect(await readFile(join(dir, 'owner'), 'utf8')).toBe(String(process.pid));
    expect(await readdir(root)).toEqual(['fresh.lock']);
  });

  it('clears a marker left by a reclaimer that died, then reclaims', async () => {
    const root = await temp();
    const dir = join(root, 'orphan.lock');
    await plantStale(dir);
    await plantStale(`${dir}.reclaim`);
    await reclaimStaleLock(dir, async () => true);
    expect(await readdir(root)).toEqual(['orphan.lock']);
    await reclaimStaleLock(dir, async () => true);
    expect(await readdir(root)).toEqual([]);
  });

  it('leaves a lock in place at release when another acquisition now holds it', async () => {
    const root = await temp();
    const dir = hostLockDir(root, 'test', 'taken');
    const warnings: string[] = [];
    vi.spyOn(process, 'emitWarning').mockImplementation(((warning: string) => { warnings.push(String(warning)); }) as typeof process.emitWarning);
    const foreign = randomUUID();
    await withHostLock(root, 'test', 'taken', async () => {
      // Simulates the lock being reclaimed and re-acquired by another process while this body ran.
      await writeFile(join(dir, 'token'), foreign);
    });
    expect(await readFile(join(dir, 'token'), 'utf8')).toBe(foreign);
    expect(warnings.join('\n')).toMatch(/no longer held/);
  });

  it('never clears a marker that replaced the abandoned one between the check and the cleanup', async () => {
    const root = await temp();
    const dir = join(root, 'raced.lock');
    const marker = `${dir}.reclaim`;
    await plantStale(dir);
    await plantStale(marker);
    // A live reclaimer clears the abandoned marker first and takes the path with its own marker.
    reclaimSeams.afterAbandonedCheck = async () => {
      await rm(marker, { recursive: true, force: true });
      await mkdir(marker);
      await writeFile(join(marker, 'owner'), String(process.pid));
      await writeFile(join(marker, 'token'), 'replacement');
    };
    try {
      const isStale = vi.fn(async () => true);
      expect(await reclaimStaleLock(dir, isStale)).toBe(false);
      expect(isStale).not.toHaveBeenCalled();
    } finally { delete reclaimSeams.afterAbandonedCheck; }
    expect(await readFile(join(marker, 'token'), 'utf8')).toBe('replacement');
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect((await readdir(root)).sort()).toEqual(['raced.lock', 'raced.lock.reclaim']);
  });

  it('never removes a lock that replaced the stale one after it was judged stale', async () => {
    const root = await temp();
    const dir = join(root, 'replaced.lock');
    await plantStale(dir);
    await writeFile(join(dir, 'token'), 'stale');
    // The stale lock goes away and a live owner takes the path before the reclaimer removes "the stale lock".
    reclaimSeams.afterStaleCheck = async () => {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir);
      await writeFile(join(dir, 'owner'), String(process.pid));
      await writeFile(join(dir, 'token'), 'live');
    };
    try { expect(await reclaimStaleLock(dir, async () => true)).toBe(false); }
    finally { delete reclaimSeams.afterStaleCheck; }
    expect(await readFile(join(dir, 'token'), 'utf8')).toBe('live');
    expect((await readdir(root)).sort()).toEqual(['replaced.lock']);
  });

  it('removes neither the stale lock nor the marker once another reclaimer has taken its marker', async () => {
    const root = await temp();
    const dir = join(root, 'taken.lock');
    const marker = `${dir}.reclaim`;
    await plantStale(dir);
    const removed = await reclaimStaleLock(dir, async () => {
      // While this reclaimer asks, its marker is cleared and replaced by another reclaimer's.
      await rm(marker, { recursive: true, force: true });
      await mkdir(marker);
      await writeFile(join(marker, 'token'), 'other');
      return true;
    });
    expect(removed).toBe(false);
    expect((await stat(dir)).isDirectory()).toBe(true);
    expect(await readFile(join(marker, 'token'), 'utf8')).toBe('other');
  });

  it('times out, with backoff, on a stale lock it can never reclaim', async () => {
    const root = await temp();
    const dir = hostLockDir(root, 'test', 'stuck');
    await plantStale(dir);
    // A live reclaimer holds the marker for good: every reclaim attempt returns without progress.
    await mkdir(`${dir}.reclaim`);
    await writeFile(join(`${dir}.reclaim`, 'owner'), String(process.pid));
    const body = vi.fn(async () => undefined);
    const started = Date.now();
    await expect(withHostLock(root, 'test', 'stuck', body, 200)).rejects.toThrow('timed out waiting for the test session lock');
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(body).not.toHaveBeenCalled();
    expect((await stat(dir)).isDirectory()).toBe(true);
  });
});

