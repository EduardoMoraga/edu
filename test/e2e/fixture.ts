import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import spawn from 'cross-spawn';
import { it, onTestFinished } from 'vitest';

// The repository's unit project also discovers test/**/*.test.ts.
export const e2e = it.skipIf(process.env.EDU_E2E_RUN !== '1');
export const repo = resolve(import.meta.dirname, '../..');
export const cli = join(repo, 'dist', 'cli.js');
export const instructions = '# E2E fixture\nCite the amber lighthouse.';

export function sandbox() {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'edu-e2e-')));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

  function profile(id: 'personal' | 'cheil') {
    const home = join(root, id + '-test', '.edu');
    mkdirSync(home, { recursive: true });
    // Required profile schema literals only. Neither is ever used as a Git destination.
    const remote = id === 'personal' ? 'EduardoMoraga/edu-vault' : 'EduardoMCheil/cheil-vault';
    writeFileSync(join(home, 'profile.json'), JSON.stringify({ id, home, brain: join(home, 'brain'), remote }));
    writeFileSync(join(home, 'EDU.md'), instructions);
    return home;
  }

  const home = profile('personal');
  const cheil = profile('cheil');
  const cwd = join(root, 'work');
  const user = join(root, 'personal-test');
  const temp = join(root, 'tmp');
  // Allowlist only. Never forward a caller's vault, host settings, tokens or Git overrides.
  const env: Record<string, string> = {
    PATH: process.env.PATH!, HOME: user, USERPROFILE: user, EDU_HOME: home, EDU_CEILING_DIRECTORIES: root,
    CODEX_HOME: join(user, '.codex'), CLAUDE_CONFIG_DIR: join(user, '.claude'), GEMINI_CLI_HOME: user,
    GROK_HOME: join(user, '.grok'), XDG_CONFIG_HOME: join(user, '.config'), XDG_CACHE_HOME: join(user, '.cache'),
    XDG_DATA_HOME: join(user, '.local', 'share'), XDG_STATE_HOME: join(user, '.local', 'state'),
    APPDATA: join(user, 'AppData', 'Roaming'), LOCALAPPDATA: join(user, 'AppData', 'Local'),
    TMPDIR: temp, TMP: temp, TEMP: temp, NO_COLOR: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
    GIT_CEILING_DIRECTORIES: root, npm_config_cache: join(root, 'npm-cache'),
  };
  if (process.platform === 'win32') {
    for (const key of ['SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT', 'PROGRAMFILES']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    env.HOMEDRIVE = user.slice(0, 2);
    env.HOMEPATH = user.slice(2);
  }
  for (const dir of [cwd, temp, env.CODEX_HOME!, env.CLAUDE_CONFIG_DIR!]) mkdirSync(dir, { recursive: true });

  function run(command: string, args: string[], directory = cwd, timeout = 60_000) {
    const result = spawn.sync(command, args, {
      cwd: directory, env, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${command} exited ${result.status}: ${result.stderr || result.stdout}`);
    return result.stdout.trim();
  }

  return { root, home, cheil, brain: join(home, 'brain'), env, cwd, run };
}

export type Sandbox = ReturnType<typeof sandbox>;
