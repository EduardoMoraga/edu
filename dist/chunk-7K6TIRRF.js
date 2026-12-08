import {
  withLogLock
} from "./chunk-IMWH6VU2.js";
import {
  atomicWrite
} from "./chunk-T3A5HW6S.js";
import {
  assertInsideBrain,
  isUnsafeBrainPath
} from "./chunk-VH4IHCUM.js";
import {
  INDEX_DIR
} from "./chunk-IF4OMWY6.js";

// src/brain/catalog.ts
import { appendFile, mkdir, readFile, readdir, writeFile } from "fs/promises";
import { hostname } from "os";
import { basename, join } from "path";
var CATALOG_FILE = "catalog.md";
var LOG_FILE = "log.md";
var JOURNAL_DIR = "journal";
var SUMMARY_MAX = 120;
var TIER_ORDER = ["canonical", "transitive", "episodic"];
function isLiveNote(note) {
  return !note.meta.superseded_by && !["retired", "reverted", "superseded"].includes(note.meta.status ?? "");
}
var oneLine = (text) => text.replace(/\s+/g, " ").trim();
var truncate = (text, max) => text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}\u2026`;
var unlink = (text) => text.replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_m, target, label) => label ?? target);
function noteSummary(body, max = SUMMARY_MAX) {
  const text = body.replace(/```[\s\S]*?```/g, "");
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || /^#{1,6}\s/.test(line) || /^(-{3,}|\*{3,}|_{3,})$/.test(line) || /^\|?[\s:-]+\|[\s|:-]*$/.test(line)) continue;
    const plain = oneLine(unlink(line.replace(/^(?:>\s*)+/, "").replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")));
    if (plain) return truncate(plain, max);
  }
  return "";
}
function wikiTarget(reference) {
  const target = reference.split("|")[0].split("#")[0].trim().replace(/\\/g, "/");
  if (!target) return void 0;
  const name = target.split("/").pop();
  if (/\.[A-Za-z0-9]{1,5}$/.test(name) && !/\.md$/i.test(name)) return void 0;
  return name.replace(/\.md$/i, "");
}
var GENERATED_TARGETS = /* @__PURE__ */ new Set(["index", "catalog", "log"]);
function findGaps(notes, isReferrer = () => true) {
  const known = /* @__PURE__ */ new Set();
  for (const note of notes) {
    const names = [note.meta.id, note.meta.legacy_id, note.meta.title, basename(note.path, ".md"), ...Array.isArray(note.meta.aliases) ? note.meta.aliases : []];
    for (const name of names) if (typeof name === "string" && name) known.add(name.toLowerCase());
  }
  const gaps = /* @__PURE__ */ new Map();
  for (const note of notes) {
    if (!isLiveNote(note) || !isReferrer(note)) continue;
    const body = note.body.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
    const references = [...Array.isArray(note.meta.links) ? note.meta.links : [], ...[...body.matchAll(/(!?)\[\[([^\]\n]+)\]\]/g)].filter((m) => !m[1]).map((m) => m[2])];
    for (const reference of references) {
      if (typeof reference !== "string") continue;
      const target = wikiTarget(reference);
      if (!target || known.has(target.toLowerCase()) || GENERATED_TARGETS.has(target.toLowerCase())) continue;
      const referrers = gaps.get(target) ?? [];
      if (!referrers.includes(note.meta.id)) referrers.push(note.meta.id);
      gaps.set(target, referrers);
    }
  }
  return gaps;
}
var linkTo = (note) => {
  const stem = basename(note.path, ".md");
  return stem === note.meta.id ? `[[${note.meta.id}]]` : `[[${stem}|${note.meta.id}]]`;
};
function buildCatalog(notes, isReferrer) {
  const live = notes.filter(isLiveNote);
  const groups = /* @__PURE__ */ new Map();
  for (const note of live) {
    const key = `${note.meta.tier}/${note.meta.kind ?? "other"}`;
    groups.set(key, [...groups.get(key) ?? [], note]);
  }
  const order = (key) => TIER_ORDER.indexOf(key.split("/")[0]);
  const lines = ["# Brain catalog", "", `${live.length} live notes. One line each: \`[[id]] title \u2014 summary\`. Read a note with edu_read.`, ""];
  for (const [key, group] of [...groups].sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))) {
    lines.push(`## ${key}`, "");
    const sorted = key.startsWith("episodic/") ? group.sort((a, b) => b.meta.created.localeCompare(a.meta.created) || a.meta.id.localeCompare(b.meta.id)) : group.sort((a, b) => a.meta.title.localeCompare(b.meta.title) || a.meta.id.localeCompare(b.meta.id));
    for (const note of sorted) {
      const summary = noteSummary(note.body);
      lines.push(`- ${linkTo(note)} ${oneLine(note.meta.title)}${summary ? ` \u2014 ${summary}` : ""}`);
    }
    lines.push("");
  }
  const gaps = [...findGaps(notes, isReferrer)].sort(([a], [b]) => a.localeCompare(b));
  lines.push("## Gaps", "");
  if (!gaps.length) lines.push("No missing notes.");
  for (const [target, referrers] of gaps) lines.push(`- [[${target}]] \u2014 referenced by ${referrers.sort().map((id) => `[[${id}]]`).join(", ")}`);
  lines.push("");
  return `${lines.join("\n")}
`;
}
function warnUnsafe(error) {
  if (!isUnsafeBrainPath(error)) throw error;
  process.emitWarning(`${error.message}; skipped`, "EduWarning");
}
async function writeCatalog(brainDir, notes, isReferrer) {
  const path = join(brainDir, INDEX_DIR, CATALOG_FILE);
  const content = buildCatalog(notes, isReferrer);
  try {
    await assertInsideBrain(brainDir, path);
    if (await readFile(path, "utf8").catch(() => void 0) === content) return false;
    await atomicWrite(path, content, { root: brainDir });
    return true;
  } catch (error) {
    warnUnsafe(error);
    return false;
  }
}
var field = (value) => oneLine(value).replace(/\|/g, "/");
function formatLogLine(entry) {
  const stamp = (entry.at ?? /* @__PURE__ */ new Date()).toISOString();
  return `## [${stamp.slice(0, 10)} ${stamp.slice(11, 16)}] ${field(entry.op)} | ${field(entry.id)} | ${field(entry.title)}`;
}
function parseLog(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^## \[(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\] (.+?) \| (.+?) \| (.*)$/.exec(line);
    if (match) out.push({ at: match[1], op: match[2], id: match[3], title: match[4] });
  }
  return out;
}
var safeHost = () => hostname().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "").slice(0, 64) || "host";
var journalName = (agent) => `${safeHost()}-${agent}.md`;
async function readJournal(brainDir) {
  const index = join(brainDir, INDEX_DIR);
  const names = (await readdir(join(index, JOURNAL_DIR)).catch(() => [])).filter((name) => name.endsWith(".md")).sort();
  const sources = [{ file: join(index, LOG_FILE), by: void 0 }, ...names.map((name) => ({ file: join(index, JOURNAL_DIR, name), by: name.slice(0, -3) }))];
  const entries = (await Promise.all(sources.map(async ({ file, by }) => parseLog(await readFile(file, "utf8").catch(() => "")).map((entry) => by === void 0 ? entry : { ...entry, by })))).flat();
  return entries.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
}
async function appendLog(brainDir, entry) {
  const write = async () => {
    const dir = join(brainDir, INDEX_DIR, JOURNAL_DIR);
    const name = journalName(entry.agent ?? "cli");
    const path = join(dir, name);
    try {
      await assertInsideBrain(brainDir, path);
    } catch (error) {
      warnUnsafe(error);
      return;
    }
    await mkdir(dir, { recursive: true });
    await writeFile(path, `# Brain journal: ${name.slice(0, -3)}

Append-only. One line per operation: \`## [YYYY-MM-DD HH:MM] op | id | title\` (UTC).

`, { flag: "wx" }).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
    await appendFile(path, `${formatLogLine(entry)}
`);
  };
  let locked = false;
  try {
    await withLogLock(brainDir, async () => {
      locked = true;
      await write();
    });
  } catch (error) {
    if (isUnsafeBrainPath(error)) {
      warnUnsafe(error);
      return;
    }
    if (!locked) await write().catch(() => void 0);
  }
}

export {
  CATALOG_FILE,
  LOG_FILE,
  isLiveNote,
  noteSummary,
  findGaps,
  buildCatalog,
  warnUnsafe,
  writeCatalog,
  parseLog,
  journalName,
  readJournal,
  appendLog
};
//# sourceMappingURL=chunk-7K6TIRRF.js.map