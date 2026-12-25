import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect } from 'vitest';
import { e2e, repo, sandbox } from './fixture.js';
import { call, connect } from './mcp.js';

const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));

e2e('builds and launches the extracted desktop bundle from its manifest', async () => {
  const box = sandbox();
  box.run('npm', ['run', 'build:mcpb'], repo);
  const archive = join(repo, 'dist', 'edu.mcpb');
  const dest = join(box.root, 'desktop bundle');
  mkdirSync(dest);
  if (process.platform === 'win32') box.run(join(box.env.SYSTEMROOT!, 'System32', 'tar.exe'), ['-xf', archive, '-C', dest]);
  else box.run('unzip', ['-q', archive, '-d', dest]);

  const manifest = JSON.parse(readFileSync(join(dest, 'manifest.json'), 'utf8'));
  expect(manifest.version).toBe(version);
  const config = manifest.server.mcp_config;
  expect(config.command).toBe('node');
  const client = await connect(new StdioClientTransport({
    command: config.command,
    args: config.args.map((arg: string) => arg.replace('${__dirname}', dest)),
    env: {
      ...box.env,
      EDU_HOME: config.env.EDU_HOME.replace('${user_config.edu_home}', box.home),
      EDU_BUNDLE_PROFILE: config.env.EDU_BUNDLE_PROFILE.replace('${user_config.profile}', 'personal'),
    },
    cwd: box.cwd,
  }));
  expect(client.getServerVersion()).toMatchObject({ name: 'edu', version });
  expect(await call(client, 'edu_brief')).toContain('amber lighthouse');
});

e2e('installs the packed tarball and runs the installed edu binary', { timeout: 300_000 }, () => {
  const box = sandbox();
  // Use the already-built dist. The prepack hook would remove dist during other tests.
  const packed = box.run('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', box.root], repo);
  const tarball = join(box.root, JSON.parse(packed)[0].filename);
  // Killing npm.cmd on timeout leaves its Node child holding the Windows temp directory.
  // Target npm itself and allow for a cold download of the entire dependency tree.
  execFileSync(process.execPath, [
    process.env.npm_execpath!, 'install', '--prefix', box.cwd, '--ignore-scripts', '--no-audit', '--no-fund',
    '--loglevel=http', tarball,
  ], { cwd: box.cwd, env: box.env, timeout: 240_000, stdio: ['ignore', 'ignore', 'pipe'] });
  const edu = join(box.cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'edu.cmd' : 'edu');
  expect(box.run(edu, ['--version'])).toBe(version);
  const doctor = JSON.parse(box.run(edu, ['doctor', '--json']));
  expect(doctor.problems).toEqual([]);
  expect(doctor.brains).toContainEqual(expect.objectContaining({ scope: 'global', root: box.home }));
});
