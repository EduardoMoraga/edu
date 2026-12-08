import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { guardDelete } from './quality-hooks.js';
import { captureContext, runCli } from '../test-support/cli.js';

const exec = promisify(execFile);
const roots: string[] = [];
async function project(useNpm = false) {
  // captureContext defaults to an empty PATH. On Windows, spreading process.env
  // can supply Path instead, which the empty uppercase key would shadow.
  const env = useNpm ? { ...process.env, PATH: process.env.PATH ?? process.env.Path } : {};
  const c = await captureContext({ env });
  roots.push(join(c.dirs.cwd, '..'));
  return c;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

describe('quality hook commands', () => {
  it.each(['claude', 'codex', 'agy'] as const)('prints the %s opt-in configuration', async host => {
    const c = await project();
    await runCli(c, ['hook', 'quality-profile', host]);
    const config = JSON.parse(c.stdout[0]!);
    const events = host === 'agy' ? config['edu-quality'] : config.hooks;
    expect(Object.keys(events).sort()).toEqual(['PreToolUse', 'Stop']);
    expect(events.PreToolUse[0].hooks[0]).toMatchObject({ command: `edu hook guard-delete --host ${host}`, timeout: 10 });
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

  it('delegates an unclassified Antigravity shell call to host policy', async () => {
    const c = await project();
    c.ctx.readStdin = async () => JSON.stringify({
      cwd: c.dirs.cwd, toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf "$DIR"' } },
    });
    await runCli(c, ['hook', 'guard-delete', '--host', 'agy']);
    expect(c.stdout.map(line => JSON.parse(line))).toEqual([{ decision: 'allow' }]);
  });

  it('uses Windows USERPROFILE even with a different Git Bash HOME', async () => {
    const c = await project();
    c.ctx.home = '/c/Users/GitBash';
    c.ctx.env.USERPROFILE = String.raw`C:\Users\Alice`;
    c.ctx.readStdin = async () => JSON.stringify({ tool_input: {
      command: String.raw`Remove-Item -Recurse -Force "C:\Users\Alice"`,
    } });
    await guardDelete(c.ctx, c.dirs.cwd, 'claude', 'win32');
    expect(JSON.parse(c.stdout[0]!)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
  });

  it.each([['darwin', true], ['linux', false]] as const)('on %s, reads an upper-case home as home: %s', async (platform, denied) => {
    const c = await project();
    c.ctx.readStdin = async () => JSON.stringify({ cwd: c.dirs.cwd, tool_input: { command: `rm -rf "${c.ctx.home.toUpperCase()}"` } });
    await guardDelete(c.ctx, c.dirs.cwd, 'claude', platform);
    expect(c.stdout.length > 0).toBe(denied);
  });

  it.each(['USER_CANCELED', 'ERROR'])('skips npm scripts after Antigravity %s', async terminationReason => {
    const c = await project(true);
    await writeFile(join(c.dirs.cwd, 'package.json'), JSON.stringify({ scripts: { 'format:check': 'node missing.cjs' } }));
    c.ctx.readStdin = async () => JSON.stringify({ cwd: c.dirs.cwd, terminationReason });
    await runCli(c, ['hook', 'format-typecheck', '--host', 'agy']);
    expect(c.stdout.map(line => JSON.parse(line))).toEqual([{ decision: 'stop' }]);
    expect(c.stderr).toEqual([]);
  });

  it('runs declared npm scripts in order and reports failure without blocking', async () => {
    const c = await project(true);
    await mkdir(join(c.dirs.cwd, '.git'));
    await mkdir(join(c.dirs.cwd, 'src'));
    await writeFile(join(c.dirs.cwd, 'package.json'), JSON.stringify({ scripts: {
      'format:check': 'node format.cjs',
      format: 'node mutating-formatter.cjs',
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

  async function gitProject() {
    const c = await project(true);
    const repo = c.dirs.cwd;
    await writeFile(join(repo, 'package.json'), JSON.stringify({ scripts: { typecheck: 'node typecheck.cjs' } }));
    await writeFile(join(repo, 'typecheck.cjs'), "require('node:fs').appendFileSync('runs.log', 'x')");
    for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'base']]) {
      await exec('git', args, { cwd: repo });
    }
    const runs = () => readFile(join(repo, 'runs.log'), 'utf8').catch(() => '');
    const stop = async () => {
      c.ctx.readStdin = async () => JSON.stringify({ cwd: repo, session_id: 'session-1' });
      await runCli(c, ['hook', 'format-typecheck', '--host', 'claude']);
    };
    return { c, repo, runs, stop };
  }

  it('reruns the scripts in a Git checkout only after its files change', async () => {
    const { c, repo, runs, stop } = await gitProject();

    await stop();
    expect(await runs()).toBe(''); // A clean checkout has nothing new to check.
    await writeFile(join(repo, 'feature.ts'), 'export {};\n');
    await stop();
    expect(await runs()).toBe('x');
    await stop();
    expect(await runs()).toBe('x'); // A turn that changed nothing skips the scripts.
    await writeFile(join(repo, 'feature.ts'), 'export const value = 1;\n');
    await stop();
    expect(await runs()).toBe('xx');
    expect(c.exitCode).toBe(0);
  }, 20_000);

  // Linux shares /tmp, so another user can create the state folder or plant links in it first.
  it.skipIf(process.platform === 'win32')('never writes its Stop state through a planted link', async () => {
    const { repo, runs, stop } = await gitProject();
    const temp = join(repo, '..', 'tmp');
    const victim = join(repo, '..', 'victim');
    await mkdir(temp);
    await mkdir(victim);
    await writeFile(join(victim, 'bashrc'), 'original\n');
    vi.stubEnv('TMPDIR', temp);
    const folder = join(temp, `edu-quality-${process.getuid!()}`);

    await symlink(victim, folder);
    await writeFile(join(repo, 'feature.ts'), 'export {};\n');
    await stop();
    expect(await runs()).toBe('x');
    expect(await readdir(victim)).toEqual(['bashrc']);

    await rm(folder);
    await mkdir(folder, { mode: 0o755 });
    await writeFile(join(repo, 'feature.ts'), 'export const value = 1;\n');
    await stop();
    expect(await runs()).toBe('xx');
    expect((await stat(folder)).mode & 0o077).toBe(0);
    const [state] = await readdir(folder);
    await rm(join(folder, state!));
    await symlink(join(victim, 'bashrc'), join(folder, state!));
    await writeFile(join(repo, 'feature.ts'), 'export const value = 2;\n');
    await stop();
    expect(await runs()).toBe('xxx');
    expect(await readFile(join(victim, 'bashrc'), 'utf8')).toBe('original\n');
  }, 20_000);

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
