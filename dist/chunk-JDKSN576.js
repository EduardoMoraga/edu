import {
  eolOf,
  sectionDigest
} from "./chunk-BIXUCKST.js";

// src/adapters/toml.ts
function tomlKeyParts(key) {
  const parts = [];
  let rest = key.trim();
  while (rest) {
    const match = /^"((?:[^"\\]|\\.)*)"/.exec(rest) ?? /^'([^']*)'/.exec(rest) ?? /^([A-Za-z0-9_-]+)/.exec(rest);
    if (!match) return void 0;
    parts.push(match[0].startsWith('"') ? match[1].replace(/\\(.)/g, "$1") : match[1]);
    rest = rest.slice(match[0].length).trimStart();
    if (!rest) break;
    if (!rest.startsWith(".")) return void 0;
    rest = rest.slice(1).trimStart();
  }
  return parts.length ? parts : void 0;
}
function keyEnd(line) {
  let quote;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === "\\" && quote === '"') i++;
      else if (char === quote) quote = void 0;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "=") return i;
    else if (char === "#" || char === "[" || char === "{") return -1;
  }
  return -1;
}
function openBrackets(value) {
  let depth = 0;
  let quote;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote) {
      if (char === "\\" && quote === '"') i++;
      else if (char === quote) quote = void 0;
      continue;
    }
    if (char === "#") break;
    if (char === '"' || char === "'") quote = char;
    else if (char === "[" || char === "{") depth++;
    else if (char === "]" || char === "}") depth--;
  }
  return depth;
}
var UNKNOWN_TABLE = "\0";
function scanTomlLines(text) {
  const pieces = text.split(/(\r?\n)/);
  const lines = [];
  let table = [];
  let multiline;
  let depth = 0;
  for (let i = 0; i < pieces.length; i += 2) {
    const raw = pieces[i];
    const base = { text: raw, eol: pieces[i + 1] ?? "" };
    const line = raw.trim();
    if (multiline) {
      if (line.includes(multiline)) multiline = void 0;
      lines.push({ ...base, table, continuation: true });
      continue;
    }
    if (depth > 0) {
      depth += openBrackets(line);
      lines.push({ ...base, table, continuation: true });
      continue;
    }
    const header = !line || line.startsWith("#") ? null : /^\[(\[?)\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/.exec(line);
    if (header) {
      const path = tomlKeyParts(header[2]);
      table = path ?? [UNKNOWN_TABLE];
      lines.push({ ...base, table, header: { path, array: header[1] === "[" }, continuation: false });
      continue;
    }
    const end = !line || line.startsWith("#") ? -1 : keyEnd(line);
    const key = end > 0 ? tomlKeyParts(line.slice(0, end)) : void 0;
    if (end <= 0) {
      lines.push({ ...base, table, continuation: false });
      continue;
    }
    const value = line.slice(end + 1).trim();
    lines.push({ ...base, table, ...key ? { key } : {}, value, continuation: false });
    for (const quote of ['"""', "'''"]) {
      if (value.startsWith(quote) && value.split(quote).length === 2) multiline = quote;
    }
    if (!multiline) depth = Math.max(0, openBrackets(value));
  }
  return lines;
}
function tomlKeys(text) {
  return scanTomlLines(text).flatMap((line) => {
    if (line.header) return line.header.path ? [{ path: line.header.path, header: true, table: [] }] : [];
    return line.key ? [{ path: [...line.table, ...line.key], header: false, table: line.table }] : [];
  });
}
var tomlPathStarts = (path, prefix) => path.length >= prefix.length && prefix.every((part, i) => path[i] === part);
function tomlDefines(text, path) {
  return tomlKeys(text).some((key) => tomlPathStarts(key.path, path));
}
function tomlEnabledTables(text, root) {
  const states = /* @__PURE__ */ new Map();
  for (const line of scanTomlLines(text)) {
    const path = line.header?.path ?? (line.key ? [...line.table, ...line.key] : void 0);
    if (line.continuation || !path || path[0] !== root || !path[1]) continue;
    const name = path[1];
    if (!states.has(name)) states.set(name, true);
    const off = path.length === 3 && path[2] === "enabled" ? /^false\b/.test(line.value ?? "") : path.length === 2 && !line.header && /\benabled\s*=\s*false\b/.test(line.value ?? "");
    if (off) states.set(name, false);
  }
  return states;
}
function withoutTomlTable(body, path) {
  let skipping = false;
  return scanTomlLines(body).filter((line) => {
    if (line.header) skipping = !!line.header.path && tomlPathStarts(line.header.path, path);
    return !skipping;
  }).map((line) => line.text).join("\n").trim();
}

// src/adapters/merge.ts
import { applyEdits, modify, parse, printParseErrorCode } from "jsonc-parser";
var UNION = "$union";
function unionItems(value) {
  return record(value) && Object.keys(value).length === 1 && Array.isArray(value[UNION]) ? value[UNION] : void 0;
}
var same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function parseJson(text) {
  if (!text.trim()) return {};
  const parsed = JSON.parse(text);
  if (!record(parsed)) throw new Error("Expected a JSON object");
  return parsed;
}
function jsonStyle(text) {
  if (!text.trim()) return { indent: "  ", eol: "\n", finalNewline: true };
  const indented = /\n([ \t]+)\S/.exec(text);
  const indent = indented ? indented[1].startsWith("	") ? "	" : " ".repeat(indented[1].length) : text.trim().includes("\n") ? "  " : "";
  return { indent, eol: eolOf(text), finalNewline: /\n$/.test(text) };
}
function serializeLike(original, value) {
  return serialize(value, jsonStyle(original));
}
function jsoncFormatFor(text) {
  return formatFor(text);
}
function serialize(value, style) {
  return `${JSON.stringify(value, null, style.indent).replace(/\n/g, style.eol)}${style.finalNewline ? style.eol : ""}`;
}
function isEduHook(value) {
  return record(value) && (value.command === "edu hook session-start" || value.command === "edu hook session-end");
}
function isEduEntry(value) {
  return record(value) && (value.edu === true || value.matcher === "edu" || Array.isArray(value.hooks) && value.hooks.some(isEduHook));
}
var isEduEntryArray = (value) => Array.isArray(value) && value.length > 0 && value.every(isEduEntry);
function withoutEduEntry(value) {
  if (!record(value)) return value;
  if (Array.isArray(value.hooks)) {
    const hooks = value.hooks.filter((hook) => !isEduHook(hook));
    if (hooks.length !== value.hooks.length) return hooks.length ? { ...value, hooks } : void 0;
  }
  return isEduEntry(value) ? void 0 : value;
}
function applyPatch(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    const added = unionItems(value);
    if (added) {
      const prior = Array.isArray(target[key]) ? target[key] : [];
      target[key] = [...prior, ...added.filter((item) => !prior.some((existing) => same(existing, item)))];
    } else if (Array.isArray(value)) {
      if (value.every(isEduEntry)) {
        const prior = Array.isArray(target[key]) ? target[key] : [];
        target[key] = [...prior.map(withoutEduEntry).filter((entry) => entry !== void 0), ...value];
      } else {
        target[key] = value;
      }
    } else if (record(value)) {
      const prior = record(target[key]) ? target[key] : {};
      applyPatch(prior, value);
      target[key] = prior;
    } else {
      target[key] = value;
    }
  }
}
function removePatch(target, patch) {
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in target)) continue;
    const removed = unionItems(value);
    if (removed) {
      if (!Array.isArray(target[key])) continue;
      const remaining = target[key].filter((item) => !removed.some((owned) => same(owned, item)));
      if (remaining.length) target[key] = remaining;
      else delete target[key];
    } else if (Array.isArray(value) && Array.isArray(target[key])) {
      if (value.every(isEduEntry)) {
        const remaining = target[key].map(withoutEduEntry).filter((entry) => entry !== void 0);
        if (remaining.length) target[key] = remaining;
        else delete target[key];
      } else {
        delete target[key];
      }
    } else if (record(value) && record(target[key])) {
      removePatch(target[key], value);
      if (!Object.keys(target[key]).length) delete target[key];
    } else {
      delete target[key];
    }
  }
}
function mergeJson(text, patch) {
  const target = parseJson(text);
  applyPatch(target, patch);
  const result = serialize(target, jsonStyle(text));
  return JSON.stringify(parseJson(text)) === JSON.stringify(target) ? text : result;
}
function unmergeJson(text, patch) {
  const target = parseJson(text);
  removePatch(target, patch);
  const result = serialize(target, jsonStyle(text));
  return JSON.stringify(parseJson(text)) === JSON.stringify(target) ? text : result;
}
function containsPatch(target, patch) {
  const union = unionItems(patch);
  if (union) return Array.isArray(target) && union.every((item) => target.some((candidate) => same(candidate, item)));
  if (Array.isArray(patch)) {
    return Array.isArray(target) && patch.every((item) => target.some((candidate) => same(candidate, item)));
  }
  if (patch && typeof patch === "object") {
    if (!target || typeof target !== "object") return false;
    return Object.entries(patch).every(([key, value]) => containsPatch(target[key], value));
  }
  return same(target, patch);
}
function patchUnits(patch, prefix = []) {
  const units = [];
  const leaves2 = Object.entries(patch).filter(([, value]) => !record(value) && !isEduEntryArray(value));
  if (leaves2.length) units.push(...prefix.length ? [prefix] : leaves2.map(([key]) => [key]));
  for (const [key, value] of Object.entries(patch)) if (record(value) && !unionItems(value)) units.push(...patchUnits(value, [...prefix, key]));
  return units;
}
function without(patch, path) {
  const [key, ...rest] = path;
  if (key === void 0 || !(key in patch)) return patch;
  const copy = { ...patch };
  if (!rest.length || !record(copy[key])) delete copy[key];
  else {
    const inner = without(copy[key], rest);
    if (Object.keys(inner).length) copy[key] = inner;
    else delete copy[key];
  }
  return copy;
}
function resolveJsonPatch(path, text, patch, owned) {
  const target = parseJsonFile(path, text);
  let result = patch;
  const kept = [];
  for (const unit of patchUnits(patch)) {
    const current = at(target, unit);
    if (current === void 0) continue;
    const mine = owned ? at(owned, unit) : void 0;
    if (mine !== void 0 && containsPatch(current, mine)) continue;
    result = without(result, unit);
    if (!containsPatch(current, at(patch, unit))) kept.push(unit.join("."));
  }
  return { patch: result, kept };
}
var isJsonc = (path) => {
  const lower = path.toLowerCase().replace(/\\/g, "/");
  return lower.endsWith(".jsonc") || lower.endsWith("/opencode.json");
};
function formatFor(text) {
  const style = jsonStyle(text);
  return { formattingOptions: { insertSpaces: style.indent !== "	", tabSize: style.indent === "	" ? 1 : style.indent.length || 2, eol: style.eol } };
}
function parseJsonc(text) {
  if (!text.trim()) return {};
  const errors = [];
  const value = parse(text, errors, { allowTrailingComma: true });
  if (errors.length) throw new Error(`${printParseErrorCode(errors[0].error)} at offset ${errors[0].offset}`);
  if (!record(value)) throw new Error("Expected a JSON object");
  return value;
}
function leaves(patch, prefix = []) {
  return Object.entries(patch).flatMap(([key, value]) => {
    const union = unionItems(value);
    if (union) return [{ path: [...prefix, key], union }];
    return record(value) ? leaves(value, [...prefix, key]) : [{ path: [...prefix, key] }];
  });
}
function at(value, path) {
  return path.reduce((node, key) => record(node) ? node[key] : void 0, value);
}
function mergeJsonc(text, patch) {
  const before = parseJsonc(text);
  const after = parseJsonc(text);
  applyPatch(after, patch);
  if (same(before, after)) return text;
  let out = text.trim() ? text : "{}\n";
  const format = formatFor(text);
  for (const { path, union } of leaves(patch)) {
    const current = at(before, path);
    if (union && Array.isArray(current)) {
      for (const item of union.filter((item2) => !current.some((existing) => same(existing, item2))).reverse()) {
        out = applyEdits(out, modify(out, [...path, 0], item, { ...format, isArrayInsertion: true }));
      }
    } else out = applyEdits(out, modify(out, path, at(after, path), format));
  }
  return out;
}
function unmergeJsonc(text, patch) {
  const before = parseJsonc(text);
  const after = parseJsonc(text);
  removePatch(after, patch);
  if (same(before, after)) return text;
  let out = text;
  const format = formatFor(text);
  for (const { path, union } of leaves(patch)) {
    const current = at(before, path);
    if (union && Array.isArray(current) && Array.isArray(at(after, path))) {
      const owned = current.map((item, index) => union.some((mine) => same(mine, item)) ? index : -1).filter((index) => index >= 0);
      for (const index of owned.reverse()) out = applyEdits(out, modify(out, [...path, index], void 0, format));
      continue;
    }
    const cut = path.findIndex((_, i) => at(after, path.slice(0, i + 1)) === void 0);
    if (cut >= 0) {
      if (at(before, path.slice(0, cut + 1)) !== void 0) out = applyEdits(out, modify(out, path.slice(0, cut + 1), void 0, format));
    } else out = applyEdits(out, modify(out, path, at(after, path), format));
  }
  return out;
}
function named(path, run) {
  try {
    return run();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const expected = isJsonc(path) ? "a JSON object (comments allowed)" : "a plain JSON object, without comments or trailing commas";
    throw new Error(`Cannot parse ${path}: ${reason}. It must hold ${expected}; fix it and run again.`);
  }
}
function mergeJsonFile(path, text, patch) {
  return named(path, () => isJsonc(path) ? mergeJsonc(text, patch) : mergeJson(text, patch));
}
function unmergeJsonFile(path, text, patch) {
  return named(path, () => isJsonc(path) ? unmergeJsonc(text, patch) : unmergeJson(text, patch));
}
function parseJsonFile(path, text) {
  return named(path, () => isJsonc(path) ? parseJsonc(text) : parseJson(text));
}
var TOML_START = "# edu:start";
var TOML_END = "# edu:end";
var TOML_TOP_START = "# edu:top:start";
var TOML_TOP_END = "# edu:top:end";
function markerBounds(text, startMarker, endMarker) {
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start < 0 !== end < 0) throw new Error("Malformed Edu TOML section");
  if (start < 0) return void 0;
  if (end < start || text.indexOf(startMarker, start + startMarker.length) >= 0 || text.indexOf(endMarker, end + endMarker.length) >= 0) throw new Error("Malformed Edu TOML section");
  return [start, end + endMarker.length];
}
var tomlBounds = (text) => markerBounds(text, TOML_START, TOML_END);
var tomlTopBounds = (text) => markerBounds(text, TOML_TOP_START, TOML_TOP_END);
function splitTopLevel(body, eol) {
  const lines = body.trim().split(/\r?\n/);
  const firstTable = lines.findIndex((line) => /^\s*\[/.test(line));
  const cut = firstTable < 0 ? lines.length : firstTable;
  return { top: lines.slice(0, cut).join(eol).trim(), tables: lines.slice(cut).join(eol).trim() };
}
var eolAt = (text, end) => text.startsWith("\r\n", end) ? "\r\n" : text.startsWith("\n", end) ? "\n" : "";
function removeTopSection(text) {
  const span = tomlTopBounds(text);
  if (!span) return text;
  const [start, end] = span;
  return text.slice(0, start) + text.slice(end + eolAt(text, end).length);
}
function tomlSectionsDigest(text) {
  const top = tomlTopBounds(text);
  const main = tomlBounds(text);
  if (!top && !main) return void 0;
  return sectionDigest([top ? text.slice(...top) : "", main ? text.slice(...main) : ""].join("\n"));
}
var EDU_MCP_TOML_PATH = ["mcp_servers", "edu"];
function mergeToml(text, body) {
  const eol = eolOf(text);
  const user = unmergeToml(text);
  let { top, tables } = splitTopLevel(body, eol);
  if (hasTopLevelTomlKey(user, "notify")) {
    top = top.split(/\r?\n/).filter((line) => !/^\s*notify\s*=/.test(line)).join(eol).trim();
  }
  let result = removeTopSection(text);
  const span = tomlBounds(result);
  if (tables) {
    const section = `${TOML_START}${eol}${tables}${eol}${TOML_END}`;
    if (span) result = result.slice(0, span[0]) + section + result.slice(span[1]);
    else {
      if (tomlDefines(result, EDU_MCP_TOML_PATH) && tomlDefines(tables, EDU_MCP_TOML_PATH)) throw new Error("Unmanaged Edu MCP TOML section already exists");
      result = `${result}${result ? eol : ""}${section}${eol}`;
    }
  } else if (span) result = unmergeToml(result);
  if (top) result = `${TOML_TOP_START}${eol}${top}${eol}${TOML_TOP_END}${eol}${result}`;
  return result;
}
function hasTopLevelTomlKey(text, key) {
  return tomlKeys(unmergeToml(text)).some((entry) => !entry.header && !entry.table.length && entry.path.length === 1 && entry.path[0] === key);
}
function unmergeToml(input) {
  const text = removeTopSection(input);
  const span = tomlBounds(text);
  if (!span) return text;
  const [start, end] = span;
  const eol = eolAt(text, end);
  if (eol && end + eol.length === text.length) {
    const prefix = text.slice(0, start);
    return prefix.endsWith(eol) ? prefix.slice(0, -eol.length) : prefix;
  }
  return text.slice(0, start) + text.slice(end);
}

export {
  scanTomlLines,
  tomlDefines,
  tomlEnabledTables,
  withoutTomlTable,
  UNION,
  serializeLike,
  jsoncFormatFor,
  mergeJson,
  unmergeJson,
  containsPatch,
  resolveJsonPatch,
  mergeJsonFile,
  unmergeJsonFile,
  parseJsonFile,
  tomlSectionsDigest,
  EDU_MCP_TOML_PATH,
  mergeToml,
  hasTopLevelTomlKey,
  unmergeToml
};
//# sourceMappingURL=chunk-JDKSN576.js.map