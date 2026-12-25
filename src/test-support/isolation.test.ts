import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { guardFiles, installIsolatedEnv, isolatedEnv, watchConfigs } from './isolation.js';

it('isolates the worker before imports and survives fixture env resets', () => {
  const home = process.env.HOME!;
  expect(dirname(home)).toBe(tmpdir());
  expect(home).not.toBe(userInfo().homedir);
  expect(homedir()).toBe(home);
  vi.stubEnv('HOME', join(home, 'nested'));
  vi.unstubAllEnvs();
  for (const [key, path] of Object.entries(isolatedEnv(home))) {
    expect(process.env[key]).toBe(path);
    expect(path === home || path.startsWith(home + sep)).toBe(true);
  }
});

it('can give a child its own home without inheriting host overrides', () => {
  const env = isolatedEnv(join(homedir(), 'child'));
  const result = execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(process.env))'], {
    encoding: 'utf8', env: { SystemRoot: process.env.SystemRoot, ...env },
  });
  expect(JSON.parse(result)).toMatchObject(env);
});

it('clears inherited Git repository overrides and disables system configuration before spawning children', () => {
  const env: NodeJS.ProcessEnv = {
    GIT_DIR: 'other.git', GIT_WORK_TREE: 'other', GIT_INDEX_FILE: 'other.index', GIT_CONFIG_NOSYSTEM: '0',
  };
  installIsolatedEnv(env, join(homedir(), 'git-home'));
  for (const source of [env, process.env]) {
    expect(source.GIT_CONFIG_NOSYSTEM).toBe('1');
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) expect(source[key]).toBeUndefined();
  }
});

it('detects creation, same-size edits and deletion of managed blocks at default and overridden paths', () => {
  const home = join(homedir(), 'simulated');
  const custom = join(home, 'custom');
  const env = { HOME: home, CODEX_HOME: custom };
  const config = join(home, '.codex/config.toml');
  const agents = join(custom, 'AGENTS.md');
  const absent = watchConfigs(env);
  mkdirSync(dirname(config), { recursive: true });
  mkdirSync(custom);
  writeFileSync(config, '# edu:start\n[mcp_servers.edu]\ncommand = "edu"\n# edu:end');
  const block = '<!-- edu:core:start -->\ntwo\n<!-- edu:core:end -->';
  writeFileSync(agents, block);
  expect(absent.verify).toThrow(config);
  const existing = watchConfigs(env);
  expect(existing.verify).not.toThrow();
  writeFileSync(agents, block.replace('two', 'new'));
  expect(existing.verify).toThrow(agents);
  rmSync(config);
  expect(existing.verify).toThrow(config);
});

it.each([
  ['.claude.json', '{"mcpServers":{"edu":{"command":"edu","args":["mcp"]}}}',
    '{"session":"live","mcpServers":{"other":{},"edu":{"args":["mcp"],"command":"edu"}}}', 'mcp"'],
  ['.claude.json', '{"projects":{"work":{"mcpServers":{"edu":{"command":"edu"}}}}}',
    '{"projects":{"work":{"lastCost":3,"mcpServers":{"edu":{"command":"edu"}}},"other":{}}}', 'command'],
  ['.codex/config.toml', '[mcp_servers.edu]\ncommand = "edu"',
    'model = "other"\n[mcp_servers.edu]\ncommand = "edu"\n[projects.work]\ntrust_level = "trusted"', 'command'],
  ['.edu/config.json', '{"defaultCli":"codex"}', '{"lastSession":42,"defaultCli":"codex"}', 'codex'],
  ['.claude/settings.json', '{"hooks":{"SessionStart":[{"hooks":[{"command":"edu hook session-start"}]}]}}',
    '{"hooks":{"SessionStart":[{"hooks":[{"command":"other"},{"command":"edu hook session-start"}]}]}}', 'session-start'],
  ['.codex/AGENTS.md', '<!-- edu:core:start -->\nHello\n<!-- edu:core:end -->',
    'personal notes\n<!-- edu:core:start -->\nHello\n<!-- edu:core:end -->', 'Hello'],
  ['.codex/config.toml', '# edu:top:start\nnotify = ["edu"]\n# edu:top:end',
    '# edu:top:start\nnotify = ["edu"]\n# edu:top:end\nmodel = "other"', 'notify'],
  ['.codex/config.toml', '[marketplaces.edu]\nsource = "local"',
    '[marketplaces.edu]\nsource = "local"\n[plugins.other]\nenabled = true', 'local'],
  ['.codex/config.toml', '[plugins."edu@edu"]\nenabled = true',
    '[plugins."edu@edu"]\nenabled = true\n[profiles.work]\nmodel = "other"', 'enabled'],
  ['.edu/EDU.md', '<!-- edu:core -->contract<!-- /edu:core -->',
    '<!-- edu:core -->contract<!-- /edu:core -->\nuser notes', 'contract'],
])('ignores live session changes in %s but detects edits to Edu entries', (name, original, live, key) => {
  const home = mkdtempSync(join(homedir(), 'sessions-'));
  const path = join(home, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, original);
  const watched = watchConfigs({ HOME: home });
  writeFileSync(path, live);
  utimesSync(path, 1, 1);
  expect(watched.verify).not.toThrow();
  writeFileSync(path, live.replace(key, 'x' + key.slice(1)));
  utimesSync(path, 1, 1);
  expect(watched.verify).toThrow(path);
});

it('ignores creation and deletion of files with no Edu entries', () => {
  const home = join(homedir(), 'unrelated');
  mkdirSync(home);
  const path = join(home, '.claude.json');
  const before = watchConfigs({ HOME: home });
  writeFileSync(path, '{"sessionId":"live"}');
  expect(before.verify).not.toThrow();
  const during = watchConfigs({ HOME: home });
  rmSync(path);
  expect(during.verify).not.toThrow();
});

it('allows a checkout under Edu while guarding sibling paths and nested protected roots', () => {
  const vault = join(homedir(), 'Edu');
  const repo = join(vault, 'repo');
  const nested = join(repo, '.codex');
  const file = join(repo, 'package.json');
  mkdirSync(nested, { recursive: true });
  writeFileSync(file, '{}');
  const finish = guardFiles(new Set([vault, repo, nested]), repo);
  try {
    expect(readFileSync(file, 'utf8')).toBe('{}');
    expect(() => readFileSync(join(vault, 'repo-other', 'note.md'))).toThrow('Test isolation blocked');
    expect(() => readFileSync(join(nested, 'config.toml'))).toThrow('Test isolation blocked');
    expect(() => copyFileSync(file, join(vault, 'note.md'))).toThrow('Test isolation blocked');
  } finally {
    expect(finish).toThrow('Test isolation blocked');
  }
});

it('blocks direct reads and writes even if the caller swallows the error', async () => {
  const dir = join(homedir(), 'protected');
  const path = join(dir, 'config.toml');
  mkdirSync(dir);
  writeFileSync(path, 'original');
  const finish = guardFiles(new Set([dir]));
  try {
    expect(() => readFileSync(path)).toThrow('Test isolation blocked');
    await expect(async () => writeFile(path, 'changed')).rejects.toThrow('Test isolation blocked');
  } finally {
    expect(finish).toThrow(path);
  }
  expect(readFileSync(path, 'utf8')).toBe('original');
});
