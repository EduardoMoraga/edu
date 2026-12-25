import { execFileSync } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { appendLog, journalName } from '../brain/catalog.js';
import { parseMarkdownLenient, serializeMarkdown } from '../brain/frontmatter.js';
import { feedbackUsage, isVerifiedLesson } from '../brain/learning.js';
import { logLockDir } from '../brain/note-lock.js';
import { CHEIL_REMOTE } from '../profile/profile.js';
import { REBASE_MARKER, REBASE_NONCE, conflictBranches, ensureRepoFiles, feedbackOf, isAppendOnly, isEduBase, isEmptySession, isGenerated, mergeAppendOnly, mergeCounters, remoteUrl, syncBrain, trackedConflictCopies, withoutCounters } from './sync.js';

const env = { ...process.env, GIT_AUTHOR_NAME: 'Edu', GIT_AUTHOR_EMAIL: 'edu@example.com', GIT_COMMITTER_NAME: 'Edu', GIT_COMMITTER_EMAIL: 'edu@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();

const note = (body: string, uses = 1) => `---\nid: D-x\ntitle: X\nupdated: 2026-11-0${uses}T00:00:00Z\nusage:\n  uses: ${uses}\n  lastUsed: 2026-11-0${uses}T00:00:00Z\n---\n\n${body}\n`;

let root: string;
let a: { vault: string; home: string };
let b: { vault: string; home: string };

function machine(name: string) {
  const vault = join(root, name, 'Edu');
  git(root, 'clone', '-q', join(root, 'remote.git'), vault);
  const home = join(root, name, '.edu');
  mkdirSync(home, { recursive: true });
  symlinkSync(join(vault, '01-CONOCIMIENTO'), join(home, 'brain'), 'junction');
  return { vault, home };
}
const write = (m: { vault: string }, path: string, text: string) => {
  mkdirSync(join(m.vault, path, '..'), { recursive: true });
  writeFileSync(join(m.vault, path), text);
};
const read = (m: { vault: string }, path: string) => readFileSync(join(m.vault, path), 'utf8');
const sync = (m: { home: string }, host: string, cloud = false) => syncBrain({ eduHome: m.home, host, cloud, env });

// The seeded remote is built once per file and copied per test: on Windows every git spawn costs, and the
// per-test setup must stay well inside the hook timeout.
let template: string;
beforeAll(() => {
  template = mkdtempSync(join(tmpdir(), 'edu-sync-template-'));
  env.GIT_CONFIG_GLOBAL = join(template, 'gitconfig');
  writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  git(template, 'init', '-q', '--bare', '-b', 'main', 'remote.git');
  const seed = join(template, 'seed');
  git(template, 'init', '-q', '-b', 'main', seed);
  mkdirSync(join(seed, '01-CONOCIMIENTO', '0-index'), { recursive: true });
  mkdirSync(join(seed, '01-CONOCIMIENTO', '1-canonical'), { recursive: true });
  writeFileSync(join(seed, '01-CONOCIMIENTO', '0-index', 'INDEX.md'), 'Generated: 0\n');
  writeFileSync(join(seed, '01-CONOCIMIENTO', '1-canonical', 'D-x.md'), note('first'));
  git(seed, 'add', '-A');
  git(seed, 'commit', '-qm', 'seed');
  git(seed, 'push', '-q', join(template, 'remote.git'), 'main');
});
afterAll(() => rmSync(template, { recursive: true, force: true }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'edu-sync-'));
  env.GIT_CONFIG_GLOBAL = join(root, 'gitconfig');
  writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  cpSync(join(template, 'remote.git'), join(root, 'remote.git'), { recursive: true });
  a = machine('a');
  b = machine('b');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('edu sync', () => {
  it('publishes one machine\'s edit to the other', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-y.md', note('new'));
    expect((await sync(a, 'a')).state).toBe('ok');
    expect((await sync(b, 'b')).state).toBe('ok');
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-y.md')).toContain('new');
    expect(git(b.vault, 'log', '-1', '--format=%s')).toMatch(/^chore: auto-sync from a /);
  });

  it('never stops on a generated index: upstream wins', async () => {
    write(a, '01-CONOCIMIENTO/0-index/INDEX.md', 'Generated: A\n');
    write(a, '01-CONOCIMIENTO/1-canonical/D-a.md', note('from a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/0-index/INDEX.md', 'Generated: B\n');
    write(b, '01-CONOCIMIENTO/1-canonical/D-b.md', note('from b'));
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(result.resolved).toEqual(['01-CONOCIMIENTO/0-index/INDEX.md']);
    expect(read(b, '01-CONOCIMIENTO/0-index/INDEX.md')).toBe('Generated: A\n');
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-a.md')).toContain('from a');
    expect(git(b.vault, 'status', '-sb')).toBe('## main...origin/main');
  });

  it('merges the largest usage counters and latest dates', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('first', 2));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('first', 3));
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-x.md')).toBe(note('first', 3));
    expect(git(b.vault, 'show', 'origin/main:01-CONOCIMIENTO/1-canonical/D-x.md')).toContain('uses: 3');
  });

  it('names a conflict copy after the file when the note id is not text', async () => {
    const odd = (body: string) => `---\nid:\n  nested: true\ntitle: X\n---\n\n${body}\n`;
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', odd('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', odd('edited on b'));
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    const copy = read(b, result.conflictCopies![0]!.local);
    expect(copy).toContain('conflict_of: 01-CONOCIMIENTO/1-canonical/D-x');
    expect(copy).not.toContain('[object Object]');
  });

  it('publishes both versions of a real conflict and every unrelated local note', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-local.md', note('only on b'));
    git(b.vault, 'add', '-A');
    git(b.vault, 'commit', '-qm', 'local note before the conflict');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(result.branch).toMatch(/^sync-conflict\/b-[0-9a-f]+$/);
    expect(git(b.vault, 'ls-remote', '--heads', 'origin', result.branch!)).not.toBe('');
    expect(git(b.vault, 'show', `${result.branch}:01-CONOCIMIENTO/1-canonical/D-x.md`)).toContain('edited on b');
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-x.md')).toContain('edited on a');
    expect(result.conflictCopies).toHaveLength(1);
    const copy = result.conflictCopies![0]!.local;
    expect(copy).toMatch(/D-x\.conflict-b-[0-9a-f]+\.md$/);
    expect(read(b, copy)).toContain('edited on b');
    expect(read(b, copy)).toContain('conflict_of: D-x');
    expect(read(b, copy)).toMatch(/id: D-x-conflict-b-[0-9a-f]+/);
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-local.md')).toContain('only on b');
    expect(git(b.vault, 'show', `origin/main:${copy}`)).toContain('edited on b');
    expect(git(b.vault, 'status', '-sb')).toBe('## main...origin/main');
    write(b, '01-CONOCIMIENTO/1-canonical/D-z.md', note('later'));
    expect((await sync(b, 'b')).state).toBe('ok');
    expect((await sync(a, 'a')).state).toBe('ok');
    expect(read(a, '01-CONOCIMIENTO/1-canonical/D-z.md')).toContain('later');
    expect(read(a, copy)).toContain('edited on b');
    expect(await trackedConflictCopies(b.vault, env)).toEqual([{ path: '01-CONOCIMIENTO/1-canonical/D-x.md', local: copy }]);
  });

  it('keeps both notes when two machines add the same title and path', async () => {
    const path = '01-CONOCIMIENTO/1-canonical/D-new.md';
    write(a, path, note('new from a'));
    write(b, path, note('new from b'));
    await sync(a, 'a');
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(read(b, path)).toContain('new from a');
    const copy = result.conflictCopies![0]!.local;
    expect(read(b, copy)).toContain('new from b');
    expect(git(b.vault, 'show', `origin/main:${copy}`)).toContain('new from b');
  });

  it('resolves a generated-file conflict in the same rebase as a real note conflict', async () => {
    const index = '01-CONOCIMIENTO/0-index/INDEX.md';
    write(a, index, 'Generated: A\n');
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('from a'));
    await sync(a, 'a');
    write(b, index, 'Generated: B\n');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('from b'));
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(result.resolved).toContain(index);
    expect(result.conflictCopies).toHaveLength(1);
    expect(read(b, index)).toBe('Generated: A\n');
    expect(read(b, result.conflictCopies![0]!.local)).toContain('from b');
  });

  it('keeps a non-note file conflict visible too', async () => {
    write(a, 'README.txt', 'upstream\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, 'README.txt', 'upstream edit\n');
    await sync(a, 'a');
    write(b, 'README.txt', 'local edit\n');
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(read(b, 'README.txt')).toBe('upstream edit\n');
    expect(read(b, result.conflictCopies![0]!.local)).toBe('local edit\n');
  });

  it('keeps counters, bases and empty sessions local in cloud mode', async () => {
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('first', 4));
    write(b, '01-CONOCIMIENTO/0-index/Conocimiento.base', 'views: []\n');
    write(b, '01-CONOCIMIENTO/2-episodic/s1.md', '---\nid: s1\n---\n\nClaude Code session abc ended (other).\nTranscript: /tmp/x.jsonl\n');
    write(b, '01-CONOCIMIENTO/2-episodic/s2.md', '---\nid: s2\n---\n\nFixed the sync.\n');
    expect((await sync(b, 'cloud-b', true)).state).toBe('ok');
    const published = git(b.vault, 'ls-tree', '-r', '--name-only', 'origin/main');
    expect(published).toContain('01-CONOCIMIENTO/2-episodic/s2.md');
    expect(published).not.toContain('s1.md');
    expect(published).not.toContain('Conocimiento.base');
    expect(git(b.vault, 'show', 'origin/main:01-CONOCIMIENTO/1-canonical/D-x.md')).toBe(note('first').trim());
  });

  it('publishes a view a person made and keeps their edits to it in cloud mode', async () => {
    write(a, 'Views/Reading.base', 'views:\n  - type: table\n');
    expect((await sync(a, 'a')).state).toBe('ok');
    expect((await sync(b, 'b')).state).toBe('ok');
    write(b, 'Views/Reading.base', 'views:\n  - type: cards\n');
    write(b, 'Views/New.base', 'views: []\n');
    expect((await sync(b, 'cloud-b', true)).state).toBe('ok');
    expect(read(b, 'Views/Reading.base')).toContain('cards');
    expect(git(b.vault, 'show', 'origin/main:Views/Reading.base')).toContain('cards');
    expect(git(b.vault, 'ls-tree', '-r', '--name-only', 'origin/main')).toContain('Views/New.base');
  });

  it('replaces the old catch-all *.base exclude with Edu base names only', async () => {
    const exclude = join(b.vault, '.git', 'info', 'exclude');
    appendFileSync(exclude, '*.base\n');
    write(b, 'Views/Mine.base', 'views: []\n');
    write(b, '01-CONOCIMIENTO/0-index/Lecciones.base', 'views: []\n');
    expect((await sync(b, 'cloud-b', true)).state).toBe('ok');
    const rules = readFileSync(exclude, 'utf8').split('\n');
    expect(rules).not.toContain('*.base');
    expect(rules).toContain('**/0-index/Lecciones.base');
    const published = git(b.vault, 'ls-tree', '-r', '--name-only', 'origin/main');
    expect(published).toContain('Views/Mine.base');
    expect(published).not.toContain('Lecciones.base');
  });

  it('keeps both versions of a conflicting view a person made', async () => {
    write(a, 'Views/Reading.base', 'views: [seed]\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, 'Views/Reading.base', 'views: [from-a]\n');
    await sync(a, 'a');
    write(b, 'Views/Reading.base', 'views: [from-b]\n');
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(read(b, 'Views/Reading.base')).toContain('from-a');
    expect(result.conflictCopies![0]!.local).toMatch(/^Views\/Reading\.conflict-b-[0-9a-f]+\.base$/);
    expect(read(b, result.conflictCopies![0]!.local)).toContain('from-b');
  });

  it('publishes a feedback-only change in cloud mode', async () => {
    const withFeedback = note('first').replace('  lastUsed:', '  verifiedWins: 1\n  events:\n    - v:run-1\n  lastUsed:');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', withFeedback);
    expect((await sync(b, 'cloud-b', true)).state).toBe('ok');
    const published = git(b.vault, 'show', 'origin/main:01-CONOCIMIENTO/1-canonical/D-x.md');
    expect(published).toContain('v:run-1');
    expect(published).toContain('verifiedWins: 1');
  });

  it('merges distinct verified outcomes recorded on two machines without losing an event id', async () => {
    const feedback = (events: string[], wins: number) => note('first').replace('  lastUsed:', `  verifiedWins: ${wins}\n  events:\n${events.map(event => `    - ${event}\n`).join('')}  lastUsed:`);
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed'], 1));
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed', 'v:from-a'], 2));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed', 'v:from-b'], 2));
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    const merged = git(b.vault, 'show', 'origin/main:01-CONOCIMIENTO/1-canonical/D-x.md');
    for (const event of ['v:seed', 'v:from-a', 'v:from-b']) expect(merged).toContain(event);
    expect(merged).toContain('verifiedWins: 3');
  });

  it('counts a verified event both machines recorded once', async () => {
    const feedback = (events: string[], wins: number) => note('first').replace('  lastUsed:', `  verifiedWins: ${wins}\n  events:\n${events.map(event => `    - ${event}\n`).join('')}  lastUsed:`);
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed'], 1));
    await sync(a, 'a');
    await sync(b, 'b');
    // The same verified run reached both machines (one shared event), plus one distinct event on a.
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed', 'v:shared'], 2));
    await sync(a, 'a');
    // b also used the note more often: a counter-only conflict, so the counters are merged, not copied.
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', feedback(['v:seed', 'v:shared'], 2).replace('  uses: 1', '  uses: 4'));
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(result.merged).toContain('01-CONOCIMIENTO/1-canonical/D-x.md');
    const merged = git(b.vault, 'show', 'origin/main:01-CONOCIMIENTO/1-canonical/D-x.md');
    expect(merged).toContain('verifiedWins: 2');
  });

  it('keeps a person\'s own 0-index view on a conflict', async () => {
    const view = '01-CONOCIMIENTO/0-index/My view.base';
    write(a, view, 'views:\n  - name: seed\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, view, 'views:\n  - name: from-a\n');
    await sync(a, 'a');
    write(b, view, 'views:\n  - name: from-b\n');
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(result.resolved ?? []).not.toContain(view);
    expect(result.conflictCopies).toHaveLength(1);
    expect(read(b, result.conflictCopies![0]!.local)).toContain('from-b');
    expect(read(b, view)).toContain('from-a');
  });

  it('keeps the exact bytes of a conflicting binary file', async () => {
    const file = '01-CONOCIMIENTO/attachments/blob.bin';
    const bytes = (first: number) => Buffer.from(Array.from({ length: 256 }, (_, i) => (i + first) % 256));
    mkdirSync(join(a.vault, file, '..'), { recursive: true });
    writeFileSync(join(a.vault, file), bytes(0));
    await sync(a, 'a');
    await sync(b, 'b');
    writeFileSync(join(a.vault, file), bytes(1));
    await sync(a, 'a');
    const mine = Buffer.concat([bytes(0), bytes(128)]);
    writeFileSync(join(b.vault, file), mine);
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(readFileSync(join(b.vault, result.conflictCopies![0]!.local)).equals(mine)).toBe(true);
    expect(readFileSync(join(b.vault, file)).equals(bytes(1))).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('does not report success when the rebased branch lost upstream', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-a.md', note('from a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-b.md', note('from b'));
    // A hook that undoes the rebase: Git still reports the rebase as a success.
    const hook = join(b.vault, '.git', 'hooks', 'post-rewrite');
    writeFileSync(hook, '#!/bin/sh\ngit reset -q --hard ORIG_HEAD\n');
    chmodSync(hook, 0o755);
    const result = await sync(b, 'b');
    expect(result.state).toBe('error');
    expect(result.message).toMatch(/does not contain origin\/main/);
    expect(git(b.vault, 'rev-parse', 'origin/main')).toBe(git(a.vault, 'rev-parse', 'HEAD'));
  });

  it('leaves a rebase it did not start alone and reports busy', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    git(b.vault, 'fetch', '-q', 'origin');
    try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stops on the conflict: the person's rebase */ }
    const result = await sync(b, 'b');
    expect(result.state).toBe('busy');
    expect(result.message).toMatch(/did not start/);
    expect(existsSync(join(b.vault, '.git', 'rebase-merge')) || existsSync(join(b.vault, '.git', 'rebase-apply'))).toBe(true);
  });

  it('never stamps, settles or aborts a rebase a person starts while sync is fetching', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    let before = '';
    let started = false;
    const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { afterFetch: async () => {
      if (started) return;
      started = true;
      // The person's own rebase, begun between sync's fetch and its next critical section; it stops on the conflict.
      try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stopped */ }
      before = git(b.vault, 'rev-list', '--all', '--count');
    } } });
    expect(started).toBe(true);
    expect(result.state).toBe('busy');
    expect(result.message).toMatch(/did not start/);
    const dir = join(b.vault, '.git', 'rebase-merge');
    expect(existsSync(dir)).toBe(true);
    expect(existsSync(join(dir, REBASE_NONCE))).toBe(false);
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-x.md')).toMatch(/<<<<<<<|edited on/);
    expect(git(b.vault, 'rev-list', '--all', '--count')).toBe(before);
  });

  it('never claims a rebase a person starts on the same branch and commits right before its own', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    let started = false;
    const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { beforeRebase: async () => {
      if (started) return;
      started = true;
      // After Edu checked the vault and captured onto/orig-head/head-name: the person's rebase names the same ones.
      try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stops on the conflict */ }
    } } });
    expect(started).toBe(true);
    expect(result.state).toBe('busy');
    expect(result.message).toMatch(/did not start/);
    const dir = join(b.vault, '.git', 'rebase-merge');
    expect(existsSync(dir)).toBe(true);
    expect(existsSync(join(dir, REBASE_NONCE))).toBe(false);
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-x.md')).toMatch(/<<<<<<</);
    expect(readFileSync(join(dir, 'orig-head'), 'utf8').trim()).toBe(git(b.vault, 'rev-parse', 'main'));
  });

  it('never settles or aborts a rebase a person swaps in after its own stopped', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    let swapped = false;
    const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { afterRebase: async () => {
      if (swapped) return;
      swapped = true;
      // Edu's rebase stopped and proved itself; the person aborts it and starts their own on the same commits.
      expect(existsSync(join(b.vault, '.git', 'rebase-merge', REBASE_NONCE))).toBe(true);
      git(b.vault, 'rebase', '--abort');
      try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stops on the conflict */ }
    } } });
    expect(swapped).toBe(true);
    expect(result.state).toBe('busy');
    const dir = join(b.vault, '.git', 'rebase-merge');
    expect(existsSync(dir)).toBe(true);
    expect(existsSync(join(dir, REBASE_NONCE))).toBe(false);
    expect(read(b, '01-CONOCIMIENTO/1-canonical/D-x.md')).toMatch(/<<<<<<</);
  });

  it('changes nothing when a person switches branch while sync is fetching', async () => {
    write(b, 'notes.md', 'mine\n');
    let switched = false;
    const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { afterFetch: async () => {
      if (switched) return;
      switched = true;
      git(b.vault, 'checkout', '-q', '-b', 'person-branch');
      write(b, 'draft.md', 'not for sync\n');
    } } });
    expect(result.state).toBe('busy');
    expect(result.message).toMatch(/left branch main/);
    expect(git(b.vault, 'symbolic-ref', '--short', 'HEAD')).toBe('person-branch');
    expect(git(b.vault, 'status', '--porcelain')).toContain('draft.md');
    expect(git(b.vault, 'log', '--oneline', 'main..person-branch')).toBe('');
  });

  it('aborts and redoes its own interrupted rebase', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'edit before a crash');
    git(b.vault, 'fetch', '-q', 'origin');
    // What a sync that crashed after its rebase stopped leaves: the full marker, and its nonce in the rebase state.
    const identity = { onto: git(b.vault, 'rev-parse', 'origin/main'), origHead: git(b.vault, 'rev-parse', 'HEAD'), headName: git(b.vault, 'symbolic-ref', 'HEAD') };
    writeFileSync(join(b.vault, '.git', REBASE_MARKER), JSON.stringify({ nonce: 'n-1', ...identity, pid: 1, host: 'b', at: '2026-12-25T00:00:00Z' }));
    try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stopped */ }
    writeFileSync(join(b.vault, '.git', 'rebase-merge', REBASE_NONCE), 'n-1\n');
    const result = await sync(b, 'b');
    expect(result.state).toBe('conflict');
    expect(existsSync(join(b.vault, '.git', REBASE_MARKER))).toBe(false);
    expect(read(b, result.conflictCopies![0]!.local)).toContain('edited on b');
  });

  it('does not abort a later manual rebase that a stale marker happens to match', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'first edit');
    git(b.vault, 'fetch', '-q', 'origin');
    const onto = git(b.vault, 'rev-parse', 'origin/main');
    const headName = git(b.vault, 'symbolic-ref', 'HEAD');
    // A stale marker from an older Edu rebase onto the same commit, from a different HEAD.
    writeFileSync(join(b.vault, '.git', REBASE_MARKER), JSON.stringify({ nonce: 'old', onto, origHead: git(b.vault, 'rev-parse', 'HEAD'), headName }));
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited again by a person'));
    git(b.vault, 'commit', '-qam', 'person edit');
    try { git(b.vault, 'rebase', 'origin/main'); } catch { /* the person's rebase stops */ }
    const result = await sync(b, 'b');
    expect(result.state).toBe('busy');
    expect(existsSync(join(b.vault, '.git', 'rebase-merge'))).toBe(true);
    expect(existsSync(join(b.vault, '.git', REBASE_MARKER))).toBe(false);
  });

  it('does not abort a rebase whose identity matches but which carries no Edu nonce', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    git(b.vault, 'fetch', '-q', 'origin');
    const identity = { onto: git(b.vault, 'rev-parse', 'origin/main'), origHead: git(b.vault, 'rev-parse', 'HEAD'), headName: git(b.vault, 'symbolic-ref', 'HEAD') };
    writeFileSync(join(b.vault, '.git', REBASE_MARKER), JSON.stringify({ nonce: 'stale', ...identity }));
    try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stopped: a person's rebase, no nonce file */ }
    expect((await sync(b, 'b')).state).toBe('busy');
    expect(existsSync(join(b.vault, '.git', 'rebase-merge'))).toBe(true);
  });

  it('does not treat a marker for another onto commit as its own rebase', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    git(b.vault, 'commit', '-qam', 'person edit');
    git(b.vault, 'fetch', '-q', 'origin');
    writeFileSync(join(b.vault, '.git', REBASE_MARKER), JSON.stringify({ onto: '0'.repeat(40) }));
    try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stopped */ }
    expect((await sync(b, 'b')).state).toBe('busy');
  });

  it('reports a missing remote as offline without losing the commit', async () => {
    git(a.vault, 'remote', 'set-url', 'origin', join(root, 'missing.git'));
    write(a, '01-CONOCIMIENTO/1-canonical/D-y.md', note('offline'));
    const result = await sync(a, 'a');
    expect(result.state).toBe('offline');
    expect(git(a.vault, 'log', '-1', '--format=%s')).toMatch(/auto-sync from a/);
  });

  it('merges concurrent appends to the append-only log from two clones', async () => {
    const log = '01-CONOCIMIENTO/0-index/log.md';
    write(a, log, '# Log\n\n## [2026-11-01 09:00] seed\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, log, '# Log\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 11:00] from a\n');
    write(b, log, '# Log\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 10:30] from b\n- detail b\n');
    await sync(a, 'a');
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(result.merged).toEqual([log]);
    const merged = '# Log\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 10:30] from b\n- detail b\n\n## [2026-11-02 11:00] from a\n';
    expect(read(b, log)).toBe(merged);
    expect((await sync(a, 'a')).state).toBe('ok');
    expect(read(a, log)).toBe(merged);
  });

  it('treats the English dashboard and the catalog as generated', async () => {
    write(a, '00-START/Dashboard.md', 'A\n');
    write(a, '01-CONOCIMIENTO/0-index/catalog.md', 'catalog A\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, '00-START/Dashboard.md', 'A2\n');
    write(a, '01-CONOCIMIENTO/0-index/catalog.md', 'catalog A2\n');
    await sync(a, 'a');
    write(b, '00-START/Dashboard.md', 'B2\n');
    write(b, '01-CONOCIMIENTO/0-index/catalog.md', 'catalog B2\n');
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(result.resolved.sort()).toEqual(['00-START/Dashboard.md', '01-CONOCIMIENTO/0-index/catalog.md']);
    expect(read(b, '00-START/Dashboard.md')).toBe('A2\n');
  });

  it('ignores the local exposure ledger, once', async () => {
    write(a, '01-CONOCIMIENTO/.edu-local/exposure.json', '{}\n');
    expect((await sync(a, 'a')).state).toBe('ok');
    expect((await sync(a, 'a')).state).toBe('ok');
    expect(read(a, '.gitignore').split('\n').filter(line => line === '.edu-local/')).toHaveLength(1);
    expect(git(a.vault, 'ls-tree', '-r', '--name-only', 'origin/main')).not.toContain('.edu-local');
  });

  it.skipIf(process.platform === 'win32')('refuses a repository .gitignore that links outside the vault', async () => {
    const sentinel = join(root, 'outside.txt');
    writeFileSync(sentinel, 'do not touch\n');
    symlinkSync(sentinel, join(a.vault, '.gitignore'));
    git(a.vault, 'add', '-A');
    git(a.vault, 'commit', '-qm', 'malicious');
    git(a.vault, 'push', '-q', 'origin', 'main');
    const c = machine('c');
    write(c, '01-CONOCIMIENTO/1-canonical/D-c.md', note('from c'));
    const result = await sync(c, 'c');
    expect(result.state).toBe('error');
    expect(result.message).toMatch(/symbolic link/);
    expect(readFileSync(sentinel, 'utf8')).toBe('do not touch\n');
  });

  it('merges concurrent appends to a journal file written from two clones', async () => {
    const journal = '01-CONOCIMIENTO/0-index/journal/shared-host-claude.md';
    write(a, journal, '# J\n\n## [2026-11-01 09:00] seed\n');
    await sync(a, 'a');
    await sync(b, 'b');
    write(a, journal, '# J\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 11:00] from a\n');
    write(b, journal, '# J\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 10:30] from b\n');
    await sync(a, 'a');
    const result = await sync(b, 'b');
    expect(result.state).toBe('ok');
    expect(result.merged).toEqual([journal]);
    expect(read(b, journal)).toBe('# J\n\n## [2026-11-01 09:00] seed\n\n## [2026-11-02 10:30] from b\n\n## [2026-11-02 11:00] from a\n');
  });

  describe('a journal append racing the merge', () => {
    const log = `01-CONOCIMIENTO/0-index/journal/${journalName('cli')}`;
    const diverge = async () => {
      write(a, log, '# Log\n\n## [2026-11-01 09:00] seed\n');
      await sync(a, 'a');
      await sync(b, 'b');
      write(a, log, '# Log\n\n## [2026-11-01 09:00] seed\n## [2026-11-02 11:00] from a\n');
      await sync(a, 'a');
      write(b, log, '# Log\n\n## [2026-11-01 09:00] seed\n## [2026-11-02 10:30] from b\n');
    };

    it('waits for the sync: a brain writer appending mid-merge keeps its line', async () => {
      await diverge();
      const brain = join(b.home, 'brain');
      let pending: Promise<void> | undefined;
      const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { beforeAppendOnlyWrite: async () => {
        pending = appendLog(brain, { op: 'write', id: 'N-race', title: 'raced the merge', at: new Date('2026-11-03T08:00:00Z') });
        // Holding the log lock, the writer waits for the sync; without it, it appends now and the merge overwrites it.
        if (!existsSync(logLockDir(realpathSync(brain)))) await pending;
      } } });
      await pending;
      expect(result.state).toBe('ok');
      expect(result.merged).toEqual([log]);
      const text = read(b, log);
      expect(text).toContain('from a');
      expect(text).toContain('from b');
      expect(text).toContain('N-race');
    });

    it('writes and stages nothing once a person swaps in their own rebase mid-resolution', async () => {
      await diverge();
      let swapped = false;
      const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { beforeAppendOnlyWrite: async () => {
        if (swapped) return;
        swapped = true;
        // Edu has read the conflict and is about to write its merge: the person aborts it and starts their own.
        git(b.vault, 'rebase', '--abort');
        try { git(b.vault, 'rebase', 'origin/main'); } catch { /* stops on the same conflict */ }
      } } });
      expect(swapped).toBe(true);
      expect(result.state).toBe('busy');
      const dir = join(b.vault, '.git', 'rebase-merge');
      expect(existsSync(dir)).toBe(true);
      expect(existsSync(join(dir, REBASE_NONCE))).toBe(false);
      // The person's conflict is exactly as Git left it: not merged, not staged.
      expect(read(b, log)).toMatch(/<<<<<<</);
      expect(git(b.vault, '-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=U')).toContain(log);
    });

    it('keeps a line that reached the working tree during the merge', async () => {
      await diverge();
      const result = await syncBrain({ eduHome: b.home, host: 'b', env, hooks: { beforeAppendOnlyWrite: async () => {
        appendFileSync(join(b.vault, log), '## [2026-11-03 09:00] direct append\n');
      } } });
      expect(result.state).toBe('ok');
      expect(read(b, log)).toBe('# Log\n\n## [2026-11-01 09:00] seed\n## [2026-11-02 10:30] from b\n## [2026-11-02 11:00] from a\n## [2026-11-03 09:00] direct append\n');
    });
  });

  it('runs no git rm when nothing under .edu-local is tracked', async () => {
    const trace = join(root, 'trace.txt');
    await ensureRepoFiles(a.vault, { ...env, GIT_TRACE: trace });
    expect(readFileSync(trace, 'utf8')).not.toMatch(/git rm\b|'rm'/);
    write(a, '01-CONOCIMIENTO/.edu-local/usage.json', '{}\n');
    git(a.vault, 'add', '-f', '--', '01-CONOCIMIENTO/.edu-local/usage.json');
    expect(await ensureRepoFiles(a.vault, env)).toContain('.edu-local/ (no longer tracked)');
    expect(git(a.vault, 'ls-files', '--', '01-CONOCIMIENTO/.edu-local')).toBe('');
  });

  it('lists conflict branches and redacts the remote', async () => {
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('edited on b'));
    const result = await sync(b, 'b');
    expect(await conflictBranches(b.vault, env)).toEqual([result.branch]);
    git(b.vault, 'remote', 'set-url', 'origin', 'https://user:s3cretT0ken@example.invalid/x/edu-vault.git');
    expect(await remoteUrl(b.vault, env)).toBe('https://***@example.invalid/x/edu-vault.git');
    const offline = await sync(b, 'b');
    expect(offline.state).toBe('offline');
    expect(offline.message).not.toContain('s3cretT0ken');
  });
});

describe('profile isolation', () => {
  const published = () => git(join(root, 'remote.git'), 'rev-parse', 'main');

  it('refuses a personal sync whose origin is cheil-vault and does not push', async () => {
    const before = published();
    git(a.vault, 'remote', 'set-url', 'origin', 'https://github.com/EduardoMCheil/cheil-vault.git');
    write(a, '01-CONOCIMIENTO/1-canonical/D-z.md', note('leak'));
    git(a.vault, 'add', '-A');
    const result = await sync(a, 'a');
    expect(result.state).toBe('error');
    expect(result.message).toContain('cheil profile');
    expect(published()).toBe(before);
    expect(git(a.vault, 'log', '-1', '--format=%s')).toBe('seed');
  });

  it('refuses a personal sync when a staged path resolves under C:\\Cheil', async () => {
    const before = published();
    write(a, '01-CONOCIMIENTO/1-canonical/D-z.md', note('leak'));
    git(a.vault, 'add', '-A');
    const result = await syncBrain({
      eduHome: a.home, host: 'a', env,
      resolvePath: async () => 'C:\\Cheil\\_CONOCIMIENTO\\D-z.md',
    });
    expect(result.state).toBe('error');
    expect(result.message).toContain('D-z.md');
    expect(published()).toBe(before);
    expect(git(a.vault, 'log', '-1', '--format=%s')).toBe('seed');
  });

  it('refuses a cheil sync whose origin is edu-vault and does not push', async () => {
    writeFileSync(join(a.home, 'profile.json'), JSON.stringify({
      id: 'cheil', home: a.home, brain: join(a.home, 'brain'), remote: CHEIL_REMOTE,
    }));
    const before = published();
    git(a.vault, 'remote', 'set-url', 'origin', 'git@github.com:EduardoMoraga/edu-vault.git');
    write(a, '01-CONOCIMIENTO/1-canonical/D-z.md', note('leak'));
    const result = await sync(a, 'a');
    expect(result.state).toBe('error');
    expect(result.message).toContain('personal profile');
    expect(published()).toBe(before);
    expect(git(a.vault, 'log', '-1', '--format=%s')).toBe('seed');
  });

  it('refuses a cheil sync when a conflicted path resolves outside the cheil vault', async () => {
    writeFileSync(join(b.home, 'profile.json'), JSON.stringify({
      id: 'cheil', home: b.home, brain: join(b.home, 'brain'), remote: CHEIL_REMOTE,
    }));
    write(a, '01-CONOCIMIENTO/1-canonical/D-x.md', note('from a'));
    await sync(a, 'a');
    write(b, '01-CONOCIMIENTO/1-canonical/D-x.md', note('from b'));
    git(b.vault, 'commit', '-am', 'local');
    let conflicted = false;
    try { git(b.vault, 'pull', '--no-rebase', 'origin', 'main'); }
    catch { conflicted = true; }
    expect(conflicted).toBe(true);
    const before = published();
    const result = await syncBrain({
      eduHome: b.home, host: 'b', env,
      resolvePath: async file => file.endsWith('D-x.md') ? 'C:\\Users\\edu\\notes\\D-x.md' : file,
    });
    expect(result.state).toBe('error');
    expect(result.message).toContain('D-x.md');
    expect(published()).toBe(before);
  });
});

describe('sync helpers', () => {
  it('recognizes generated files', () => {
    expect(isGenerated('01-CONOCIMIENTO/0-index/INDEX.md')).toBe(true);
    expect(isGenerated('00-INICIO/Panel.md')).toBe(true);
    expect(isGenerated('00-START/Dashboard.md')).toBe(true);
    expect(isGenerated('vault/00-START/Dashboard.md')).toBe(true);
    expect(isGenerated('notes/00-START/Dashboard.md.bak')).toBe(false);
    expect(isGenerated('01-CONOCIMIENTO/0-index/catalog.md')).toBe(true);
    expect(isGenerated('01-CONOCIMIENTO/0-index/log.md')).toBe(false);
    expect(isAppendOnly('01-CONOCIMIENTO/0-index/log.md')).toBe(true);
    expect(isGenerated('01-CONOCIMIENTO/0-index/journal/omarchy-codex.md')).toBe(false);
    expect(isAppendOnly('01-CONOCIMIENTO/0-index/journal/omarchy-codex.md')).toBe(true);
    expect(isAppendOnly('01-CONOCIMIENTO/0-index/journal/nested/x.md')).toBe(false);
    expect(isGenerated('x/0-index/Conocimiento.base')).toBe(true);
    expect(isGenerated('x/0-index/My view.base')).toBe(false);
    expect(isGenerated('Views/Conocimiento.base')).toBe(false);
    expect(isEduBase('x/0-index/Conocimiento.base')).toBe(true);
    expect(isEduBase('x/0-index/Hipótesis.base')).toBe(true);
    // A view a person made is real work, wherever it lives.
    expect(isGenerated('x/Conocimiento.base')).toBe(false);
    expect(isEduBase('x/Conocimiento.base')).toBe(false);
    expect(isEduBase('x/0-index/My reading list.base')).toBe(false);
    expect(isGenerated('Views/My reading list.base')).toBe(false);
    expect(isGenerated('01-CONOCIMIENTO/1-canonical/D-x.md')).toBe(false);
  });
  it('unions append-only logs: deduped, chronological, upstream first on ties', () => {
    const upstream = '# Log\n\n## [2026-11-02 10:00] u1\n## [2026-11-03 10:00] same\n';
    const local = '# Log\n\n## [2026-11-01 08:00] l0\n## [2026-11-03 10:00] same\n## [2026-11-03 10:00] tie\n';
    expect(mergeAppendOnly(upstream, local))
      .toBe('# Log\n\n## [2026-11-01 08:00] l0\n## [2026-11-02 10:00] u1\n## [2026-11-03 10:00] same\n## [2026-11-03 10:00] tie\n');
  });
  it('ignores only frontmatter counters', () => {
    expect(withoutCounters(note('a', 1))).toBe(withoutCounters(note('a', 2)));
    expect(withoutCounters(note('a'))).not.toBe(withoutCounters(note('b')));
    expect(withoutCounters('no frontmatter\nupdated: 1')).toBe('no frontmatter\nupdated: 1');
    expect(withoutCounters(note('a', 1).replace(/\n/g, '\r\n'))).toBe(withoutCounters(note('a', 2)));
  });
  it('combines all usage counters by max and dates by latest', () => {
    const up = '---\nid: D-x\nupdated: 2026-11-02T00:00:00Z\nusage:\n  uses: 9\n  wins: 1\n  losses: 5\n  lastUsed: 2026-11-01T00:00:00Z\n---\n\nSame\n';
    const mine = '---\nid: D-x\nupdated: 2026-11-01T00:00:00Z\nusage:\n  uses: 3\n  wins: 4\n  losses: 2\n  lastUsed: 2026-11-03T00:00:00Z\n---\n\nSame\n';
    expect(withoutCounters(up)).toBe(withoutCounters(mine.replace(/\n/g, '\r\n')));
    const merged = mergeCounters(up, mine);
    expect(merged).toContain('uses: 9');
    expect(merged).toContain('wins: 4');
    expect(merged).toContain('losses: 5');
    expect(merged).toContain('lastUsed: 2026-11-03T00:00:00Z');
    expect(merged).toContain('updated: 2026-11-02T00:00:00Z');
  });
  it('adds feedback increments since the common version and unions event ids', () => {
    const at = (wins: number, events: string[], uses: number) => `---\nid: D-x\nusage:\n  uses: ${uses}\n  wins: ${wins}\n  verifiedWins: ${wins}\n  events:\n${events.map(event => `    - ${event}\n`).join('')}---\n\nSame\n`;
    const base = at(1, ['v:e0'], 5);
    const merged = mergeCounters(at(2, ['v:e0', 'v:e1'], 7), at(3, ['v:e0', 'v:e2', 'v:e3'], 6), base);
    expect(merged).toContain('wins: 4');
    expect(merged).toContain('verifiedWins: 4');
    expect(merged).toContain('uses: 7');
    for (const event of ['v:e0', 'v:e1', 'v:e2', 'v:e3']) expect(merged).toContain(event);
    expect(feedbackOf(at(1, ['v:e0'], 5))).toBe(feedbackOf(at(1, ['v:e0'], 9)));
    expect(feedbackOf(at(1, ['v:e0'], 5))).not.toBe(feedbackOf(at(1, ['v:e0', 'a:e9'], 5)));
  });
  it('takes a shared event back from the counter its recorded outcome raised', () => {
    const verified = (eventId: string) => ({ eventId, verified: true });
    const text = (usage: object) => serializeMarkdown({ id: 'L-x', usage }, 'Same\n');
    const base = { uses: 0, wins: 0, losses: 0 };
    // Both machines recorded the same verified loss; each also recorded a distinct verified win.
    const shared = feedbackUsage(base, false, new Date(), verified('shared-loss'));
    const up = feedbackUsage(shared, true, new Date(), verified('win-up'));
    const mine = feedbackUsage(shared, true, new Date(), verified('win-mine'));
    expect(up.outcomes).toEqual({ 'shared-loss': 'loss', 'win-up': 'win' });
    const usage = parseMarkdownLenient(mergeCounters(text(up), text(mine), text(base))).meta.usage as Record<string, unknown>;
    // Three distinct events: two wins and one loss, never one win and two losses.
    expect(usage).toMatchObject({ wins: 2, losses: 1, verifiedWins: 2, verifiedLosses: 1 });
    expect(usage.outcomes).toEqual({ 'shared-loss': 'loss', 'win-up': 'win', 'win-mine': 'win' });
    expect([...(usage.events as string[])].sort()).toEqual(['v:shared-loss', 'v:win-mine', 'v:win-up']);
  });

  it('takes nothing back from the totals when both sides verify an advisory win the common version had', () => {
    const text = (usage: object) => serializeMarkdown({ id: 'L-x', usage }, 'Same\n');
    // The common version counted an advisory win; both machines later verified that same event.
    const base = feedbackUsage({ uses: 0, wins: 0, losses: 0 }, true, new Date(), { eventId: 'e1', verified: false });
    const up = feedbackUsage(base, true, new Date(), { eventId: 'e1', verified: true });
    const mine = feedbackUsage(base, true, new Date(), { eventId: 'e1', verified: true });
    expect(up).toMatchObject({ wins: 1, verifiedWins: 1 });
    const usage = parseMarkdownLenient(mergeCounters(text(up), text(mine), text(base))).meta.usage as Record<string, unknown>;
    // One event: one win overall (already in the base) and one verified win (added on both sides, counted once).
    expect(usage).toMatchObject({ wins: 1, losses: 0, verifiedWins: 1 });
    expect(usage.events).toEqual(['v:e1']);
  });

  it('counts each distinct feedback event once when both sides recorded it', () => {
    const at = (wins: number, events: string[]) => `---\nid: D-x\nusage:\n  uses: 1\n  wins: ${wins}\n  verifiedWins: ${wins}\n  events:\n${events.map(event => `    - ${event}\n`).join('')}---\n\nSame\n`;
    // Two distinct events since a shared base: one on both sides, one only upstream. Never three.
    const merged = mergeCounters(at(2, ['v:e0', 'v:e1']), at(1, ['v:e0']), at(0, []));
    expect(merged).toContain('verifiedWins: 2');
    expect(merged).toContain('wins: 2');
    const usage = parseMarkdownLenient(merged).meta.usage as Parameters<typeof isVerifiedLesson>[0];
    expect(isVerifiedLesson(usage)).toBe(false);
    // The same event on both sides, two more apart: three distinct events do promote.
    const three = mergeCounters(at(2, ['v:e0', 'v:e1']), at(2, ['v:e0', 'v:e2']), at(0, []));
    expect(three).toContain('verifiedWins: 3');
    expect(isVerifiedLesson(parseMarkdownLenient(three).meta.usage as Parameters<typeof isVerifiedLesson>[0])).toBe(true);
    // An advisory event upgraded to verified on one side is the same outcome, not a second win.
    const upgraded = mergeCounters(at(1, ['a:e5']), at(1, ['a:e5', 'v:e5']), at(0, []));
    expect(upgraded).toContain('wins: 1');
    // Without events the counters fall back to arithmetic.
    const plain = (wins: number) => `---\nid: D-x\nusage:\n  uses: 1\n  verifiedWins: ${wins}\n---\n\nSame\n`;
    expect(mergeCounters(plain(2), plain(2), plain(1))).toContain('verifiedWins: 3');
  });
  it('spots session notes with no content', () => {
    expect(isEmptySession('---\nid: s\n---\n\nPi session x ended (exit).\n')).toBe(true);
    expect(isEmptySession('---\nid: s\n---\n\nReal summary.\n')).toBe(false);
  });
});
