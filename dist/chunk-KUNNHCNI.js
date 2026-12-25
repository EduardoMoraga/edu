import {
  git,
  gitLines,
  redact
} from "./chunk-WWXBONEQ.js";
import {
  ProfileError,
  loadSessionProfile,
  pathBelongsToOtherProfile,
  remoteBelongsToOtherProfile
} from "./chunk-D4XEW6AN.js";
import {
  DASHBOARD_PATHS,
  LEGACY_BASE_FILES,
  baseFileNames
} from "./chunk-LQNATWYC.js";
import {
  withHostLock,
  withLogLock,
  withUsageLock
} from "./chunk-5T7ADKA7.js";
import {
  isInside
} from "./chunk-TN77SU3F.js";
import {
  parseMarkdownLenient,
  serializeMarkdown,
  splitFrontmatter
} from "./chunk-U76EFX5G.js";

// src/vault/sync.ts
import { access, mkdir, readFile as readFile2, realpath, rm, writeFile as writeFile2 } from "fs/promises";
import { hostname } from "os";
import { basename, extname as extname2, join as join3, resolve as resolve2 } from "path";

// src/vault/keep-both.ts
import { readFile, writeFile } from "fs/promises";
import { extname, join as join2 } from "path";

// src/vault/safe-path.ts
import { lstat } from "fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "path";
var UnsafePathError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsafePathError";
  }
};
async function assertSafeTarget(root, path) {
  const rel = relative(resolve(root), resolve(path));
  if (rel === "" || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new UnsafePathError(`refusing to write ${path}: it is outside the repository ${root}`);
  }
  let current = resolve(root);
  const parts = rel.split(sep);
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const stat = await lstat(current).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
      throw error;
    });
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      const shown = parts.slice(0, i + 1).join("/");
      throw new UnsafePathError(`refusing to write ${parts.join("/")}: ${shown} is a symbolic link in the repository`);
    }
  }
}

// src/vault/keep-both.ts
function localCopyName(path, host) {
  const ext = extname(path);
  return `${ext ? path.slice(0, -ext.length) : path}.local-${host}${ext}`;
}
async function keepBothCopy(root, path, suffix, nameFor, contentFor) {
  for (let n = 1; n <= 100; n++) {
    const candidate = n === 1 ? suffix : `${suffix}-${n}`;
    const name = nameFor(path, candidate);
    const target = join2(root, name);
    const content = contentFor(candidate);
    await assertSafeTarget(root, target);
    try {
      await writeFile(target, content, { flag: "wx" });
      return name;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if ((await readFile(target).catch(() => void 0))?.equals(content)) return name;
    }
  }
  throw new Error(`no free name for a local copy of ${path}`);
}

// src/vault/sync.ts
var COUNTER = /^(usage|uses|wins|losses|lastUsed|updated):/;
var DASHBOARDS = Object.values(DASHBOARD_PATHS);
function isAppendOnly(path) {
  return /(^|\/)0-index\/(log\.md|journal\/[^/]+\.md)$/.test(path);
}
var EDU_BASE_NAMES = /* @__PURE__ */ new Set([...LEGACY_BASE_FILES, ...baseFileNames("es"), ...baseFileNames("en")]);
function isEduBase(path) {
  return /(^|\/)0-index\/[^/]+\.base$/.test(path) && EDU_BASE_NAMES.has(basename(path));
}
function isGenerated(path) {
  if (isAppendOnly(path)) return false;
  return /(^|\/)0-index\//.test(path) || DASHBOARDS.some((dash) => path === dash || path.endsWith(`/${dash}`));
}
var LOG_ENTRY = /^## \[(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\]/;
function mergeAppendOnly(upstream, local) {
  const parse = (text) => {
    const preamble2 = [];
    const entries2 = [];
    for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
      if (LOG_ENTRY.test(line)) entries2.push([line]);
      else if (entries2.length) entries2.at(-1).push(line);
      else preamble2.push(line);
    }
    const spaced2 = entries2.slice(0, -1).some((entry) => !entry.at(-1).trim());
    return { preamble: preamble2.join("\n").trimEnd(), entries: entries2.map((entry) => entry.join("\n").trimEnd()), spaced: spaced2, many: entries2.length > 1 };
  };
  const a = parse(upstream);
  const b = parse(local);
  const seen = /* @__PURE__ */ new Set();
  const entries = [...a.entries, ...b.entries].filter((entry) => !seen.has(entry) && Boolean(seen.add(entry)));
  const stamp = (entry) => {
    const m = LOG_ENTRY.exec(entry);
    return `${m[1]} ${m[2]}`;
  };
  entries.sort((x, y) => stamp(x) < stamp(y) ? -1 : stamp(x) > stamp(y) ? 1 : 0);
  const spaced = a.many ? a.spaced : b.spaced;
  const preamble = a.preamble || b.preamble;
  const body = entries.join(spaced ? "\n\n" : "\n");
  return `${preamble}${preamble && body ? "\n\n" : ""}${body}
`;
}
var REPO_IGNORES = [".edu-local/"];
var LOCAL_PATHSPEC = ":(glob)**/.edu-local/**";
async function ensureRepoFiles(vault, env) {
  const changed = [];
  const file = join3(vault, ".gitignore");
  await assertSafeTarget(vault, file);
  const text = await readFile2(file, "utf8").catch(() => "");
  const present = new Set(text.split(/\r?\n/).map((line) => line.trim().replace(/^\//, "").replace(/\/$/, "")));
  const missing = REPO_IGNORES.filter((rule) => !present.has(rule.replace(/\/$/, "")));
  if (missing.length) {
    await writeFile2(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${missing.join("\n")}
`);
    changed.push(".gitignore");
  }
  if ((await git(vault, ["ls-files", "--", LOCAL_PATHSPEC], env)).out.trim()) {
    const tracked = await git(vault, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", LOCAL_PATHSPEC], env);
    if (tracked.code === 0) changed.push(".edu-local/ (no longer tracked)");
  }
  return changed;
}
async function conflictBranches(vault, env) {
  const refs = await git(vault, ["for-each-ref", "--format=%(refname:short)", "refs/heads/sync-conflict", "refs/remotes/origin/sync-conflict"], env);
  return [...new Set(gitLines(refs.out).map((ref) => ref.replace(/^origin\//, "")))].sort();
}
async function trackedConflictCopies(vault, env) {
  const result = await git(vault, ["-c", "core.quotepath=off", "ls-files"], env);
  if (result.code !== 0) return [];
  return gitLines(result.out).flatMap((local) => {
    const path = local.replace(/\.conflict-[^/]+-[0-9a-f]{7,}(?:-\d+)?(?=\.[^./]+$|$)/, "");
    return path === local ? [] : [{ path, local }];
  });
}
async function remoteUrl(vault, env) {
  const url = (await git(vault, ["remote", "get-url", "origin"], env)).out.trim();
  return url ? redact(url, env) : void 0;
}
function withoutCounters(text) {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml === void 0) return body;
  let usage = false;
  const kept = yaml.split("\n").filter((line) => {
    if (/^usage:/.test(line)) {
      usage = true;
      return false;
    }
    if (usage && /^\s+/.test(line)) return false;
    usage = false;
    return !COUNTER.test(line);
  });
  return ["---", ...kept, "---", body].join("\n");
}
var larger = (a, b) => typeof a === "number" && typeof b === "number" ? Math.max(a, b) : b ?? a;
var newer = (a, b) => {
  const left = typeof a === "string" ? Date.parse(a) : NaN;
  const right = typeof b === "string" ? Date.parse(b) : NaN;
  return Number.isNaN(left) ? b ?? a : Number.isNaN(right) || left >= right ? a : b;
};
var FEEDBACK_COUNTERS = ["wins", "losses", "verifiedWins", "verifiedLosses"];
var usageOf = (meta) => typeof meta.usage === "object" && meta.usage !== null && !Array.isArray(meta.usage) ? meta.usage : {};
var eventsOf = (usage) => Array.isArray(usage.events) ? usage.events.filter((key) => typeof key === "string") : [];
var count = (value) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
function feedbackCount(up, mine, base, known) {
  if (typeof up !== "number" && typeof mine !== "number") return up ?? mine;
  if (!known) return larger(up, mine);
  return count(up) + Math.max(0, count(mine) - count(base));
}
function mergeCounters(upstream, local, base) {
  const up = parseMarkdownLenient(upstream);
  const mine = parseMarkdownLenient(local);
  const known = base !== void 0;
  const common = known ? parseMarkdownLenient(base).meta : {};
  const meta = { ...up.meta };
  if ("uses" in up.meta || "uses" in mine.meta) meta.uses = larger(up.meta.uses, mine.meta.uses);
  for (const key of ["wins", "losses"]) if (key in up.meta || key in mine.meta) meta[key] = feedbackCount(up.meta[key], mine.meta[key], common[key], known);
  for (const key of ["lastUsed", "updated"]) if (key in up.meta || key in mine.meta) meta[key] = newer(up.meta[key], mine.meta[key]);
  const first = usageOf(up.meta);
  const second = usageOf(mine.meta);
  const origin = usageOf(common);
  if ("usage" in up.meta || "usage" in mine.meta) {
    const usage = { ...first, ...second };
    if ("uses" in first || "uses" in second) usage.uses = larger(first.uses, second.uses);
    for (const key of FEEDBACK_COUNTERS) if (key in first || key in second) usage[key] = feedbackCount(first[key], second[key], origin[key], known);
    for (const key of ["lastUsed", "updated", "lastVerified"]) if (key in first || key in second) usage[key] = newer(first[key], second[key]);
    if ("events" in first || "events" in second) usage.events = [.../* @__PURE__ */ new Set([...eventsOf(first), ...eventsOf(second)])];
    meta.usage = usage;
  }
  return serializeMarkdown(meta, up.body);
}
function feedbackOf(text) {
  const { meta } = parseMarkdownLenient(text);
  const usage = usageOf(meta);
  const pick = (source, keys) => keys.map((key) => source[key] ?? null);
  return JSON.stringify([pick(meta, ["wins", "losses"]), pick(usage, [...FEEDBACK_COUNTERS, "lastVerified"]), eventsOf(usage)]);
}
function isEmptySession(text) {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml === void 0) return false;
  return body.split("\n").every((line) => !line.trim() || /^Transcript: /.test(line) || / session .* ended \(.*\)\.$/.test(line));
}
async function findVault(eduHome, env) {
  const brain = await realpath(join3(eduHome, "brain")).catch(() => join3(eduHome, "brain"));
  const top = await git(brain, ["rev-parse", "--show-toplevel"], env);
  if (top.code !== 0) throw new Error(`the brain (${brain}) is not inside a Git repository`);
  return top.out.trim();
}
function statePath(eduHome) {
  return join3(eduHome, "state", "sync.json");
}
async function readSyncState(eduHome) {
  try {
    return JSON.parse(await readFile2(statePath(eduHome), "utf8"));
  } catch {
    return void 0;
  }
}
async function syncBrain(options) {
  const env = options.env ?? process.env;
  const at = (options.now ?? (() => /* @__PURE__ */ new Date()))().toISOString();
  const reason = options.reason ?? "manual";
  const base = { resolved: [], merged: [], conflictCopies: [], reason, at };
  let vault;
  try {
    vault = options.vault ?? await findVault(options.eduHome, env);
  } catch (error) {
    return { ...base, state: "error", message: redact(error.message, env) };
  }
  const host = options.host ?? `${options.cloud ? "cloud-" : ""}${hostname().split(".")[0]}`;
  try {
    let profile = options.profile;
    if (!profile) {
      try {
        profile = await loadSessionProfile({ env: { ...env, EDU_HOME: options.eduHome } });
      } catch (error) {
        if (error instanceof ProfileError) return { ...base, vault, state: "error", message: error.message };
        throw error;
      }
    }
    return await withHostLock(options.eduHome, "sync", vault, async () => run(vault, host, Boolean(options.cloud), env, base, await brainLock(options.eduHome, vault), options.hooks ?? {}, profile, options.resolvePath), 3e3);
  } catch (error) {
    const message = error.message;
    const brainBusy = /timed out waiting for the brain (usage|log) lock/.test(message);
    const busy = brainBusy || /timed out waiting/.test(message);
    return {
      ...base,
      vault,
      state: busy ? "busy" : "error",
      message: brainBusy ? "the brain is being written; try again" : busy ? "another sync is running" : redact(message, env)
    };
  }
}
async function brainLock(eduHome, vault) {
  const home = await realpath(eduHome).catch(() => void 0);
  const brain = await realpath(join3(eduHome, "brain")).catch(() => void 0);
  const repo = await realpath(vault).catch(() => resolve2(vault));
  if (!home || !brain || !isInside(repo, brain)) return (body) => body();
  return (body) => withUsageLock(home, () => withLogLock(brain, body));
}
function porcelainPaths(text) {
  const parts = text.split("\0").filter((part) => part !== "");
  const paths = [];
  for (let index = 0; index < parts.length; index++) {
    const entry = parts[index];
    const path = entry.slice(3);
    if (path) paths.push(path);
    const kind = entry.slice(0, 2);
    if (kind.includes("R") || kind.includes("C")) {
      const renamed = parts[++index];
      if (renamed) paths.push(renamed);
    }
  }
  return paths;
}
async function foreignSync(profile, vault, env, resolvePath) {
  const url = (await git(vault, ["remote", "get-url", "origin"], env)).out.trim();
  if (url && remoteBelongsToOtherProfile(profile, url)) {
    const other = profile.id === "personal" ? "cheil" : "personal";
    return `refusing to sync: origin belongs to the ${other} profile`;
  }
  const status = await git(vault, ["status", "--porcelain=v1", "-z"], env);
  if (status.code !== 0) return "refusing to sync: cannot read vault status";
  for (const rel of porcelainPaths(status.out)) {
    const absolute = resolve2(vault, rel);
    const resolved = resolvePath ? await resolvePath(absolute) : await realpath(absolute).catch(() => absolute);
    if (pathBelongsToOtherProfile(profile, resolved, { vault })) return `refusing to sync: ${rel} resolves inside the other profile`;
  }
  return void 0;
}
async function run(vault, host, cloud, env, base, critical, hooks, profile, resolvePath) {
  const g = (...args) => git(vault, args, env);
  const done = async (state, message, extra = {}) => ({ ...base, vault, state, message: redact(message, env), head: (await g("rev-parse", "--short", "HEAD")).out.trim() || void 0, ...extra });
  if (await rebasing(vault)) {
    if (!await startedByEdu(vault, env)) return done("busy", "a rebase that Edu did not start is in progress in the vault; finish it or run git rebase --abort");
    await g("rebase", "--abort");
  }
  await clearRebaseMark(vault, env);
  const blocked = await foreignSync(profile, vault, env, resolvePath);
  if (blocked) return done("error", blocked);
  const branch = (await g("symbolic-ref", "--short", "HEAD")).out.trim();
  if (!branch) return done("error", "the vault is not on a branch");
  const commitLocal = async () => {
    const blockedNow = await foreignSync(profile, vault, env, resolvePath);
    if (blockedNow) return blockedNow;
    if (cloud) {
      await excludeEduBases(vault, env);
      const bases = gitLines((await g("-c", "core.quotepath=off", "diff", "--name-only", "--diff-filter=MD", "HEAD", "--", ":(glob)**/0-index/*.base")).out).filter(isEduBase);
      if (bases.length) await g("restore", "--source=HEAD", "--staged", "--worktree", "--", ...bases);
      for (const file of gitLines((await g("-c", "core.quotepath=off", "diff", "--name-only", "--", "*.md")).out)) {
        const before = (await g("show", `HEAD:${file}`)).out;
        const now = await readFile2(join3(vault, file), "utf8").catch(() => void 0);
        if (now !== void 0 && withoutCounters(before) === withoutCounters(now) && feedbackOf(before) === feedbackOf(now)) await g("restore", "--", file);
      }
    }
    await ensureRepoFiles(vault, env);
    await g("add", "-A");
    for (const file of gitLines((await g("-c", "core.quotepath=off", "diff", "--cached", "--name-only", "--diff-filter=A")).out)) {
      if (!/(^|\/)2-episodic\/[^/]+\.md$/.test(file)) continue;
      const text = await readFile2(join3(vault, file), "utf8").catch(() => "");
      if (isEmptySession(text)) await g("reset", "-q", "--", file);
    }
    if ((await g("diff", "--cached", "--quiet")).code !== 0) {
      const commit = await g("commit", "-q", "--no-verify", "-m", `chore: auto-sync from ${host} ${base.at.slice(0, 19).replace("T", " ")}`);
      if (commit.code !== 0) return `commit failed: ${commit.err.trim()}`;
    }
    return void 0;
  };
  const failed = await critical(commitLocal);
  if (failed) return done("error", failed);
  const originalHead = (await g("rev-parse", "--short", "HEAD")).out.trim();
  const saved = `sync-conflict/${host.replace(/[^\w.-]+/g, "-")}-${originalHead}`;
  let backedUp = false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const fetch = await g("fetch", "-q", "origin", branch);
    if (fetch.code !== 0) return done("offline", `cannot reach origin: ${fetch.err.trim().split("\n").pop() ?? ""}`);
    const upstream = `origin/${branch}`;
    const step = await critical(async () => {
      if ((await g("status", "--porcelain")).out.trim()) {
        const again = await commitLocal();
        if (again) return { error: again };
      }
      const diverged = (await g("rev-list", "--count", `${upstream}..HEAD`)).out.trim() !== "0";
      if (diverged && !backedUp) {
        const branchResult = await g("branch", "-f", saved, "HEAD");
        if (branchResult.code !== 0) return { error: `cannot save local commits: ${branchResult.err.trim()}` };
        backedUp = true;
      }
      await markRebase(vault, env, (await g("rev-parse", upstream)).out.trim());
      try {
        if ((await g("rebase", "-q", "--autostash", upstream)).code === 0) return { ok: true };
        let outcome;
        try {
          outcome = await settle(vault, env, host, originalHead, base, hooks);
        } catch (error) {
          await g("rebase", "--abort");
          throw error;
        }
        if (outcome === "error") {
          await g("rebase", "--abort");
          return { error: "rebase failed" };
        }
        return { ok: true };
      } finally {
        if (!await rebasing(vault)) await clearRebaseMark(vault, env);
      }
    });
    if ("error" in step) return done("error", step.error);
    const beforePush = await foreignSync(profile, vault, env, resolvePath);
    if (beforePush) return done("error", beforePush);
    if (base.conflictCopies.length && (await g("push", "-q", "origin", `${saved}:refs/heads/${saved}`)).code !== 0)
      return done("error", `conflict copies are in the vault, but pushing backup ${saved} failed`, { branch: saved });
    if ((await g("rev-list", "--count", `${upstream}..HEAD`)).out.trim() === "0") {
      if (backedUp && !base.conflictCopies.length) await g("branch", "-D", saved);
      return done("ok", "up to date");
    }
    if ((await g("push", "-q", "origin", `HEAD:${branch}`)).code === 0) {
      if (!base.conflictCopies.length && backedUp) await g("branch", "-D", saved);
      return base.conflictCopies.length ? done("conflict", `pushed ${base.conflictCopies.length} visible conflict ${base.conflictCopies.length === 1 ? "copy" : "copies"}; backup ${saved}`, { branch: saved }) : done("ok", "pushed");
    }
    await new Promise((resolve3) => setTimeout(resolve3, attempt * 500));
  }
  return done("error", "push rejected three times");
}
var REBASE_MARKER = "edu-sync-rebase";
async function gitPath(vault, name, env) {
  const path = (await git(vault, ["rev-parse", "--git-path", name], env)).out.trim();
  return path ? resolve2(vault, path) : void 0;
}
async function markRebase(vault, env, onto) {
  const file = await gitPath(vault, REBASE_MARKER, env);
  if (file) await writeFile2(file, `${JSON.stringify({ onto, pid: process.pid, host: hostname(), at: (/* @__PURE__ */ new Date()).toISOString() })}
`);
}
async function clearRebaseMark(vault, env) {
  const file = await gitPath(vault, REBASE_MARKER, env);
  if (file) await rm(file, { force: true });
}
async function startedByEdu(vault, env) {
  const marker = await gitPath(vault, REBASE_MARKER, env);
  if (!marker) return false;
  let recorded;
  try {
    recorded = JSON.parse(await readFile2(marker, "utf8")).onto;
  } catch {
    return false;
  }
  if (typeof recorded !== "string" || !recorded) return false;
  for (const name of ["rebase-merge/onto", "rebase-apply/onto"]) {
    const file = await gitPath(vault, name, env);
    const onto = file ? (await readFile2(file, "utf8").catch(() => "")).trim() : "";
    if (onto) return onto === recorded;
  }
  return false;
}
async function excludeEduBases(vault, env) {
  const exclude = await gitPath(vault, "info/exclude", env);
  if (!exclude) return;
  const rules = await readFile2(exclude, "utf8").catch(() => "");
  const kept = rules.split("\n").filter((line) => line.trim() !== "*.base");
  const wanted = [...EDU_BASE_NAMES].map((name) => `**/0-index/${name}`);
  const missing = wanted.filter((rule) => !kept.includes(rule));
  if (!missing.length && kept.length === rules.split("\n").length) return;
  const text = kept.join("\n");
  await mkdir(resolve2(exclude, ".."), { recursive: true });
  await writeFile2(exclude, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${missing.map((rule) => `${rule}
`).join("")}`);
}
async function rebasing(vault) {
  for (const name of ["rebase-merge", "rebase-apply"]) {
    const path = (await git(vault, ["rev-parse", "--git-path", name])).out.trim();
    if (path && await access(resolve2(vault, path)).then(() => true, () => false)) return true;
  }
  return false;
}
function newEntries(current, ...known) {
  const seen = new Set(known.flatMap((text) => text.replace(/\r\n/g, "\n").split("\n").filter((line) => LOG_ENTRY.test(line))));
  const out = [];
  let keep = false;
  for (const line of current.replace(/\r\n/g, "\n").split("\n")) {
    if (/^(<{7}|={7}|>{7}|\|{7})( |$)/.test(line)) {
      keep = false;
      continue;
    }
    if (LOG_ENTRY.test(line)) keep = !seen.has(line);
    if (keep) out.push(line);
  }
  return out.join("\n").trim();
}
async function settle(vault, env, host, sha, base, hooks) {
  const g = (...args) => git(vault, args, env);
  for (let step = 0; step < 500 && await rebasing(vault); step++) {
    const conflicted = gitLines((await g("-c", "core.quotepath=off", "diff", "--name-only", "--diff-filter=U")).out);
    if (!conflicted.length) return "error";
    for (const file of conflicted) {
      if (isAppendOnly(file)) {
        const target = join3(vault, file);
        await hooks.beforeAppendOnlyWrite?.(file);
        await assertSafeTarget(vault, target);
        const upstream2 = await g("show", `:2:${file}`);
        const local2 = await g("show", `:3:${file}`);
        const up = upstream2.code === 0 ? upstream2.out : "";
        const mine = local2.code === 0 ? local2.out : "";
        let text = mergeAppendOnly(up, mine);
        const extra = newEntries(await readFile2(target, "utf8").catch(() => ""), up, mine);
        if (extra) text = mergeAppendOnly(text, extra);
        await writeFile2(target, text);
        await g("add", "--", file);
        if (!base.merged.includes(file)) base.merged.push(file);
        continue;
      }
      const upstream = await g("show", `:2:${file}`);
      const local = await g("show", `:3:${file}`);
      const counterOnly = upstream.code === 0 && local.code === 0 && withoutCounters(upstream.out) === withoutCounters(local.out);
      if (!isGenerated(file) && counterOnly) {
        const target = join3(vault, file);
        await assertSafeTarget(vault, target);
        const common = await g("show", `:1:${file}`);
        await writeFile2(target, mergeCounters(upstream.out, local.out, common.code === 0 ? common.out : void 0));
        await g("add", "--", file);
        if (!base.merged.includes(file)) base.merged.push(file);
        continue;
      }
      if (!isGenerated(file) && local.code === 0) {
        const ext = extname2(file);
        const stem = ext ? file.slice(0, -ext.length) : file;
        const parsed = file.endsWith(".md") ? parseMarkdownLenient(local.out) : void 0;
        const original = parsed ? parseMarkdownLenient(upstream.code === 0 ? upstream.out : local.out).meta.id : void 0;
        const idText = (value) => typeof value === "string" || typeof value === "number" ? String(value) : "";
        const originalId = idText(original) || idText(parsed?.meta.id) || stem;
        const copy = await keepBothCopy(
          vault,
          file,
          `${host.replace(/[^\w.-]+/g, "-")}-${sha}`,
          (path, suffix) => `${ext ? path.slice(0, -ext.length) : path}.conflict-${suffix}${ext}`,
          (suffix) => Buffer.from(parsed ? serializeMarkdown({ ...parsed.meta, id: `${originalId}-conflict-${suffix}`, conflict_of: originalId }, parsed.body) : local.out)
        );
        await g("add", "--", copy);
        base.conflictCopies.push({ path: file, local: copy });
      }
      if ((await g("checkout", "--ours", "--", file)).code !== 0) await g("rm", "-q", "--", file);
      else await g("add", "--", file);
      if (isGenerated(file) && !base.resolved.includes(file)) base.resolved.push(file);
    }
    const next = await g("-c", "core.editor=true", "rebase", "--continue");
    if (next.code !== 0 && !await rebasing(vault)) return "error";
    if (next.code !== 0 && /nothing to commit|no changes/i.test(next.out + next.err)) await g("rebase", "--skip");
  }
  return await rebasing(vault) ? "error" : "done";
}
async function writeSyncState(eduHome, result) {
  const previous = await readSyncState(eduHome);
  await mkdir(join3(eduHome, "state"), { recursive: true });
  await writeFile2(statePath(eduHome), `${JSON.stringify(result, null, 2)}
`);
  return previous;
}

export {
  assertSafeTarget,
  localCopyName,
  keepBothCopy,
  isAppendOnly,
  isEduBase,
  isGenerated,
  mergeAppendOnly,
  REPO_IGNORES,
  ensureRepoFiles,
  conflictBranches,
  trackedConflictCopies,
  remoteUrl,
  withoutCounters,
  mergeCounters,
  feedbackOf,
  isEmptySession,
  findVault,
  statePath,
  readSyncState,
  syncBrain,
  REBASE_MARKER,
  writeSyncState
};
//# sourceMappingURL=chunk-KUNNHCNI.js.map