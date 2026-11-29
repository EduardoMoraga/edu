import {
  conceptsOf,
  queryStopwords,
  stem,
  stopwords,
  tokenize
} from "./chunk-A35JYHZG.js";
import {
  atomicWrite
} from "./chunk-NPHSDNCH.js";
import {
  parseFrontmatter
} from "./chunk-DHSCABPG.js";

// src/route/catalog.ts
import { readdir, readFile } from "fs/promises";
import { join, resolve } from "path";
var PLAYBOOK_NAME = /^[a-z0-9][a-z0-9_-]*$/i;
function triggersOf(description) {
  const start = description.search(/\bTriggers:/i);
  if (start < 0) return [];
  const phrases = [...description.slice(start).matchAll(/'([^']+)'|"([^"]+)"/g)].map((match) => (match[1] ?? match[2]).trim());
  return [...new Set(phrases.filter(Boolean))];
}
function candidate(kind, source, path, markdown, expectedName) {
  let meta;
  try {
    meta = parseFrontmatter(markdown)?.meta;
  } catch {
    return void 0;
  }
  const { name, description } = meta ?? {};
  if (typeof name !== "string" || typeof description !== "string" || !name || !description.trim()) return void 0;
  if (expectedName !== void 0 && name !== expectedName) return void 0;
  return { kind, name, description, triggers: triggersOf(description), source, path };
}
async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return void 0;
  }
}
async function names(directory) {
  try {
    return (await readdir(directory)).sort();
  } catch {
    return [];
  }
}
async function scanPlaybooks(source, root) {
  const directory = join(root, "playbooks");
  const found = [];
  for (const file of await names(directory)) {
    const name = file.slice(0, -".md".length);
    if (!file.endsWith(".md") || !PLAYBOOK_NAME.test(name)) continue;
    const path = join(directory, file), markdown = await readText(path);
    const entry = markdown === void 0 ? void 0 : candidate("playbook", source, path, markdown, name);
    if (entry) found.push(entry);
  }
  return found;
}
async function scanSkills(source, root) {
  const directory = join(root, "skills");
  const found = [];
  for (const folder of await names(directory)) {
    const path = join(directory, folder, "SKILL.md"), markdown = await readText(path);
    const entry = markdown === void 0 ? void 0 : candidate("skill", source, path, markdown);
    if (entry) found.push(entry);
  }
  return found;
}
async function buildCatalog(roots, kinds = ["playbook", "skill"]) {
  const projectIsGlobal = resolve(roots.projectRoot) === resolve(roots.globalRoot);
  const layers = [
    ...projectIsGlobal ? [] : [["project", roots.projectRoot]],
    ["global", roots.globalRoot],
    ["bundled", roots.templatesDir]
  ];
  const catalog = [];
  for (const kind of kinds) {
    const shadowed = /* @__PURE__ */ new Set();
    for (const [source, root] of layers) {
      for (const entry of await (kind === "playbook" ? scanPlaybooks : scanSkills)(source, root)) {
        if (shadowed.has(entry.name)) continue;
        shadowed.add(entry.name);
        catalog.push(entry);
      }
    }
  }
  return catalog;
}

// src/route/route.ts
var TRIGGER_SCORE = 3;
var TERM_SCORE = 1;
var MIN_ROUTE_SCORE = 2;
var DEFAULT_PLAYBOOK = "default";
var analyze = (text) => tokenize(text).map((word) => ({ word, stem: stem(word) }));
var isFunctionWord = (word) => stopwords.has(word) || queryStopwords.has(word);
var keysOf = (root) => {
  const concepts = conceptsOf(root);
  return concepts.length ? concepts : [root];
};
var containsRun = (haystack, needle) => needle.length > 0 && haystack.some((_, start) => needle.every((item, offset) => haystack[start + offset] === item));
var byKind = (kind) => kind === "playbook" ? 0 : 1;
var byName = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function routeTask(task, catalog) {
  const words = analyze(task);
  const taskStems = words.map((item) => item.stem);
  const terms = /* @__PURE__ */ new Map();
  for (const { word, stem: root } of words) if (!isFunctionWord(word) && !terms.has(root)) terms.set(root, word);
  const scored = [];
  for (const candidate2 of catalog) {
    const phrases = candidate2.triggers.map((phrase) => ({ phrase, stems: analyze(phrase).map((item) => item.stem) })).filter(({ stems }) => containsRun(taskStems, stems));
    const vocabulary = new Set(analyze(candidate2.description).flatMap((item) => keysOf(item.stem)));
    const credited = /* @__PURE__ */ new Set(), shared = [];
    for (const [root, word] of terms) {
      const key = keysOf(root).find((candidateKey) => vocabulary.has(candidateKey));
      if (key !== void 0 && !credited.has(key)) {
        credited.add(key);
        shared.push(word);
      }
    }
    const score = phrases.length * TRIGGER_SCORE + shared.length * TERM_SCORE;
    if (score > 0) scored.push({ route: { candidate: candidate2, score, matched: [...phrases.map(({ phrase }) => phrase), ...shared], phrases: phrases.length }, specificity: phrases.reduce((sum, { stems }) => sum + stems.length, 0) });
  }
  return scored.sort((a, b) => b.route.score - a.route.score || b.specificity - a.specificity || byKind(a.route.candidate.kind) - byKind(b.route.candidate.kind) || byName(a.route.candidate.name, b.route.candidate.name)).map((item) => item.route);
}
var termsOf = (route) => route.matched.slice(route.phrases);
function pickRoute(routes, kind, claimedBy = null) {
  const claimed = new Set(claimedBy ? termsOf(claimedBy) : []);
  const evidence = (route) => route.score - TERM_SCORE * termsOf(route).filter((term) => claimed.has(term)).length;
  return routes.find((route) => route.candidate.kind === kind && evidence(route) >= MIN_ROUTE_SCORE) ?? null;
}
function routeReport(task, catalog, options = {}) {
  const routes = routeTask(task, catalog);
  const playbook = pickRoute(routes, "playbook");
  const picks = { playbook, skill: pickRoute(routes, "skill", playbook) };
  return { task, playbook: playbook?.candidate.name ?? DEFAULT_PLAYBOOK, picks, ...options.all ? { routes } : {} };
}

// src/reflect/auto-maintain.ts
import { access, readFile as readFile2 } from "fs/promises";
import { join as join2 } from "path";
var AUTO_MAINTAIN_INTERVAL_MS = 10 * 60 * 1e3;
async function consolidate(brain, root, now) {
  if (!brain.read || !brain.list || !brain.write || !brain.proposeCanonical) return void 0;
  try {
    await access(join2(root, "reflect-queue"));
  } catch (error) {
    if (error.code === "ENOENT") return void 0;
    throw error;
  }
  let result;
  try {
    const { consolidatePending } = await import("./consolidate-DT6GVKXW.js");
    const report = await consolidatePending(brain, root, { now, maxEntries: 20, maxInterventions: 50 });
    result = { lessons: report.lessons.length, acknowledged: report.acknowledged.length, skipped: report.skipped.length, busy: report.busy };
  } catch (error) {
    result = { lessons: 0, acknowledged: 0, skipped: 0, busy: false, error: error instanceof Error ? error.message : String(error) };
  }
  await atomicWrite(join2(root, "state", "consolidation.json"), `${JSON.stringify({ at: now.toISOString(), ...result }, null, 2)}
`);
  return result;
}
var maintainStatePath = (root) => join2(root, "state", "maintain.json");
var count = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
async function readMaintainState(root) {
  try {
    const raw = JSON.parse(await readFile2(maintainStatePath(root), "utf8"));
    if (typeof raw !== "object" || raw === null) return null;
    const value = raw;
    if (typeof value.lastRun !== "number" || !Number.isFinite(value.lastRun)) return null;
    return { lastRun: value.lastRun, promoted: count(value.promoted), retired: count(value.retired), overdue: count(value.overdue), changed: count(value.changed) };
  } catch {
    return null;
  }
}
async function autoMaintain(brain, root, opts = {}) {
  let consolidation;
  try {
    const now = opts.now ?? /* @__PURE__ */ new Date();
    if (opts.consolidate !== false) consolidation = await consolidate(brain, root, now);
    const extra = consolidation ? { consolidation } : {};
    if (!opts.force) {
      const previous = await readMaintainState(root);
      if (previous && now.getTime() - previous.lastRun < AUTO_MAINTAIN_INTERVAL_MS && now.getTime() >= previous.lastRun) return { ran: false, reason: "throttled", ...extra };
    }
    const report = await brain.maintain(now);
    const state = { lastRun: now.getTime(), promoted: report.promoted.length, retired: report.retired.length, overdue: report.overdue.length, changed: report.changed.length };
    await atomicWrite(maintainStatePath(root), `${JSON.stringify(state, null, 2)}
`);
    return { ran: true, report, state, ...extra };
  } catch (error) {
    return { ran: false, reason: error instanceof Error ? error.message : String(error), ...consolidation ? { consolidation } : {} };
  }
}

export {
  buildCatalog,
  DEFAULT_PLAYBOOK,
  routeTask,
  pickRoute,
  routeReport,
  readMaintainState,
  autoMaintain
};
//# sourceMappingURL=chunk-PB7T4VPJ.js.map