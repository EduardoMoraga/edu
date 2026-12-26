/**
 * One Edu MCP server per host after setup.
 *
 * The Claude Code and Antigravity (agy) plugins each ship their own MCP declaration
 * (`plugins/claude-code/.mcp.json`, `plugins/agy/mcp_config.json`). Older Edu installs, and the
 * profile binding written for hosts that strip the environment, also register `edu` in the host's
 * user-level MCP config (`~/.claude.json`, `~/.gemini/config/mcp_config.json`). When both exist the
 * host starts Edu twice.
 *
 * The plugin declaration is a plain `edu mcp`: it opens whatever home the host environment names,
 * which is the default `~/.edu` when the host passes none. On a machine whose agents are bound to
 * another profile (for example Cheil), that second server opens the wrong brain.
 *
 * So, after setup installs or refreshes the plugins:
 * - when the user-level config already registers Edu, the plugin MCP declaration is moved aside
 *   (kept under the brain's backups), leaving the user-level registration, which carries the profile pin;
 * - when there is no user-level registration, the plugin declaration is the one Edu server: it is
 *   restored if an earlier run moved it aside, and pinned with `--home`/`--profile` when the bound
 *   profile is not the default personal home.
 */
import { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { hostConfigDirs } from '../adapters/paths.js';

export interface BoundProfile { home: string; profile: 'personal' | 'cheil' }

export interface ReconcileOptions {
  home: string;
  packageRoot: string;
  env?: NodeJS.ProcessEnv;
  /** Edu home this setup run is bound to (EDU_HOME or the default). */
  brainRoot: string;
  now?: () => Date;
}

type Json = Record<string, unknown>;

async function readJson(path: string): Promise<Json | undefined> {
  try {
    const value: unknown = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
  } catch { return undefined; } // Missing or unreadable host config: leave it alone.
}

const exists = (path: string) => stat(path).then(() => true, () => false);

function eduEntry(config: Json | undefined): Json | undefined {
  const servers = config?.mcpServers;
  if (!servers || typeof servers !== 'object') return undefined;
  const edu = (servers as Json).edu;
  return edu && typeof edu === 'object' ? edu as Json : undefined;
}

/** The profile pin carried by an Edu MCP entry's args, if any. */
export function pinFromArgs(entry: Json | undefined): Partial<BoundProfile> | undefined {
  const args = Array.isArray(entry?.args) ? (entry!.args as unknown[]).map(String) : [];
  if (!args.includes('mcp')) return undefined;
  const at = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const home = at('--home');
  const profile = at('--profile');
  if (!home && profile !== 'personal' && profile !== 'cheil') return undefined;
  return { ...(home ? { home } : {}), ...(profile === 'personal' || profile === 'cheil' ? { profile } : {}) };
}

async function profileIdOf(home: string): Promise<'personal' | 'cheil' | undefined> {
  if (!await exists(join(home, 'profile.json'))) return 'personal';
  const file = await readJson(join(home, 'profile.json'));
  return file?.id === 'cheil' ? 'cheil' : file?.id === 'personal' ? 'personal' : undefined;
}

/**
 * The profile this machine's agents are bound to. An explicit pin in a user-level Edu registration
 * wins (hosts strip the environment, so the pin is the binding); otherwise the setup's own Edu home.
 */
export async function boundProfile(options: ReconcileOptions): Promise<BoundProfile | undefined> {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  const candidates = [...new Set([
    join(options.home, '.claude.json'),
    join(dirs.claude, '.claude.json'),
    join(dirs.gemini, 'config', 'mcp_config.json'),
    join(dirs.pi, 'mcp.json'),
  ])];
  for (const path of candidates) {
    const pin = pinFromArgs(eduEntry(await readJson(path)));
    if (!pin?.home) continue;
    const profile = pin.profile ?? await profileIdOf(pin.home);
    if (profile) return { home: pin.home, profile };
  }
  const id = await profileIdOf(options.brainRoot);
  return id ? { home: options.brainRoot, profile: id } : undefined;
}

async function moveAside(path: string, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  try { await rename(path, target); }
  catch { await copyFile(path, target); await unlink(path); }
}

function pinned(base: Json, bound: BoundProfile): Json {
  const args = Array.isArray(base.args) ? (base.args as unknown[]).map(String) : ['mcp'];
  const plain: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--home' || args[i] === '--profile') { i++; continue; }
    plain.push(args[i]!);
  }
  return { ...base, args: [...plain, '--home', bound.home, '--profile', bound.profile] };
}

interface PluginFile { path: string; label: string }

async function claudePluginFiles(options: ReconcileOptions): Promise<PluginFile[]> {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  // Claude loads a directory marketplace in place, so the package copy is the live declaration there.
  // Only an installed package is ours to change; a development checkout is left alone.
  const files: PluginFile[] = /[\\/]node_modules[\\/]/.test(options.packageRoot)
    ? [{ path: join(options.packageRoot, 'plugins/claude-code/.mcp.json'), label: 'claude-package.mcp.json' }]
    : [];
  const cache = join(dirs.claude, 'plugins/cache/edu/edu');
  for (const version of await readdir(cache).catch(() => [] as string[])) {
    files.push({ path: join(cache, version, '.mcp.json'), label: `claude-cache-${version}.mcp.json` });
  }
  return files;
}

async function agyPluginFiles(options: ReconcileOptions): Promise<PluginFile[]> {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  return [
    { path: join(dirs.gemini, 'config/plugins/edu/mcp_config.json'), label: 'agy-config-plugin-mcp_config.json' },
    { path: join(dirs.gemini, 'antigravity-cli/plugins/edu/mcp_config.json'), label: 'agy-cli-plugin-mcp_config.json' },
  ];
}

export async function reconcilePluginMcp(options: ReconcileOptions): Promise<{ notes: string[] }> {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  const stamp = (options.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-');
  const aside = join(options.brainRoot, 'backups', 'plugin-mcp-dedupe');
  const notes: string[] = [];
  const bound = await boundProfile(options);
  const needsPin = !!bound && (bound.profile !== 'personal' || bound.home !== join(options.home, '.edu'));

  const hosts = [
    {
      cli: 'claude' as const,
      userConfigs: [...new Set([join(options.home, '.claude.json'), join(dirs.claude, '.claude.json')])],
      files: await claudePluginFiles(options),
      source: join(options.packageRoot, 'plugins/claude-code/.mcp.json'),
    },
    {
      cli: 'agy' as const,
      userConfigs: [join(dirs.gemini, 'config', 'mcp_config.json')],
      files: await agyPluginFiles(options),
      source: join(options.packageRoot, 'plugins/agy/mcp_config.json'),
    },
  ];

  for (const host of hosts) {
    let userRegistered = false;
    for (const path of host.userConfigs) if (eduEntry(await readJson(path))) userRegistered = true;

    if (userRegistered) {
      for (const file of host.files) {
        if (!await exists(file.path)) continue;
        await moveAside(file.path, join(aside, `${stamp}-${file.label}`));
        notes.push(`${host.cli}: the user-level config already registers Edu, so the plugin MCP declaration ${file.path} was moved to ${aside} to avoid a second Edu server.`);
      }
      continue;
    }

    // No user-level registration: the plugin is the one Edu server.
    for (const file of host.files) {
      if (!await exists(file.path) && !file.path.startsWith(join(options.home, '.claude', 'plugins', 'cache')) && !file.label.startsWith('claude-cache-')) {
        // An earlier run moved it aside while a user-level registration existed; that registration is gone now.
        const saved = (await readdir(aside).catch(() => [] as string[])).filter(name => name.endsWith(`-${file.label}`)).sort().pop();
        const from = saved ? join(aside, saved) : host.source;
        if (await exists(from) && await exists(dirname(file.path))) {
          await copyFile(from, file.path);
          notes.push(`${host.cli}: restored the plugin MCP declaration ${file.path}; no user-level Edu registration remains.`);
        }
      }
      if (!needsPin || !bound || !await exists(file.path)) continue;
      const json = await readJson(file.path);
      if (!json) continue;
      const holder = host.cli === 'claude' ? json : json.mcpServers as Json | undefined;
      const entry = holder?.edu;
      if (!holder || !entry || typeof entry !== 'object') continue;
      const next = pinned(entry as Json, bound);
      if (JSON.stringify(next) === JSON.stringify(entry)) continue;
      holder.edu = next;
      await writeFile(file.path, `${JSON.stringify(json, null, 2)}\n`);
      notes.push(`${host.cli}: pinned the plugin MCP server in ${file.path} to ${bound.profile} (${bound.home}).`);
    }
  }
  return { notes };
}

