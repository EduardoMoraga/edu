import {
  isClosedEpisode
} from "./chunk-S5O5S42O.js";
import {
  atomicWrite
} from "./chunk-T3A5HW6S.js";
import {
  brainPath,
  isInside
} from "./chunk-TN77SU3F.js";

// src/brain/tidy.ts
import { copyFile, mkdir, readFile } from "fs/promises";
import { basename, dirname, join, relative } from "path";
var TIDY_KINDS = ["sessions", "hypotheses", "aliases"];
var DAY = 864e5;
var SESSION_GRACE_MS = DAY;
var WIKILINK = /\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]/g;
var stem = (path) => basename(path).replace(/\.md$/i, "");
var key = (text) => text.trim().toLowerCase();
function linkTargets(body) {
  return [...body.matchAll(WIKILINK)].map((match) => stem(match[1].trim().replace(/\\/g, "/")));
}
async function planTidy(brain, primary, opts = {}) {
  const now = opts.now ?? /* @__PURE__ */ new Date();
  const staleDays = opts.staleDays ?? 30;
  const root = brainPath(primary);
  const notes = (await brain.list()).filter((note) => isInside(root, note.path));
  const names = /* @__PURE__ */ new Set();
  for (const note of notes) {
    for (const name of [note.meta.id, stem(note.path), note.meta.title, ...note.meta.aliases ?? []]) if (name) names.add(key(name));
  }
  const referenced = /* @__PURE__ */ new Set();
  for (const note of notes) for (const target of [...linkTargets(note.body), ...note.meta.links]) referenced.add(key(target));
  const age = (iso) => now.getTime() - new Date(iso ?? now).getTime();
  const sessions = notes.filter((note) => note.meta.kind === "session" && note.meta.status === "open-session" && !note.body.trim() && age(note.meta.created) > SESSION_GRACE_MS && !referenced.has(key(note.meta.id)) && !referenced.has(key(stem(note.path)))).map((note) => ({ id: note.meta.id, title: note.meta.title, created: note.meta.created }));
  const hypotheses = notes.filter((note) => note.meta.kind === "hypothesis" && note.meta.status === "open" && age(note.meta.created) > staleDays * DAY).map((note) => ({ id: note.meta.id, title: note.meta.title, created: note.meta.created, to: "no-evidence" }));
  const byOrigin = /* @__PURE__ */ new Map();
  for (const note of notes) {
    if (!note.meta.origin) continue;
    const name = key(stem(note.meta.origin.replace(/^[a-z]+:/i, "")));
    byOrigin.set(name, [...byOrigin.get(name) ?? [], note]);
  }
  const additions = /* @__PURE__ */ new Map();
  const manual = /* @__PURE__ */ new Map();
  let unresolved = 0;
  const broken = /* @__PURE__ */ new Set();
  for (const note of notes) for (const target of linkTargets(note.body)) if (!names.has(key(target))) broken.add(target);
  for (const target of broken) {
    const candidates = byOrigin.get(key(target)) ?? [];
    if (candidates.length !== 1) {
      unresolved++;
      continue;
    }
    const owner = candidates[0];
    const editable = owner.meta.tier !== "canonical" && !isClosedEpisode(owner.meta);
    if (!editable) {
      manual.set(key(target), { link: target, target: owner.meta.id, reason: owner.meta.tier === "canonical" ? "accepted canonical notes are immutable" : "closed episodes are immutable" });
      continue;
    }
    additions.set(owner.meta.id, (additions.get(owner.meta.id) ?? /* @__PURE__ */ new Set()).add(target));
  }
  const aliases = [...additions].map(([id, add]) => ({ id, title: notes.find((note) => note.meta.id === id).meta.title, add: [...add].sort() }));
  return { version: 1, generated: now.toISOString(), brain: root, staleDays, sessions, hypotheses, aliases, manual: [...manual.values()], unresolved };
}
var tidyPlanPath = (primary) => join(primary.root, "state", "tidy-plan.json");
async function saveTidyPlan(primary, plan) {
  const path = tidyPlanPath(primary);
  await atomicWrite(path, `${JSON.stringify(plan, null, 2)}
`);
  return path;
}
async function loadTidyPlan(primary) {
  const raw = await readFile(tidyPlanPath(primary), "utf8").catch(() => void 0);
  if (raw === void 0) return void 0;
  const plan = JSON.parse(raw);
  if (plan?.version !== 1 || !Array.isArray(plan.sessions) || !Array.isArray(plan.hypotheses) || !Array.isArray(plan.aliases)) throw new Error(`Unreadable tidy plan: ${tidyPlanPath(primary)}`);
  return plan;
}
async function applyTidy(brain, primary, plan, opts = {}) {
  const root = brainPath(primary);
  if (plan.brain !== root) throw new Error(`The tidy plan was made for ${plan.brain}, not ${root}. Run edu brain tidy again.`);
  const only = new Set(opts.only?.length ? opts.only : TIDY_KINDS);
  const stamp = (opts.now ?? /* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
  const backup = join(primary.root, "backups", `tidy-${stamp}`);
  const result = { backup, sessions: 0, hypotheses: 0, aliases: 0, skipped: [] };
  const save = async (note) => {
    const target = join(backup, relative(root, note.path));
    await mkdir(dirname(target), { recursive: true });
    await copyFile(note.path, target);
  };
  const current = async (id) => {
    const note = await brain.read(id);
    if (note && isInside(root, note.path)) return note;
    result.skipped.push({ id, reason: "not found in this brain" });
    return void 0;
  };
  if (only.has("sessions")) for (const { id } of plan.sessions) {
    const note = await current(id);
    if (!note) continue;
    if (note.meta.status !== "open-session" || note.body.trim()) {
      result.skipped.push({ id, reason: "session is no longer open and empty" });
      continue;
    }
    await save(note);
    if (await brain.discardEmptySession(id)) result.sessions++;
    else result.skipped.push({ id, reason: "session changed before it could be discarded" });
  }
  if (only.has("hypotheses")) for (const { id } of plan.hypotheses) {
    const note = await current(id);
    if (!note) continue;
    if (note.meta.status !== "open") {
      result.skipped.push({ id, reason: `hypothesis is already ${note.meta.status}` });
      continue;
    }
    await save(note);
    await brain.update(id, { status: "no-evidence" });
    result.hypotheses++;
  }
  if (only.has("aliases")) for (const { id, add } of plan.aliases) {
    const note = await current(id);
    if (!note) continue;
    const merged = [.../* @__PURE__ */ new Set([...note.meta.aliases ?? [], ...add])];
    if (merged.length === (note.meta.aliases ?? []).length) continue;
    await save(note);
    try {
      await brain.update(id, { aliases: merged });
      result.aliases++;
    } catch (error) {
      result.skipped.push({ id, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  await brain.rebuildIndex();
  return result;
}

export {
  TIDY_KINDS,
  linkTargets,
  planTidy,
  tidyPlanPath,
  saveTidyPlan,
  loadTidyPlan,
  applyTidy
};
//# sourceMappingURL=chunk-PKRNNNI2.js.map