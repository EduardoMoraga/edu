import { lstat, mkdir, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openBrain } from '../brain/index.js';
import { readProjects } from '../brain/registry.js';
import { captureContext, out, runCli, type Captured } from '../test-support/cli.js';

async function initialized(): Promise<Captured> {
  const c = await captureContext({ detected: ['claude'] });
  await runCli(c, ['init']);
  c.stdout.length = 0;
  return c;
}

describe('edu brain', () => {
  it('remembers, recalls and reports status', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'remember', 'Use', 'atomic', 'writes', '--kind', 'decision', '--body', 'Temp file then rename.']);
    expect(out(c)).toMatch(/Remembered D-/);
    c.stdout.length = 0;

    await runCli(c, ['brain', 'recall', 'atomic', '--json']);
    const hits = JSON.parse(out(c));
    expect(hits[0]).toMatchObject({ title: 'Use atomic writes', tier: 'transitive' });
    c.stdout.length = 0;

    await runCli(c, ['brain', 'recall', 'escrituras', 'zzqx', '--alt', 'temp file rename', '--alt', 'atomic', '--json']);
    expect(JSON.parse(out(c))[0]).toMatchObject({ title: 'Use atomic writes' });
    c.stdout.length = 0;
    await runCli(c, ['brain', 'recall', 'x', '--alt', 'a', '--alt', 'b', '--alt', 'c', '--alt', 'd']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('--alt');
    c.exitCode = undefined; c.stderr.length = 0; c.stdout.length = 0;

    await runCli(c, ['brain', 'status', '--json']);
    const status = JSON.parse(out(c));
    expect(status.total).toBe(1);
    expect(status.byTier.transitive).toBe(1);
  });

  it('explains recall hits in the chosen language, keeping JSON in English', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'remember', 'Use', 'atomic', 'writes', '--kind', 'decision', '--body', 'Temp file then rename.']);
    const id = /Remembered (\S+)/.exec(out(c))![1]!;
    c.stdout.length = 0;
    await runCli(c, ['brain', 'recall', 'atomic', '--json']);
    const why: string = JSON.parse(out(c))[0].why;
    c.stdout.length = 0;
    await runCli(c, ['brain', 'recall', 'atomic']);
    expect(out(c)).toContain(`        ${why}`);
    expect(why).toMatch(/^Matched atomic; learned weight \d\.\d\d\. Passage: "/);
    c.stdout.length = 0;

    await runCli(c, ['--lang', 'es', 'brain', 'recall', 'atomic']);
    expect(out(c)).toMatch(/^ {8}Coincide con atomic; peso aprendido \d\.\d\d\. Pasaje: "/m);
    c.stdout.length = 0;
    await runCli(c, ['--lang', 'es', 'brain', 'recall', id]);
    expect(out(c)).toMatch(new RegExp(`^ {8}Nombrada por id o alias "${id}"; peso aprendido \\d\\.\\d\\d\\.`, 'm'));
    expect(out(c)).not.toMatch(/Matched|learned weight|Named by|Passage:/);
  });

  it('tidy plans, saves the plan, applies it with a backup and validates --only', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'tidy', '--apply']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('edu brain tidy');
    c.exitCode = undefined; c.stderr.length = 0;

    const opened = await openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]).openSession('Abandoned', 'claude');
    await runCli(c, ['brain', 'tidy', '--json']);
    // Opened just now: inside the grace period, so it is not proposed.
    expect(JSON.parse(out(c)).sessions).toEqual([]);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'tidy']);
    expect(out(c)).toContain('Nothing to tidy.');
    c.stdout.length = 0;

    await runCli(c, ['brain', 'tidy', '--apply', '--only', 'sessions,rumors']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('--only');
    c.exitCode = undefined; c.stderr.length = 0;

    await runCli(c, ['brain', 'tidy', '--apply', '--json']);
    expect(c.exitCode ?? 0).toBe(0);
    const result = JSON.parse(out(c));
    expect(result).toMatchObject({ sessions: 0, hypotheses: 0, aliases: 0 });
    expect(result.backup).toContain(join('.edu', 'backups', 'tidy-'));
    expect(await openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]).read(opened.meta.id)).toBeDefined();
  });

  it('refuses to write without a brain and validates --kind', async () => {
    const c = await captureContext();
    await runCli(c, ['brain', 'remember', 'x']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('edu init');

    const d = await initialized();
    await runCli(d, ['brain', 'remember', 'x', '--kind', 'rumor']);
    expect(d.exitCode).toBe(1);
    expect(d.stderr.join('\n')).toContain('--kind must be one of');
  });

  it('runs maintenance', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'maintain', '--json']);
    expect(JSON.parse(out(c))).toMatchObject({ indexRebuilt: true });
  });

  it('links the brain into an Obsidian vault and refuses conflicts', async () => {
    const c = await initialized();
    const vault = join(c.dirs.home, 'vault');
    await mkdir(vault);
    await runCli(c, ['brain', 'link', vault]);
    expect(c.exitCode).toBeUndefined();
    const link = join(vault, 'Edu', 'project');
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await realpath(await readlink(link))).toBe(await realpath(join(c.dirs.cwd, '.edu', 'brain')));
    const config = JSON.parse(await readFile(join(c.dirs.cwd, '.edu', 'config.json'), 'utf8'));
    expect(config.brain.obsidianVault).toBe(vault);

    await runCli(c, ['brain', 'link', vault]);
    expect(out(c)).toContain('Already linked');

    const other = join(c.dirs.home, 'vault2');
    await mkdir(join(other, 'Edu', 'project'), { recursive: true });
    await runCli(c, ['brain', 'link', other]);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('Refusing to replace');
  });
});

describe('edu context / proposals / doctor', () => {
  it('prints the context pack with a token table', async () => {
    const c = await initialized();
    await runCli(c, ['context', '--budget', '600']);
    const text = out(c);
    expect(text).toMatch(/Context pack: \d+ \/ 600 tokens/);
    expect(text).toContain('section');
    expect(text).toMatch(/total\s+\d+\s+of 600/);

    c.stdout.length = 0;
    await runCli(c, ['context', '--budget', '600', '--json']);
    const pack = JSON.parse(out(c));
    expect(pack.budgetTokens).toBe(600);
    expect(pack.tokens).toBeLessThanOrEqual(600);
  });

  it('lists no proposals on a fresh brain', async () => {
    const c = await initialized();
    await runCli(c, ['proposals', 'list']);
    expect(out(c)).toContain('No proposals waiting.');
  });

  it('diagnoses node, CLIs, brains and Obsidian', async () => {
    const c = await initialized();
    await runCli(c, ['doctor', '--json']);
    const report = JSON.parse(out(c));
    expect(report.clis).toHaveLength(5);
    expect(report.brains.find((b: { scope: string }) => b.scope === 'project')).toMatchObject({ ready: true });
    expect(report.vault.state).toBe('none');

    c.stdout.length = 0;
    await runCli(c, ['doctor']);
    expect(out(c)).toMatch(/✓ Node v\d+/);
    expect(out(c)).toContain('Obsidian: no project vault link found');
  });

  it('lists canonical proposals and approves, rejects or approves all', async () => {
    const c = await initialized();
    const brain = openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]);
    await brain.proposeCanonical({ tier: 'canonical', kind: 'domain', title: 'Retail margin', body: 'Margin is 30%.', band: 'inferred', source: 'manual.md' });
    await brain.proposeCanonical({ tier: 'canonical', kind: 'standard', title: 'Weekly cadence', body: 'Report on Mondays.', band: 'hypothesis', source: 'notes.md' });
    await brain.proposeCanonical({ tier: 'canonical', kind: 'standard', title: 'Wrong guess', body: 'Not true.', band: 'inferred', source: 'edu:reflect' });

    await runCli(c, ['brain', 'proposals']);
    expect(out(c)).toContain('3 proposed canonical note(s)');
    expect(out(c)).toMatch(/K-retail-margin {2}Retail margin\n\s+inferred · manual\.md · interpretation/);
    expect(out(c)).toContain('edu brain approve');
    c.stdout.length = 0;

    await runCli(c, ['brain', 'proposals', '--json']);
    expect(JSON.parse(out(c)).map((p: { id: string }) => p.id)).toEqual(['K-retail-margin', 'K-weekly-cadence', 'K-wrong-guess']);
    c.stdout.length = 0;

    // Not a terminal and no --yes: nothing is decided.
    await runCli(c, ['brain', 'approve', 'K-retail-margin']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('pass --yes');
    expect((await brain.read('K-retail-margin'))?.meta.status).toBe('proposed');
    c.exitCode = undefined; c.stderr.length = 0;

    await runCli(c, ['brain', 'approve', 'K-retail-margin', '--reject', 'K-wrong-guess', '--reason', 'made up', '--yes']);
    expect(c.exitCode).toBeUndefined();
    expect(out(c)).toContain('Accepted K-retail-margin');
    expect(out(c)).toContain('Rejected K-wrong-guess');
    expect((await brain.read('K-retail-margin'))?.meta.status).toBe('accepted');
    expect(await brain.read('K-wrong-guess')).toBeUndefined();
    const record = (await brain.list({ tier: 'episodic' })).find(n => n.meta.source === 'edu:reject');
    expect(record?.meta).toMatchObject({ status: 'closed', links: ['K-wrong-guess'] });
    expect(record?.body).toContain('Reason: made up');
    c.stdout.length = 0;

    // A terminal counts as a person deciding.
    c.ctx.stdinIsTTY = true;
    await runCli(c, ['brain', 'approve', '--all', '--json']);
    expect(JSON.parse(out(c))).toEqual({ accepted: ['K-weekly-cadence'], rejected: [], errors: [] });
    c.stdout.length = 0;

    await runCli(c, ['brain', 'proposals']);
    expect(out(c)).toContain('Nothing to approve');
  });

  it('reports unknown ids and refuses an empty approve', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'approve', '--yes']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('edu brain approve <id...>');

    const d = await initialized();
    await runCli(d, ['brain', 'approve', 'K-missing', '--yes']);
    expect(d.exitCode).toBe(1);
    expect(d.stderr.join('\n')).toContain('Canonical note not found: K-missing');
  });

  it.each(['EDU_CREW_JOB', 'ALBERT_CREW_JOB'])('never lets a %s crew worker approve or reject canonical notes, even with --yes or a terminal', async marker => {
    const c = await initialized();
    const brain = openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]);
    await brain.proposeCanonical({ tier: 'canonical', kind: 'domain', title: 'Retail margin', body: 'Margin is 30%.', band: 'inferred', source: 'manual.md' });
    c.ctx.env = { ...c.ctx.env, [marker]: 'job-1' };
    c.ctx.stdinIsTTY = true;
    await runCli(c, ['brain', 'approve', '--all', '--yes']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('crew worker cannot approve');
    expect((await brain.read('K-retail-margin'))?.meta.status).toBe('proposed');
  });

  it('registers the workspace brain from its current brainDir after init', async () => {
    const c = await initialized();
    const cwd = await realpath(c.dirs.cwd);
    expect((await readProjects(c.dirs.eduHome)).projects[0]?.brain).toBe(join(cwd, '.edu', 'brain'));
    const config = JSON.parse(await readFile(join(cwd, '.edu', 'config.json'), 'utf8'));
    await writeFile(join(cwd, '.edu', 'config.json'), JSON.stringify({ ...config, brainDir: '01-CONOCIMIENTO' }));
    expect((await readProjects(c.dirs.eduHome)).projects[0]?.brain).toBe(join(cwd, '01-CONOCIMIENTO'));
  });

  it('imports an Albert vault given the _ALBERT folder itself, relative to the working directory', async () => {
    const c = await initialized();
    const file = join(c.dirs.cwd, 'vault', '_ALBERT', '3-TRANSITIVO', 'D-001_decision.md');
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, '---\ntipo: decision\ntitulo: Imported decision\n---\n\nBody.\n');
    await runCli(c, ['brain', 'import', 'albert', join('vault', '_ALBERT'), '--json']);
    expect(JSON.parse(out(c)).imported).toEqual(['D-001-imported-decision']);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'import', 'albert', 'nowhere']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('_ALBERT');
  });

  it('reads a note by legacy id, title or prefix and lists candidates when ambiguous', async () => {
    const c = await initialized();
    const brain = openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]);
    await brain.write({ tier: 'transitive', kind: 'decision', title: 'Usar colas', body: 'Queue body.', provenance: { legacy_id: 'D-010', aliases: ['D-010'] } });
    await brain.write({ tier: 'transitive', kind: 'decision', title: 'Usar caché', body: 'Cache body.', provenance: { legacy_id: 'D-011', aliases: ['D-011'] } });
    await runCli(c, ['brain', 'read', 'D-010']);
    expect(out(c)).toContain('Queue body.');
    c.stdout.length = 0;
    await runCli(c, ['brain', 'read', 'usar', 'cache', '--json']);
    expect(JSON.parse(out(c))).toMatchObject({ via: 'title', id: 'D-011-usar-cache' });
    c.stdout.length = 0;
    await runCli(c, ['brain', 'read', 'D-01']);
    expect(c.exitCode).toBe(1);
    expect(out(c)).toMatch(/ambiguous \(prefix\)[\s\S]*D-010-usar-colas[\s\S]*D-011-usar-cache/);
  });

  it('warns about an Albert note whose frontmatter is invalid, listing the file', async () => {
    const c = await initialized();
    const file = join(c.dirs.cwd, 'vault', '_ALBERT', '3-TRANSITIVO', 'L-007_broken.md');
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, '---\ntitulo: a: b: c\n---\n\nKept body.\n');
    await runCli(c, ['brain', 'import', 'albert', 'vault']);
    expect(out(c)).toContain('warnings 1');
    expect(c.stderr.join('\n')).toMatch(/warning: .*L-007_broken\.md: invalid-frontmatter/);
  });

  it('remember compiles the note: links, possible conflicts with a supersedes hint, redactions, fresh catalog', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'remember', 'Store', 'sessions', 'in', 'Redis', '--kind', 'decision', '--body', 'Session storage uses Redis with a one hour expiry.']);
    const first = out(c).match(/Remembered (D-\S+)/)![1]!;
    c.stdout.length = 0;
    await runCli(c, ['brain', 'remember', 'Store', 'sessions', 'in', 'Postgres', '--kind', 'decision', '--body', 'Session storage uses Postgres with a one hour expiry.']);
    const text = out(c);
    expect(text).toMatch(/Remembered D-/);
    expect(text).toContain(`Linked: ${first}`);
    expect(text).toMatch(new RegExp(`Possible conflict: ${first} .*consider supersedes: ${first}`));
    const catalog = await readFile(join(c.dirs.cwd, '.edu', 'brain', '0-index', 'catalog.md'), 'utf8');
    expect(catalog).toContain('Store sessions in Postgres');
    c.stdout.length = 0;
    await runCli(c, ['brain', 'remember', 'Store', 'sessions', 'in', 'Valkey', '--kind', 'decision', '--body', 'Session storage uses Valkey with a one hour expiry.', '--json']);
    const json = JSON.parse(out(c));
    expect(json).toMatchObject({ id: expect.stringMatching(/^D-/), report: { redacted: [] } });
    expect(json.report.linked.length).toBeGreaterThan(0);
    expect(Array.isArray(json.report.possibleConflicts)).toBe(true);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'remember', 'Rotate', 'the', 'staging', 'database', '--body', 'Old value was password="correct horse battery staple".']);
    expect(out(c)).toMatch(/Redacted secrets \(assignment\)/);
  });

  it('share moves a note to the global brain and back, and needs an initialized global brain', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'remember', 'Prefer', 'small', 'diffs', '--body', 'Small diffs get reviewed faster.']);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'share', 'L-prefer-small-diffs']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('edu init --global');
    c.exitCode = undefined; c.stderr.length = 0;

    await runCli(c, ['init', '--global']);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'share', 'Prefer small diffs', '--json']);
    expect(c.exitCode).toBeUndefined();
    const shared = JSON.parse(out(c));
    expect(shared).toMatchObject({ id: 'L-prefer-small-diffs', from: 'project', to: 'global' });
    expect(shared.path.startsWith(c.dirs.eduHome)).toBe(true);
    expect(await openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]).read('L-prefer-small-diffs')).toBeUndefined();
    c.stdout.length = 0;

    await runCli(c, ['brain', 'share', 'L-prefer-small-diffs']);
    expect(c.exitCode).toBe(1);
    expect(c.stderr.join('\n')).toContain('already in the global brain');
    c.exitCode = undefined; c.stderr.length = 0;

    await runCli(c, ['brain', 'share', 'L-prefer-small-diffs', '--to', 'project']);
    expect(c.exitCode).toBeUndefined();
    expect(out(c)).toMatch(/Shared L-prefer-small-diffs: global → project/);
  });
});

describe('edu brain remember claim band', () => {
  it('defaults to hypothesis and says so; an explicit band is kept silently', async () => {
    const c = await initialized();
    await runCli(c, ['brain', 'remember', 'Queues', 'smooth', 'spikes']);
    expect(out(c)).toMatch(/Remembered L-queues-smooth-spikes\n\s+band: hypothesis \(default/);
    c.stdout.length = 0;
    await runCli(c, ['brain', 'remember', 'Retries', 'need', 'jitter', '--band', 'verified']);
    expect(out(c)).not.toContain('band:');
    const brain = openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]);
    expect((await brain.read('L-queues-smooth-spikes'))?.meta.band).toBe('hypothesis');
    expect((await brain.read('L-retries-need-jitter'))?.meta.band).toBe('verified');
  });
});
