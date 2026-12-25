import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import spawn from 'cross-spawn';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolatedEnv } from '../src/test-support/isolation.js';

// What `npm pack` would publish, from the committed dist/ (no build, no network, no real HOME).
let files: string[] = [];
let home: string;
function packFiles(cwd: string) {
  const result = spawn.sync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd, encoding: 'utf8',
    env: { ...process.env, ...isolatedEnv(home), npm_config_update_notifier: 'false' },
  });
  expect(result.status, result.stderr).toBe(0);
  return (JSON.parse(result.stdout) as Array<{ files: Array<{ path: string }> }>)[0]!.files.map(file => file.path);
}
beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'edu-pack-'));
  files = packFiles(process.cwd());
}, 60_000);
afterAll(async () => { await rm(home, { recursive: true, force: true }); });

describe('published package', () => {
  it('excludes desktop archives even when they were built before packing', async () => {
    expect(files.filter(path => path.endsWith('.mcpb'))).toEqual([]);
    const fixture = join(home, 'package');
    await mkdir(join(fixture, 'dist', 'nested'), { recursive: true });
    await copyFile('package.json', join(fixture, 'package.json'));
    for (const file of ['cli.js', 'edu.mcpb', 'nested/edu.mcpb']) await writeFile(join(fixture, 'dist', file), 'fixture');
    const packed = packFiles(fixture);
    expect(packed).toContain('dist/cli.js');
    expect(packed.filter(path => path.endsWith('.mcpb'))).toEqual([]);
  });

  it('ships the CLI, the library entry and its types', () => {
    expect(files).toEqual(expect.arrayContaining(['dist/cli.js', 'dist/index.js', 'dist/index.d.ts', 'package.json', 'README.md', 'LICENSE']));
  });

  it('leaves out source maps, tests, and build-only plugin source templates', () => {
    expect(files.filter(path => path.endsWith('.map'))).toEqual([]);
    expect(files.filter(path => /\.test\.tsx?$/.test(path))).toEqual([]);
    for (const buildOnly of ['templates/claude-mod/', 'templates/pi/', 'templates/opencode/', 'templates/doors/', 'templates/commands/']) {
      expect(files.filter(path => path.startsWith(buildOnly)), buildOnly).toEqual([]);
    }
    expect(files).toEqual(expect.arrayContaining([
      'templates/EDU.md',
      'templates/skills/edu-security-scan/SKILL.md',
      'plugins/claude-code/hooks/deck.tsx',
      'plugins/pi/extensions/edu.ts',
      'plugins/opencode/tui/edu.tsx',
      'plugins/doors/personal/AGENTS.md',
    ]));
  });
});
