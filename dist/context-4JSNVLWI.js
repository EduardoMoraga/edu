import {
  SKILL_DIRS,
  hostFiles
} from "./chunk-WHHX74X3.js";
import {
  SIGNATURES,
  TOOL_IDS,
  editInstructions,
  ownerOf
} from "./chunk-EDMXEUGB.js";
import {
  scanTomlLines,
  tomlEnabledTables
} from "./chunk-JDKSN576.js";
import "./chunk-BIXUCKST.js";

// src/doctor/context.ts
import { lstat, readFile, readdir, realpath } from "fs/promises";
import { join, relative, resolve, sep } from "path";
import { parse } from "jsonc-parser";
var add = (counts, owner, amount = 1) => {
  counts[owner] = (counts[owner] ?? 0) + amount;
};
async function safeText(path, home) {
  const lexical = relative(resolve(home), resolve(path));
  if (lexical === ".." || lexical.startsWith(`..${sep}`)) return void 0;
  try {
    const info = await lstat(path);
    if (!info.isFile() && !info.isSymbolicLink()) return void 0;
    const target = await realpath(path);
    const rel = relative(await realpath(home), target);
    if (rel === ".." || rel.startsWith(`..${sep}`)) return void 0;
    return await readFile(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return void 0;
    throw error;
  }
}
async function skillDescriptions(home, host, env) {
  const root = env.USERPROFILE || home;
  const descriptions = [];
  for (const dir of SKILL_DIRS[host] ?? []) {
    const base = join(host === "opencode" && env.APPDATA ? env.APPDATA : root, host === "opencode" && env.APPDATA ? dir.slice(".config/".length) : dir);
    let entries;
    try {
      entries = await readdir(base, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const text = await safeText(join(base, entry.name, "SKILL.md"), root);
      if (!text) continue;
      const description = /^description:\s*(.+)$/m.exec(text)?.[1];
      if (description) descriptions.push({ owner: ownerOf(entry.name, "plugins") ?? "user", chars: description.length });
    }
  }
  return descriptions;
}
function scanHooks(value, counts) {
  if (Array.isArray(value)) {
    for (const child of value) scanHooks(child, counts);
    return;
  }
  if (!value || typeof value !== "object") return;
  const object = value;
  const command = typeof object.command === "string" ? object.command : Array.isArray(object.command) ? object.command.join(" ") : void 0;
  if (command) {
    add(counts, ownerOf(command, "commands") ?? "user");
    return;
  }
  for (const child of Object.values(object)) scanHooks(child, counts);
}
function scanObject(value, report, owners) {
  scanHooks(value.hooks, report.hooks.byOwner);
  for (const key of ["mcpServers", "mcp_servers", "mcp"]) {
    const servers = value[key];
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) continue;
    for (const name of Object.keys(servers)) {
      report.mcpServers.names.push(name);
      const owner = ownerOf(name, "mcp");
      add(report.mcpServers.byOwner, owner ?? "user");
      if (owner) owners.add(owner);
    }
  }
  for (const key of ["enabledPlugins", "plugins"]) {
    const plugins = value[key];
    const names = Array.isArray(plugins) ? plugins.filter((item) => typeof item === "string") : plugins && typeof plugins === "object" ? Object.entries(plugins).filter(([, enabled]) => enabled !== false).map(([name]) => name) : [];
    for (const name of names) {
      report.plugins.push(name);
      const owner = ownerOf(name, "plugins");
      if (owner) owners.add(owner);
    }
  }
  if (Array.isArray(value.packages)) {
    for (const item of value.packages) if (typeof item === "string") {
      const owner = ownerOf(item, "packages");
      if (owner) owners.add(owner);
    }
  }
  if (value.outputStyle === SIGNATURES["gentle-ai"].extras?.claudeOutputStyle || value.default_agent === SIGNATURES["gentle-ai"].extras?.opencodeDefaultAgent) owners.add("gentle-ai");
  const status = value.statusLine;
  if (status && typeof status === "object") {
    const command = status.command;
    if (typeof command === "string") {
      const owner = ownerOf(command, "commands");
      if (owner) owners.add(owner);
    }
  }
}
function scanToml(text, report, owners) {
  for (const line of scanTomlLines(text)) {
    const path = line.header?.path ?? (line.key ? [...line.table, ...line.key] : void 0);
    if (line.continuation || !path) continue;
    const [root, name] = path;
    if (root === "mcp_servers" && name && !report.mcpServers.names.includes(name)) {
      report.mcpServers.names.push(name);
      const owner = ownerOf(name, "mcp");
      add(report.mcpServers.byOwner, owner ?? "user");
      if (owner) owners.add(owner);
    }
    if (line.key?.length === 1 && SIGNATURES.engram.extras?.codexInstructionKeys?.includes(line.key[0]) && /engram/i.test(line.text)) owners.add("engram");
  }
  for (const [name, enabled] of tomlEnabledTables(text, "plugins")) if (enabled) {
    report.plugins.push(name);
    const owner = ownerOf(name, "plugins");
    if (owner) owners.add(owner);
  }
}
function tomlPathValue(text, key) {
  for (const line of scanTomlLines(text)) {
    if (line.continuation || line.key?.length !== 1 || line.key[0] !== key) continue;
    const value = /^["']([^"']+)["']/.exec(line.value ?? "")?.[1];
    if (value) return value;
  }
  return void 0;
}
async function scanContext(input) {
  const hosts = [];
  for (const host of input.hosts ?? ["claude", "codex", "pi", "opencode", "gemini"]) {
    const report = { host, tokens: { total: 0, byOwner: {} }, hooks: { total: 0, byOwner: {} }, mcpServers: { total: 0, byOwner: {}, names: [] }, plugins: [], memoryWriters: [], orchestrationProtocols: [], competingMemory: false, competingOrchestration: false, detachCommand: null, warnings: [] };
    const owners = /* @__PURE__ */ new Set();
    let found = false;
    let codexToml = "";
    for (const file of hostFiles(input.home, input.env, [host])) {
      const text = await safeText(file.path, input.env.USERPROFILE || input.home);
      if (text === void 0) continue;
      found = true;
      if (file.kind === "instructions") {
        const chars = text.length;
        let assigned = 0;
        for (const owner of TOOL_IDS) {
          const removed = chars - editInstructions(text, [owner]).text.length;
          if (removed) {
            add(report.tokens.byOwner, owner, Math.round(removed / 4));
            assigned += removed;
            owners.add(owner);
          }
        }
        add(report.tokens.byOwner, "user", Math.round(Math.max(0, chars - assigned) / 4));
        report.tokens.total += Math.round(chars / 4);
      } else if (file.kind === "toml") {
        codexToml = text;
        scanToml(text, report, owners);
      } else {
        try {
          scanObject(file.kind === "jsonc" ? parse(text) : JSON.parse(text), report, owners);
        } catch {
          report.warnings.push(`Could not parse ${file.relative}`);
        }
      }
    }
    if (!found) continue;
    if (host === "codex") {
      const home = input.env.USERPROFILE || input.home;
      const seen = /* @__PURE__ */ new Set();
      for (const key of SIGNATURES.engram.extras?.codexInstructionKeys ?? []) {
        const value = tomlPathValue(codexToml, key);
        if (!value || !value.toLowerCase().includes("engram")) continue;
        const path = value.startsWith("~/") ? join(home, value.slice(2)) : resolve(home, value);
        if (seen.has(path)) continue;
        seen.add(path);
        const text = await safeText(path, home);
        if (text) {
          const count = Math.round(text.length / 4);
          add(report.tokens.byOwner, "engram", count);
          report.tokens.total += count;
          owners.add("engram");
        }
      }
    }
    for (const description of await skillDescriptions(input.home, host, input.env)) {
      const count = Math.round(description.chars / 4);
      add(report.tokens.byOwner, description.owner, count);
      report.tokens.total += count;
    }
    report.hooks.total = Object.values(report.hooks.byOwner).reduce((a, b) => a + b, 0);
    report.mcpServers.total = report.mcpServers.names.length;
    for (const owner of Object.keys(report.hooks.byOwner)) if (owner !== "user") owners.add(owner);
    report.memoryWriters = TOOL_IDS.filter((id) => owners.has(id) && SIGNATURES[id].memoryWriter);
    report.orchestrationProtocols = TOOL_IDS.filter((id) => owners.has(id) && SIGNATURES[id].orchestrator);
    report.competingMemory = report.memoryWriters.length > 1;
    report.competingOrchestration = report.orchestrationProtocols.length > 1;
    const removable = TOOL_IDS.filter((id) => id !== "edu" && owners.has(id));
    report.detachCommand = removable.length ? `edu detach ${removable.join(" ")} --host ${host}` : null;
    hosts.push(report);
  }
  return { hosts };
}
export {
  scanContext
};
//# sourceMappingURL=context-4JSNVLWI.js.map