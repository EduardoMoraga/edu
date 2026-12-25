import { execFile as execFileCallback } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { CliId, EduEvent, Engine, EngineRunRequest } from '../../core/contracts.js';
import { engineCapabilities } from '../../engine/autonomy.js';
import { captureContext, err, out, runCli, type Captured } from '../../test-support/cli.js';

const execFile = promisify(execFileCallback);
const git = (cwd: string, ...args: string[]) => execFile('git', ['-c', 'user.name=Edu', '-c', 'user.email=edu@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd });

const reply = (...findings: object[]) => `\`\`\`json\n${JSON.stringify({ findings })}\n\`\`\``;
const retryBug = { file: 'retry.js', line: 3, severity: 'high' };

/** A context whose CLIs answer from a script; `asked` records each request in order. */
async function reviewing(answers: Partial<Record<CliId, string>>, env: NodeJS.ProcessEnv = {}) {
  const clis = Object.keys(answers) as CliId[];
  const captured = await captureContext({ detected: clis, env });
  const asked: EngineRunRequest[] = [];
  captured.ctx.availableClis = clis;
  captured.ctx.engineFactory = (cli): Engine => ({
    cli, capabilities: engineCapabilities(cli), available: async () => true,
    async *run(request) { asked.push(request); yield { type: 'agent.text', agentId: 'r', text: answers[cli] ?? '', at: new Date().toISOString() } satisfies EduEvent; },
  });
  return { captured, asked };
}

async function plantedRepo(captured: Captured) {
  const cwd = captured.dirs.cwd;
  await git(cwd, 'init', '-q');
  await writeFile(join(cwd, 'retry.js'), 'function retry(fn) {\n  for (let i = 0; i < 3; i++) {\n    try { return fn(); } catch {}\n  }\n}\n');
  await git(cwd, 'add', '.');
  await git(cwd, 'commit', '-q', '-m', 'init');
  await writeFile(join(cwd, 'retry.js'), 'function retry(fn) {\n  for (;;) {\n    try { return fn(); } catch {}\n  }\n}\n');
}

describe('edu crew review', () => {
  it('prints the merged findings of the panel for the working-tree diff', async () => {
    const { captured, asked } = await reviewing({
      claude: reply({ ...retryBug, claim: 'The retry loop has no limit, so a failing call retries forever' }, { file: 'retry.js', line: 4, severity: 'low', claim: 'The empty catch hides every error' }),
      codex: reply({ ...retryBug, line: 2, claim: 'Retries forever: the loop no longer limits the number of attempts', severity: 'medium' }),
    });
    await plantedRepo(captured);
    await runCli(captured, ['crew', 'review']);
    expect(err(captured)).toBe('');
    expect(out(captured).split('\n')).toEqual([
      'Reviewed the diff against HEAD with claude, codex (2 of 2 answered).',
      '2 finding(s), 1 raised by more than one reviewer. Verify each against the code before acting on it.',
      '1. [2/2 claude+codex] high retry.js:3 The retry loop has no limit, so a failing call retries forever',
      '2. [1/2 claude] low retry.js:4 The empty catch hides every error',
    ]);
    expect(asked.map(request => request.cli).sort()).toEqual(['claude', 'codex']);
    expect(asked.every(request => request.autonomy === 'readonly' && request.prompt.includes('-  for (let i = 0; i < 3; i++) {'))).toBe(true);
  });

  it('prints the report as one line of JSON for scripts', async () => {
    const { captured } = await reviewing({ claude: reply({ ...retryBug, claim: 'Retries forever' }), codex: 'LGTM' });
    await plantedRepo(captured);
    await runCli(captured, ['crew', 'review', '--json']);
    const report = JSON.parse(out(captured));
    expect(out(captured).split('\n')).toHaveLength(1);
    expect(report.panel).toEqual([
      { cli: 'claude', ok: true, findings: [{ file: 'retry.js', line: 3, severity: 'high', claim: 'Retries forever' }] },
      { cli: 'codex', ok: true, findings: [], raw: 'LGTM' },
    ]);
    expect(report.findings).toEqual([{ file: 'retry.js', line: 3, severity: 'high', claim: 'Retries forever', reviewers: ['claude'] }]);
    expect(report.summary).toContain('codex answered without a readable findings block');
  });

  it('reviews a plan file with --plan, and asks exactly the CLIs given with --cli', async () => {
    const { captured, asked } = await reviewing({ claude: reply(), codex: reply(), pi: reply({ severity: 'low', claim: 'Step 2 has no owner' }) });
    await mkdir(join(captured.dirs.cwd, 'docs'));
    await writeFile(join(captured.dirs.cwd, 'docs', 'plan.md'), '# Plan\n1. Ship it.\n2. Tell people.\n');
    await runCli(captured, ['crew', 'review', '--plan', 'docs/plan.md', '--cli', 'pi', 'codex']);
    expect(err(captured)).toBe('');
    expect(asked.map(request => request.cli).sort()).toEqual(['codex', 'pi']);
    expect(asked[0]!.prompt).toContain('2. Tell people.');
    expect(out(captured)).toContain('Reviewed plan docs/plan.md with pi, codex (2 of 2 answered).');
    expect(out(captured)).toContain('1. [1/2 pi] low plan Step 2 has no owner');
  });

  it('sizes the panel with --reviewers, and says so when one reviewer is weaker evidence', async () => {
    const { captured, asked } = await reviewing({ claude: reply(), codex: reply() });
    await writeFile(join(captured.dirs.cwd, 'plan.md'), '# Plan\n');
    await runCli(captured, ['crew', 'review', '--plan', 'plan.md', '--reviewers', '1']);
    expect(asked).toHaveLength(1);
    expect(out(captured)).toContain('Note: Only one reviewer is on the panel');
  });

  it('refuses bad input with one clear line and runs nobody', async () => {
    const { captured, asked } = await reviewing({ claude: reply(), codex: reply() });
    await writeFile(join(captured.dirs.cwd, 'plan.md'), '# Plan\n');
    for (const [argv, message] of [
      [['--cli', 'gpt'], 'Unknown CLI "gpt"'],
      [['--cli', 'Codex'], 'Unknown CLI "Codex"'],
      [['--cli', ' codex '], 'Unknown CLI " codex "'],
      [['--cli', 'agy'], 'agy is not installed (installed: claude, codex)'],
      [['--reviewers', '0'], 'reviewers must be a whole number of at least 1'],
      [['--reviewers', 'many'], 'reviewers must be a whole number of at least 1'],
      [['--plan', 'plan.md', '--base', 'main'], 'a diff (base) or a plan, not both'],
      [['--plan', 'nope.md'], 'Plan file not found: nope.md'],
    ] as const) {
      captured.stderr.length = 0;
      await runCli(captured, ['crew', 'review', ...argv]);
      expect(err(captured)).toContain(message);
      expect(captured.exitCode).toBe(1);
    }
    expect(asked).toEqual([]);
  });

  it('says so when no read-only CLI is installed', async () => {
    const captured = await captureContext({ detected: [] });
    await runCli(captured, ['crew', 'review']);
    expect(err(captured)).toContain('No available read-only reviewer CLI different from the caller');
    expect(captured.exitCode).toBe(1);
  });

  it('is not available to a crew worker, like every command that starts agents', async () => {
    const { captured, asked } = await reviewing({ claude: reply() }, { EDU_CREW_JOB: 'job-1' });
    await runCli(captured, ['crew', 'review']);
    expect(err(captured)).toContain('A crew worker cannot start reviews');
    expect(asked).toEqual([]);
  });
});
