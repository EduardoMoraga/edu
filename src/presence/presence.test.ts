import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHEIL_REMOTE } from '../profile/profile.js';
import { LIVE_MS, listPresence, startHeartbeat, touchPresence } from './presence.js';

const dirs: string[] = [];
async function home() { const path = await mkdtemp(join(tmpdir(), 'edu-presence-')); dirs.push(path); return path; }
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const at = (iso: string) => new Date(iso);

describe('touchPresence', () => {
  it('registers an agent in the profile home with its host and process', async () => {
    const eduHome = await home();
    const record = await touchPresence({ EDU_HOME: eduHome }, 'claude', at('2026-11-20T10:00:00Z'));
    expect(record).toEqual({ agent: 'claude', profile: 'personal', host: hostname(), pid: process.pid, startedAt: '2026-11-20T10:00:00.000Z', seenAt: '2026-11-20T10:00:00.000Z' });
    expect(JSON.parse(await readFile(join(eduHome, 'state', 'presence', 'claude.json'), 'utf8'))).toEqual(record);
    expect(await readdir(join(eduHome, 'state', 'presence'))).toEqual(['claude.json']);
  });

  it('keeps startedAt on a heartbeat of the same process and restarts it for another', async () => {
    const eduHome = await home();
    const env = { EDU_HOME: eduHome };
    await touchPresence(env, 'codex', at('2026-11-20T10:00:00Z'));
    const beat = await touchPresence(env, 'codex', at('2026-11-20T10:01:00Z'));
    expect(beat).toMatchObject({ startedAt: '2026-11-20T10:00:00.000Z', seenAt: '2026-11-20T10:01:00.000Z' });

    const file = join(eduHome, 'state', 'presence', 'codex.json');
    await writeFile(file, JSON.stringify({ ...beat, pid: process.pid + 1 }));
    expect(await touchPresence(env, 'codex', at('2026-11-20T10:02:00Z'))).toMatchObject({ startedAt: '2026-11-20T10:02:00.000Z' });
  });

  it('records the profile the session home belongs to', async () => {
    const eduHome = await home();
    await writeFile(join(eduHome, 'profile.json'), JSON.stringify({ id: 'cheil', home: eduHome, brain: join(eduHome, 'brain'), remote: CHEIL_REMOTE }));
    expect(await touchPresence({ EDU_HOME: eduHome }, 'pi')).toMatchObject({ profile: 'cheil' });
  });
});

describe('listPresence', () => {
  it('marks an agent live for two minutes after it was seen', async () => {
    const eduHome = await home();
    const env = { EDU_HOME: eduHome };
    const seen = at('2026-11-20T10:00:00Z');
    await touchPresence(env, 'claude', seen);
    const after = (ms: number) => new Date(seen.getTime() + ms);
    expect((await listPresence(env, after(0)))[0]).toMatchObject({ agent: 'claude', live: true });
    expect((await listPresence(env, after(LIVE_MS)))[0]).toMatchObject({ live: true });
    expect((await listPresence(env, after(LIVE_MS + 1)))[0]).toMatchObject({ live: false });
  });

  it('lists every registered agent in a stable order and skips files that are not records', async () => {
    const eduHome = await home();
    const env = { EDU_HOME: eduHome };
    const now = at('2026-11-20T10:00:00Z');
    await touchPresence(env, 'opencode', now);
    await touchPresence(env, 'claude', now);
    await touchPresence(env, 'cli', now);
    const dir = join(eduHome, 'state', 'presence');
    await writeFile(join(dir, 'broken.json'), '{ not json');
    await writeFile(join(dir, 'stranger.json'), JSON.stringify({ agent: 'gpt', profile: 'personal', host: 'h', pid: 1, startedAt: now.toISOString(), seenAt: now.toISOString() }));
    await writeFile(join(dir, 'notes.txt'), 'ignored');
    expect((await listPresence(env, now)).map(entry => entry.agent)).toEqual(['cli', 'claude', 'opencode']);
  });

  it('is empty when nobody registered', async () => {
    expect(await listPresence({ EDU_HOME: await home() })).toEqual([]);
  });
});

describe('startHeartbeat', () => {
  it('registers at start, refreshes on a timer that never keeps the process alive, and stops', async () => {
    const eduHome = await home();
    const env = { EDU_HOME: eduHome };
    const interval = vi.spyOn(globalThis, 'setInterval');
    const stop = await startHeartbeat(env, 'claude', 25);
    const first = (await listPresence(env))[0]!;
    expect(first.agent).toBe('claude');
    expect(interval.mock.results[0]!.value.hasRef()).toBe(false);
    await vi.waitFor(async () => expect(Date.parse((await listPresence(env))[0]!.seenAt)).toBeGreaterThan(Date.parse(first.seenAt)));
    expect((await listPresence(env))[0]!.startedAt).toBe(first.startedAt);
    await stop();
    const stopped = (await listPresence(env))[0]!.seenAt;
    await new Promise(resolve => setTimeout(resolve, 100));
    expect((await listPresence(env))[0]!.seenAt).toBe(stopped);
  });

  it('keeps going when a refresh fails', async () => {
    const eduHome = await home();
    await mkdir(join(eduHome, 'state'), { recursive: true });
    await writeFile(join(eduHome, 'state', 'presence'), 'a file where the folder should be');
    const stop = await startHeartbeat({ EDU_HOME: eduHome }, 'claude', 25);
    expect(stop).toBeTypeOf('function');
    await stop();
  });
});
