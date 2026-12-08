import {
  conceptsOf,
  queryStopwords,
  stem,
  stopwords,
  tokenize
} from "./chunk-YEX5NTPF.js";
import {
  parseFrontmatter
} from "./chunk-U76EFX5G.js";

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

export {
  triggersOf,
  buildCatalog,
  TRIGGER_SCORE,
  TERM_SCORE,
  MIN_ROUTE_SCORE,
  DEFAULT_PLAYBOOK,
  routeTask,
  pickRoute,
  routeReport
};
//# sourceMappingURL=chunk-V6HB3CPI.js.map