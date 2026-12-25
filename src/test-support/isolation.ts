import fs, { mkdtempSync, rmSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';

/** Path overrides only. Subprocesses can keep their existing environment allowlist. */
export function isolatedEnv(home: string) {
  return {
    HOME: home, USERPROFILE: home,
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GEMINI_CLI_HOME: join(home, '.gemini'),
    PI_CODING_AGENT_DIR: join(home, '.pi', 'agent'),
    EDU_HOME: join(home, '.edu'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_RUNTIME_DIR: join(home, 'run'),
    npm_config_cache: join(home, '.npm'),
    npm_config_userconfig: join(home, '.npmrc'),
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig'),
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
  };
}

const configs = {
  CODEX_HOME: ['AGENTS.md', 'config.toml'],
  CLAUDE_CONFIG_DIR: ['settings.json', 'CLAUDE.md'],
  GEMINI_CLI_HOME: ['settings.json', '.gemini/settings.json', 'GEMINI.md'],
  EDU_HOME: ['config.json', 'EDU.md'],
  PI_CODING_AGENT_DIR: ['AGENTS.md', 'mcp.json'],
  XDG_CONFIG_HOME: ['opencode/opencode.json'],
  XDG_DATA_HOME: [],
};

function metadata(path: string) {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat && `${stat.mtimeNs}:${stat.size}`;
}

/** Watch both default paths and explicit overrides, including files that don't exist yet. */
export function watchConfigs(env: NodeJS.ProcessEnv) {
  const homes = new Set([env.HOME, env.USERPROFILE].filter((path): path is string => !!path));
  const files = new Set<string>();
  const roots = new Set<string>();
  for (const home of homes) {
    roots.add(resolve(home, 'Edu'));
    roots.add(resolve(home, '.claude.json'));
    files.add(resolve(home, '.claude.json'));
  }
  const environments: NodeJS.ProcessEnv[] = [env, ...Array.from(homes, isolatedEnv)];
  for (const paths of environments) {
    for (const [key, names] of Object.entries(configs)) {
      const dir = paths[key];
      if (!dir) continue;
      roots.add(resolve(dir));
      for (const name of names) files.add(resolve(dir, name));
    }
  }
  const before = Array.from(files, path => ({ path, stamp: metadata(path) }));
  return {
    roots,
    verify() {
      const changed = before.filter(({ path, stamp }) => metadata(path) !== stamp);
      if (changed.length) throw new Error(`Test isolation failed. Real config changed: ${changed.map(f => f.path).join(', ')}. Check fixture paths and use isolatedEnv() for child processes.`);
    },
  };
}

// A hard-coded path or an ancestor walk can bypass HOME. Guard Node file operations in
// this worker and remember attempts even when product code catches the resulting error.
// Subprocesses rely on the isolated environment and the independent metadata check.
export function guardFiles(roots: Set<string>) {
  const normalize = (path: string) => process.platform === 'linux' ? path : path.toLowerCase();
  const protectedDirs = Array.from(roots, normalize);
  const restore: (() => void)[] = [];
  let violation: Error | undefined;
  function check(value: unknown) {
    const path = value instanceof URL ? fileURLToPath(value) : Buffer.isBuffer(value) ? value.toString() : value;
    if (typeof path !== 'string') return;
    const full = normalize(resolve(path));
    if (protectedDirs.some(dir => full === dir || full.startsWith(dir + sep))) {
      violation = new Error(`Test isolation blocked access to ${path}. Use a temporary home and isolatedEnv().`);
      throw violation;
    }
  }
  const pairs = ['cp', 'copyFile', 'link', 'rename', 'symlink'];
  const methods = [...pairs, 'readFile', 'writeFile', 'appendFile', 'open', 'createReadStream', 'createWriteStream',
    'readdir', 'opendir', 'mkdir', 'mkdtemp', 'rm', 'rmdir', 'unlink', 'truncate', 'chmod', 'chown', 'utimes'];
  for (const api of [fs, fs.promises]) {
    for (const method of methods) {
      for (const key of [method, method + 'Sync']) {
        const original = Reflect.get(api, key);
        if (typeof original !== 'function') continue;
        Reflect.set(api, key, new Proxy(original, {
          apply(target, receiver, args) {
            check(args[0]);
            if (pairs.includes(method)) check(args[1]);
            return Reflect.apply(target, receiver, args);
          },
        }));
        restore.push(() => Reflect.set(api, key, original));
      }
    }
  }
  syncBuiltinESMExports();
  return () => {
    for (const reset of restore) reset();
    syncBuiltinESMExports();
    if (violation) throw violation;
  };
}

// setupFiles runs before each file, including top-level CLI probes. Do not use vi.stubEnv
// here: a test calling vi.unstubAllEnvs() must never restore the real environment.
const watched = watchConfigs({ ...process.env, HOME: process.env.HOME || homedir() });
const home = mkdtempSync(join(tmpdir(), 'edu-test-home-'));
Object.assign(process.env, isolatedEnv(home));
process.env.EDU_CEILING_DIRECTORIES = [tmpdir(), process.cwd()].join(delimiter);
delete process.env.EDU_PROJECT;
delete process.env.EDU_CREW_BRAIN;
const finish = guardFiles(watched.roots);
afterAll(() => {
  try {
    try { finish(); } finally { watched.verify(); }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
