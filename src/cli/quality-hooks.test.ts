import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captureContext, runCli } from '../test-support/cli.js';

const roots: string[] = [];
async function project(useNpm = false) {
  const c = await captureContext({ env: useNpm ? process.env : {} });
  roots.push(join(c.dirs.cwd, '..'));
  return c;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe('quality hook commands', () => {
  it.each(['claude', 'codex', 'agy'] as const)('prints the %s opt-in configuration', async host => {
    const c = await project();
    await runCli(c, ['hook', 'quality-profile', host]);
    const config = JSON.parse(c.stdout[0]!);
    const events = host === 'agy' ? config['edu-quality'] : config.hooks;
    expect(Object.keys(events).sort()).toEqual(['PreToolUse', 'Stop']);
    expect(events.PreToolUse[0].hooks[0].command).toBe(`edu hook guard-delete --host ${host}`);
    const stop = host === 'agy' ? events.Stop[0] : events.Stop[0].hooks[0];
    expect(stop.command).toBe(`edu hook format-typecheck --host ${host}`);
  });

  it.each(['claude', 'codex', 'agy'] as const)('returns the %s denial protocol for a checkout root', async host => {
    const c = await project();
    await writeFile(join(c.dirs.cwd, '.git'), 'gitdir: ../linked-git\n');
    await mkdir(join(c.dirs.cwd, 'src'));
    c.ctx.readStdin = async () => JSON.stringify(host === 'agy'
      ? { workspacePaths: [c.dirs.cwd], toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf .' } } }
      : { cwd: c.dirs.cwd, tool_name: 'Bash', tool_input: { command: 'rm -rf ..', workdir: 'src' } });
    await runCli(c, ['hook', 'guard-delete', '--host', host]);
    expect(JSON.parse(c.stdout[0]!)).toMatchObject(host === 'agy'
      ? { decision: 'deny' }
      : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' } });
    expect(c.exitCode).toBe(0);
  });

  it('has a normal Antigravity response for missing inputs', async () => {
    const c = await project();
    for (const name of ['guard-delete', 'format-typecheck']) {
      await runCli(c, ['hook', name, '--host', 'agy']);
    }
    expect(c.stdout.map(line => JSON.parse(line))).toEqual([{ decision: 'allow' }, { decision: 'stop' }]);
    expect(c.exitCode).toBe(0);
  });

  it('runs declared npm scripts in order and reports failure without blocking', async () => {
    const c = await project(true);
    await mkdir(join(c.dirs.cwd, '.git'));
    await mkdir(join(c.dirs.cwd, 'src'));
    await writeFile(join(c.dirs.cwd, 'package.json'), JSON.stringify({ scripts: {
      format: 'node format.cjs',
      fmt: 'node missing.cjs',
      typecheck: 'node typecheck.cjs',
    } }));
    await writeFile(join(c.dirs.cwd, 'format.cjs'), "require('node:fs').appendFileSync('order', 'format\\n')");
    await writeFile(join(c.dirs.cwd, 'typecheck.cjs'), "require('node:fs').appendFileSync('order', 'typecheck\\n'); process.exitCode = 1");
    const cwd = join(c.dirs.cwd, 'src');
    c.ctx.readStdin = async () => JSON.stringify({ cwd, stop_hook_active: true });
    await runCli(c, ['hook', 'format-typecheck', '--host', 'codex']);
    expect(c.stdout).toEqual([]);
    await expect(readFile(join(c.dirs.cwd, 'order'))).rejects.toMatchObject({ code: 'ENOENT' });

    c.ctx.readStdin = async () => JSON.stringify({ cwd });
    await runCli(c, ['hook', 'format-typecheck', '--host', 'codex']);
    expect(await readFile(join(c.dirs.cwd, 'order'), 'utf8')).toBe('format\ntypecheck\n');
    expect(c.stdout.map(line => JSON.parse(line))).toEqual([{ systemMessage: expect.stringContaining('npm run typecheck (exit 1)') }]);
    expect(c.exitCode).toBe(0);
  }, 15_000);

  it('times out a long-running npm script and returns normally', async () => {
    const c = await project(true);
    await writeFile(join(c.dirs.cwd, 'package.json'), JSON.stringify({ scripts: { format: 'node format.cjs' } }));
    await writeFile(join(c.dirs.cwd, 'format.cjs'), 'setTimeout(() => {}, 60_000)');
    c.ctx.readStdin = async () => JSON.stringify({ workspacePaths: [c.dirs.cwd] });
    await runCli(c, ['hook', 'format-typecheck', '--host', 'agy']);
    expect(JSON.parse(c.stdout[0]!)).toEqual({ decision: 'stop' });
    expect(c.stderr).toEqual([expect.stringContaining('npm run format (timed out)')]);
    expect(c.exitCode).toBe(0);
  }, 15_000);
});
