import {
  hostConfigDirs
} from "./chunk-KIXXX7TO.js";
import "./chunk-6VKNJRFI.js";

// src/setup/plugin-mcp-dedupe.ts
import { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "fs/promises";
import { dirname, join } from "path";
async function readJson(path) {
  try {
    const value = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
    return value && typeof value === "object" && !Array.isArray(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
var exists = (path) => stat(path).then(() => true, () => false);
function eduEntry(config) {
  const servers = config?.mcpServers;
  if (!servers || typeof servers !== "object") return void 0;
  const edu = servers.edu;
  return edu && typeof edu === "object" ? edu : void 0;
}
function pinFromArgs(entry) {
  const args = Array.isArray(entry?.args) ? entry.args.map(String) : [];
  if (!args.includes("mcp")) return void 0;
  const at = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : void 0;
  };
  const home = at("--home");
  const profile = at("--profile");
  if (!home && profile !== "personal" && profile !== "cheil") return void 0;
  return { ...home ? { home } : {}, ...profile === "personal" || profile === "cheil" ? { profile } : {} };
}
async function profileIdOf(home) {
  if (!await exists(join(home, "profile.json"))) return "personal";
  const file = await readJson(join(home, "profile.json"));
  return file?.id === "cheil" ? "cheil" : file?.id === "personal" ? "personal" : void 0;
}
async function boundProfile(options) {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  const candidates = [.../* @__PURE__ */ new Set([
    join(options.home, ".claude.json"),
    join(dirs.claude, ".claude.json"),
    join(dirs.gemini, "config", "mcp_config.json"),
    join(dirs.pi, "mcp.json")
  ])];
  for (const path of candidates) {
    const pin = pinFromArgs(eduEntry(await readJson(path)));
    if (!pin?.home) continue;
    const profile = pin.profile ?? await profileIdOf(pin.home);
    if (profile) return { home: pin.home, profile };
  }
  const id = await profileIdOf(options.brainRoot);
  return id ? { home: options.brainRoot, profile: id } : void 0;
}
async function moveAside(path, target) {
  await mkdir(dirname(target), { recursive: true });
  try {
    await rename(path, target);
  } catch {
    await copyFile(path, target);
    await unlink(path);
  }
}
function pinned(base, bound) {
  const args = Array.isArray(base.args) ? base.args.map(String) : ["mcp"];
  const plain = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--home" || args[i] === "--profile") {
      i++;
      continue;
    }
    plain.push(args[i]);
  }
  return { ...base, args: [...plain, "--home", bound.home, "--profile", bound.profile] };
}
async function claudePluginFiles(options) {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  const files = /[\\/]node_modules[\\/]/.test(options.packageRoot) ? [{ path: join(options.packageRoot, "plugins/claude-code/.mcp.json"), label: "claude-package.mcp.json" }] : [];
  const cache = join(dirs.claude, "plugins/cache/edu/edu");
  for (const version of await readdir(cache).catch(() => [])) {
    files.push({ path: join(cache, version, ".mcp.json"), label: `claude-cache-${version}.mcp.json` });
  }
  return files;
}
async function agyPluginFiles(options) {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  return [
    { path: join(dirs.gemini, "config/plugins/edu/mcp_config.json"), label: "agy-config-plugin-mcp_config.json" },
    { path: join(dirs.gemini, "antigravity-cli/plugins/edu/mcp_config.json"), label: "agy-cli-plugin-mcp_config.json" }
  ];
}
async function reconcilePluginMcp(options) {
  const dirs = hostConfigDirs(options.home, options.env ?? {});
  const stamp = (options.now?.() ?? /* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const aside = join(options.brainRoot, "backups", "plugin-mcp-dedupe");
  const notes = [];
  const bound = await boundProfile(options);
  const needsPin = !!bound && (bound.profile !== "personal" || bound.home !== join(options.home, ".edu"));
  const hosts = [
    {
      cli: "claude",
      userConfigs: [.../* @__PURE__ */ new Set([join(options.home, ".claude.json"), join(dirs.claude, ".claude.json")])],
      files: await claudePluginFiles(options),
      source: join(options.packageRoot, "plugins/claude-code/.mcp.json")
    },
    {
      cli: "agy",
      userConfigs: [join(dirs.gemini, "config", "mcp_config.json")],
      files: await agyPluginFiles(options),
      source: join(options.packageRoot, "plugins/agy/mcp_config.json")
    }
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
    for (const file of host.files) {
      if (!await exists(file.path) && !file.path.startsWith(join(options.home, ".claude", "plugins", "cache")) && !file.label.startsWith("claude-cache-")) {
        const saved = (await readdir(aside).catch(() => [])).filter((name) => name.endsWith(`-${file.label}`)).sort().pop();
        const from = saved ? join(aside, saved) : host.source;
        if (await exists(from) && await exists(dirname(file.path))) {
          await copyFile(from, file.path);
          notes.push(`${host.cli}: restored the plugin MCP declaration ${file.path}; no user-level Edu registration remains.`);
        }
      }
      if (!needsPin || !bound || !await exists(file.path)) continue;
      const json = await readJson(file.path);
      if (!json) continue;
      const holder = host.cli === "claude" ? json : json.mcpServers;
      const entry = holder?.edu;
      if (!holder || !entry || typeof entry !== "object") continue;
      const next = pinned(entry, bound);
      if (JSON.stringify(next) === JSON.stringify(entry)) continue;
      holder.edu = next;
      await writeFile(file.path, `${JSON.stringify(json, null, 2)}
`);
      notes.push(`${host.cli}: pinned the plugin MCP server in ${file.path} to ${bound.profile} (${bound.home}).`);
    }
  }
  return { notes };
}
export {
  boundProfile,
  pinFromArgs,
  reconcilePluginMcp
};
//# sourceMappingURL=plugin-mcp-dedupe-XUWYQ66R.js.map