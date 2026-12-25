import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { expect, it } from 'vitest';

const cli = join(import.meta.dirname, '../../dist/cli.js');

it('checks the selected home, live Git origin and host stdio command without symlinks', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'edu doctor ')));
  try {
    const home = join(root, 'custom home');
    const brain = join(home, 'brain');
    mkdirSync(brain, { recursive: true });
    const env = {
      HOME: root, USERPROFILE: root, SystemRoot: process.env.SystemRoot, EDU_CEILING_DIRECTORIES: root,
      PATH: root + delimiter + process.env.PATH,
    };
    const doctor = (vars: NodeJS.ProcessEnv, expectedExit = 0) => {
      const result = spawnSync(process.execPath, [cli, 'doctor', '--json'], { cwd: root, env: vars, encoding: 'utf8', timeout: 15000 });
      expect(result.status, result.stderr || result.stdout).toBe(expectedExit);
      return JSON.parse(result.stdout);
    };
    expect(doctor({ ...env, PATH: root }, 1).portable).toMatchObject({
      profile: 'personal', homeSource: 'default', remote: 'unknown', mcp: { runnable: false },
    });

    if (process.platform === 'win32') {
      writeFileSync(join(root, 'edu.cmd'), `@"${process.execPath}" "${cli}" %*\r\n`);
    } else {
      writeFileSync(join(root, 'edu'), `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
    }
    const git = (...args: string[]) => execFileSync('git', args, { cwd: brain, env });
    git('init', '-q', home);
    git('-C', home, 'remote', 'add', 'origin', 'https://github.com/example/parent.git');
    expect(doctor({ ...env, EDU_HOME: home }).portable.remote).toBe('unknown');
    git('init', '-q');
    git('remote', 'add', 'origin', 'https://github.com/example/other.git');
    const pinned = { ...env, EDU_HOME: home, EDU_MCP_PROFILE: 'memory' };
    const mismatch = expect.stringContaining('Vault Git remote: mismatch');
    expect(doctor(pinned).lines).toContainEqual({ level: 'warn', text: mismatch });
    writeFileSync(join(home, 'profile.json'), JSON.stringify({ id: 'cheil', home, brain, remote: 'EduardoMCheil/cheil-vault' }));
    expect(doctor(pinned, 1).lines).toContainEqual({ level: 'fail', text: mismatch });
    git('remote', 'set-url', 'origin', 'git@github.com:EduardoMCheil/cheil-vault.git');
    expect(doctor(pinned).portable).toEqual({
      profile: 'cheil', home, homeSource: 'EDU_HOME', remote: 'match',
      mcp: { transport: 'stdio', toolProfile: 'memory', runnable: true },
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
