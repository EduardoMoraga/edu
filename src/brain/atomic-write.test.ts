import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RENAME_BACKOFF_MS, atomicFs, atomicWrite } from './store.js';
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
