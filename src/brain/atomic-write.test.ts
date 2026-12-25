import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RENAME_BACKOFF_MS, atomicFs, atomicWrite, exclusiveWrite, resetNoteCache, scanLocation } from './store.js';
import { openBrain } from './brain.js';

const locked = (code = 'EPERM') => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'edu-atomic-'));
  vi.spyOn(atomicFs, 'sleep').mockResolvedValue(undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

describe('atomicWrite on a target another process holds open', () => {
  it('retries the rename with backoff on EPERM/EBUSY/EACCES and then succeeds', async () => {
    const target = join(root, 'H-note.md');
    await writeFile(target, 'old');
    const realRename = atomicFs.rename;
    const rename = vi.spyOn(atomicFs, 'rename')
      .mockRejectedValueOnce(locked('EPERM'))
      .mockRejectedValueOnce(locked('EBUSY'))
      .mockRejectedValueOnce(locked('EACCES'))
      .mockImplementation(realRename);

    await atomicWrite(target, 'new');

    expect(rename).toHaveBeenCalledTimes(4);
    expect(vi.mocked(atomicFs.sleep).mock.calls.map(([ms]) => ms)).toEqual(RENAME_BACKOFF_MS.slice(0, 3));
    expect(await readFile(target, 'utf8')).toBe('new');
    expect(await readdir(root)).toEqual(['H-note.md']);
  });

  it('throws after the backoff instead of writing over the target in place, keeping the old file and no temp', async () => {
    const target = join(root, 'H-note.md');
    await writeFile(target, 'old');
    const rename = vi.spyOn(atomicFs, 'rename').mockRejectedValue(locked('EPERM'));
    const writes = vi.spyOn(atomicFs, 'writeFile');

    await expect(atomicWrite(target, 'new content')).rejects.toMatchObject({ code: 'EPERM' });

    expect(rename).toHaveBeenCalledTimes(RENAME_BACKOFF_MS.length + 1);
    expect(RENAME_BACKOFF_MS.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(2000);
    // The only write went to the temp file, never to the target itself.
    expect(writes.mock.calls.map(([file]) => (typeof file === 'string' ? file : ''))).toEqual([expect.stringMatching(/H-note\.md\..+\.tmp$/)]);
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(await readdir(root)).toEqual(['H-note.md']);
  });

  it('keeps the previous file when the temp write itself fails (disk full)', async () => {
    const target = join(root, 'H-note.md');
    await writeFile(target, 'old');
    vi.spyOn(atomicFs, 'writeFile').mockRejectedValue(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
    const rename = vi.spyOn(atomicFs, 'rename');

    await expect(atomicWrite(target, 'new')).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(rename).not.toHaveBeenCalled();
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(await readdir(root)).toEqual(['H-note.md']);
  });

  it('does not retry errors that are not locks', async () => {
    vi.spyOn(atomicFs, 'rename').mockRejectedValue(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
    await expect(atomicWrite(join(root, 'x.md'), 'x')).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(atomicFs.sleep).not.toHaveBeenCalled();
    expect(await readdir(root)).toEqual([]);
  });
});

describe('usage tracking on read paths', () => {
  it('rewrites a used note at most once per minute and keeps counting across minutes', async () => {
    const location = { scope: 'project' as const, root };
    const brain = openBrain([location]);
    await brain.init(location);
    const lesson = await brain.write({ tier: 'transitive', kind: 'lesson', title: 'Lock aware writes', body: 'obsidian holds file handles' });
    const writes = vi.spyOn(atomicFs, 'writeFile');

    const t0 = new Date('2026-10-08T10:00:05Z');
    await brain.recordUse([lesson.meta.id], t0);
    await brain.recordUse([lesson.meta.id], new Date('2026-10-08T10:00:50Z'));
    expect(writes).toHaveBeenCalledTimes(1);
    expect((await brain.read(lesson.meta.id))?.meta.usage).toMatchObject({ uses: 1, lastUsed: t0.toISOString() });

    await brain.recordUse([lesson.meta.id], new Date('2026-10-08T10:01:00Z'));
    expect((await brain.read(lesson.meta.id))?.meta.usage).toMatchObject({ uses: 2, lastUsed: '2026-10-08T10:01:00.000Z' });

    writes.mockClear();
    await brain.recall('obsidian handles');
    await brain.recall('obsidian handles');
    expect(writes).toHaveBeenCalledTimes(1);
  });
});

describe('exclusiveWrite where hard links are unsupported (FAT, exFAT, some shares)', () => {
  const noLinks = (code = 'EPERM') => vi.spyOn(atomicFs, 'link').mockRejectedValue(Object.assign(new Error(`${code}: link`), { code }));
  const note = (id: string) => `---\nid: ${id}\ntier: transitive\nkind: lesson\ntitle: ${id}\n---\n\nbody\n`;
  const leftovers = async (dir: string) => (await readdir(dir)).filter(name => name.endsWith('.tmp') || /\.claim(\.|$)/.test(name));

  it('publishes the flushed file whole, keeps EEXIST, and leaves nothing behind', async () => {
    for (const code of ['EPERM', 'ENOTSUP']) {
      noLinks(code);
      const target = join(root, `L-${code}.md`);
      const order: string[] = [];
      const fsync = atomicFs.fsync;
      vi.spyOn(atomicFs, 'fsync').mockImplementation(async path => { order.push('fsync'); await fsync(path); });
      const rename = atomicFs.rename;
      vi.spyOn(atomicFs, 'rename').mockImplementation(async (from, to) => { order.push('rename'); await rename(from, to); });
      await exclusiveWrite(target, note(`L-${code}`));
      expect(await readFile(target, 'utf8')).toBe(note(`L-${code}`));
      expect(order).toEqual(['fsync', 'rename']);
      await expect(exclusiveWrite(target, 'other')).rejects.toMatchObject({ code: 'EEXIST' });
      expect(await readFile(target, 'utf8')).toBe(note(`L-${code}`));
      expect(await leftovers(root)).toEqual([]);
      vi.restoreAllMocks();
      vi.spyOn(atomicFs, 'sleep').mockResolvedValue(undefined);
    }
  });

  it('never shows a partial note when the write is interrupted, and the next write succeeds', async () => {
    noLinks();
    const brain = join(root, 'brain', '3-transitive');
    const target = join(brain, 'L-crash.md');
    const realWrite = atomicFs.writeFile;
    // The temp write dies halfway (power loss, full disk): half the bytes land, then the process "crashes".
    vi.spyOn(atomicFs, 'writeFile').mockImplementationOnce(async (path, content) => {
      await realWrite(path, (content as string).slice(0, 20), 'utf8');
      throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    });
    await expect(exclusiveWrite(target, note('L-crash'))).rejects.toMatchObject({ code: 'ENOSPC' });
    await expect(readFile(target, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    resetNoteCache();
    expect((await scanLocation({ scope: 'global', root })).notes.map(n => n.meta.id)).toEqual([]);
    await exclusiveWrite(target, note('L-crash'));
    expect(await readFile(target, 'utf8')).toBe(note('L-crash'));
  });

  const claimOf = (target: string) => `${target}.claim`;
  /** A claim as a writer leaves it: a directory with its owner record and token, optionally old. */
  async function plantClaim(target: string, owner: Record<string, unknown> | undefined, { ageMs = 0, placeholder }: { ageMs?: number; placeholder?: string } = {}) {
    const dir = claimOf(target);
    await mkdir(dir, { recursive: true });
    if (owner) { await writeFile(join(dir, 'owner'), JSON.stringify(owner)); await writeFile(join(dir, 'token'), String(owner.token)); }
    if (placeholder) await writeFile(join(dir, 'placeholder'), placeholder);
    if (ageMs) { const at = new Date(Date.now() - ageMs); await utimes(dir, at, at); }
    return dir;
  }
  const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid!;
  const owner = (pid: number, host = hostname()) => ({ pid, host, token: `t-${pid}-${host}`, at: new Date().toISOString() });

  it('never overwrites a file another writer created exclusively while this one was publishing', async () => {
    noLinks();
    const target = join(root, 'L-raced.md');
    let theirs: 'created' | 'refused' | undefined;
    const rename = atomicFs.rename;
    // Right before publication another process creates the path exclusively (no claim: a person, another tool).
    vi.spyOn(atomicFs, 'rename').mockImplementation(async (from, to) => {
      if (to === target && !theirs) {
        theirs = await writeFile(target, 'theirs', { flag: 'wx' }).then(() => 'created' as const, () => 'refused' as const);
      }
      await rename(from, to);
    });
    const ours = await exclusiveWrite(target, note('L-raced')).then(() => 'published', (error: NodeJS.ErrnoException) => error.code);
    // Exactly one of the two exclusive creates succeeds, and the file holds that one's content.
    if (theirs === 'created') { expect(ours).toBe('EEXIST'); expect(await readFile(target, 'utf8')).toBe('theirs'); }
    else { expect(theirs).toBe('refused'); expect(ours).toBe('published'); expect(await readFile(target, 'utf8')).toBe(note('L-raced')); }
    expect(await leftovers(root)).toEqual([]);
  });

  it('lets exactly one of several concurrent writers create the path', async () => {
    noLinks();
    const target = join(root, 'L-many.md');
    const results = await Promise.all(Array.from({ length: 6 }, (_, n) => exclusiveWrite(target, note(`L-${n}`)).then(() => n, () => -1)));
    const winners = results.filter(n => n >= 0);
    expect(winners).toHaveLength(1);
    expect(await readFile(target, 'utf8')).toBe(note(`L-${winners[0]}`));
    expect(await leftovers(root)).toEqual([]);
  });

  it('never takes a claim from a live writer, however old, nor from another host', async () => {
    noLinks();
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      const live = join(root, 'L-live.md');
      await plantClaim(live, owner(child.pid!), { ageMs: 10 * 60_000 });
      await expect(exclusiveWrite(live, note('L-live'))).rejects.toMatchObject({ code: 'EEXIST' });
      expect(JSON.parse(await readFile(join(claimOf(live), 'owner'), 'utf8')).pid).toBe(child.pid);
      const remote = join(root, 'L-remote.md');
      await plantClaim(remote, owner(deadPid(), 'another-machine'), { ageMs: 10 * 60_000 });
      await expect(exclusiveWrite(remote, note('L-remote'))).rejects.toMatchObject({ code: 'EEXIST' });
      await expect(readFile(remote, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { child.kill(); }
  });

  it('reclaims a claim whose writer is proven gone: a dead pid, or this pid from before this process started', async () => {
    noLinks();
    const dead = join(root, 'L-dead.md');
    await plantClaim(dead, owner(deadPid()));
    await exclusiveWrite(dead, note('L-dead'));
    expect(await readFile(dead, 'utf8')).toBe(note('L-dead'));
    // A previous process that had this pid: its claim predates this process.
    const reused = join(root, 'L-reused.md');
    const started = Date.now() - process.uptime() * 1000;
    await plantClaim(reused, { ...owner(process.pid), at: new Date(started - 60_000).toISOString() });
    await exclusiveWrite(reused, note('L-reused'));
    expect(await readFile(reused, 'utf8')).toBe(note('L-reused'));
    expect(await leftovers(root)).toEqual([]);
  });

  it('never takes a claim this pid made since it started with a token this copy did not issue (a worker, another module copy)', async () => {
    noLinks();
    const brain = join(root, 'brain', '3-transitive');
    await mkdir(brain, { recursive: true });
    const target = join(brain, 'L-sibling.md');
    // A live writer elsewhere in this process: its placeholder is created and recorded, its claim is fresh.
    await writeFile(target, '');
    const id = await stat(target, { bigint: true });
    await plantClaim(target, owner(process.pid), { placeholder: JSON.stringify({ dev: String(id.dev), ino: String(id.ino) }) });
    await expect(exclusiveWrite(target, note('L-sibling'))).rejects.toMatchObject({ code: 'EEXIST' });
    // Its placeholder and claim are untouched: it can still publish.
    expect((await stat(target)).size).toBe(0);
    expect(JSON.parse(await readFile(join(claimOf(target), 'owner'), 'utf8')).token).toBe(owner(process.pid).token);
  });

  it('keeps live claim tokens in one registry on globalThis shared by every copy of the module', async () => {
    noLinks();
    const target = join(root, 'L-registry.md');
    const registry = () => (globalThis as unknown as Record<symbol, Map<string, string> | undefined>)[Symbol.for('edu.brain.store.claimTokens')];
    let during: string | undefined;
    let token = '';
    const rename = atomicFs.rename;
    vi.spyOn(atomicFs, 'rename').mockImplementation(async (from, to) => {
      token = (await readFile(join(claimOf(target), 'token'), 'utf8')).trim();
      during = registry()?.get(token);
      await rename(from, to);
    });
    await exclusiveWrite(target, note('L-registry'));
    expect(during).toBe('live');
    expect(registry()?.get(token)).toBe('released');
    // A second copy of the module (a module reset, a second bundle chunk) sees the same registry object.
    const before = registry();
    vi.resetModules();
    await import('./store.js');
    expect(registry()).toBe(before);
  });

  it('records the placeholder as pending before creating it, and never removes an empty file on that alone', async () => {
    noLinks();
    const brain = join(root, 'brain', '3-transitive');
    await mkdir(brain, { recursive: true });
    const target = join(brain, 'L-pending.md');
    let recorded: unknown;
    const createEmpty = atomicFs.createEmpty;
    vi.spyOn(atomicFs, 'createEmpty').mockImplementation(async path => {
      recorded = JSON.parse(await readFile(join(claimOf(target), 'placeholder'), 'utf8'));
      return createEmpty(path);
    });
    await exclusiveWrite(target, note('L-pending'));
    expect(recorded).toMatchObject({ pendingAt: expect.any(Number) });
    vi.restoreAllMocks();
    noLinks();
    vi.spyOn(atomicFs, 'sleep').mockResolvedValue(undefined);
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    // A writer died with only its pending record; an empty file created at that very moment may be anyone's.
    const ambiguous = join(brain, 'L-ambiguous.md');
    await writeFile(ambiguous, '');
    await plantClaim(ambiguous, owner(deadPid()), { placeholder: JSON.stringify({ pendingAt: Date.now() }) });
    await expect(exclusiveWrite(ambiguous, note('L-ambiguous'))).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(ambiguous, 'utf8')).toBe('');
    expect(warn.mock.calls.some(([message]) => String(message).includes('was not removed'))).toBe(true);
    // Nothing was created yet when it died: the path is free and the write succeeds.
    const free = join(brain, 'L-free.md');
    await plantClaim(free, owner(deadPid()), { placeholder: JSON.stringify({ pendingAt: Date.now() }) });
    await exclusiveWrite(free, note('L-free'));
    expect(await readFile(free, 'utf8')).toBe(note('L-free'));
  });

  it('keeps a dead writer\'s claim while its placeholder record cannot be read or understood', async () => {
    noLinks();
    const brain = join(root, 'brain', '3-transitive');
    await mkdir(brain, { recursive: true });
    const target = join(brain, 'L-record.md');
    await writeFile(target, '');
    const id = await stat(target, { bigint: true });
    const dir = await plantClaim(target, owner(deadPid()));
    // A read error that is not ENOENT (here EISDIR): the identity may be there, so the claim stays.
    await mkdir(join(dir, 'placeholder'));
    await expect(exclusiveWrite(target, note('L-record'))).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await stat(dir).then(() => true, () => false)).toBe(true);
    // A record that does not parse: kept too.
    await rm(join(dir, 'placeholder'), { recursive: true });
    await writeFile(join(dir, 'placeholder'), '{"dev":');
    await expect(exclusiveWrite(target, note('L-record'))).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await stat(dir).then(() => true, () => false)).toBe(true);
    // Once the record reads, the dead writer's placeholder is cleared and the write goes through.
    await writeFile(join(dir, 'placeholder'), JSON.stringify({ dev: String(id.dev), ino: String(id.ino) }));
    await exclusiveWrite(target, note('L-record'));
    expect(await readFile(target, 'utf8')).toBe(note('L-record'));
    expect(await leftovers(brain)).toEqual([]);
  });

  it('recovers a claim a crash left incomplete, but only after a grace period', async () => {
    noLinks();
    const target = join(root, 'L-empty-claim.md');
    // mkdir succeeded, then the writer died before its owner record: no pid to check.
    const dir = await plantClaim(target, undefined);
    await expect(exclusiveWrite(target, note('L-empty-claim'))).rejects.toMatchObject({ code: 'EEXIST' });
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(dir, old, old);
    await exclusiveWrite(target, note('L-empty-claim'));
    expect(await readFile(target, 'utf8')).toBe(note('L-empty-claim'));
    expect(await leftovers(root)).toEqual([]);
  });

  it('clears the empty placeholder of a writer that died mid-publish, and never anyone else\'s file', async () => {
    noLinks();
    const brain = join(root, 'brain', '3-transitive');
    await mkdir(brain, { recursive: true });
    const target = join(brain, 'L-half.md');
    await writeFile(target, '');
    const id = await stat(target, { bigint: true });
    await plantClaim(target, owner(deadPid()), { placeholder: JSON.stringify({ dev: String(id.dev), ino: String(id.ino) }) });
    // Until then, the claimed empty placeholder is not a note (and not a problem) for readers.
    resetNoteCache();
    const scan = await scanLocation({ scope: 'global', root });
    expect(scan.notes).toEqual([]);
    expect(scan.problems).toEqual([]);
    await exclusiveWrite(target, note('L-half'));
    expect(await readFile(target, 'utf8')).toBe(note('L-half'));
    // An empty file the dead writer did not record (a person's) is left alone: the write reports EEXIST.
    const theirs = join(brain, 'L-theirs.md');
    await writeFile(theirs, '');
    await plantClaim(theirs, owner(deadPid()), { placeholder: JSON.stringify({ dev: '1', ino: '2' }) });
    await expect(exclusiveWrite(theirs, note('L-theirs'))).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readFile(theirs, 'utf8')).toBe('');
  });

  it('releases only its own claim', async () => {
    noLinks();
    const target = join(root, 'L-mine.md');
    const rename = atomicFs.rename;
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    // While this writer publishes, its claim is replaced by another writer's (a reclaim it lost).
    vi.spyOn(atomicFs, 'rename').mockImplementation(async (from, to) => {
      await rm(claimOf(target), { recursive: true, force: true });
      await plantClaim(target, owner(process.pid, 'other-writer'));
      await rename(from, to);
    });
    await exclusiveWrite(target, note('L-mine'));
    expect(JSON.parse(await readFile(join(claimOf(target), 'owner'), 'utf8')).host).toBe('other-writer');
    expect(warn.mock.calls.some(([message]) => String(message).includes('no longer held'))).toBe(true);
  });
});
