import {
  atomicWrite
} from "./chunk-YINGR2DA.js";

// src/core/agent.ts
var AGENT_IDS = ["cli", "claude", "codex", "pi", "opencode", "agy", "cursor", "grok-bot"];
function parseAgentId(value) {
  const id = value?.trim();
  if (!id) return "cli";
  if (AGENT_IDS.includes(id)) return id;
  throw new Error(`EDU_AGENT must be one of ${AGENT_IDS.join(", ")}, got "${id}"`);
}
function hostAgentFromEnv(env) {
  if (env.CLAUDECODE) return "claude";
  if (Object.keys(env).some((key) => key.startsWith("CODEX_"))) return "codex";
  if (Object.keys(env).some((key) => key.startsWith("PI_"))) return "pi";
  if (env.OPENCODE) return "opencode";
  if (env.ANTIGRAVITY || env.ANTIGRAVITY_AGENT || env.GEMINI_CLI) return "agy";
  if (env.CURSOR_AGENT) return "cursor";
  return void 0;
}
function agentFromEnv(env) {
  return env.EDU_AGENT?.trim() ? parseAgentId(env.EDU_AGENT) : hostAgentFromEnv(env) ?? "cli";
}

// src/presence/presence.ts
import { readFile as readFile2, readdir } from "fs/promises";
import { hostname } from "os";
import { join } from "path";
import { z as z2 } from "zod";

// src/profile/profile.ts
import { realpathSync } from "fs";
import { readFile } from "fs/promises";
import { homedir as osHomedir } from "os";
import path from "path";
import { z } from "zod";
var PERSONAL_REMOTE = "EduardoMoraga/edu-vault";
var CHEIL_REMOTE = "EduardoMCheil/cheil-vault";
var CHEIL_ROOT = "c:\\cheil";
var CHEIL_VAULT_DIR = "C:\\Cheil";
var ProfileError = class extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "ProfileError";
    this.code = code;
  }
};
var ProfileFileSchema = z.object({
  id: z.enum(["personal", "cheil"], { error: "must be personal or cheil" }),
  home: z.string({ error: "must be text" }).trim().min(1, { error: "is required" }),
  brain: z.string({ error: "must be text" }).trim().min(1, { error: "is required" }),
  remote: z.string({ error: "must be text" }).trim().min(1, { error: "is required" })
}).strict();
var pathsFor = (platform) => platform === "win32" ? path.win32 : path.posix;
var present = (value) => {
  const text = value?.trim();
  return text ? text : void 0;
};
function defaultRealpath(file) {
  try {
    return realpathSync(file);
  } catch {
    return void 0;
  }
}
function invalidMessage(error) {
  return error.issues.slice(0, 3).map((issue) => {
    if (issue.code === "unrecognized_keys") return `${issue.keys.join(", ")} is not a profile field`;
    const field = issue.path.length ? issue.path.join(".") : "profile";
    return `${field} ${issue.message}`;
  }).join("; ");
}
function underCheil(file) {
  const windowsAbsolute = /^[a-zA-Z]:[\\/]/.test(file) || /^[\\/]{2}[^\\/]/.test(file);
  if (!windowsAbsolute) return false;
  const folded = path.win32.resolve(file).replace(/\//g, "\\").toLowerCase();
  const rel = path.win32.relative(CHEIL_ROOT, folded);
  const parent = `..${path.win32.sep}`;
  return rel === "" || !path.win32.isAbsolute(rel) && rel !== ".." && !rel.startsWith(parent);
}
function linkedPath(file, realpath) {
  try {
    const found = realpath(file);
    return found || void 0;
  } catch {
    return void 0;
  }
}
function assertOutsideCheil(field, file, realpath) {
  const linked = linkedPath(file, realpath);
  if (underCheil(file) || linked !== void 0 && underCheil(linked)) {
    throw new ProfileError("cheil-root", `personal profile ${field} must stay outside C:\\Cheil`);
  }
}
function canonicalRemote(raw) {
  const text = raw.trim();
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/]*)/i.exec(text)?.[1];
  if (authority?.includes("@")) {
    const user = authority.slice(0, authority.lastIndexOf("@"));
    if (!(text.startsWith("ssh://") && user === "git")) return void 0;
  }
  const stripped = text.endsWith(".git") ? text.slice(0, -4) : text;
  const ownerRepo = /^git@github\.com:(.+)$/.exec(stripped)?.[1] ?? /^ssh:\/\/git@github\.com\/(.+)$/.exec(stripped)?.[1] ?? /^https:\/\/github\.com\/(.+)$/.exec(stripped)?.[1] ?? (/^[^:\s]+\/[^/\s]+$/.test(stripped) ? stripped : void 0);
  if (!ownerRepo) return void 0;
  const parts = ownerRepo.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return void 0;
  return `${parts[0]}/${parts[1]}`;
}
function requiredRemote(id) {
  return id === "personal" ? PERSONAL_REMOTE : CHEIL_REMOTE;
}
var OTHER_REMOTE = {
  personal: CHEIL_REMOTE,
  cheil: PERSONAL_REMOTE
};
function withoutUserInfo(raw) {
  return raw.trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1");
}
function remoteBelongsToOtherProfile(profile, remote) {
  const canonical = canonicalRemote(withoutUserInfo(remote));
  return canonical !== void 0 && canonical.toLowerCase() === OTHER_REMOTE[profile.id].toLowerCase();
}
function windowsPath(file) {
  return /^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("\\\\");
}
function containsPath(parent, child) {
  if (windowsPath(parent) !== windowsPath(child)) return false;
  const paths = windowsPath(child) ? path.win32 : path.posix;
  const fold = (value) => {
    const resolved = paths.resolve(value);
    return windowsPath(child) ? resolved.replace(/\//g, "\\").toLowerCase() : resolved;
  };
  const rel = paths.relative(fold(parent), fold(child));
  return rel === "" || !paths.isAbsolute(rel) && rel !== ".." && !rel.startsWith("..\\") && !rel.startsWith("../");
}
function windowsPathOutsideCheil(profile, resolved, vault) {
  if (underCheil(resolved) || containsPath(profile.home, resolved) || containsPath(profile.brain, resolved)) return false;
  if (vault !== void 0 && containsPath(vault, resolved)) return false;
  return windowsPath(resolved);
}
function pathBelongsToOtherProfile(profile, resolved, anchors = {}) {
  return profile.id === "personal" ? underCheil(resolved) : windowsPathOutsideCheil(profile, resolved, anchors.vault);
}
function absolutePath(field, value, paths) {
  if (!paths.isAbsolute(value)) throw new ProfileError("invalid", `${field} must be an absolute path`);
  return paths.resolve(value);
}
function parseProfile(input, options = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ProfileError("invalid", "profile must be an object");
  const parsed = ProfileFileSchema.safeParse(input);
  if (!parsed.success) throw new ProfileError("invalid", invalidMessage(parsed.error));
  const paths = pathsFor(options.platform ?? process.platform);
  const realpath = options.realpath ?? defaultRealpath;
  const home = absolutePath("home", parsed.data.home, paths);
  const brain = absolutePath("brain", parsed.data.brain, paths);
  const remote = canonicalRemote(parsed.data.remote);
  const required = requiredRemote(parsed.data.id);
  if (remote !== required) throw new ProfileError("remote-mismatch", `${parsed.data.id} profile remote must be ${required}`);
  if (parsed.data.id === "personal") {
    assertOutsideCheil("home", home, realpath);
    assertOutsideCheil("brain", brain, realpath);
    return { id: "personal", home, brain, remote: PERSONAL_REMOTE };
  }
  return { id: "cheil", home, brain, remote: CHEIL_REMOTE };
}
function parseProfileId(value) {
  const id = value.trim();
  if (id === "personal" || id === "cheil") return id;
  throw new ProfileError("invalid", "profile must be personal or cheil");
}
function joinBinding(id, home, options = {}) {
  const platform = options.platform ?? process.platform;
  const resolved = absolutePath("home", home, pathsFor(platform));
  if (id === "personal") {
    assertOutsideCheil("home", resolved, options.realpath ?? defaultRealpath);
    return { id, home: resolved, remote: PERSONAL_REMOTE };
  }
  return { id, home: resolved, remote: CHEIL_REMOTE };
}
function sameProfileHome(left, right, platform = process.platform) {
  const paths = pathsFor(platform);
  return sameHome(paths.resolve(left), paths.resolve(right), platform);
}
function assertProfileRemote(binding, url) {
  const github = canonicalRemote(withoutUserInfo(url));
  if (github === void 0 && !/github\.com/i.test(url)) return;
  if (github !== binding.remote) throw new ProfileError("remote-mismatch", `${binding.id} profile remote must be ${binding.remote}`);
}
function defaultVaultDir(binding, platform) {
  return binding.id === "cheil" && platform === "win32" ? CHEIL_VAULT_DIR : void 0;
}
function insideCheil(file, realpath) {
  const linked = linkedPath(file, realpath);
  return underCheil(file) || linked !== void 0 && underCheil(linked);
}
function assertProfileVault(binding, repo, brain, options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== "win32") return;
  const realpath = options.realpath ?? defaultRealpath;
  if (binding.id === "personal") {
    assertOutsideCheil("vault", repo, realpath);
    assertOutsideCheil("brain", brain, realpath);
    return;
  }
  if (!insideCheil(repo, realpath) || !insideCheil(brain, realpath)) {
    throw new ProfileError("vault-root", `cheil vault must stay inside ${CHEIL_VAULT_DIR}`);
  }
}
function profileJson(profile, options = {}) {
  const parsed = parseProfile(
    { id: profile.id, home: profile.home, brain: profile.brain, remote: profile.remote },
    options
  );
  return `${JSON.stringify({ id: parsed.id, home: parsed.home, brain: parsed.brain, remote: parsed.remote }, null, 2)}
`;
}
function sessionHome(env, paths, homedir) {
  const eduHome = present(env.EDU_HOME);
  if (eduHome) return paths.resolve(eduHome);
  const user = present(env.HOME) || present(env.USERPROFILE) || homedir();
  return paths.resolve(paths.join(user, ".edu"));
}
function sameHome(left, right, platform) {
  return platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
function implicitPersonal(home, paths, realpath) {
  const brain = paths.resolve(paths.join(home, "brain"));
  assertOutsideCheil("home", home, realpath);
  assertOutsideCheil("brain", brain, realpath);
  return { id: "personal", home, brain, remote: PERSONAL_REMOTE };
}
function errorCode(error) {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : void 0;
}
function resolveSessionHome(source) {
  const platform = source.platform ?? process.platform;
  return sessionHome(source.env, pathsFor(platform), source.homedir ?? osHomedir);
}
async function readHomeProfile(source) {
  const platform = source.platform ?? process.platform;
  const paths = pathsFor(platform);
  const realpath = source.realpath ?? defaultRealpath;
  const home = resolveSessionHome(source);
  const file = paths.join(home, "profile.json");
  const read = source.readFile ?? ((target) => readFile(target, "utf8"));
  let text;
  try {
    text = await read(file);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return void 0;
    const detail = error instanceof Error ? error.message : String(error);
    throw new ProfileError("unreadable", `unable to read ${file}: ${detail}`);
  }
  let raw;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new ProfileError("invalid", `profile.json is not valid JSON: ${file}`);
  }
  const profile = parseProfile(raw, { platform, realpath });
  if (!sameHome(profile.home, home, platform)) {
    throw new ProfileError("home-mismatch", `profile.json home ${profile.home} does not match the session home ${home}`);
  }
  return profile;
}
async function loadSessionProfile(source) {
  const existing = await readHomeProfile(source);
  if (existing) return existing;
  const platform = source.platform ?? process.platform;
  return implicitPersonal(resolveSessionHome(source), pathsFor(platform), source.realpath ?? defaultRealpath);
}

// src/presence/presence.ts
var LIVE_MS = 12e4;
var HEARTBEAT_MS = 6e4;
var Time = z2.iso.datetime();
var PresenceSchema = z2.object({
  agent: z2.enum(AGENT_IDS),
  profile: z2.enum(["personal", "cheil"]),
  host: z2.string().min(1),
  pid: z2.number().int().positive(),
  startedAt: Time,
  seenAt: Time
});
var presenceDir = (home) => join(home, "state", "presence");
async function readRecord(file) {
  try {
    return PresenceSchema.parse(JSON.parse(await readFile2(file, "utf8")));
  } catch {
    return void 0;
  }
}
async function touchPresence(env, agent, now = /* @__PURE__ */ new Date()) {
  const profile = await loadSessionProfile({ env });
  const file = join(presenceDir(profile.home), `${agent}.json`);
  const host = hostname();
  const previous = await readRecord(file);
  const seenAt = now.toISOString();
  const startedAt = previous?.host === host && previous.pid === process.pid ? previous.startedAt : seenAt;
  const record = { agent, profile: profile.id, host, pid: process.pid, startedAt, seenAt };
  await atomicWrite(file, `${JSON.stringify(record, null, 2)}
`);
  return record;
}
async function listPresence(env, now = /* @__PURE__ */ new Date()) {
  const dir = presenceDir((await loadSessionProfile({ env })).home);
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".json"));
  const records = (await Promise.all(names.map((name) => readRecord(join(dir, name))))).filter((record) => record !== void 0);
  return records.sort((a, b) => AGENT_IDS.indexOf(a.agent) - AGENT_IDS.indexOf(b.agent)).map((record) => ({ ...record, live: now.getTime() - Date.parse(record.seenAt) <= LIVE_MS }));
}
async function startHeartbeat(env, agent, intervalMs = HEARTBEAT_MS) {
  let stopped = false;
  let inFlight = Promise.resolve();
  const beat = () => {
    inFlight = stopped ? inFlight : touchPresence(env, agent).then(() => void 0, () => void 0);
    return inFlight;
  };
  await beat();
  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}

export {
  hostAgentFromEnv,
  agentFromEnv,
  PERSONAL_REMOTE,
  CHEIL_REMOTE,
  ProfileError,
  remoteBelongsToOtherProfile,
  pathBelongsToOtherProfile,
  parseProfile,
  parseProfileId,
  joinBinding,
  sameProfileHome,
  assertProfileRemote,
  defaultVaultDir,
  assertProfileVault,
  profileJson,
  resolveSessionHome,
  readHomeProfile,
  loadSessionProfile,
  touchPresence,
  listPresence,
  startHeartbeat
};
//# sourceMappingURL=chunk-KMRTHO3S.js.map