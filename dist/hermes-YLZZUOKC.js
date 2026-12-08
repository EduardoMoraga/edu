import {
  whichSync
} from "./chunk-I5GLGCYA.js";

// src/connect/hermes.ts
import { createHash, randomUUID } from "crypto";
import { existsSync } from "fs";
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { dirname, isAbsolute, join, resolve } from "path";
import { isMap as isMap2, isScalar as isScalar2, isSeq as isSeq2 } from "yaml";

// src/connect/yaml.ts
import { isMap, isScalar, isSeq, parseDocument, stringify } from "yaml";
function parseYaml(text) {
  const doc = parseDocument(text);
  if (doc.errors.length) throw new Error(`Invalid YAML: ${doc.errors[0].message}`);
  return doc;
}
var lineStart = (text, offset) => text.lastIndexOf("\n", offset - 1) + 1;
function lineEnd(text, offset) {
  if (offset > 0 && text[offset - 1] === "\n") return offset;
  const next = text.indexOf("\n", offset);
  return next === -1 ? text.length : next + 1;
}
function rootMap(doc) {
  if (!isMap(doc.contents)) throw new Error("Expected a YAML mapping at the top level");
  return doc.contents;
}
function findPair(map, key) {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}
function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => sameValue(a[k], b[k]));
  }
  return a === b;
}
function block(key, value, indent) {
  return stringify({ [key]: value }, { indent: 2, lineWidth: 0 }).split("\n").filter(Boolean).map((line) => `${" ".repeat(indent)}${line}
`).join("");
}
function pairRange(text, pair) {
  const key = pair.key;
  const value = pair.value;
  const start = lineStart(text, key.range[0]);
  const end = lineEnd(text, value?.range?.[2] ?? key.range[2]);
  return [start, end];
}
function setNestedEntry(text, top, key, value) {
  const doc = parseYaml(text);
  const root = rootMap(doc);
  const topPair = findPair(root, top);
  if (!topPair) {
    const sep2 = text.length && !text.endsWith("\n") ? "\n" : "";
    return `${text}${sep2}${top}:
${block(key, value, 2)}`;
  }
  const map = topPair.value;
  if (map === null || isScalar(map) && (map.value === null || map.value === void 0)) {
    const [start, end] = pairRange(text, topPair);
    const indent2 = topPair.key.range[0] - start;
    return `${text.slice(0, start)}${" ".repeat(indent2)}${top}:
${block(key, value, indent2 + 2)}${text.slice(end)}`;
  }
  if (!isMap(map) || map.flow) throw new Error(`${top} is not a block mapping; edit it by hand`);
  const existing = findPair(map, key);
  if (existing && sameValue(doc.toJS()[top]?.[key], value)) return text;
  const first = map.items[0];
  const indent = first ? first.key.range[0] - lineStart(text, first.key.range[0]) : 2;
  if (existing) {
    const [start, end] = pairRange(text, existing);
    return `${text.slice(0, start)}${block(key, value, indent)}${text.slice(end)}`;
  }
  const insertAt = map.items.length ? pairRange(text, map.items.at(-1))[1] : lineEnd(text, topPair.key.range[2]);
  const sep = insertAt === text.length && text.length && !text.endsWith("\n") ? "\n" : "";
  return `${text.slice(0, insertAt)}${sep}${block(key, value, indent)}${text.slice(insertAt)}`;
}
function removeNestedEntry(text, top, key) {
  const map = findPair(rootMap(parseYaml(text)), top)?.value;
  if (!isMap(map) || map.flow) return text;
  const pair = findPair(map, key);
  if (!pair) return text;
  const [start, end] = pairRange(text, pair);
  return `${text.slice(0, start)}${text.slice(end)}`;
}
function appendToSequence(text, top, key, item) {
  const map = findPair(rootMap(parseYaml(text)), top)?.value;
  if (!isMap(map)) return text;
  const seq = findPair(map, key)?.value;
  if (!isSeq(seq) || seq.flow || !seq.items.length) return text;
  if (seq.items.some((entry) => isScalar(entry) && entry.value === item)) return text;
  const first = seq.items[0];
  const dash = text.lastIndexOf("-", first.range[0]);
  const indent = dash - lineStart(text, dash);
  const last = seq.items.at(-1);
  const insertAt = lineEnd(text, last.range[2]);
  const sep = insertAt === text.length && !text.endsWith("\n") ? "\n" : "";
  return `${text.slice(0, insertAt)}${sep}${" ".repeat(indent)}- ${item}
${text.slice(insertAt)}`;
}

// src/connect/hermes.ts
var HERMES_SERVER = "edu";
function hermesConfigPath(env, home, explicit) {
  if (explicit) return resolve(explicit);
  const hermesHome = env.HERMES_HOME?.trim();
  return join(hermesHome ? resolve(hermesHome) : join(home, ".hermes"), "config.yaml");
}
function hermesEntry(launch, project) {
  return { command: launch.command, args: [...launch.args, ...project ? ["--project", project] : []], timeout: 120, connect_timeout: 60, enabled: true };
}
function deadServers(text, commandExists) {
  const servers = findPair(parseYaml(text).contents, "mcp_servers")?.value;
  if (!isMap2(servers)) return [];
  const dead = [];
  for (const pair of servers.items) {
    if (!isScalar2(pair.key) || pair.key.value === HERMES_SERVER || !isMap2(pair.value)) continue;
    const command = pair.value.get("command");
    if (typeof command === "string" && command.trim() && !commandExists(command.trim())) dead.push({ name: String(pair.key.value), command });
  }
  return dead;
}
function commandExistsOn(env, home) {
  return (command) => {
    const expanded = command.startsWith("~/") ? join(home, command.slice(2)) : command;
    return isAbsolute(expanded) || /[\\/]/.test(expanded) ? existsSync(expanded) : Boolean(whichSync(expanded, env));
  };
}
function planHermesConnect(before, input) {
  const changes = [];
  const warnings = [];
  let after = before;
  const current = parseYaml(before).toJS()?.mcp_servers?.[HERMES_SERVER];
  if (!sameValue(current, input.entry)) {
    after = setNestedEntry(after, "mcp_servers", HERMES_SERVER, input.entry);
    changes.push(current === void 0 ? "add mcp_servers.edu" : "update mcp_servers.edu");
  }
  const dead = deadServers(after, input.commandExists);
  if (input.removeDead) {
    for (const server of dead) {
      after = removeNestedEntry(after, "mcp_servers", server.name);
      changes.push(`remove dead mcp_servers.${server.name} (${server.command} not found)`);
    }
  }
  const doc = parseYaml(after);
  const servers = findPair(doc.contents, "mcp_servers")?.value;
  const serverNames = new Set(isMap2(servers) ? servers.items.map((pair) => String(pair.key.value)) : []);
  const toolsets = findPair(doc.contents, "platform_toolsets")?.value;
  const telegram = isMap2(toolsets) ? toolsets.get("telegram") : void 0;
  if (isSeq2(telegram)) {
    const names = telegram.items.map((item) => isScalar2(item) ? String(item.value) : "");
    if (names.includes("no_mcp")) warnings.push("platform_toolsets.telegram contains no_mcp: Telegram sees no MCP tools. Remove no_mcp to use Edu from Telegram.");
    else if (names.some((name) => name !== HERMES_SERVER && serverNames.has(name)) && !names.includes(HERMES_SERVER)) {
      const next = appendToSequence(after, "platform_toolsets", "telegram", HERMES_SERVER);
      if (next !== after) {
        after = next;
        changes.push("allow edu in platform_toolsets.telegram");
      }
    }
  }
  return { before, after, changes, dead: input.removeDead ? [] : dead, warnings };
}
var sha256 = (data) => createHash("sha256").update(data).digest("hex");
var backupRoot = (eduHome) => join(eduHome, "backups", "connect");
async function atomicWrite(path, data) {
  const temp = `${path}.${randomUUID()}.tmp`;
  let mode = 384;
  try {
    mode = (await stat(path)).mode & 511;
  } catch {
  }
  try {
    await writeFile(temp, data, { mode });
    await chmod(temp, mode);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}
async function applyHermesPlan(eduHome, path, plan) {
  const original = await readFile(path);
  if (original.toString("utf8") !== plan.before) throw new Error(`Hermes config changed since planning: ${path}`);
  const id = `hermes-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
  const dir = join(backupRoot(eduHome), id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "config.yaml"), original, { mode: 384 });
  const manifest = { id, target: "hermes", path, createdAt: (/* @__PURE__ */ new Date()).toISOString(), sha256Before: sha256(original), sha256After: sha256(plan.after), changes: plan.changes };
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}
`);
  await atomicWrite(path, plan.after);
  return manifest;
}
async function listHermesBackups(eduHome) {
  let ids;
  try {
    ids = (await readdir(backupRoot(eduHome))).filter((id) => /^hermes-[\w-]+$/.test(id)).sort().reverse();
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const manifests = [];
  for (const id of ids) {
    try {
      manifests.push(JSON.parse(await readFile(join(backupRoot(eduHome), id, "manifest.json"), "utf8")));
    } catch {
    }
  }
  return manifests.filter((manifest) => !manifest.undoneAt);
}
async function undoHermes(eduHome, input = {}) {
  const active = await listHermesBackups(eduHome);
  const manifest = input.id ? active.find((m) => m.id === input.id) : active.find((m) => !input.path || resolve(m.path) === resolve(input.path));
  if (!manifest) throw new Error("No Hermes connect backup to restore.");
  const dir = join(backupRoot(eduHome), manifest.id);
  const original = await readFile(join(dir, "config.yaml"));
  if (sha256(original) !== manifest.sha256Before) throw new Error(`Backup checksum mismatch: ${dir}`);
  let current;
  try {
    current = await readFile(manifest.path);
  } catch {
    current = void 0;
  }
  if (!input.force && (!current || sha256(current) !== manifest.sha256After)) {
    throw new Error(`Refusing to overwrite ${manifest.path}: it changed after edu connect (Hermes or you edited it). Use --force to restore the backup anyway.`);
  }
  await mkdir(dirname(manifest.path), { recursive: true });
  await atomicWrite(manifest.path, original);
  manifest.undoneAt = (/* @__PURE__ */ new Date()).toISOString();
  await writeFile(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}
`);
  return manifest;
}
export {
  HERMES_SERVER,
  applyHermesPlan,
  commandExistsOn,
  deadServers,
  hermesConfigPath,
  hermesEntry,
  listHermesBackups,
  planHermesConnect,
  undoHermes
};
//# sourceMappingURL=hermes-YLZZUOKC.js.map