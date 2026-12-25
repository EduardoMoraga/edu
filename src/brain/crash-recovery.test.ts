import { mkdir, mkdtemp, readFile, readdir, realpath, rm as removeTree, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, posix, win32 } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrainLocation } from '../core/contracts.js';
import { openBrain } from './brain.js';
import { readLedger, resetLedgerCache } from './ledger.js';
import { brainPath } from './location.js';
import { withUsageLock } from './note-lock.js';
import { fromIntentPath, toIntentPath } from './move-intent.js';
import { atomicFs, resetNoteCache } from './store.js';

// A crash is the process dying between two steps: the step after the failure point never runs. `rm` is the
// cleanup or final step in both compound changes, so failing it (and the step before it) leaves that state.
const crash = vi.hoisted(() => ({ rm: undefined as undefined | ((path: string) => boolean), read: undefined as undefined | ((path: string) => boolean) }));
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rm: typeof actual.rm = async (path, options) => {
    if (crash.rm?.(String(path))) throw Object.assign(new Error('process killed'), { code: 'EINTR' });
    return actual.rm(path, options);
  };
  // A read that fails (EIO on a flaky disk or share) is not the same as a missing file.
  const readFile = (async (path: Parameters<typeof actual.readFile>[0], options?: Parameters<typeof actual.readFile>[1]) => {
    if (typeof path === 'string' && crash.read?.(path)) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    return actual.readFile(path, options);
  }) as typeof actual.readFile;
  return { ...actual, rm, readFile, default: { ...actual, rm, readFile } };
});

const dirs: string[] = [];
afterEach(async () => {
  crash.rm = undefined; crash.read = undefined; vi.restoreAllMocks(); resetNoteCache(); resetLedgerCache();
  await Promise.all(dirs.splice(0).map(path => removeTree(path, { recursive: true, force: true })));
});
const exists = (path: string) => readFile(path).then(() => true, () => false);
const restart = () => { crash.rm = undefined; crash.read = undefined; vi.restoreAllMocks(); resetNoteCache(); resetLedgerCache(); };

async function setup() {
  const base = await mkdtemp(join(tmpdir(), 'edu-crash-')); dirs.push(base);
  const project: BrainLocation = { scope: 'project', root: join(base, 'project', '.edu') };
  const global: BrainLocation = { scope: 'global', root: join(base, 'home', '.edu') };
  await openBrain([project, global]).init(project); await openBrain([global]).init(global);
  return { project, global, brain: () => openBrain([project, global]) };
}
const intents = async (loc: BrainLocation) => readdir(join(brainPath(loc), '.edu-local', 'moves')).catch(() => []);

describe('a supersession interrupted between creating the new decision and reverting the old one', () => {
  async function interrupted() {
    const env = await setup();
    const old = await env.brain().write({ tier: 'transitive', kind: 'decision', title: 'Use MySQL', body: 'MySQL for orders.' });
    const rename = atomicFs.rename;
    vi.spyOn(atomicFs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === old.path) throw Object.assign(new Error('process killed'), { code: 'EIO' });
      return rename(from, to);
    });
    crash.rm = path => path.includes('use-postgres');
    await expect(env.brain().write({ tier: 'transitive', kind: 'decision', title: 'Use Postgres', body: 'Postgres for orders.', supersedes: old.meta.id })).rejects.toThrow();
    restart();
    return { ...env, old };
  }

  it('reads deterministically as one active decision, refuses a second successor, and maintain writes the revert', async () => {
    const { project, brain, old } = await interrupted();
    // On disk the crash left both decisions active.
    expect(await readFile(old.path, 'utf8')).toMatch(/status: active/);
    const successor = (await brain().read('D-use-postgres'))!;
    expect(successor.meta).toMatchObject({ status: 'active', supersedes: old.meta.id });
    // Readers already see the old one reverted by its successor.
    expect((await brain().read(old.meta.id))?.meta).toMatchObject({ status: 'reverted', superseded_by: successor.meta.id });
    await expect(brain().write({ tier: 'transitive', kind: 'decision', title: 'Use SQLite', body: 'x', supersedes: old.meta.id })).rejects.toThrow('only an existing active decision');

    const report = await brain().maintain();
    expect(report.changed).toContain(old.meta.id);
    resetNoteCache();
    const disk = await readFile(old.path, 'utf8');
    expect(disk).toMatch(/status: reverted/);
    expect(disk).toContain(`superseded_by: ${successor.meta.id}`);
    const catalog = await readFile(join(brainPath(project), '0-index', 'catalog.md'), 'utf8');
    expect(catalog).toContain(successor.meta.id);
    expect(catalog).not.toContain('Use MySQL');
    // Settled once: a second run changes nothing.
    expect((await brain().maintain()).changed).not.toContain(old.meta.id);
  });

  it('keeps the intent while a decision is quarantined, and completes it once it validates again', async () => {
    const { project, brain, old } = await interrupted();
    const successor = (await brain().read('D-use-postgres'))!;
    const recorded = async () => readdir(join(brainPath(project), '.edu-local', 'supersessions')).catch(() => []);
    const valid = await readFile(successor.path, 'utf8');
    // Mid-edit, the successor's frontmatter does not parse: it is quarantined, not gone.
    await writeFile(successor.path, valid.replace(/^---\n/, '---\nid: [unclosed\n'));
    resetNoteCache();
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain();
    expect(await recorded()).toHaveLength(1);
    expect(await readFile(old.path, 'utf8')).toMatch(/status: active/);
    expect(warn.mock.calls.some(([message]) => String(message).includes('quarantined'))).toBe(true);
    await writeFile(successor.path, valid);
    resetNoteCache();
    await brain().maintain();
    resetNoteCache();
    expect(await readFile(old.path, 'utf8')).toMatch(/status: reverted/);
    expect(await recorded()).toEqual([]);
  });

  it('keeps the intent while a decision cannot be read, and completes it once it can', async () => {
    const { project, brain, old } = await interrupted();
    const successor = (await brain().read('D-use-postgres'))!;
    const recorded = async () => readdir(join(brainPath(project), '.edu-local', 'supersessions')).catch(() => []);
    expect(await recorded()).toHaveLength(1);
    resetNoteCache();
    // EIO (or EBUSY on Windows) on the successor while maintain lists the brain; its persistent cache cannot help.
    crash.read = path => path === successor.path || path.endsWith('notes-cache.json');
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain().catch(() => undefined);
    crash.read = undefined;
    resetNoteCache();
    expect(await readFile(old.path, 'utf8')).toMatch(/status: active/);
    expect(await recorded()).toHaveLength(1);
    expect(warn.mock.calls.some(([message]) => String(message).includes('kept for a later run'))).toBe(true);
    // Readers still see one active decision until the revert is written.
    expect((await brain().read(old.meta.id))?.meta).toMatchObject({ status: 'reverted', superseded_by: successor.meta.id });
    await brain().maintain();
    resetNoteCache();
    expect(await readFile(old.path, 'utf8')).toMatch(/status: reverted/);
    expect(await recorded()).toEqual([]);
  });
});

describe('decisions an import links by supersedes (historical)', () => {
  it('are shown and kept exactly as imported: only a supersession Edu recorded is completed', async () => {
    const { brain } = await setup();
    const old = await brain().write({ tier: 'transitive', kind: 'decision', title: 'Use Redis', body: 'Cache in Redis.', historical: true });
    const next = await brain().write({ tier: 'transitive', kind: 'decision', title: 'Use Valkey', body: 'Cache in Valkey.', supersedes: old.meta.id, historical: true });
    expect(next.meta.supersedes).toBe(old.meta.id);
    expect((await brain().read(old.meta.id))?.meta.status).toBe('active');
    const report = await brain().maintain();
    expect(report.changed).not.toContain(old.meta.id);
    resetNoteCache();
    expect(await readFile(old.path, 'utf8')).toMatch(/status: active/);
    expect((await brain().read(old.meta.id))?.meta.status).toBe('active');
  });
});

describe('a move interrupted after the copy, before the source was removed', () => {
  async function interrupted() {
    const env = await setup();
    const note = await env.brain().write({ tier: 'transitive', kind: 'lesson', title: 'Pin the Node runtime', body: 'Pin Node 22 in CI.' });
    await env.brain().recordUse([note.meta.id], new Date('2026-11-01T10:00:00Z'));
    crash.rm = path => path === note.path;
    await expect(env.brain().move(note.meta.id, env.global.root)).rejects.toThrow('process killed');
    restart();
    const copy = join(brainPath(env.global), '3-transitive', basename(note.path));
    return { ...env, note, copy };
  }

  it('leaves a recorded intent, reads one note, and maintain completes the move', async () => {
    const { project, global, brain, note, copy } = await interrupted();
    expect(await exists(note.path)).toBe(true);
    expect(await exists(copy)).toBe(true);
    expect(await intents(project)).toHaveLength(1);
    expect((await brain().read(note.meta.id))?.path).toBe(note.path);

    await brain().maintain();
    expect(await exists(note.path)).toBe(false);
    expect(await exists(copy)).toBe(true);
    expect(await intents(project)).toEqual([]);
    expect((await readLedger(global.root)).notes[note.meta.id]).toBeTruthy();
    expect((await readLedger(project.root)).notes[note.meta.id]).toBeUndefined();
    expect((await brain().read(note.meta.id))?.path).toBe(copy);
  });

  it('is settled by retrying the move, which then reports the note already there', async () => {
    const { project, global, brain, note, copy } = await interrupted();
    await expect(brain().move(note.meta.id, global.root)).rejects.toThrow('already in the global brain');
    expect(await exists(note.path)).toBe(false);
    expect(await readFile(copy, 'utf8')).toContain('Pin Node 22 in CI.');
    expect(await intents(project)).toEqual([]);
  });

  it('keeps the source when readers saw it and it changed after the crash, and removes the stale copy', async () => {
    const { project, brain, note, copy } = await interrupted();
    await brain().update(note.meta.id, {}, 'Pin Node 24 in CI.');
    await brain().maintain();
    expect(await exists(copy)).toBe(false);
    expect(await readFile(note.path, 'utf8')).toContain('Pin Node 24 in CI.');
    expect(await intents(project)).toEqual([]);
  });

  it('keeps an independent edit of the copy and removes only the untouched source', async () => {
    const { project, brain, note, copy } = await interrupted();
    // The global copy is edited on its own (another brain view, or a sync) before recovery runs.
    await writeFile(copy, (await readFile(copy, 'utf8')).replace('Pin Node 22 in CI.', 'Pin Node 22 in CI and on the desktop.'));
    resetNoteCache();
    await brain().maintain();
    expect(await readFile(copy, 'utf8')).toContain('and on the desktop');
    expect(await exists(note.path)).toBe(false);
    expect(await intents(project)).toEqual([]);
    expect((await brain().read(note.meta.id))?.body).toContain('and on the desktop');
  });

  it('keeps both copies and the intent when both sides were edited, and says so', async () => {
    const { project, brain, note, copy } = await interrupted();
    await writeFile(copy, (await readFile(copy, 'utf8')).replace('Pin Node 22 in CI.', 'Global edit.'));
    await writeFile(note.path, (await readFile(note.path, 'utf8')).replace('Pin Node 22 in CI.', 'Project edit.'));
    resetNoteCache();
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain();
    expect(await readFile(copy, 'utf8')).toContain('Global edit.');
    expect(await readFile(note.path, 'utf8')).toContain('Project edit.');
    expect(await intents(project)).toHaveLength(1);
    expect(warn.mock.calls.some(([message]) => /both .* changed since the copy/.test(String(message)))).toBe(true);
  });

  it('keeps the intent and both files when a copy cannot be read, and settles once it can', async () => {
    const { project, brain, note, copy } = await interrupted();
    crash.read = path => path === copy;
    vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain().catch(() => undefined);
    crash.read = undefined;
    expect(await exists(note.path)).toBe(true);
    expect(await exists(copy)).toBe(true);
    expect(await intents(project)).toHaveLength(1);
    resetNoteCache();
    await brain().maintain();
    expect(await exists(note.path)).toBe(false);
    expect(await intents(project)).toEqual([]);
  });

  it('keeps the intent and both ledgers unchanged when a copy no longer validates, and settles once it does', async () => {
    const { project, global, brain, note, copy } = await interrupted();
    const valid = await readFile(copy, 'utf8');
    // A half-edited copy: its frontmatter does not parse, so it may still be this note.
    await writeFile(copy, valid.replace(/^---\n/, '---\nid: [unclosed\n'));
    resetNoteCache(); resetLedgerCache();
    const ledgers = async () => [(await readLedger(project.root)).notes[note.meta.id], (await readLedger(global.root)).notes[note.meta.id]];
    const before = await ledgers();
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain();
    expect(await exists(note.path)).toBe(true);
    expect(await exists(copy)).toBe(true);
    expect(await intents(project)).toHaveLength(1);
    resetLedgerCache();
    expect(await ledgers()).toEqual(before);
    expect(warn.mock.calls.some(([message]) => String(message).includes('not a valid note'))).toBe(true);
    // Once the copy validates again it is this note, untouched since the copy: the move completes.
    await writeFile(copy, valid);
    resetNoteCache();
    await brain().maintain();
    expect(await exists(note.path)).toBe(false);
    expect(await intents(project)).toEqual([]);
  });

  it('records brain-relative paths, so another spelling of the same folder still settles it', async () => {
    const { project, note } = await interrupted();
    const [name] = await intents(project);
    const stored = JSON.parse(await readFile(join(brainPath(project), '.edu-local', 'moves', name!), 'utf8')) as Record<string, string>;
    expect(stored).toMatchObject({ id: note.meta.id, from: `3-transitive/${basename(note.path)}`, to: `3-transitive/${basename(note.path)}`, target: 'global' });
  });

  it('never removes a file an intent names outside the brain', async () => {
    const { project, brain } = await setup();
    const outside = join(project.root, '..', 'keep.md');
    await writeFile(outside, '---\nid: L-x\n---\n');
    const dir = join(brainPath(project), '.edu-local', 'moves');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'forged.json'), JSON.stringify({ id: 'L-x', from: outside, to: outside, at: '' }));
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => undefined);
    await brain().maintain();
    expect(await exists(outside)).toBe(true);
    expect(warn.mock.calls.some(([message]) => String(message).includes('not a move Edu recorded'))).toBe(true);
  });
});

describe('rebuildIndex and edu sync', () => {
  it('waits for the usage lock sync holds, so it never replaces the index a sync just brought in', async () => {
    const { project } = await setup();
    const brain = openBrain([project]);
    await brain.write({ tier: 'transitive', kind: 'lesson', title: 'Local lesson', body: 'x' });
    const index = join(brainPath(project), '0-index', 'INDEX.md');
    let rebuilt = false;
    let rebuild!: Promise<void>;
    // What `edu sync` does under its brain lock: merge notes (and the index) from the remote.
    await withUsageLock(await realpath(project.root), async () => {
      rebuild = brain.rebuildIndex().then(() => { rebuilt = true; });
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(rebuilt).toBe(false);
      await writeFile(join(brainPath(project), '3-transitive', 'L-synced.md'), '---\nid: L-synced\ntier: transitive\nkind: lesson\ntitle: Synced lesson\nstatus: candidate\ntags: []\nlinks: []\ncreated: 2026-12-01T00:00:00.000Z\nupdated: 2026-12-01T00:00:00.000Z\nsource: user\n---\n\nfrom the remote\n');
      await writeFile(index, '# Brain index\n\n(synced)\n');
    });
    await rebuild;
    expect(rebuilt).toBe(true);
    // The rebuild ran after the sync: it lists the merged note instead of overwriting the index without it.
    expect(await readFile(index, 'utf8')).toContain('Synced lesson');
    // No nested-lock deadlock: maintain rebuilds the index itself.
    await expect(brain.maintain()).resolves.toMatchObject({ indexRebuilt: true });
  });
});

describe('move intent paths under Windows path rules (path.win32, on any OS)', () => {
  const brain = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\edu-crash-x\\home\\.edu\\brain';
  const file = `${brain}\\3-transitive\\L-pin-the-node-runtime.md`;

  it('stores a path relative to its brain folder, /-separated, and resolves it back under the same folder', () => {
    expect(toIntentPath(brain, file, win32)).toBe('3-transitive/L-pin-the-node-runtime.md');
    expect(fromIntentPath(brain, '3-transitive/L-pin-the-node-runtime.md', win32)).toBe(file);
    // Drive letters and case differ between spellings of one folder on Windows; relative paths do not care.
    expect(toIntentPath(brain.toLowerCase(), file, win32)).toBe('3-transitive/L-pin-the-node-runtime.md');
    expect(fromIntentPath(brain.replace('C:', 'c:'), '3-transitive/L-pin-the-node-runtime.md', win32)?.toLowerCase()).toBe(file.toLowerCase());
  });

  it('never stores or resolves a path that leaves the brain, whatever its Windows spelling', () => {
    // The CI failure: an absolute path joined onto the brain folder.
    expect(win32.join(brain, '3-transitive', file)).toBe(`${brain}\\3-transitive\\${file}`);
    expect(fromIntentPath(brain, file, win32)).toBeUndefined();
    expect(toIntentPath(brain, 'D:\\other\\L-x.md', win32)).toBeUndefined();
    expect(toIntentPath(brain, brain, win32)).toBeUndefined();
    expect(toIntentPath(brain, `${brain}\\..\\EDU.md`, win32)).toBeUndefined();
    for (const forged of ['C:\\Windows\\win.ini', 'C:Windows\\win.ini', 'c:/Windows/win.ini', '\\\\server\\share\\x.md', '/etc/passwd',
      '3-transitive\\..\\..\\EDU.md', '3-transitive/../../EDU.md', '../brain/x.md', '3-transitive//x.md', './x.md', '', 'x\0.md']) {
      expect(fromIntentPath(brain, forged, win32), forged).toBeUndefined();
    }
    expect(fromIntentPath(brain, 42, win32)).toBeUndefined();
  });

  it('agrees with POSIX rules where a backslash is an ordinary character', () => {
    expect(toIntentPath('/b/brain', '/b/brain/3-transitive/L-x.md', posix)).toBe('3-transitive/L-x.md');
    expect(fromIntentPath('/b/brain', '3-transitive\\..\\x.md', posix)).toBeUndefined();
    expect(fromIntentPath('/b/brain', '3-transitive/L-x.md', posix)).toBe('/b/brain/3-transitive/L-x.md');
  });
});
