import { mkdirSync, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect } from 'vitest';
import { e2e, repo, sandbox } from './fixture.js';
import { call, connect } from './mcp.js';

const { version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));

e2e('builds and launches the extracted desktop bundle from its manifest', async () => {
  const box = sandbox();
  box.run('npm', ['run', 'build:mcpb', '--', '--out', box.root], repo);
  const archive = join(box.root, 'edu.mcpb');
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
  // Direct Vitest runs lack npm_execpath. Use the fixture's cross-platform PATH lookup then.
  const npm = process.env.npm_execpath;
  const args = ['install', '--prefix', box.cwd, '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=http', tarball];
  box.run(npm ? process.execPath : 'npm', npm ? [npm, ...args] : args, box.cwd, 240_000);
  const bin = join(box.cwd, 'node_modules', '.bin');
  const edu = join(bin, process.platform === 'win32' ? 'edu.cmd' : 'edu');
  // Doctor probes `edu mcp --help` by name. Probe the newly installed binary even on a developer machine.
  box.env.PATH = bin + delimiter + box.env.PATH;
  expect(box.run(edu, ['--version'])).toBe(version);
  const doctor = JSON.parse(box.run(edu, ['doctor', '--json']));
  expect(doctor.portable.mcp.runnable).toBe(true);
  expect(doctor.problems).toEqual([]);
  expect(doctor.brains).toContainEqual(expect.objectContaining({ scope: 'global', root: box.home }));
});
