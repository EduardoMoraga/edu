#!/usr/bin/env node
/**
 * Measures the footprint of the built Edu package:
 *   - size & file count of each plugins/* directory (plus hooks and skills counts)
 *   - npm pack compressed & unpacked size (dry-run, no scripts, isolated temp HOME)
 *   - number of skills in templates/skills and plugins/*
 *   - bytes and approx tokens (bytes/4) injected by `edu hook session-start` in a fresh temp home/vault
 *
 * Prints JSON to stdout. Cross-platform (macOS, Linux, Windows).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

async function dirStats(directory) {
  let bytes = 0;
  let files = 0;
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') return { bytes: 0, files: 0 };
    throw error;
  }
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      const sub = await dirStats(full);
      bytes += sub.bytes;
      files += sub.files;
    } else if (entry.isFile()) {
      bytes += (await stat(full)).size;
      files += 1;
    }
  }
  return { bytes, files };
}

async function countSkillsInDir(skillsDir) {
  let entries;
  try {
    entries = await readdir(skillsDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') return 0;
    throw error;
  }
  let count = 0;
  for (const entry of entries) {
    if (entry.isDirectory() && existsSync(join(skillsDir, entry.name, 'SKILL.md'))) {
      count += 1;
    }
  }
  return count;
}

function countJsonHooks(parsed) {
  if (!parsed || typeof parsed !== 'object') return 0;
  let count = 0;
  // Claude Code & Codex shape: { hooks: { EventName: [{ matcher, hooks: [...] }] } }
  if (parsed.hooks && typeof parsed.hooks === 'object') {
    for (const handlers of Object.values(parsed.hooks)) {
      if (!Array.isArray(handlers)) continue;
      for (const entry of handlers) {
        if (entry && Array.isArray(entry.hooks)) count += entry.hooks.length;
        else count += 1;
      }
    }
    return count;
  }
  // Antigravity shape: { edu: { EventName: [{ type: 'command', ... }] } }
  for (const group of Object.values(parsed)) {
    if (!group || typeof group !== 'object') continue;
    for (const handlers of Object.values(group)) {
      if (Array.isArray(handlers)) count += handlers.length;
    }
  }
  return count;
}

async function countPluginHooks(pluginDir) {
  let count = 0;
  for (const candidate of [join(pluginDir, 'hooks', 'hooks.json'), join(pluginDir, 'hooks.json')]) {
    if (!existsSync(candidate)) continue;
    const raw = await readFile(candidate, 'utf8');
    count += countJsonHooks(JSON.parse(raw));
  }
  // Pi extensions register event hooks with `pi.on(...)`.
  const extDir = join(pluginDir, 'extensions');
  if (existsSync(extDir)) {
    const entries = await readdir(extDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !/\.[cm]?[jt]s$/.test(entry.name)) continue;
      const content = await readFile(join(extDir, entry.name), 'utf8');
      const matches = content.match(/\bpi\.on\s*\(/g);
      if (matches) count += matches.length;
    }
  }
  return count;
}

function cleanEnv(home) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('EDU_')) continue;
    env[key] = value;
  }
  env.HOME = home;
  env.USERPROFILE = home;
  env.EDU_HOME = join(home, '.edu');
  env.EDU_LANG = 'en';
  env.npm_config_cache = join(home, 'npm-cache');
  env.npm_config_update_notifier = 'false';
  return env;
}

function measureNpmPack(root, env) {
  const result = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: root,
    env,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`npm pack --dry-run failed (${result.status}): ${result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(result.stdout);
  const info = Array.isArray(parsed) ? parsed[0] : parsed;
  return {
    sizeBytes: info.size,
    unpackedSizeBytes: info.unpackedSize,
    entryCount: info.entryCount ?? (Array.isArray(info.files) ? info.files.length : 0),
  };
}

async function measureSessionStart(root, tempRoot, env) {
  const cli = join(root, 'dist', 'cli.js');
  if (!existsSync(cli)) {
    throw new Error(`Built CLI not found at ${cli}. Run \`npm run build\` first.`);
  }
  const vault = join(tempRoot, 'vault');
  await mkdir(vault, { recursive: true });
  execFileSync(process.execPath, [cli, 'init', '--cwd', vault], { cwd: vault, env, encoding: 'utf8' });
  const stdout = execFileSync(process.execPath, [cli, 'hook', 'session-start', '--cwd', vault], {
    cwd: vault,
    env,
    input: JSON.stringify({ cwd: vault, session_id: 'footprint-probe', source: 'startup' }),
    encoding: 'utf8',
  });
  const bytes = Buffer.byteLength(stdout, 'utf8');
  return {
    bytes,
    approxTokens: Math.ceil(bytes / 4),
  };
}

export async function measureFootprint(root = DEFAULT_ROOT) {
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const pluginsRoot = join(root, 'plugins');
  const pluginEntries = (await readdir(pluginsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  const plugins = {};
  let pluginsBytes = 0;
  let totalHooks = 0;
  let totalPluginSkills = 0;
  for (const entry of pluginEntries) {
    const dir = join(pluginsRoot, entry.name);
    const { bytes, files } = await dirStats(dir);
    const hooks = await countPluginHooks(dir);
    const skills = await countSkillsInDir(join(dir, 'skills'));
    plugins[entry.name] = { bytes, files, hooks, skills };
    pluginsBytes += bytes;
    totalHooks += hooks;
    totalPluginSkills += skills;
  }

  const dist = await dirStats(join(root, 'dist'));
  const templates = await dirStats(join(root, 'templates'));
  const templateSkills = await countSkillsInDir(join(root, 'templates', 'skills'));

  const tempRoot = await mkdtemp(join(tmpdir(), 'edu-footprint-'));
  try {
    const home = join(tempRoot, 'home');
    await mkdir(home, { recursive: true });
    const env = cleanEnv(home);
    const npmPack = measureNpmPack(root, env);
    const sessionStart = await measureSessionStart(root, tempRoot, env);
    return {
      version: pkg.version,
      npmPack,
      dist,
      templates,
      plugins,
      totals: {
        pluginsBytes,
        hooks: totalHooks,
        templateSkills,
        pluginSkills: totalPluginSkills,
      },
      sessionStart,
    };
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await measureFootprint();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
