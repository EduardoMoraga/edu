import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { expect, it, vi } from 'vitest';
import { guardFiles, isolatedEnv, watchConfigs } from './isolation.js';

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

it('detects creation, same-size edits and deletion at default and overridden paths', () => {
  const home = join(homedir(), 'simulated');
  const custom = join(home, 'custom');
  const env = { HOME: home, CODEX_HOME: custom };
  const config = join(home, '.codex/config.toml');
  const agents = join(custom, 'AGENTS.md');
  const absent = watchConfigs(env);
  mkdirSync(dirname(config), { recursive: true });
  mkdirSync(custom);
  writeFileSync(config, 'one');
  writeFileSync(agents, 'two');
  expect(absent.verify).toThrow(config);
  const existing = watchConfigs(env);
  expect(existing.verify).not.toThrow();
  writeFileSync(agents, 'new');
  utimesSync(agents, 1, 1);
  expect(existing.verify).toThrow(agents);
  rmSync(config);
  expect(existing.verify).toThrow(config);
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
