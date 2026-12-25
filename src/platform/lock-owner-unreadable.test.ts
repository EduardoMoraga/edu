import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lockTiming, withUsageLock } from '../brain/note-lock.js';
import { withHostLock } from './file-lock.js';

// An owner file that exists but cannot be read (EIO, a flaky share): its ownership is unknown, not gone.
const io = vi.hoisted(() => ({ fail: undefined as undefined | ((path: string) => boolean) }));
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const readFile = (async (path: Parameters<typeof actual.readFile>[0], options?: Parameters<typeof actual.readFile>[1]) => {
    if (typeof path === 'string' && io.fail?.(path)) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    return actual.readFile(path, options);
  }) as typeof actual.readFile;
  return { ...actual, readFile, default: { ...actual, readFile } };
});

const temps: string[] = [];
const wait = lockTiming.waitMs;
afterEach(async () => {
  io.fail = undefined; lockTiming.waitMs = wait;
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});
/** A lock held by a live process (this one) for longer than the stale age. */
async function plantLiveOld(dir: string) {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'owner'), String(process.pid));
  await writeFile(join(dir, 'token'), 'held');
  const old = new Date(Date.now() - 120_000);
  await utimes(dir, old, old);
}

describe('a lock whose owner cannot be read', () => {
  it('is never reclaimed by the brain usage lock: the waiter times out instead of becoming a second writer', async () => {
    const root = await mkdtemp(join(tmpdir(), 'edu-lock-eio-')); temps.push(root);
    const dir = join(root, 'state', 'locks', 'brain-usage.lock');
    await plantLiveOld(dir);
    io.fail = path => path.startsWith(dir) && path.endsWith('owner');
    lockTiming.waitMs = 300;
    const body = vi.fn(async () => 'entered');
    await expect(withUsageLock(root, body)).rejects.toThrow(/timed out waiting for the brain usage lock/);
    expect(body).not.toHaveBeenCalled();
    io.fail = undefined;
    // Once the owner reads again, it is the live holder it always was: still not reclaimed.
    await expect(withUsageLock(root, body)).rejects.toThrow(/timed out/);
    expect(body).not.toHaveBeenCalled();
  });

  it('is never reclaimed by a host lock either', async () => {
    const root = await mkdtemp(join(tmpdir(), 'edu-lock-eio-')); temps.push(root);
    await mkdir(join(root, 'state', 'locks'), { recursive: true });
    const body = vi.fn(async () => 'entered');
    // Find the host lock's directory by taking it once.
    let dir = '';
    await withHostLock(root, 'test', 'k', async () => { dir = (await import('node:fs')).readdirSync(join(root, 'state', 'locks')).map(name => join(root, 'state', 'locks', name))[0]!; });
    await plantLiveOld(dir);
    io.fail = path => path.startsWith(dir) && path.endsWith('owner');
    await expect(withHostLock(root, 'test', 'k', body, 300)).rejects.toThrow(/timed out/);
    expect(body).not.toHaveBeenCalled();
  });
});
