import { mkdir, mkdtemp, readFile, rm, writeFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applySetup, planSetup, type SetupRunner } from './index.js';
import { reconcilePluginMcp } from './plugin-mcp-dedupe.js';

const repo = process.cwd();
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function temp(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8')) as Record<string, any>;
const exists = async (path: string) => readFile(path).then(() => true, () => false);

/** An installed package copy, as npm lays it out, so the load-in-place Claude declaration is reconciled too. */
async function installedPackage(): Promise<string> {
  const root = join(await temp('edu-pkg-'), 'node_modules', 'edu-agent');
  await mkdir(root, { recursive: true });
  for (const part of ['plugins', 'templates', 'package.json']) await cp(join(repo, part), join(root, part), { recursive: true });
  return root;
}

async function put(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

const cheilClaude = (home: string) => ({ type: 'stdio', command: 'node', args: ['cli.js', 'mcp', '--home', join(home, '.edu-cheil'), '--profile', 'cheil'] });

describe('plugin MCP reconciliation', () => {
  it('moves the Claude and agy plugin MCP declarations aside when the user-level config registers Edu', async () => {
    const home = await temp('edu-dedupe-');
    const packageRoot = await installedPackage();
    await put(join(home, '.claude.json'), { mcpServers: { other: { command: 'other' }, edu: cheilClaude(home) } });
    await put(join(home, '.claude/plugins/cache/edu/edu/8.0.0/.mcp.json'), { edu: { command: 'edu', args: ['mcp'] } });
    await put(join(home, '.gemini/config/mcp_config.json'), { mcpServers: { edu: cheilClaude(home) } });
    await put(join(home, '.gemini/config/plugins/edu/mcp_config.json'), { mcpServers: { edu: { command: 'edu', args: ['mcp'] } } });
    await mkdir(join(home, '.edu'), { recursive: true });

    const { notes } = await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu') });

    expect(await exists(join(packageRoot, 'plugins/claude-code/.mcp.json'))).toBe(false);
    expect(await exists(join(home, '.claude/plugins/cache/edu/edu/8.0.0/.mcp.json'))).toBe(false);
    expect(await exists(join(home, '.gemini/config/plugins/edu/mcp_config.json'))).toBe(false);
    // The pinned user-level registrations and the user's other servers are untouched.
    expect((await readJson(join(home, '.claude.json'))).mcpServers).toEqual({ other: { command: 'other' }, edu: cheilClaude(home) });
    expect((await readJson(join(home, '.gemini/config/mcp_config.json'))).mcpServers.edu).toEqual(cheilClaude(home));
    expect(notes.filter(note => note.includes('moved'))).toHaveLength(3);

    // Idempotent.
    expect((await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu') })).notes).toEqual([]);
  });

  it('keeps the plugin declaration when there is no user-level registration, and pins it to a bound Cheil profile', async () => {
    const home = await temp('edu-dedupe-');
    const packageRoot = await installedPackage();
    await put(join(home, '.edu-cheil/profile.json'), { id: 'cheil', home: join(home, '.edu-cheil'), brain: join(home, 'cheil-brain'), remote: 'EduardoMCheil/cheil-vault' });
    await put(join(home, '.gemini/config/plugins/edu/mcp_config.json'), { mcpServers: { edu: { command: 'edu', args: ['mcp'], env: { EDU_AGENT: 'agy' } } } });

    await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu-cheil') });

    expect((await readJson(join(packageRoot, 'plugins/claude-code/.mcp.json'))).edu.args).toEqual(['mcp', '--home', join(home, '.edu-cheil'), '--profile', 'cheil']);
    expect((await readJson(join(home, '.gemini/config/plugins/edu/mcp_config.json'))).mcpServers.edu).toMatchObject({ args: ['mcp', '--home', join(home, '.edu-cheil'), '--profile', 'cheil'], env: { EDU_AGENT: 'agy' } });
  });

  it('leaves the plugin declaration plain for the default personal home', async () => {
    const home = await temp('edu-dedupe-');
    const packageRoot = await installedPackage();
    const before = await readFile(join(packageRoot, 'plugins/claude-code/.mcp.json'), 'utf8');
    await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu') });
    expect(await readFile(join(packageRoot, 'plugins/claude-code/.mcp.json'), 'utf8')).toBe(before);
  });

  it('restores the plugin declaration when the user-level registration is gone', async () => {
    const home = await temp('edu-dedupe-');
    const packageRoot = await installedPackage();
    await put(join(home, '.gemini/config/mcp_config.json'), { mcpServers: { edu: { command: 'edu', args: ['mcp'] } } });
    await put(join(home, '.gemini/config/plugins/edu/mcp_config.json'), { mcpServers: { edu: { command: 'edu', args: ['mcp'] } } });
    await mkdir(join(home, '.edu'), { recursive: true });
    await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu') });
    expect(await exists(join(home, '.gemini/config/plugins/edu/mcp_config.json'))).toBe(false);

    await put(join(home, '.gemini/config/mcp_config.json'), { mcpServers: {} });
    await reconcilePluginMcp({ home, packageRoot, env: {}, brainRoot: join(home, '.edu') });
    expect(await exists(join(home, '.gemini/config/plugins/edu/mcp_config.json'))).toBe(true);
  });

  it('setup on a machine bound to Cheil does not add a second, personal Edu server to Claude or agy', async () => {
    const home = await temp('edu-dedupe-');
    const packageRoot = await installedPackage();
    await put(join(home, '.claude.json'), { mcpServers: { edu: cheilClaude(home) } });
    await put(join(home, '.gemini/config/mcp_config.json'), { mcpServers: { edu: cheilClaude(home) } });
    const runner: SetupRunner = async command => {
      // The host installers copy the plugin, MCP declaration included.
      if (command.cli === 'agy' && command.args[1] === 'install') {
        await cp(command.args[2]!, join(home, '.gemini/config/plugins/edu'), { recursive: true });
      }
      if (command.cli === 'claude' && command.args[1] === 'install') {
        await cp(join(packageRoot, 'plugins/claude-code'), join(home, '.claude/plugins/cache/edu/edu/8.0.0'), { recursive: true });
      }
      return { exitCode: 0, stdout: command.args.includes('list') ? '' : '' };
    };
    const plan = await planSetup({ clis: ['claude', 'agy'], packageRoot, home, runner });
    await applySetup(plan, { runner, templatesDir: join(packageRoot, 'templates'), platform: 'linux', brainRoot: join(home, '.edu-cheil'), env: {} });

    const pluginServers = [
      join(packageRoot, 'plugins/claude-code/.mcp.json'),
      join(home, '.claude/plugins/cache/edu/edu/8.0.0/.mcp.json'),
      join(home, '.gemini/config/plugins/edu/mcp_config.json'),
    ];
    for (const file of pluginServers) expect(await exists(file), file).toBe(false);
    expect((await readJson(join(home, '.claude.json'))).mcpServers.edu).toEqual(cheilClaude(home));
    expect((await readJson(join(home, '.gemini/config/mcp_config.json'))).mcpServers.edu).toEqual(cheilClaude(home));
  });
});
