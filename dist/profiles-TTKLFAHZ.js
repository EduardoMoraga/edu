import {
  CHEIL_REMOTE,
  PERSONAL_REMOTE,
  ProfileError,
  loadSessionProfile,
  parseProfile
} from "./chunk-D4XEW6AN.js";
import {
  stopsAtCeiling
} from "./chunk-TN77SU3F.js";
import {
  INDEX_DIR,
  TIER_DIRS
} from "./chunk-IF4OMWY6.js";

// src/doctor/profiles.ts
import { realpathSync } from "fs";
import { readdir, readFile } from "fs/promises";
import path from "path";
var PROBE_HOME = "D:\\edu-probe";
var PROBE_BRAIN = "D:\\edu-probe\\brain";
var CONTENT_TIERS = [TIER_DIRS.canonical, TIER_DIRS.episodic, TIER_DIRS.transitive];
var BRAIN_DIRS = [INDEX_DIR, ...CONTENT_TIERS];
function isolationExitCode(report) {
  return report.findings.length > 0 ? 1 : 0;
}
function defaultRealpath(file) {
  try {
    return realpathSync(file);
  } catch {
    return void 0;
  }
}
async function defaultReadDir(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.map((entry) => ({
    name: entry.name,
    kind: entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "dir" : entry.isFile() ? "file" : "link"
  }));
}
function codeOf(error) {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : void 0;
}
function samePath(left, right, platform) {
  return platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function crossesCheil(file, field, realpath) {
  const home = field === "home" ? file : PROBE_HOME;
  const brain = field === "brain" ? file : PROBE_BRAIN;
  try {
    parseProfile(
      { id: "personal", home, brain, remote: PERSONAL_REMOTE },
      { platform: "win32", realpath: (candidate) => candidate === file ? realpath(candidate) : void 0 }
    );
    return false;
  } catch (error) {
    return error instanceof ProfileError && error.code === "cheil-root" && error.message.includes(field);
  }
}
function remoteOwner(remote) {
  for (const id of ["personal", "cheil"]) {
    try {
      parseProfile(
        { id, home: PROBE_HOME, brain: PROBE_BRAIN, remote },
        { platform: "win32", realpath: () => void 0 }
      );
      return id;
    } catch (error) {
      if (error instanceof ProfileError && error.code === "remote-mismatch") continue;
      return void 0;
    }
  }
  return void 0;
}
function redactRemote(raw) {
  return raw.replace(/\/\/(?:[^@/\s]+)@/g, "//");
}
function canonicalRemote(raw) {
  if (!raw?.trim()) return void 0;
  const redacted = redactRemote(raw.trim());
  const owner = remoteOwner(redacted);
  if (owner === "personal") return PERSONAL_REMOTE;
  if (owner === "cheil") return CHEIL_REMOTE;
  return redacted;
}
function showPath(value, paths) {
  if (!value) return void 0;
  return paths.isAbsolute(value) ? paths.resolve(value) : value;
}
function pickDeclared(raw, paths) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const record = raw;
  const text = (value) => typeof value === "string" && value.trim() ? value.trim() : void 0;
  const id = record.id === "personal" || record.id === "cheil" ? record.id : void 0;
  return { id, home: showPath(text(record.home), paths), brain: showPath(text(record.brain), paths), remote: text(record.remote) };
}
function linkedPath(file, realpath) {
  try {
    const found = realpath(file);
    return found || void 0;
  } catch {
    return void 0;
  }
}
function shownCheil(spelled, realpath, paths) {
  const display = paths.isAbsolute(spelled) ? paths.resolve(spelled) : spelled;
  const linked = linkedPath(spelled, realpath) ?? linkedPath(display, realpath);
  if (!linked) return display;
  const target = paths.isAbsolute(linked) ? paths.resolve(linked) : linked;
  const same = paths === path.win32 ? display.toLowerCase() === target.toLowerCase() : display === target;
  if (!same && crossesCheil(target, "brain", () => void 0)) return `${display} -> ${target}`;
  return display;
}
function originUrl(config) {
  let origin = false;
  for (const line of config.split(/\r?\n/)) {
    const section = /^\s*\[([^\]]+)]\s*$/.exec(line);
    if (section) {
      origin = /^remote\s+"origin"\s*$/.test(section[1] ?? "");
      continue;
    }
    if (!origin) continue;
    const url = /^\s*url\s*=\s*(\S.*?)\s*$/.exec(line);
    if (url?.[1]) return url[1];
  }
  return void 0;
}
async function readMaybe(readText, file) {
  try {
    return await readText(file);
  } catch {
    return void 0;
  }
}
async function originAt(dir, readText, paths) {
  const config = await readMaybe(readText, paths.join(dir, ".git", "config"));
  if (config !== void 0) return originUrl(config);
  const pointer = await readMaybe(readText, paths.join(dir, ".git"));
  if (!pointer?.startsWith("gitdir:")) return void 0;
  const gitdir = pointer.slice("gitdir:".length).trim();
  const abs = paths.isAbsolute(gitdir) ? gitdir : paths.resolve(dir, gitdir);
  const alt = await readMaybe(readText, paths.join(abs, "config"));
  return alt === void 0 ? void 0 : originUrl(alt);
}
async function originFrom(start, readText, paths, env) {
  let current = paths.resolve(start);
  for (let depth = 0; depth < 8; depth++) {
    const found = await originAt(current, readText, paths);
    if (found) return found;
    const parent = paths.dirname(current);
    if (parent === current || stopsAtCeiling(parent, env)) break;
    current = parent;
  }
  return void 0;
}
async function listDir(dir, readDir) {
  try {
    return await readDir(dir);
  } catch {
    return void 0;
  }
}
async function hasTiers(dir, readDir) {
  const entries = await listDir(dir, readDir);
  return entries?.some((entry) => entry.kind === "dir" && BRAIN_DIRS.includes(entry.name)) ?? false;
}
async function countNotes(root, readDir, paths) {
  const count = async (dir) => {
    const entries = await listDir(dir, readDir);
    if (!entries) return 0;
    let total2 = 0;
    for (const entry of entries) {
      if (entry.kind === "file" && entry.name.endsWith(".md") && !entry.name.endsWith(".base.md")) total2 += 1;
      else if (entry.kind === "dir") total2 += await count(paths.join(dir, entry.name));
    }
    return total2;
  };
  let total = 0;
  for (const tier of CONTENT_TIERS) total += await count(paths.join(root, tier));
  return total;
}
async function declaredFields(home, readText, paths) {
  let text;
  try {
    text = await readText(paths.join(home, "profile.json"));
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { id: "personal", home, brain: paths.join(home, "brain"), remote: PERSONAL_REMOTE };
    return {};
  }
  try {
    return pickDeclared(JSON.parse(text.replace(/^\uFEFF/, "")), paths);
  } catch {
    return {};
  }
}
async function loadHome(home, platform, paths, realpath, readText) {
  try {
    const profile = await loadSessionProfile({ platform, env: { EDU_HOME: home }, readFile: readText, realpath, homedir: () => home });
    return { profile };
  } catch (error) {
    if (!(error instanceof ProfileError)) throw error;
    const declared = await declaredFields(home, readText, paths);
    return {
      rejection: {
        id: declared.id,
        home: declared.home ?? home,
        directory: home,
        brain: declared.brain,
        remote: canonicalRemote(declared.remote),
        code: error.code,
        message: error.message
      }
    };
  }
}
function rejectionFinding(rejection, realpath, paths) {
  if (rejection.code === "cheil-root" && rejection.id === "personal") {
    const field = crossesCheil(rejection.home, "home", realpath) ? "home" : "brain";
    const spelled = field === "home" ? rejection.home : rejection.brain ?? rejection.home;
    return { code: "cheil-root", id: "personal", home: rejection.directory, brain: rejection.brain, field, path: shownCheil(spelled, realpath, paths) };
  }
  if (rejection.code === "remote-mismatch" && rejection.id) {
    return {
      code: "remote-mismatch",
      id: rejection.id,
      home: rejection.directory,
      brain: rejection.brain,
      remote: rejection.remote,
      expected: rejection.id === "personal" ? PERSONAL_REMOTE : CHEIL_REMOTE
    };
  }
  return void 0;
}
function findingKey(finding, platform) {
  const fold = (value) => (platform === "win32" ? value?.toLowerCase() : value) ?? "";
  if (finding.code === "remote-mismatch") return `remote\0${finding.id}\0${fold(finding.brain)}\0${finding.remote ?? ""}`;
  return `cheil\0${finding.id}\0${finding.field ?? ""}\0${fold(finding.path)}`;
}
function pushFinding(findings, seen, finding, platform) {
  const key = findingKey(finding, platform);
  if (seen.has(key)) return;
  seen.add(key);
  findings.push(finding);
}
function copyFinding(copy, realpath, paths) {
  const remoteId = copy.remote ? remoteOwner(copy.remote) : void 0;
  const pathCheil = crossesCheil(copy.root, "brain", realpath);
  const home = copy.home ?? "";
  if ((copy.owner === "personal" || !copy.owner && remoteId === "personal") && pathCheil) {
    return { code: "cheil-root", id: "personal", home, brain: copy.root, field: "brain", path: shownCheil(copy.root, realpath, paths) };
  }
  if (copy.owner === "personal" && remoteId === "cheil") {
    return { code: "remote-mismatch", id: "personal", home, brain: copy.root, remote: CHEIL_REMOTE, expected: PERSONAL_REMOTE };
  }
  if (copy.owner === "cheil" && remoteId === "personal") {
    return { code: "remote-mismatch", id: "cheil", home, brain: copy.root, remote: PERSONAL_REMOTE, expected: CHEIL_REMOTE };
  }
  return void 0;
}
async function inspectCopies(request) {
  const platform = request.platform ?? process.platform;
  const paths = platform === "win32" ? path.win32 : path.posix;
  const env = request.env ?? {};
  const realpath = request.realpath ?? defaultRealpath;
  const readText = request.readFile ?? ((file) => readFile(file, "utf8"));
  const readDir = request.readDir ?? defaultReadDir;
  const homes = [];
  for (const home of request.homes) {
    const resolved = paths.resolve(home);
    if (!homes.some((item) => samePath(item, resolved, platform))) homes.push(resolved);
  }
  const loaded = await Promise.all(homes.map((home) => loadHome(home, platform, paths, realpath, readText)));
  const profiles = [];
  const rejected = [];
  const findings = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of loaded) {
    if ("profile" in item) profiles.push(item.profile);
    else {
      rejected.push(item.rejection);
      const finding = rejectionFinding(item.rejection, realpath, paths);
      if (finding) pushFinding(findings, seen, finding, platform);
    }
  }
  const ownerId = (directory) => {
    if (!directory) return void 0;
    const profile = profiles.find((item) => samePath(item.home, directory, platform));
    if (profile) return profile.id;
    return rejected.find((item) => samePath(item.directory, directory, platform))?.id;
  };
  const identity = (file) => {
    const resolved = paths.resolve(file);
    const linked = linkedPath(resolved, realpath) ?? linkedPath(file, realpath);
    const value = linked ? paths.resolve(linked) : resolved;
    return platform === "win32" ? value.toLowerCase() : value;
  };
  const candidates = [];
  for (const item of loaded) {
    const directory = "profile" in item ? item.profile.home : item.rejection.directory;
    const brain = "profile" in item ? item.profile.brain : item.rejection.brain;
    const declaredRemote = "profile" in item ? item.profile.remote : item.rejection.remote;
    if (brain) candidates.push({ kind: "home", root: brain, directory, declaredRemote });
    const stray = paths.join(directory, "brain");
    if (brain && identity(stray) !== identity(brain) && await hasTiers(stray, readDir)) {
      candidates.push({ kind: "home", root: stray, directory });
    }
  }
  for (const vault of request.vaults ?? []) {
    const resolved = paths.resolve(vault);
    const nested = paths.join(resolved, "brain");
    const root = await hasTiers(resolved, readDir) ? resolved : await hasTiers(nested, readDir) ? nested : await originAt(resolved, readText, paths) ? resolved : void 0;
    if (root) candidates.push({ kind: "vault", root });
  }
  for (const project of request.projects ?? []) {
    if (!project.brain.trim()) continue;
    candidates.push({
      kind: "project",
      root: paths.resolve(project.brain),
      directory: project.home ? paths.resolve(project.home) : void 0,
      name: project.name
    });
  }
  const built = [];
  for (const candidate of candidates) {
    const git = canonicalRemote(await originFrom(candidate.root, readText, paths, env));
    const remote = git ?? candidate.declaredRemote;
    const key = identity(candidate.root);
    const existing = built.find((copy) => identity(copy.root) === key);
    if (existing) {
      if (!existing.remote && remote) existing.remote = remote;
      if (!existing.name && candidate.name) existing.name = candidate.name;
      continue;
    }
    const owner = ownerId(candidate.directory);
    const pathCheil = crossesCheil(candidate.root, "brain", realpath);
    const remoteId = remote ? remoteOwner(remote) : void 0;
    built.push({
      kind: candidate.kind,
      root: paths.resolve(candidate.root),
      home: candidate.directory,
      name: candidate.name,
      remote,
      notes: await countNotes(candidate.root, readDir, paths),
      owner,
      profile: owner ?? remoteId ?? (pathCheil ? "cheil" : void 0)
    });
  }
  for (const copy of built) {
    const finding = copyFinding(copy, realpath, paths);
    if (finding) pushFinding(findings, seen, finding, platform);
  }
  const copies = built.map((copy) => publish(copy));
  return { profiles, rejected, copies, findings };
}
function publish(copy) {
  return {
    kind: copy.kind,
    root: copy.root,
    notes: copy.notes,
    ...copy.profile ? { profile: copy.profile } : {},
    ...copy.home ? { home: copy.home } : {},
    ...copy.name ? { name: copy.name } : {},
    ...copy.remote ? { remote: copy.remote } : {}
  };
}
var KIND_WIDTH = 8;
var PROFILE_WIDTH = 8;
var NOTES_WIDTH = 5;
function kindLabel(kind, lang) {
  if (lang === "es") return kind === "home" ? "hogar" : kind === "project" ? "proyecto" : "vault";
  return kind;
}
function fieldLabel(field, lang) {
  if (lang === "es") return field === "home" ? "hogar" : field === "brain" ? "cerebro" : "remoto";
  return field;
}
function isolationText(finding, lang) {
  if (finding.code === "cheil-root") {
    const field = fieldLabel(finding.field ?? "brain", lang);
    return lang === "es" ? `perfil ${finding.id}: el ${field} apunta a C:\\Cheil (${finding.path ?? ""})` : `${finding.id} profile: ${field} points at C:\\Cheil (${finding.path ?? ""})`;
  }
  return lang === "es" ? `perfil ${finding.id}: el remoto es ${finding.remote ?? "-"}; ${finding.id} usa ${finding.expected ?? ""}` : `${finding.id} profile: remote is ${finding.remote ?? "-"}; ${finding.id} uses ${finding.expected ?? ""}`;
}
function formatProfileLines(report, lang) {
  const lines = [{ level: "ok", text: lang === "es" ? "Perfiles" : "Profiles", plain: true }];
  const blocks = [
    ...report.profiles.map((profile2) => ({ id: profile2.id, home: profile2.home, brain: profile2.brain, remote: profile2.remote })),
    ...report.rejected.map((rejection) => ({ id: rejection.id, home: rejection.home, brain: rejection.brain, remote: rejection.remote }))
  ];
  for (const block of blocks) {
    lines.push({ level: "ok", text: `  ${block.id ?? "profile"}`, plain: true });
    lines.push({ level: "ok", text: `    ${fieldLabel("home", lang).padEnd(7)} ${block.home}`, plain: true });
    lines.push({ level: "ok", text: `    ${fieldLabel("brain", lang).padEnd(7)} ${block.brain ?? "-"}`, plain: true });
    lines.push({ level: "ok", text: `    ${fieldLabel("remote", lang).padEnd(7)} ${block.remote ?? "-"}`, plain: true });
  }
  lines.push({ level: "ok", text: "", plain: true });
  lines.push({ level: "ok", text: lang === "es" ? "Copias" : "Copies", plain: true });
  const kind = lang === "es" ? "tipo" : "kind";
  const profile = lang === "es" ? "perfil" : "profile";
  const notes = lang === "es" ? "notas" : "notes";
  const remote = lang === "es" ? "remoto" : "remote";
  lines.push({
    level: "ok",
    text: `  ${kind.padEnd(KIND_WIDTH)} ${profile.padEnd(PROFILE_WIDTH)} ${notes.padStart(NOTES_WIDTH)}  ${remote}`,
    plain: true
  });
  for (const copy of report.copies) {
    lines.push({
      level: "ok",
      text: `  ${kindLabel(copy.kind, lang).padEnd(KIND_WIDTH)} ${(copy.profile ?? "-").padEnd(PROFILE_WIDTH)} ${String(copy.notes).padStart(NOTES_WIDTH)}  ${copy.remote ?? "-"}`,
      plain: true
    });
    lines.push({ level: "ok", text: `    ${copy.root}${copy.name ? `  (${copy.name})` : ""}`, plain: true });
  }
  for (const finding of report.findings) lines.push({ level: "fail", text: isolationText(finding, lang) });
  for (const rejection of report.rejected) {
    if (rejection.code === "cheil-root" || rejection.code === "remote-mismatch") continue;
    lines.push({ level: "warn", text: rejection.message });
  }
  return lines;
}
export {
  formatProfileLines,
  inspectCopies,
  isolationExitCode
};
//# sourceMappingURL=profiles-TTKLFAHZ.js.map