import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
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
  const leftovers = async (dir: string) => (await readdir(dir)).filter(name => name.endsWith('.tmp') || name.endsWith('.claim'));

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

  it('clears a claim left by a crashed writer, but waits on a live one and then reports EEXIST', async () => {
    noLinks();
    const target = join(root, 'L-claimed.md');
    await writeFile(`${target}.claim`, `999999999 ${Date.now() - 60_000}`);
    await exclusiveWrite(target, note('L-claimed'));
    expect(await readFile(target, 'utf8')).toBe(note('L-claimed'));
    expect(await leftovers(root)).toEqual([]);
    const busy = join(root, 'L-busy.md');
    await writeFile(`${busy}.claim`, `${process.pid} ${Date.now()}`);
    await expect(exclusiveWrite(busy, note('L-busy'))).rejects.toMatchObject({ code: 'EEXIST' });
    await expect(readFile(busy, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(`${busy}.claim`, 'utf8')).toContain(String(process.pid));
  });
});
