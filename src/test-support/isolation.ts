import fs, { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';
import { managedBlock, sectionDigest } from '../adapters/blocks.js';
import { EDU_MCP_TOML_PATH, parseJsonFile, tomlSectionsDigest } from '../adapters/merge.js';
import { scanTomlLines, tomlPathStarts } from '../adapters/toml.js';
import type { EduConfig } from '../core/contracts.js';
import { packageRoot } from '../platform/package.js';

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

// Keep this setup independent of the workspace loader, which imports the brain before isolation.
const eduConfigKeys = [
  'version', 'mode', 'defaultCli', 'playbook', 'roles', 'approvals', 'context', 'brief', 'routing',
  'execution', 'brain', 'lang', 'brainDir', 'sourcesDir', 'identity', 'crew',
] satisfies (keyof EduConfig)[];

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Keep only Edu's entries, including its hooks within mixed hook groups. */
function jsonEntries(path: string, text: string) {
  const data = record(parseJsonFile(path, text));
  const entries: Record<string, unknown> = {};
  if (basename(path) === 'config.json') {
    for (const key of eduConfigKeys) if (Object.hasOwn(data, key)) entries[key] = data[key];
  }
  for (const key of ['mcpServers', 'mcp', 'enabledPlugins', 'extraKnownMarketplaces']) {
    for (const [name, value] of Object.entries(record(data[key]))) {
      if (name === 'edu' || (key === 'enabledPlugins' && name.startsWith('edu@'))) entries[`${key}.${name}`] = value;
    }
  }
  for (const [project, settings] of Object.entries(record(data.projects))) {
    const server = record(record(settings).mcpServers).edu;
    if (server !== undefined) entries[`projects.${project}.mcpServers.edu`] = server;
  }
  if (record(data.statusLine).command === 'edu statusline') entries.statusLine = data.statusLine;
  for (const [event, groups] of Object.entries(record(data.hooks))) {
    if (!Array.isArray(groups)) continue;
    const owned = groups.flatMap(group => {
      const { hooks, matcher } = record(group);
      if (!Array.isArray(hooks)) return [];
      const edu = hooks.filter(hook => {
        const command = record(hook).command;
        return typeof command === 'string' && command.startsWith('edu hook ');
      });
      return edu.length ? [{ matcher, hooks: edu }] : [];
    });
    if (owned.length) entries[`hooks.${event}`] = owned;
  }
  if (!Object.keys(entries).length) return undefined;
  // Reordering JSON keys is harmless. Keep only a digest, never config values or secrets.
  return sectionDigest(JSON.stringify(entries, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value));
}

function tomlEntries(text: string) {
  // Codex also writes unmarked MCP and plugin tables next to project trust entries.
  let owned = false;
  const lines = scanTomlLines(text).filter(line => {
    if (line.continuation) return owned;
    const path = line.header?.path ?? (line.key ? [...line.table, ...line.key] : []);
    owned = tomlPathStarts(path, EDU_MCP_TOML_PATH) || tomlPathStarts(path, ['marketplaces', 'edu']) ||
      (path[0] === 'plugins' && /^edu(?:@|$)/.test(path[1] ?? ''));
    return owned;
  });
  const marked = tomlSectionsDigest(text);
  return marked || lines.length ? sectionDigest([marked, ...lines.map(line => line.text)].join('\n')) : undefined;
}

function managedDigest(path: string): string | undefined {
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return undefined;
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    if (path.endsWith('.json')) return jsonEntries(path, text);
    if (path.endsWith('.toml')) return tomlEntries(text);
    const block = managedBlock(text) ?? text.match(/<!-- edu:core -->[\s\S]*?<!-- \/edu:core -->/)?.[0];
    return block && sectionDigest(block);
  } catch (error) {
    // An absent or malformed file has no readable entries. Losing a previously valid entry still fails.
    const code = (error as NodeJS.ErrnoException).code;
    if (code && code !== 'ENOENT') throw error;
    return undefined;
  }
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
  const before = Array.from(files, path => ({ path, digest: managedDigest(path) }));
  return {
    roots,
    verify() {
      const changed = before.filter(({ path, digest }) => managedDigest(path) !== digest);
      if (changed.length) throw new Error(`Test isolation failed. Real config changed: ${changed.map(f => f.path).join(', ')}. Check fixture paths and use isolatedEnv() for child processes.`);
    },
  };
}

// A hard-coded path or an ancestor walk can bypass HOME. Guard Node file operations in
// this worker and remember attempts even when product code catches the resulting error.
// Subprocesses rely on the isolated environment and the independent managed-entry check.
export function guardFiles(roots: Set<string>, repoRoot = packageRoot()) {
  const normalize = (path: string) => process.platform === 'linux' ? path : path.toLowerCase();
  const repo = normalize(resolve(repoRoot));
  const inside = (dir: string, path: string) => path === dir || path.startsWith(dir + sep);
  const protectedDirs = Array.from(roots, normalize);
  // A checkout under ~/Edu is usable. Siblings and protected roots within it stay guarded.
  const nestedDirs = protectedDirs.filter(dir => dir.startsWith(repo + sep));
  const restore: (() => void)[] = [];
  let violation: Error | undefined;
  function check(value: unknown) {
    const path = value instanceof URL ? fileURLToPath(value) : Buffer.isBuffer(value) ? value.toString() : value;
    if (typeof path !== 'string') return;
    const full = normalize(resolve(path));
    const dirs = inside(repo, full) ? nestedDirs : protectedDirs;
    if (dirs.some(dir => inside(dir, full))) {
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

export function installIsolatedEnv(env: NodeJS.ProcessEnv, home: string) {
  Object.assign(env, isolatedEnv(home));
  env.EDU_CEILING_DIRECTORIES = [tmpdir(), process.cwd()].join(delimiter);
  env.GIT_CONFIG_NOSYSTEM = '1';
  for (const key of ['EDU_PROJECT', 'EDU_CREW_BRAIN', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key];
}

// setupFiles runs before each file, including top-level CLI probes. Do not use vi.stubEnv
// here: a test calling vi.unstubAllEnvs() must never restore the real environment.
const watched = watchConfigs({ ...process.env, HOME: process.env.HOME || homedir() });
const home = mkdtempSync(join(tmpdir(), 'edu-test-home-'));
installIsolatedEnv(process.env, home);
const finish = guardFiles(watched.roots);
afterAll(() => {
  try {
    try { finish(); } finally { watched.verify(); }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
