import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { buildPlugins } from './build-plugins.js';

it('pins MCP arguments for filtered environments and keeps quality hooks opt-in across repeated builds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'edu plugins '));
  try {
    for (const file of ['package.json', 'templates']) await cp(join(import.meta.dirname, '..', file), join(root, file), { recursive: true });
    const home = String.raw`C:\Users\Edu User\My Brain\.edu`;
    const options = { home, profile: 'personal' };
    await buildPlugins(root, options);
    expect(await buildPlugins(root, options)).toEqual({ changed: false, files: [] });
    expect(await buildPlugins(root, { ...options, check: true })).toEqual({ changed: false, files: [] });
    const read = (file: string) => readFile(join(root, 'plugins', file), 'utf8');
    const codex = JSON.parse(await read('codex/.mcp.json')).mcpServers.edu;
    const claude = JSON.parse(await read('claude-code/.mcp.json')).edu;
    const agy = () => read('agy/mcp_config.json').then(text => JSON.parse(text).mcpServers.edu);
    for (const server of [codex, claude, await agy()]) expect(server.args).toEqual(['mcp', '--home', home, '--profile', 'personal']);
    expect((await agy()).env).toEqual({ EDU_AGENT: 'agy' });
    expect(codex.env_vars).toContain('EDU_HOME');
    for (const path of await readdir(join(root, 'plugins'), { recursive: true })) {
      if (!path.endsWith('.json') || path.endsWith('quality-hooks.opt-in.json')) continue;
      expect(await read(path), path).not.toMatch(/quality-hooks|guard-delete|format-typecheck|"(PreToolUse|Stop)"/);
    }
    await expect(buildPlugins(root, { home: 'relative' })).rejects.toThrow('--home');
    await expect(buildPlugins(root, { profile: 'memory' })).rejects.toThrow('--profile');
    await buildPlugins(root, { home });
    const legacy = JSON.parse(await read('codex/.mcp.json')).mcpServers.edu;
    expect(legacy).toMatchObject({ args: ['mcp'], env: { EDU_AGENT: 'codex', EDU_HOME: home } });
    expect(legacy.env_vars).not.toContain('EDU_HOME');
    expect(JSON.parse(await read('claude-code/.mcp.json')).edu.env.EDU_HOME).toBe(home);
    expect(await agy()).toEqual({ command: 'edu', args: ['mcp'], env: { EDU_AGENT: 'agy', EDU_HOME: home } });
    await buildPlugins(root, { profile: 'cheil' });
    expect((await agy()).args).toEqual(['mcp', '--profile', 'cheil']);
    await buildPlugins(root);
    expect(await agy()).toEqual({ command: 'edu', args: ['mcp'], env: { EDU_AGENT: 'agy' } });
    expect(JSON.parse(await read('codex/.mcp.json')).mcpServers.edu.args).toEqual(['mcp']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
