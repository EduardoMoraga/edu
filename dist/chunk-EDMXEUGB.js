import {
  jsoncFormatFor,
  scanTomlLines,
  serializeLike
} from "./chunk-JDKSN576.js";

// src/detach/signatures.ts
var TOOL_IDS = ["gentle-ai", "engram", "moragent", "orca", "axi", "codegraph", "herdr", "hermes", "edu"];
var SIGNATURES = {
  "gentle-ai": { marker: "gentle-ai", commands: ["gentle-ai", "gentle-shell"], mcp: [], plugins: ["gentle-ai", "gentle-logo"], packages: ["gentle-pi"], extras: { claudeOutputStyle: "Gentleman", opencodeDefaultAgent: "gentle-orchestrator" }, memoryWriter: false, orchestrator: true, keepSections: { persona: ["Rules", "Expertise"] } },
  engram: { marker: "engram", commands: ["engram"], mcp: ["engram"], plugins: ["engram"], packages: ["gentle-engram"], extras: { codexInstructionKeys: ["model_instructions_file", "experimental_compact_prompt_file"] }, memoryWriter: true, orchestrator: false },
  moragent: { marker: "moragent", commands: ["mora ", "moragent"], mcp: ["moragent"], plugins: ["moragent"], packages: ["moragent"], memoryWriter: true, orchestrator: true },
  orca: { marker: "orca", commands: ["orca"], mcp: ["orca"], plugins: ["orca"], packages: ["orca"], memoryWriter: false, orchestrator: false },
  axi: { marker: "axi", commands: ["-axi"], mcp: [], plugins: ["axi"], packages: ["axi"], memoryWriter: false, orchestrator: false },
  codegraph: { marker: "codegraph", commands: ["codegraph"], mcp: ["codegraph"], plugins: ["codegraph"], packages: ["codegraph"], memoryWriter: false, orchestrator: false },
  herdr: { marker: "herdr", commands: ["herdr"], mcp: ["herdr"], plugins: ["herdr"], packages: ["herdr"], memoryWriter: false, orchestrator: false },
  hermes: { marker: "hermes", commands: ["hermes"], mcp: ["hermes"], plugins: ["hermes"], packages: ["hermes"], memoryWriter: false, orchestrator: false },
  edu: { marker: "edu", commands: ["edu "], mcp: ["edu"], plugins: ["edu"], packages: ["edu"], memoryWriter: true, orchestrator: true }
};
function ownerOf(value, field) {
  const lower = value.toLowerCase();
  return TOOL_IDS.find((id) => SIGNATURES[id][field].some((part) => field === "mcp" ? lower === part : lower.includes(part) || field === "commands" && lower === part.trim()));
}
function assertDetachable(ids) {
  if (ids.includes("edu")) throw new Error("Edu cannot detach itself.");
  const unknown = ids.filter((id) => !TOOL_IDS.includes(id));
  if (unknown.length) throw new Error(`Unknown tool: ${unknown.join(", ")}`);
  return [...new Set(ids)];
}

// src/detach/edit.ts
import { applyEdits, findNodeAtLocation, modify, parse, parseTree } from "jsonc-parser";
var selected = (value, field, tools) => {
  const owner = ownerOf(value, field);
  return owner !== void 0 && tools.includes(owner);
};
var pluginName = (value) => /[\\/]/.test(value) ? value.split(/[\\/]/).filter(Boolean).at(-1) ?? value : value;
function editInstructions(input, tools) {
  const marker = /<!--\s*(\/)?([\w-]+):([\w-]+)\s*-->/g;
  const stack = [];
  const spans = [];
  for (const match of input.matchAll(marker)) {
    const [token, close, owner, name] = match;
    const at = match.index;
    if (!close) {
      stack.push({ owner, name, start: at });
      continue;
    }
    const index = stack.findLastIndex((item) => item.owner === owner && item.name === name);
    if (index < 0) continue;
    const last = stack[index];
    stack.length = index;
    const tool = tools.find((id) => SIGNATURES[id].marker === owner);
    if (tool && !stack.some((item) => tools.some((id) => SIGNATURES[id].marker === item.owner))) {
      const body = input.slice(last.start + input.slice(last.start).indexOf("-->") + 3, at);
      spans.push({ start: last.start, end: at + token.length, keep: keptSections(body, SIGNATURES[tool].keepSections?.[name] ?? []) });
    }
  }
  let text = input;
  for (const { start, end, keep } of spans.sort((a, b) => b.start - a.start)) text = text.slice(0, start) + keep + text.slice(end);
  if (spans.length) text = text.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "");
  return { text, changes: spans.map((span) => span.keep ? "instruction block (your sections kept)" : "instruction block") };
}
function keptSections(body, titles) {
  if (!titles.length) return "";
  const parts = body.split(/(?=^## )/m);
  const kept = parts.filter((part) => {
    const title = /^## (.+)$/m.exec(part)?.[1]?.trim();
    return title !== void 0 && titles.includes(title);
  });
  return kept.length ? `${kept.map((part) => part.trimEnd()).join("\n\n")}
` : "";
}
function commandOf(value) {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return void 0;
  const record = value;
  if (typeof record.command === "string") return record.command;
  if (Array.isArray(record.command)) return record.command.filter((part) => typeof part === "string").join(" ");
  return void 0;
}
function pruneHooks(value, tools, changes) {
  if (Array.isArray(value)) {
    return value.map((item) => pruneHooks(item, tools, changes)).filter((item) => item !== void 0);
  }
  if (!value || typeof value !== "object") return value;
  const object = value;
  const command = commandOf(object);
  if (command && selected(command, "commands", tools)) {
    changes.push(`hook: ${ownerOf(command, "commands")}`);
    return void 0;
  }
  const result = { ...object };
  for (const [key, child] of Object.entries(object)) {
    if (key === "hooks" || key === "handlers" || Array.isArray(child)) {
      const next = pruneHooks(child, tools, changes);
      if (Array.isArray(next) && next.length === 0 && (key === "hooks" || key === "handlers")) return void 0;
      result[key] = next;
    }
  }
  return result;
}
function editObject(input, host, tools, changes) {
  const result = structuredClone(input);
  for (const key of ["mcpServers", "mcp_servers", "mcp"]) {
    const servers = result[key];
    if (!servers || typeof servers !== "object" || Array.isArray(servers)) continue;
    for (const id of Object.keys(servers)) if (selected(id, "mcp", tools)) {
      delete servers[id];
      changes.push(`MCP: ${id}`);
    }
  }
  for (const key of ["enabledPlugins", "plugins", "plugin"]) {
    const plugins = result[key];
    if (plugins && typeof plugins === "object" && !Array.isArray(plugins)) {
      for (const id of Object.keys(plugins)) if (selected(id, "plugins", tools)) {
        delete plugins[id];
        changes.push(`plugin: ${id}`);
      }
    } else if (Array.isArray(plugins)) {
      result[key] = plugins.filter((item) => {
        const remove = typeof item === "string" && selected(pluginName(item), "plugins", tools);
        if (remove) changes.push(`plugin: ${pluginName(item)}`);
        return !remove;
      });
    }
  }
  if (host === "pi" && Array.isArray(result.packages)) {
    result.packages = result.packages.filter((item) => {
      const remove = typeof item === "string" && selected(item, "packages", tools);
      if (remove) changes.push(`package: ${item}`);
      return !remove;
    });
  }
  if (host === "claude") {
    if (tools.some((tool) => SIGNATURES[tool].extras?.claudeOutputStyle === result.outputStyle)) {
      delete result.outputStyle;
      changes.push("outputStyle");
    }
    const status = commandOf(result.statusLine);
    if (status && selected(status, "commands", tools)) {
      delete result.statusLine;
      changes.push("statusLine");
    }
  }
  if (host === "opencode" && tools.some((tool) => SIGNATURES[tool].extras?.opencodeDefaultAgent === result.default_agent)) {
    delete result.default_agent;
    changes.push("default_agent");
  }
  if (result.hooks) {
    const hooks = pruneHooks(result.hooks, tools, changes);
    result.hooks = hooks ?? {};
  }
  return result;
}
function jsonEdit(input, host, tools, jsonc) {
  const errors = [];
  const value = jsonc ? parse(input, errors, { allowTrailingComma: true }) : JSON.parse(input);
  if (errors.length || !value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid host configuration; refusing partial edit");
  const changes = [];
  const result = editObject(value, host, tools, changes);
  if (!changes.length) return { text: input, changes };
  if (!jsonc) return { text: serializeLike(input, result), changes };
  let text = input;
  const format = jsoncFormatFor(input);
  const before = value;
  for (const key of /* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(result)])) {
    const oldValue = before[key];
    const newValue = result[key];
    if (JSON.stringify(oldValue) === JSON.stringify(newValue)) continue;
    if (Array.isArray(oldValue) && Array.isArray(newValue)) {
      const removed = removedIndexes(oldValue, newValue);
      if (removed) {
        for (const index of removed.reverse()) text = removeArrayItem(text, [key, index]);
        continue;
      }
    }
    if (oldValue && newValue && typeof oldValue === "object" && typeof newValue === "object" && !Array.isArray(oldValue) && !Array.isArray(newValue)) {
      const oldMap = oldValue;
      const newMap = newValue;
      for (const child of /* @__PURE__ */ new Set([...Object.keys(oldMap), ...Object.keys(newMap)])) {
        if (JSON.stringify(oldMap[child]) === JSON.stringify(newMap[child])) continue;
        text = applyEdits(text, modify(text, [key, child], newMap[child], format));
      }
    } else {
      text = applyEdits(text, modify(text, [key], newValue, format));
    }
  }
  return { text, changes };
}
function removeArrayItem(text, path) {
  const root = parseTree(text, [], { allowTrailingComma: true });
  const node = root && findNodeAtLocation(root, path);
  if (!node) return text;
  let start = node.offset;
  let end = node.offset + node.length;
  const comma = /^[ \t]*,/.exec(text.slice(end));
  if (comma) end += comma[0].length;
  else {
    const previous = /,\s*$/.exec(text.slice(0, start));
    if (previous) start = previous.index;
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const newline = text.indexOf("\n", end);
  const lineEnd = newline < 0 ? text.length : newline;
  if (!text.slice(lineStart, start).trim() && !text.slice(end, lineEnd).trim()) {
    start = lineStart;
    end = newline < 0 ? text.length : newline + 1;
  }
  return text.slice(0, start) + text.slice(end);
}
function removedIndexes(before, after) {
  const removed = [];
  let next = 0;
  before.forEach((item, index) => {
    if (next < after.length && JSON.stringify(after[next]) === JSON.stringify(item)) next++;
    else removed.push(index);
  });
  return next === after.length ? removed : void 0;
}
var TOML_OWNED = {
  mcp_servers: { field: "mcp", label: "MCP" },
  plugins: { field: "plugins", label: "plugin" },
  marketplaces: { field: "plugins", label: "marketplace" }
};
function ownedTomlEntry(path, tools) {
  const [root, id] = path;
  const owned = root ? TOML_OWNED[root] : void 0;
  return owned && id && selected(id, owned.field, tools) ? `${owned.label}: ${id}` : void 0;
}
function ownedTopLevelKey(key, statement, tools) {
  const text = statement.toLowerCase();
  const remove = tools.some((tool) => SIGNATURES[tool].extras?.codexInstructionKeys?.includes(key) && text.includes(tool)) || key === "notify" && tools.some((tool) => SIGNATURES[tool].commands.some((part) => text.includes(part)));
  return remove ? `config: ${key}` : void 0;
}
function tomlEdit(input, tools) {
  const statements = [];
  for (const line of scanTomlLines(input)) {
    if (line.continuation && statements.length) statements.at(-1).push(line);
    else statements.push([line]);
  }
  const changes = [];
  let output = "";
  let dropTable = false;
  for (const statement of statements) {
    const first = statement[0];
    const text = statement.map((line) => line.text + line.eol).join("");
    if (first.header) {
      const change = first.header.path && ownedTomlEntry(first.header.path, tools);
      dropTable = Boolean(change);
      if (change) changes.push(change);
    }
    if (dropTable) continue;
    if (first.key) {
      const change = ownedTomlEntry([...first.table, ...first.key], tools) ?? (!first.table.length && first.key.length === 1 ? ownedTopLevelKey(first.key[0], text, tools) : void 0);
      if (change) {
        changes.push(change);
        continue;
      }
    }
    output += text;
  }
  return { text: output, changes };
}
function editContent(kind, host, input, tools) {
  if (kind === "instructions") return editInstructions(input, tools);
  if (kind === "toml") return tomlEdit(input, tools);
  return jsonEdit(input, host, tools, kind === "jsonc");
}

export {
  TOOL_IDS,
  SIGNATURES,
  ownerOf,
  assertDetachable,
  editInstructions,
  removeArrayItem,
  editContent
};
//# sourceMappingURL=chunk-EDMXEUGB.js.map