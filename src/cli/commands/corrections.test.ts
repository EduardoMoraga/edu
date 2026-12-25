import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureContext, err, out, runCli, stubEduOnPath, type Captured } from '../../test-support/cli.js';
import { nodeCommand } from '../../test-support/shell.js';

const writesMarker = (marker: string) => nodeCommand(`require('fs').writeFileSync('${marker}','x')`);
const failsLoudly = nodeCommand(`process.stderr.write('boom');process.exit(3)`);

async function workspaceWithLesson(title = 'Never skip the migration dry run'): Promise<{ c: Captured; note: string }> {
  const c = await captureContext({ detected: ['claude'] });
  await stubEduOnPath(c);
  await runCli(c, ['init']);
  c.stdout.length = 0;
  await runCli(c, ['brain', 'remember', '--kind', 'lesson', title]);
  const note = /Remembered (\S+)/.exec(out(c))![1]!;
  c.stdout.length = 0;
  return { c, note };
}

const fileExists = (c: Captured, name: string) => readFile(join(c.dirs.cwd, name), 'utf8').then(() => true, () => false);
const checksFile = (c: Captured) => join(c.dirs.cwd, '.edu', 'harness', 'checks.json');
const doctor = async (c: Captured, ...args: string[]) => {
  c.stdout.length = 0; c.stderr.length = 0; c.exitCode = undefined;
  await runCli(c, ['doctor', ...args]);
  return out(c);
};

describe('correction checks', () => {
  it('adds a check from a recorded correction with its id and requirement filled in', async () => {
    const { c, note } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--correction', note, '--cmd', writesMarker('m.txt'), '--json']);
    expect(c.exitCode).toBeUndefined();
    expect(JSON.parse(out(c))).toMatchObject({ id: `correction-${note}`, requirementIds: [note], correction: note, expect: { exitCode: 0 }, timeoutMs: 30000 });
    expect(JSON.parse(await readFile(checksFile(c), 'utf8'))).toMatchObject([{ id: `correction-${note}`, correction: note }]);

    c.stdout.length = 0;
    await runCli(c, ['checks', 'add', '--correction', note, '--id', 'second', '--req', 'R1,R2', '--cmd', writesMarker('n.txt'), '--expect-exit', '0', '--timeout', '5000', '--json']);
    expect(JSON.parse(out(c))).toMatchObject({ id: 'second', requirementIds: ['R1', 'R2'], correction: note, timeoutMs: 5000 });
    // The added set is not trusted yet.
    c.stdout.length = 0;
    await runCli(c, ['checks', 'list']);
    expect(out(c)).toContain('Not accepted');
  });

  it('refuses a correction that is not in the brain, naming the id, and writes nothing', async () => {
    const { c } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--correction', 'L-no-such-note', '--cmd', writesMarker('m.txt')]);
    expect(c.exitCode).toBe(1);
    expect(err(c)).toContain('L-no-such-note');
    await runCli(c, ['checks', 'add', '--correction', '', '--id', 'x', '--req', 'R1', '--cmd', writesMarker('m.txt')]);
    expect(err(c)).toContain('--correction must not be empty');
    expect(await readFile(checksFile(c), 'utf8').then(() => true, () => false)).toBe(false);
  });

  it('still needs an id and requirements for a check that is not a correction', async () => {
    const { c } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--cmd', writesMarker('m.txt')]);
    expect(c.exitCode).toBe(1);
    expect(err(c)).toContain('--id');
  });

  it('shows no corrections part when no check enforces one', async () => {
    const { c } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--id', 'plain', '--req', 'R1', '--cmd', writesMarker('plain.txt')]);
    const text = await doctor(c);
    expect(text).not.toContain('Corrections');
    expect(await fileExists(c, 'plain.txt')).toBe(false);
    expect(c.exitCode).toBeUndefined();
    expect(JSON.parse(await doctor(c, '--json')).corrections).toEqual({ total: 0, accepted: true, outcomes: [] });
  });

  it('doctor runs nothing from a set nobody accepted, and says how many wait', async () => {
    const { c, note } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--correction', note, '--cmd', writesMarker('ran.txt')]);
    // A crew worker cannot accept them either, so its environment cannot make doctor run them.
    const worker = await captureContext({ env: { EDU_CREW_JOB: 'job-1' } });
    worker.ctx.cwd = c.dirs.cwd; worker.ctx.env = { ...c.ctx.env, EDU_CREW_JOB: 'job-1' };
    await runCli(worker, ['checks', 'accept', '--yes']);
    expect(err(worker)).toContain('crew worker cannot accept');

    for (const who of [c, worker]) {
      const text = await doctor(who);
      expect(text).toContain('Corrections');
      expect(text).toMatch(/! 1 correction check\(s\) wait for `edu checks accept`; none ran/);
      expect(who.exitCode).toBeUndefined();
      expect(await fileExists(c, 'ran.txt')).toBe(false);
    }
    expect(JSON.parse(await doctor(c, '--json')).corrections).toEqual({ total: 1, accepted: false, outcomes: [] });
  });

  it('after accept, doctor runs each correction and reports the note, passing or failing', async () => {
    const { c, note } = await workspaceWithLesson('Run the migration dry run first');
    await runCli(c, ['brain', 'remember', '--kind', 'lesson', 'Pin the lockfile']);
    const other = /Remembered (\S+)/.exec(out(c))![1]!;
    await runCli(c, ['checks', 'add', '--correction', note, '--cmd', writesMarker('ran.txt')]);
    await runCli(c, ['checks', 'accept', '--yes']);

    const passing = await doctor(c);
    expect(passing).toMatch(new RegExp(`✓ ${note} "Run the migration dry run first": correction-${note} passes`));
    expect(await fileExists(c, 'ran.txt')).toBe(true);
    expect(c.exitCode).toBeUndefined();

    await runCli(c, ['checks', 'add', '--correction', other, '--cmd', failsLoudly]);
    await runCli(c, ['checks', 'accept', '--yes']);
    const failing = await doctor(c);
    expect(failing).toMatch(new RegExp(`✓ ${note} "Run the migration dry run first": correction-${note} passes`));
    expect(failing).toMatch(new RegExp(`✗ ${other} "Pin the lockfile": correction-${other} failed \\(exit 3: boom\\)`));
    expect(c.exitCode).toBe(1);

    const report = JSON.parse(await doctor(c, '--json')).corrections;
    expect(report).toMatchObject({ total: 2, accepted: true, outcomes: [
      { checkId: `correction-${note}`, note, title: 'Run the migration dry run first', ok: true },
      { checkId: `correction-${other}`, note: other, title: 'Pin the lockfile', ok: false, detail: 'exit 3: boom' },
    ] });
  });

  it('stops running them when checks.json changes after accept, until it is accepted again', async () => {
    const { c, note } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--correction', note, '--cmd', writesMarker('ran.txt')]);
    await runCli(c, ['checks', 'accept', '--yes']);
    await doctor(c);
    expect(await fileExists(c, 'ran.txt')).toBe(true);

    await rm(join(c.dirs.cwd, 'ran.txt'));
    const edited = JSON.parse(await readFile(checksFile(c), 'utf8'));
    edited[0].command = writesMarker('edited.txt');
    await writeFile(checksFile(c), JSON.stringify(edited));
    const text = await doctor(c);
    expect(text).toContain('wait for `edu checks accept`');
    expect(await fileExists(c, 'edited.txt')).toBe(false);
    expect(await fileExists(c, 'ran.txt')).toBe(false);
    expect(c.exitCode).toBeUndefined();

    await runCli(c, ['checks', 'accept', '--yes']);
    await doctor(c);
    expect(await fileExists(c, 'edited.txt')).toBe(true);
  });

  it('reports an unreadable checks.json instead of crashing', async () => {
    const { c } = await workspaceWithLesson();
    await runCli(c, ['checks', 'add', '--id', 'plain', '--req', 'R1', '--cmd', writesMarker('plain.txt')]);
    await writeFile(checksFile(c), '{ not json');
    const text = await doctor(c);
    expect(text).toMatch(/✗ Correction checks not run: .*checks\.json is unreadable/);
    expect(text).toContain('Edu doctor');
    expect(c.exitCode).toBe(1);
  });
});
