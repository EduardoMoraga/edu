import { mkdtemp, writeFile, chmod, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { eduMcpLaunch, eduServiceMcpLaunch, nodeScriptFromCmdShim, resolveCommand, spawnCli } from './index.js';

describe('platform launching', () => {
  it('starts edu through cmd /c only on Windows', () => {
    expect(eduMcpLaunch('win32')).toEqual({ command: 'cmd', args: ['/c', 'edu', 'mcp'] });
    expect(eduMcpLaunch('darwin')).toEqual({ command: 'edu', args: ['mcp'] });
  });

  it('gives background services an absolute Node + script launch, then the absolute shim, then the plain launch', () => {
    const files = new Set(['/n/bin/node', '/n/lib/edu/dist/cli.js', '/n/bin/edu', '/usr/bin/edu']);
    const base = { platform: 'darwin' as const, execPath: '/n/bin/node', exists: (p: string) => files.has(p), realpath: (p: string) => (p === '/n/bin/edu' ? '/n/lib/edu/dist/cli.js' : p) };
    expect(eduServiceMcpLaunch({ ...base, entry: '/n/bin/edu' })).toEqual({ command: '/n/bin/node', args: ['/n/lib/edu/dist/cli.js', 'mcp'] });
    expect(eduServiceMcpLaunch({ ...base, entry: '/missing/cli.js', env: { PATH: '/nowhere' } })).toEqual({ command: 'edu', args: ['mcp'] });
  });

  it('runs a CLI by bare name, including Windows .cmd shims, and passes arguments with spaces intact', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'edu-shim-'));
    if (process.platform === 'win32') {
      await writeFile(join(dir, 'fakecli.cmd'), '@echo off\r\necho %~1\r\n');
    } else {
      await writeFile(join(dir, 'fakecli'), '#!/bin/sh\necho "$1"\n');
      await chmod(join(dir, 'fakecli'), 0o755);
    }
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH ?? ''}` };
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawnCli('fakecli', ['hello edu world'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout?.on('data', (chunk: Buffer) => { out += chunk.toString(); });
      child.on('error', reject);
      child.on('close', () => resolve(out.trim()));
    });
    expect(output).toBe('hello edu world');
  });
});

describe('Windows shim resolution', () => {
  it('reads the Node script out of an npm .cmd shim', () => {
    const shim = '@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n';
    const script = nodeScriptFromCmdShim('C:\\npm\\claude.cmd', shim);
    expect(script?.replace(/\\/g, '/')).toMatch(/node_modules\/@anthropic-ai\/claude-code\/cli\.js$/);
  });

  it('reads the Node script out of a shim without a trailing backslash after %~dp0', () => {
    const shim = '@ECHO off\r\nnode "%~dp0pi-launcher.js" %*\r\n';
    const script = nodeScriptFromCmdShim(join(tmpdir(), '.pi', 'agent', 'bin', 'pi.cmd'), shim);
    expect(script?.replace(/\\/g, '/')).toMatch(/\.pi\/agent\/bin\/pi-launcher\.js$/);
  });

  it('lets the Windows npm launcher select its CLI when the shim references a prefix helper', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'edu npm shim-'));
    try {
      const npmBin = join(dir, 'node_modules', 'npm', 'bin');
      await mkdir(npmBin, { recursive: true });
      await writeFile(join(npmBin, 'npm-prefix.js'), 'process.stdout.write(process.cwd());');
      await writeFile(join(npmBin, 'npm-cli.js'), '');
      const shim = [
        '@echo off',
        'set "NPM_PREFIX_JS=%~dp0\\node_modules\\npm\\bin\\npm-prefix.js"',
        'set "NPM_CLI_JS=%~dp0\\node_modules\\npm\\bin\\npm-cli.js"',
        '"%NODE_EXE%" "%NPM_CLI_JS%" %*',
      ].join('\r\n');
      await writeFile(join(dir, 'npm.cmd'), shim);
      const args = ['run', 'format:check'];
      expect(resolveCommand('npm', args, { Path: dir, PATHEXT: '.cmd' }, 'win32'))
        .toEqual({ command: 'npm', args, direct: false });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('starts a .cmd-wrapped Node CLI without cmd.exe so pipes in prompts stay literal', async () => {
    if (process.platform !== 'win32') return;
    const dir = await mkdtemp(join(tmpdir(), 'edu-shim-node-'));
    await writeFile(join(dir, 'echo.js'), 'console.log(process.argv[2]);');
    await writeFile(join(dir, 'echocli.cmd'), '@ECHO off\r\n"%_prog%"  "%dp0%\\echo.js" %*\r\n');
    const env = { ...process.env, PATH: `${dir};${process.env.PATH ?? ''}` };
    const output = await new Promise<string>((resolveOut, reject) => {
      const child = spawnCli('echocli', ['explorer|builder|reviewer & more > x'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout?.on('data', (c: Buffer) => { out += c.toString(); });
      child.on('error', reject);
      child.on('close', () => resolveOut(out.trim()));
    });
    expect(output).toBe('explorer|builder|reviewer & more > x');
  });
});
