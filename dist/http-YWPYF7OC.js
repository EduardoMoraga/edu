import {
  loadInstructions
} from "./chunk-3Y5TP5VF.js";
import {
  createEduMcpServer
} from "./chunk-S6233BFJ.js";
import "./chunk-YHBDQX3Y.js";
import "./chunk-TVP4VM5J.js";
import {
  selectWorkspace
} from "./chunk-WFZL7A2G.js";
import "./chunk-UEXZQBSO.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-4CDWGJUG.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-7AI2L26H.js";
import {
  getCapabilities
} from "./chunk-VM2K73ZW.js";
import {
  REFRESHING_READS,
  TOOL_ANNOTATIONS,
  parseWriteFolders
} from "./chunk-B44GPNM5.js";
import {
  identifyAgent
} from "./chunk-H7MNQKTR.js";
import "./chunk-CPWCBBSN.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-RLDSRA7M.js";
import "./chunk-KUQYERTP.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-R37WVHIK.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  openBrain
} from "./chunk-CBQZBWGN.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-YJJ3LOBV.js";
import "./chunk-ICQNXX6J.js";
import "./chunk-AVXPB3LX.js";
import "./chunk-GCXOIHR4.js";
import "./chunk-7KOZJWQ3.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import {
  suspendNoteCacheSaves
} from "./chunk-Q4IKPWKH.js";
import "./chunk-WHSMF2EZ.js";
import {
  brainPath
} from "./chunk-TN77SU3F.js";
import "./chunk-4WUGZPWF.js";
import "./chunk-U76EFX5G.js";

// src/mcp/http.ts
import { randomUUID } from "crypto";
import { createServer } from "http";
import { readFile as readFile2, realpath } from "fs/promises";
import { isIP as isIP2 } from "net";
import { basename, dirname as dirname2, join as join2, resolve } from "path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

// src/mcp/auth.ts
import { createHash, timingSafeEqual } from "crypto";
import { constants } from "fs";
import { lstat, open } from "fs/promises";

// src/mcp/acl.ts
import { execFile } from "child_process";
var SID_SYSTEM = "S-1-5-18";
var SID_ADMINISTRATORS = "S-1-5-32-544";
var SID_CREATOR_OWNER = "S-1-3-0";
var SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  "try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }",
  "$sid = [System.Security.Principal.SecurityIdentifier]",
  "$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
  "$inheritOnly = [System.Security.AccessControl.PropagationFlags]::InheritOnly",
  "$items = New-Object System.Collections.ArrayList",
  "foreach ($p in ($env:EDU_ACL_PATHS -split [char]10)) {",
  "  $acl = Get-Acl -LiteralPath $p",
  "  $rules = New-Object System.Collections.ArrayList",
  "  foreach ($r in $acl.GetAccessRules($true, $true, $sid)) {",
  "    [void]$rules.Add(@{ sid = $r.IdentityReference.Value; type = $r.AccessControlType.ToString(); inheritOnly = (($r.PropagationFlags -band $inheritOnly) -ne 0) })",
  "  }",
  "  [void]$items.Add(@{ path = $p; owner = $acl.GetOwner($sid).Value; user = $user; rules = $rules.ToArray() })",
  "}",
  "ConvertTo-Json -InputObject @{ items = $items.ToArray() } -Compress -Depth 6"
].join("\n");
var ENCODED_SCRIPT = Buffer.from(SCRIPT, "utf16le").toString("base64");
var asArray = (value) => value == null ? [] : Array.isArray(value) ? value : [value];
var isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function parseAclOutput(stdout, paths) {
  let parsed;
  try {
    parsed = JSON.parse(stdout.replace(/^\uFEFF/, "").trim());
  } catch {
    throw new Error("PowerShell Get-Acl returned unreadable output (not JSON)");
  }
  const items = asArray(isRecord(parsed) && "items" in parsed ? parsed.items : parsed);
  if (items.length !== paths.length) throw new Error(`PowerShell Get-Acl returned unreadable output (${items.length} entries for ${paths.length} paths)`);
  return items.map((item, index) => {
    if (!isRecord(item) || typeof item.owner !== "string" || typeof item.user !== "string" || item.path !== paths[index]) {
      throw new Error(`PowerShell Get-Acl returned unreadable output (entry ${index + 1})`);
    }
    const rules = asArray(item.rules).map((rule) => {
      if (!isRecord(rule) || typeof rule.sid !== "string" || rule.type !== "Allow" && rule.type !== "Deny") {
        throw new Error(`PowerShell Get-Acl returned unreadable output (a rule of entry ${index + 1})`);
      }
      return { sid: rule.sid, type: rule.type, ...rule.inheritOnly === true ? { inheritOnly: true } : {} };
    });
    return { path: paths[index], owner: item.owner, user: item.user, rules };
  });
}
var readWindowsAcls = (paths) => new Promise((resolve2, reject) => {
  if (!paths.length) {
    resolve2([]);
    return;
  }
  if (paths.some((path) => /[\r\n]/.test(path))) {
    reject(new Error("a path holds a line break"));
    return;
  }
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", ENCODED_SCRIPT], {
    env: { ...process.env, EDU_ACL_PATHS: paths.join("\n") },
    timeout: 2e4,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
    encoding: "utf8"
  }, (error, stdout) => {
    if (error) {
      reject(new Error("PowerShell Get-Acl failed"));
      return;
    }
    try {
      resolve2(parseAclOutput(stdout, paths));
    } catch (parseError) {
      reject(parseError);
    }
  });
});
function aclProblem(info, directory) {
  const trusted = [info.user, SID_SYSTEM, SID_ADMINISTRATORS];
  if (!trusted.includes(info.owner)) return `is owned by another account (${info.owner})`;
  const allowed = /* @__PURE__ */ new Set([...trusted, ...directory ? [SID_CREATOR_OWNER] : []]);
  const foreign = [...new Set(info.rules.filter((rule) => rule.type === "Allow" && (directory || !rule.inheritOnly) && !allowed.has(rule.sid)).map((rule) => rule.sid))];
  return foreign.length ? `grants access to other accounts (${foreign.join(", ")})` : void 0;
}
async function assertOwnerOnlyAcl(targets, reader = readWindowsAcls) {
  if (!targets.length) return;
  let infos;
  try {
    infos = await reader(targets.map((target) => target.path));
  } catch (error) {
    throw new Error(`${targets.map((target) => target.label).join(" and ")}: cannot verify its Windows access rules (${error.message}); refusing to use it unverified`);
  }
  targets.forEach((target, index) => {
    const info = infos[index];
    const problem = info ? aclProblem(info, target.directory) : "has no readable access rules";
    if (problem) {
      const perm = target.directory ? "(OI)(CI)F" : "F";
      throw new Error(`${target.label} ${problem}; on Windows it must be accessible only to you, SYSTEM and Administrators. Fix: icacls "${target.path}" /inheritance:r /grant:r "%USERNAME%:${perm}" "*${SID_SYSTEM}:${perm}" "*${SID_ADMINISTRATORS}:${perm}"`);
    }
  });
}

// src/mcp/auth.ts
var MIN_TOKEN_LENGTH = 32;
var openReadOnly = (file, noFollow) => open(file, constants.O_RDONLY | (noFollow ? constants.O_NOFOLLOW ?? 0 : 0));
async function readOwnerOnlyFile(file, label, opts = {}) {
  let checked;
  if (opts.noFollow) {
    try {
      const info = await (opts.lstat ?? lstat)(file);
      if (info.isSymbolicLink()) throw new Error(`${label} must not be a symlink`);
      checked = info;
    } catch (error) {
      const code = error.code;
      if (code === "ENOENT") return void 0;
      if (code === void 0) throw error;
      throw new Error(`${label} cannot be read`);
    }
  }
  let handle;
  try {
    handle = await (opts.open ?? openReadOnly)(file, Boolean(opts.noFollow));
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT") return void 0;
    if (code === "ELOOP") throw new Error(`${label} must not be a symlink`);
    throw new Error(`${label} cannot be read`);
  }
  try {
    let info;
    try {
      info = await handle.stat();
    } catch {
      throw new Error(`${label} cannot be read`);
    }
    if (!info.isFile()) throw new Error(`${label} must be a regular file`);
    if (checked && (info.dev !== checked.dev || info.ino !== checked.ino)) throw new Error(`${label} changed while it was opened (a symlink swapped in?); refusing it`);
    if ((opts.platform ?? process.platform) !== "win32") {
      const uid = opts.uid ?? process.getuid?.();
      if (uid !== void 0 && info.uid !== uid) throw new Error(`${label} must be owned by the user running edu`);
      if (info.mode & 63) throw new Error(`${label} must be readable only by its owner (chmod 600)`);
    } else await assertOwnerOnlyAcl([{ path: file, label, directory: false }], opts.acl);
    try {
      return await handle.readFile({ encoding: "utf8" });
    } catch {
      throw new Error(`${label} cannot be read`);
    }
  } finally {
    await handle.close().catch(() => void 0);
  }
}
function validateToken(token, source) {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`${source} must be at least ${MIN_TOKEN_LENGTH} characters`);
  if (/\s/.test(token)) throw new Error(`${source} must not contain whitespace`);
  return token;
}
async function loadSecret(env, name, validate, source = {}) {
  const inline = env[name];
  const file = env[`${name}_FILE`]?.trim();
  const hasInline = inline !== void 0 && inline !== "";
  if (hasInline && file) throw new Error(`Set ${name} or ${name}_FILE, not both`);
  if (hasInline) return validate(inline, name);
  if (!file) return void 0;
  const text = await readOwnerOnlyFile(file, `${name}_FILE`, source);
  if (text === void 0) throw new Error(`${name}_FILE cannot be read`);
  return validate(text.replace(/^\uFEFF/, "").replace(/\r?\n$/, ""), `${name}_FILE`);
}
function loadToken(env, source = {}) {
  return loadSecret(env, "EDU_MCP_TOKEN", validateToken, source);
}
var digest = (value) => createHash("sha256").update(value, "utf8").digest();
function bearerToken(header) {
  if (typeof header !== "string") return void 0;
  return /^Bearer ([^\s]+)$/i.exec(header.trim())?.[1];
}
function secretsMatch(presented, expected) {
  return timingSafeEqual(digest(presented), digest(expected));
}

// src/mcp/oauth.ts
import { lookup as dnsLookup } from "dns";
import { request as httpsRequest } from "https";
import { BlockList, isIP } from "net";
import { createHash as createHash3, timingSafeEqual as timingSafeEqual2 } from "crypto";

// src/mcp/oauth-store.ts
import { createHash as createHash2, randomBytes } from "crypto";
import { chmod, link, mkdir, open as open2, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { dirname, join } from "path";
var OAUTH_STORE_FILE = "oauth-store.json";
var OAUTH_LOCK_FILE = "oauth-store.lock";
var STORE_VERSION = 1;
var CLIENT_AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"];
var hashSecret = (value) => createHash2("sha256").update(value, "utf8").digest("hex");
var newSecret = (prefix, bytes = 32) => `${prefix}${randomBytes(bytes).toString("base64url")}`;
var DEFAULT_IO = {
  open: async (path, flag, mode) => {
    const handle = await open2(path, flag, mode);
    return { writeFile: (data) => handle.writeFile(data, "utf8"), sync: () => handle.sync(), close: () => handle.close() };
  },
  rename,
  openDir: (path) => open2(path, "r")
};
var FLUSH_UNSUPPORTED = /* @__PURE__ */ new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP", "EPERM", "EISDIR", "EBADF", "ENOSYS"]);
var StoreDurabilityError = class extends Error {
  constructor(path, code) {
    super(`${path} was written, but its folder could not be flushed (${code}); the change may not survive a crash, so it is not acknowledged`);
    this.path = path;
    this.code = code;
  }
  path;
  code;
};
function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
var PROCESS_LOCKS = globalThis[/* @__PURE__ */ Symbol.for("edu.mcp.oauth-store.process-locks")] ??= {
  started: Math.round(Date.now() - process.uptime() * 1e3),
  released: /* @__PURE__ */ new Set()
};
var START_TOLERANCE_MS = 1e3;
var UNPARSABLE_LOCK_GRACE_MS = 1e4;
var RECLAIM_WAIT_MS = 3e3;
async function readLock(path) {
  let text;
  let mtimeMs;
  try {
    [text, { mtimeMs }] = await Promise.all([readFile(path, "utf8"), stat(path)]);
  } catch (error) {
    if (error.code === "ENOENT") return void 0;
    throw error;
  }
  try {
    const body = JSON.parse(text);
    if (Number.isInteger(body.pid) && typeof body.generation === "string" && (body.started === void 0 || Number.isFinite(body.started))) return { text, body, mtimeMs };
  } catch {
  }
  return { text, mtimeMs };
}
var LINK_UNSUPPORTED = /* @__PURE__ */ new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EINVAL"]);
async function publishLock(path, text, linkFile = link) {
  const temp = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  const handle = await open2(temp, "wx", 384);
  try {
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await linkFile(temp, path);
      return true;
    } catch (error) {
      const code = error.code ?? "";
      if (code === "EEXIST") return false;
      if (!LINK_UNSUPPORTED.has(code)) throw error;
    }
    try {
      await writeFile(path, text, { flag: "wx", mode: 384 });
      return true;
    } catch (error) {
      if (error.code === "EEXIST") return false;
      throw error;
    }
  } finally {
    await rm(temp, { force: true }).catch(() => void 0);
  }
}
async function discardLock(path, expected, linkFile = link) {
  const claimed = `${path}.${randomBytes(8).toString("hex")}.stale`;
  try {
    await rename(path, claimed);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  let keepClaimed = false;
  try {
    const claimedLock = await readLock(claimed).catch((error) => {
      keepClaimed = true;
      throw error;
    });
    if (claimedLock?.text === expected) return true;
    if (claimedLock) await publishLock(path, claimedLock.text, linkFile).catch(() => {
      keepClaimed = true;
    });
    return false;
  } finally {
    if (!keepClaimed) await rm(claimed, { force: true }).catch(() => void 0);
  }
}
var corrupt = (path, what) => new Error(`${path} is corrupt (${what}); move it aside to start with no clients and no tokens`);
var isRecord2 = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
var isStrings = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
var HASH = /^[0-9a-f]{64}$/;
function validClient(id, value) {
  if (!isRecord2(value) || value.client_id !== id || !id) return void 0;
  const method = value.token_endpoint_auth_method;
  if (!CLIENT_AUTH_METHODS.includes(method)) return void 0;
  const secret = value.client_secret_hash;
  if (method === "none" ? secret !== void 0 : typeof secret !== "string" || !HASH.test(secret)) return void 0;
  if (!isStrings(value.redirect_uris) || !value.redirect_uris.length || !isStrings(value.grant_types) || !value.grant_types.length) return void 0;
  if (value.client_name !== void 0 && typeof value.client_name !== "string") return void 0;
  if (typeof value.issued_at !== "number" || !Number.isFinite(value.issued_at)) return void 0;
  return value;
}
function validToken(hash, value) {
  if (!HASH.test(hash) || !isRecord2(value)) return void 0;
  if (value.kind !== "access" && value.kind !== "refresh") return void 0;
  for (const field of ["family", "client_id", "resource", "profile"]) if (typeof value[field] !== "string" || !value[field]) return void 0;
  if (!isStrings(value.scope)) return void 0;
  if (typeof value.expires_at !== "number" || !Number.isFinite(value.expires_at)) return void 0;
  if (value.used !== void 0 && typeof value.used !== "boolean") return void 0;
  return value;
}
var stage = (state) => ({
  clients: new Map(state.clients),
  tokens: new Map([...state.tokens].map(([hash, token]) => [hash, { ...token, scope: [...token.scope] }]))
});
var OAuthStore = class _OAuthStore {
  constructor(path, options) {
    this.path = path;
    this.options = options;
    this.now = options.now;
    this.io = options.io ?? DEFAULT_IO;
    this.lockPath = join(dirname(path), OAUTH_LOCK_FILE);
    this.pid = options.pid ?? process.pid;
  }
  path;
  options;
  /** The committed state: always what the file on disk holds. */
  state = { clients: /* @__PURE__ */ new Map(), tokens: /* @__PURE__ */ new Map() };
  /** Every mutation runs under this lock: check, change and write, one at a time. */
  lock = Promise.resolve();
  now;
  io;
  lockPath;
  generation = randomBytes(16).toString("hex");
  pid;
  closed = false;
  /** A rename landed but its directory flush failed: nothing may be acknowledged until a flush succeeds. */
  unflushed = false;
  /**
   * Opens (or starts) the store in an Edu home and takes its lock. Throws when another OAuth server holds the home,
   * and on a corrupt, foreign or over-shared file (the lock is released again).
   */
  static async open(home, options = {}) {
    const store = new _OAuthStore(join(home, OAUTH_STORE_FILE), { ...options, platform: options.platform ?? process.platform, now: options.now ?? Date.now });
    if (store.options.platform === "win32") {
      await mkdir(home, { recursive: true, mode: 448 });
      await assertOwnerOnlyAcl([{ path: home, label: "The Edu home that holds the OAuth store", directory: true }], options.acl);
    }
    await store.acquire(options.isAlive ?? processAlive);
    try {
      await store.load();
    } catch (error) {
      await store.close();
      throw error;
    }
    return store;
  }
  /** This store's lock payload: its pid, process start and generation, the exact text removal later verifies. */
  get lockText() {
    return lockPayload(this.pid, this.generation);
  }
  /**
   * Whether a lock's owner is gone. Another pid: its process has exited. This pid: the lock was left by an earlier
   * process that had the same pid, or by a store this process released. Any other lock naming this process is live,
   * whichever module copy or thread holds it.
   */
  stale(lock, isAlive) {
    if (!lock.body) return Date.now() - lock.mtimeMs > UNPARSABLE_LOCK_GRACE_MS;
    const { pid, started, generation } = lock.body;
    if (pid !== this.pid) return !isAlive(pid);
    if (started !== void 0 && Math.abs(started - PROCESS_LOCKS.started) > START_TOLERANCE_MS) return true;
    return PROCESS_LOCKS.released.has(generation);
  }
  refused(lock) {
    const holder = lock?.body ? ` (pid ${lock.body.pid})` : "";
    return new Error(`Another edu mcp --http --oauth server already uses this Edu home${holder}. Stop it first; if none is running, delete ${this.lockPath}.`);
  }
  async acquire(isAlive) {
    await mkdir(dirname(this.lockPath), { recursive: true, mode: 448 });
    let published = false;
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (await publishLock(this.lockPath, this.lockText)) {
          published = true;
          if ((await readLock(this.lockPath))?.text !== this.lockText) throw this.refused(await readLock(this.lockPath));
          return;
        }
        const current = await readLock(this.lockPath);
        if (!current) continue;
        if (!this.stale(current, isAlive)) throw this.refused(current);
        await this.options.onStale?.();
        await this.reclaiming(isAlive, async () => {
          const again = await readLock(this.lockPath);
          if (again?.text === current.text) await discardLock(this.lockPath, current.text);
        });
      }
      throw this.refused(await readLock(this.lockPath));
    } catch (error) {
      PROCESS_LOCKS.released.add(this.generation);
      if (published) await discardLock(this.lockPath, this.lockText).catch(() => void 0);
      throw error;
    }
  }
  /** Runs `step` holding the reclaim lock. A reclaim lock whose holder is gone is itself discarded (verified). */
  async reclaiming(isAlive, step) {
    const path = `${this.lockPath}.reclaim`;
    const generation = randomBytes(16).toString("hex");
    const text = lockPayload(this.pid, generation);
    const deadline = Date.now() + RECLAIM_WAIT_MS;
    while (!await publishLock(path, text)) {
      const holder = await readLock(path);
      if (holder && this.stale(holder, isAlive)) {
        await discardLock(path, holder.text);
        continue;
      }
      if (Date.now() > deadline) throw this.refused(await readLock(this.lockPath));
      await new Promise((done) => setTimeout(done, 5 + Math.floor(Math.random() * 10)));
    }
    try {
      await step();
    } finally {
      PROCESS_LOCKS.released.add(generation);
      await discardLock(path, text);
    }
  }
  /** Throws unless this store still holds its lock: a store whose lock was taken must not overwrite the new owner. */
  async assertLockHeld() {
    if (this.closed || (await readLock(this.lockPath))?.text !== this.lockText) {
      throw new Error(`${this.path} is now owned by another edu mcp --http --oauth server; this one stopped writing it`);
    }
  }
  /** Waits for pending writes and releases the lock (only if it is still this store's). Idempotent. */
  async close() {
    if (this.closed) return;
    await this.lock;
    this.closed = true;
    PROCESS_LOCKS.released.add(this.generation);
    if ((await readLock(this.lockPath).catch(() => void 0))?.text === this.lockText) await discardLock(this.lockPath, this.lockText).catch(() => void 0);
  }
  async load() {
    const text = await readOwnerOnlyFile(this.path, this.path, { ...this.options, noFollow: true });
    if (text === void 0) return;
    let parsed;
    try {
      parsed = JSON.parse(text.replace(/^\ufeff/, ""));
    } catch {
      throw corrupt(this.path, "not JSON");
    }
    if (!isRecord2(parsed) || parsed.version !== STORE_VERSION || !isRecord2(parsed.clients) || !isRecord2(parsed.tokens)) throw corrupt(this.path, "unknown layout");
    const file = parsed;
    for (const [id, value] of Object.entries(file.clients)) {
      const client = validClient(id, value);
      if (!client) throw corrupt(this.path, "a client record is invalid");
      this.state.clients.set(id, client);
    }
    for (const [hash, value] of Object.entries(file.tokens)) {
      const token = validToken(hash, value);
      if (!token) throw corrupt(this.path, "a token record is invalid");
      this.state.tokens.set(hash, token);
    }
  }
  /**
   * Runs a check-and-change under the store lock, as a transaction: the change works on a staged copy, the copy is
   * written, and only a successful write makes it the live state. A failed write (or a throwing check) leaves memory
   * exactly as the file on disk, so nothing revoked in memory can come back after a restart, and the reverse.
   */
  exclusive(change) {
    const run = async () => {
      if (this.closed) throw new Error("the OAuth store is closed");
      const draft = stage(this.state);
      const { result, changed } = change(draft);
      if (changed) {
        try {
          await this.write(draft);
        } catch (error) {
          if (error instanceof StoreDurabilityError) {
            this.state = draft;
            this.unflushed = true;
          }
          throw error;
        }
        this.state = draft;
        this.unflushed = false;
      } else if (this.unflushed) {
        await this.flush();
        this.unflushed = false;
      }
      return result;
    };
    const next = this.lock.then(run, run);
    this.lock = next.then(() => void 0, () => void 0);
    return next;
  }
  /** Writes a state atomically: a new temporary file (created exclusively, 0600), flushed, then renamed over. */
  async write(draft) {
    const now = this.now();
    for (const [hash, token] of draft.tokens) if (token.expires_at <= now) draft.tokens.delete(hash);
    const body = { version: STORE_VERSION, clients: Object.fromEntries(draft.clients), tokens: Object.fromEntries(draft.tokens) };
    await mkdir(dirname(this.path), { recursive: true, mode: 448 });
    await this.assertLockHeld();
    const temp = `${this.path}.${randomBytes(12).toString("hex")}.tmp`;
    const file = await this.io.open(temp, "wx", 384);
    let open3 = true;
    try {
      await file.writeFile(`${JSON.stringify(body, null, 2)}
`);
      await file.sync();
      open3 = false;
      await file.close();
      if (this.options.platform !== "win32") await chmod(temp, 384);
      await this.assertLockHeld();
      await this.io.rename(temp, this.path);
    } catch (error) {
      if (open3) await file.close().catch(() => void 0);
      await rm(temp, { force: true }).catch(() => void 0);
      throw error;
    }
    await this.flush();
  }
  /** Flushes the store's directory (POSIX); throws StoreDurabilityError on a real I/O failure. */
  async flush() {
    if (this.options.platform !== "win32") await syncDirectory(dirname(this.path), this.io.openDir ?? DEFAULT_IO.openDir);
  }
  /**
   * Resolves once every change this store acknowledged or applied is durable: retries a directory flush that failed
   * earlier (throws StoreDurabilityError if it fails again). Call before acknowledging an answer that changes nothing.
   */
  settle() {
    return this.exclusive(() => ({ result: void 0, changed: false }));
  }
  clientCount() {
    return this.state.clients.size;
  }
  client(id) {
    return this.state.clients.get(id);
  }
  /** Registers a client unless the store already holds `limit` clients (checked under the lock). False when full. */
  addClient(client, limit = Infinity) {
    return this.exclusive((draft) => {
      if (draft.clients.size >= limit) return { result: false, changed: false };
      draft.clients.set(client.client_id, client);
      return { result: true, changed: true };
    });
  }
  /** A live token by its plaintext value; expired ones read as missing. Used refresh tokens are still found. */
  token(value) {
    const record = this.state.tokens.get(hashSecret(value));
    if (!record || record.expires_at <= this.now()) return void 0;
    return record;
  }
  /** The family's live (unexpired) access tokens. */
  familyAccess(family) {
    const now = this.now();
    return [...this.state.tokens.values()].filter((token) => token.family === family && token.kind === "access" && token.expires_at > now);
  }
  addTokens(entries) {
    return this.exclusive((draft) => {
      for (const [value, record] of entries) draft.tokens.set(hashSecret(value), record);
      return { result: void 0, changed: true };
    });
  }
  /**
   * Consumes a refresh token atomically, under the lock. In order: an unknown token changes nothing; `check` (client,
   * resource) refuses without revoking anything, so a token presented by the wrong party cannot be used to revoke
   * its family; a used token is reuse and revokes the whole family (of two concurrent uses, the second revokes the
   * first one's successors too); otherwise `successors` validates the request and the token rotates.
   *
   * Rotation also revokes the family's earlier access tokens, so a narrower refresh really narrows access.
   */
  consumeRefresh(value, steps) {
    return this.exclusive((draft) => {
      const record = draft.tokens.get(hashSecret(value));
      if (!record || record.kind !== "refresh" || record.expires_at <= this.now()) return { result: { status: "unknown" }, changed: false };
      steps.check(record);
      if (record.used) return { result: { status: "reused", family: record.family }, changed: dropFamily(draft, record.family) };
      const next = steps.successors(record);
      record.used = true;
      for (const [other, token] of draft.tokens) if (token.family === record.family && token.kind === "access") draft.tokens.delete(other);
      for (const [secret, token] of next) draft.tokens.set(hashSecret(secret), token);
      return { result: { status: "rotated", record }, changed: true };
    });
  }
  /** Removes one token. */
  revokeToken(value) {
    return this.exclusive((draft) => ({ result: void 0, changed: draft.tokens.delete(hashSecret(value)) }));
  }
  /** Removes every token of a family (all access and refresh tokens from one authorization). */
  revokeFamily(family) {
    return this.exclusive((draft) => ({ result: void 0, changed: dropFamily(draft, family) }));
  }
};
async function syncDirectory(dir, openDir) {
  let handle;
  try {
    handle = await openDir(dir);
    await handle.sync();
  } catch (error) {
    const code = error.code ?? "unknown error";
    if (!FLUSH_UNSUPPORTED.has(code)) throw new StoreDurabilityError(join(dir, OAUTH_STORE_FILE), code);
  } finally {
    await handle?.close().catch(() => void 0);
  }
}
function lockPayload(pid, generation) {
  return `${JSON.stringify({ pid, generation, started: PROCESS_LOCKS.started })}
`;
}
function dropFamily(draft, family) {
  let changed = false;
  for (const [hash, token] of draft.tokens) if (token.family === family) {
    draft.tokens.delete(hash);
    changed = true;
  }
  return changed;
}

// src/mcp/oauth.ts
var SCOPE_READ = "edu:read";
var SCOPE_WRITE = "edu:write";
var SCOPE_OFFLINE = "offline_access";
var WRITE_FOLDER_PREFIX = "edu:write:";
var PROFILE_PREFIX = "edu:profile:";
function scopesSupported(profile, policy) {
  return [SCOPE_READ, ...policy.readonly ? [] : [SCOPE_WRITE], SCOPE_OFFLINE, `${PROFILE_PREFIX}${profile.id}`];
}
var AUTHORIZATION_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
var AUTHORIZE_PATH = "/oauth/authorize";
var TOKEN_PATH = "/oauth/token";
var REGISTER_PATH = "/oauth/register";
var REVOKE_PATH = "/oauth/revoke";
var ACCESS_TOKEN_TTL_MS = 60 * 6e4;
var REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 6e4;
var AUTHORIZATION_CODE_TTL_MS = 6e4;
var CONSENT_TTL_MS = 10 * 6e4;
var MAX_CLIENTS = 64;
var MAX_PENDING = 64;
var MAX_CODES = 256;
var MAX_FORM_BYTES = 8 * 1024;
var MAX_REGISTRATION_BYTES = 16 * 1024;
var MAX_REDIRECT_URIS = 10;
var MAX_SECRET_ATTEMPTS = 3;
var MAX_SECRET_FAILURES = 10;
var SECRET_FAILURE_WINDOW_MS = 10 * 6e4;
var MIN_APPROVAL_SECRET_LENGTH = 16;
var BINDING_COOKIE = "edu_oauth_binding";
var CIMD_MAX_BYTES = 5 * 1024;
var CIMD_TIMEOUT_MS = 5e3;
var CIMD_CACHE_MS = 5 * 6e4;
var MAX_CIMD_CACHE = 64;
var SUPPORTED_GRANTS = ["authorization_code", "refresh_token"];
var AUTH_METHODS = ["none", "client_secret_post", "client_secret_basic"];
var PKCE = /^[A-Za-z0-9\-._~]{43,128}$/;
var SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/;
var OAuthError = class extends Error {
  constructor(code, description, status = 400, headers = {}) {
    super(description);
    this.code = code;
    this.status = status;
    this.headers = headers;
  }
  code;
  status;
  headers;
};
var BASIC_CHALLENGE = { "www-authenticate": 'Basic realm="edu"' };
function basicCredentials(header) {
  if (header === void 0) return void 0;
  const match = typeof header === "string" ? /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header.trim()) : null;
  if (!match) throw new OAuthError("invalid_client", "the Authorization header must carry HTTP Basic client credentials", 401, BASIC_CHALLENGE);
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  const formDecode = (value) => decodeURIComponent(value.replace(/\+/g, " "));
  try {
    if (colon < 1) throw new Error("no id");
    const id = formDecode(decoded.slice(0, colon));
    const secret = formDecode(decoded.slice(colon + 1));
    if (!id || !secret) throw new Error("empty");
    return { id, secret };
  } catch {
    throw new OAuthError("invalid_client", "malformed HTTP Basic client credentials", 401, BASIC_CHALLENGE);
  }
}
function validateApprovalSecret(secret, source) {
  if (secret.length < MIN_APPROVAL_SECRET_LENGTH) throw new Error(`${source} must be at least ${MIN_APPROVAL_SECRET_LENGTH} characters`);
  if (/\s/.test(secret)) throw new Error(`${source} must not contain whitespace`);
  return secret;
}
var loopbackName = (hostname) => ["127.0.0.1", "[::1]", "::1", "localhost"].includes(hostname.toLowerCase());
function validateRedirectUri(value) {
  if (typeof value !== "string" || !value || value.length > 2e3) throw new OAuthError("invalid_redirect_uri", "redirect_uris must be non-empty strings");
  if (value.includes("*")) throw new OAuthError("invalid_redirect_uri", "redirect_uris must not contain wildcards");
  if (value.includes("#")) throw new OAuthError("invalid_redirect_uri", "redirect_uris must not contain a fragment");
  if (/[\s<>"`]/.test(value)) throw new OAuthError("invalid_redirect_uri", "redirect_uris must not contain spaces or markup");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be absolute URLs");
  }
  if (url.username || url.password) throw new OAuthError("invalid_redirect_uri", "redirect_uris must not carry credentials");
  if (url.protocol === "https:" && url.hostname) return value;
  if (url.protocol === "http:" && loopbackName(url.hostname)) return value;
  throw new OAuthError("invalid_redirect_uri", "redirect_uris must use https, or http on 127.0.0.1, [::1] or localhost");
}
function redirectMatches(registered, presented) {
  if (registered.includes(presented)) return true;
  let wanted;
  try {
    wanted = new URL(presented);
  } catch {
    return false;
  }
  if (wanted.protocol !== "http:" || !loopbackName(wanted.hostname) || wanted.hash || wanted.username || wanted.password) return false;
  return registered.some((entry) => {
    try {
      const url = new URL(entry);
      return url.protocol === "http:" && url.hostname === wanted.hostname && url.pathname === wanted.pathname && url.search === wanted.search;
    } catch {
      return false;
    }
  });
}
function parseScopes(raw) {
  const items = (raw ?? "").split(" ").filter(Boolean);
  const out = [];
  for (const item of items) {
    if (!SCOPE_TOKEN.test(item)) throw new OAuthError("invalid_scope", "scope holds an invalid character");
    if (item === SCOPE_READ || item === SCOPE_WRITE || item === SCOPE_OFFLINE) {
      if (!out.includes(item)) out.push(item);
      continue;
    }
    if (item.startsWith(PROFILE_PREFIX)) {
      const id = item.slice(PROFILE_PREFIX.length);
      if (id !== "personal" && id !== "cheil") throw new OAuthError("invalid_scope", `unknown profile scope ${item}`);
      if (!out.includes(item)) out.push(item);
      continue;
    }
    if (item.startsWith(WRITE_FOLDER_PREFIX)) {
      let folder;
      try {
        folder = parseWriteFolders([item.slice(WRITE_FOLDER_PREFIX.length)])[0];
      } catch (error) {
        throw new OAuthError("invalid_scope", `${item}: ${error.message}`);
      }
      const scope = `${WRITE_FOLDER_PREFIX}${folder}`;
      if (!out.includes(scope)) out.push(scope);
      continue;
    }
    throw new OAuthError("invalid_scope", `unknown scope ${item}; supported: ${SCOPE_READ}, ${SCOPE_WRITE}, ${WRITE_FOLDER_PREFIX}<folder>, ${SCOPE_OFFLINE}, ${PROFILE_PREFIX}<profile>`);
  }
  return out;
}
var inside = (folder, allowed) => !allowed?.length || allowed.some((base) => folder === base || folder.startsWith(`${base}/`));
var scopeFolders = (scope) => scope.filter((item) => item.startsWith(WRITE_FOLDER_PREFIX)).map((item) => item.slice(WRITE_FOLDER_PREFIX.length));
function grantScopes(requested, server) {
  const notes = [];
  for (const item of requested) {
    if (item.startsWith(PROFILE_PREFIX) && item !== `${PROFILE_PREFIX}${server.profile}`) {
      throw new OAuthError("invalid_scope", `this server serves the ${server.profile} profile, not ${item.slice(PROFILE_PREFIX.length)}`);
    }
  }
  const scope = [SCOPE_READ, `${PROFILE_PREFIX}${server.profile}`];
  const folders = scopeFolders(requested);
  const wantsWrite = requested.includes(SCOPE_WRITE) || folders.length > 0;
  if (wantsWrite && server.policy.readonly) notes.push("Write access was requested, but this server is read-only: read-only access is granted.");
  else if (folders.length) {
    const allowed = folders.filter((folder) => inside(folder, server.policy.writeFolders));
    const dropped = folders.filter((folder) => !allowed.includes(folder));
    if (dropped.length) notes.push(`Not granted (outside this server's --write-folders): ${dropped.join(", ")}.`);
    scope.push(...allowed.map((folder) => `${WRITE_FOLDER_PREFIX}${folder}`));
  } else if (wantsWrite) scope.push(SCOPE_WRITE);
  if (requested.includes(SCOPE_OFFLINE)) {
    if (server.refresh) scope.push(SCOPE_OFFLINE);
    else notes.push("offline_access was requested, but this client is not registered for refresh tokens.");
  }
  return { scope, notes };
}
function grantPolicy(server, scope) {
  if (server.readonly) return { readonly: true };
  const folders = scopeFolders(scope);
  if (folders.length) {
    const allowed = folders.filter((folder) => inside(folder, server.writeFolders));
    return allowed.length ? { readonly: false, writeFolders: allowed } : { readonly: true };
  }
  return scope.includes(SCOPE_WRITE) ? server : { readonly: true };
}
function policyRuns(policy, tool) {
  const annotations = TOOL_ANNOTATIONS[tool];
  const confined = Boolean(policy.writeFolders?.length);
  if (REFRESHING_READS.has(tool) || annotations.destructiveHint) return !policy.readonly && !confined;
  return annotations.readOnlyHint || !policy.readonly;
}
function scopeAllowsTool(scope, tool, server) {
  if (!TOOL_ANNOTATIONS[tool] || tool === "edu_project_use") return true;
  if (policyRuns(grantPolicy(server, scope), tool)) return true;
  return !policyRuns(grantPolicy(server, [SCOPE_READ, SCOPE_WRITE]), tool);
}
var BLOCKED = (() => {
  const list = new BlockList();
  for (const [net, bits] of [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.88.99.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4]
  ]) list.addSubnet(net, bits, "ipv4");
  for (const [net, bits] of [
    ["::", 128],
    ["::1", 128],
    ["64:ff9b::", 96],
    ["64:ff9b:1::", 48],
    ["100::", 64],
    ["2001::", 23],
    ["2001:db8::", 32],
    ["2002::", 16],
    ["fc00::", 7],
    ["fe80::", 10],
    ["fec0::", 10],
    ["ff00::", 8]
  ]) list.addSubnet(net, bits, "ipv6");
  return list;
})();
function isBlockedAddress(address) {
  const bare = address.replace(/^\[(.*)\]$/, "$1");
  const family = isIP(bare);
  if (family === 4) return BLOCKED.check(bare, "ipv4");
  if (family !== 6) return true;
  const mapped = /^(?:0{0,4}:){0,4}:?(?:0{0,4}:)?ffff:(.+)$/i.exec(bare)?.[1];
  if (mapped !== void 0) {
    if (isIP(mapped) === 4) return BLOCKED.check(mapped, "ipv4");
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
    if (!hex) return true;
    const value = (parseInt(hex[1], 16) << 16 | parseInt(hex[2], 16)) >>> 0;
    return BLOCKED.check([value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255].join("."), "ipv4");
  }
  return BLOCKED.check(bare, "ipv6");
}
function validateClientMetadataUrl(clientId) {
  let url;
  try {
    url = new URL(clientId);
  } catch {
    throw new OAuthError("invalid_client", "client_id is not a valid URL");
  }
  if (url.protocol !== "https:") throw new OAuthError("invalid_client", "a URL client_id must use https");
  if (url.username || url.password || url.search || url.hash || clientId.includes("#") || clientId.includes("?")) {
    throw new OAuthError("invalid_client", "a URL client_id must not carry credentials, a query or a fragment");
  }
  if (url.pathname === "/" || !url.pathname) throw new OAuthError("invalid_client", "a URL client_id must have a path");
  if (url.href !== clientId) throw new OAuthError("invalid_client", "a URL client_id must be in canonical form, with no dot segments");
  return url;
}
var defaultLookup = (hostname) => new Promise((done, fail) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => error ? fail(error) : done(addresses));
});
async function fetchClientMetadataDocument(clientId, opts = {}) {
  const url = validateClientMetadataUrl(clientId);
  const resolveHost = opts.lookup ?? defaultLookup;
  const maxBytes = opts.maxBytes ?? CIMD_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? CIMD_TIMEOUT_MS;
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1");
  let req;
  let cancelled = false;
  const timedOut = () => new OAuthError("invalid_client", "client metadata fetch timed out");
  let expire;
  const expired = new Promise((_, fail) => {
    expire = fail;
  });
  expired.catch(() => void 0);
  const deadline = setTimeout(() => {
    cancelled = true;
    req?.destroy();
    expire(timedOut());
  }, timeoutMs);
  const fetch = async () => {
    if (isIP(hostname)) {
      if (isBlockedAddress(hostname)) throw new OAuthError("invalid_client", "client metadata host is not a public address");
    } else {
      const addresses = await resolveHost(hostname).catch(() => {
        throw new OAuthError("invalid_client", "client metadata host cannot be resolved");
      });
      if (cancelled) throw timedOut();
      if (!addresses.length || addresses.some((entry) => isBlockedAddress(entry.address))) throw new OAuthError("invalid_client", "client metadata host is not a public address");
    }
    const guardedLookup = (host, options, callback) => {
      resolveHost(host).then((addresses) => {
        if (cancelled) {
          callback(timedOut(), "", 0);
          return;
        }
        if (!addresses.length || addresses.some((entry) => isBlockedAddress(entry.address))) {
          callback(new Error("blocked address"), "", 0);
          return;
        }
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      }, (error) => callback(error, "", 0));
    };
    if (cancelled) throw timedOut();
    return new Promise((done, fail) => {
      const request = (opts.request ?? httpsRequest)(url, { method: "GET", lookup: guardedLookup, headers: { accept: "application/json" }, timeout: timeoutMs }, (res) => {
        if (res.statusCode !== 200) {
          request.destroy();
          fail(new OAuthError("invalid_client", `client metadata answered HTTP ${res.statusCode ?? 0} (redirects are not followed)`));
          return;
        }
        let size = 0;
        const chunks = [];
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            request.destroy();
            fail(new OAuthError("invalid_client", `client metadata is larger than ${maxBytes} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => done(Buffer.concat(chunks).toString("utf8")));
        res.on("error", () => fail(new OAuthError("invalid_client", "client metadata could not be read")));
      });
      req = request;
      request.on("timeout", () => {
        request.destroy();
        fail(new OAuthError("invalid_client", "client metadata fetch timed out"));
      });
      request.on("error", (error) => fail(error instanceof OAuthError ? error : new OAuthError("invalid_client", "client metadata could not be fetched")));
      request.end();
    });
  };
  let body;
  try {
    body = await Promise.race([fetch(), expired]);
  } finally {
    clearTimeout(deadline);
    req?.destroy();
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new OAuthError("invalid_client", "client metadata is not JSON");
  }
}
var cleanName = (value, max = 100) => {
  if (value === void 0) return void 0;
  if (typeof value !== "string") throw new OAuthError("invalid_client_metadata", "client_name must be a string");
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();
  return name ? name.slice(0, max) : void 0;
};
function grantTypesOf(value, error) {
  if (value === void 0) return [...SUPPORTED_GRANTS];
  if (!Array.isArray(value) || !value.length || value.some((item) => typeof item !== "string" || !SUPPORTED_GRANTS.includes(item))) {
    throw new OAuthError(error, `grant_types must be a subset of ${SUPPORTED_GRANTS.join(", ")}`);
  }
  if (!value.includes("authorization_code")) throw new OAuthError(error, "grant_types must include authorization_code");
  return [...new Set(value)];
}
function redirectUrisOf(value) {
  if (!Array.isArray(value) || !value.length) throw new OAuthError("invalid_redirect_uri", "redirect_uris must be a non-empty array");
  if (value.length > MAX_REDIRECT_URIS) throw new OAuthError("invalid_redirect_uri", `at most ${MAX_REDIRECT_URIS} redirect_uris`);
  return [...new Set(value.map(validateRedirectUri))];
}
function parseClientMetadataDocument(clientId, doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new OAuthError("invalid_client", "client metadata must be a JSON object");
  const meta = doc;
  if (meta.client_id !== clientId) throw new OAuthError("invalid_client", "client metadata client_id does not match its URL");
  if ("client_secret" in meta || "client_secret_expires_at" in meta) throw new OAuthError("invalid_client", "client metadata must not carry a client secret");
  const method = meta.token_endpoint_auth_method ?? "none";
  if (method !== "none") throw new OAuthError("invalid_client", 'metadata-document clients must use token_endpoint_auth_method "none"');
  if (meta.response_types !== void 0 && (!Array.isArray(meta.response_types) || meta.response_types.some((item) => item !== "code"))) {
    throw new OAuthError("invalid_client", 'response_types must be ["code"]');
  }
  let redirectUris;
  try {
    redirectUris = redirectUrisOf(meta.redirect_uris);
  } catch (error) {
    throw new OAuthError("invalid_client", `client metadata: ${error.message}`);
  }
  let name;
  try {
    name = cleanName(meta.client_name);
  } catch {
    throw new OAuthError("invalid_client", "client metadata client_name must be a string");
  }
  return { id: clientId, ...name ? { name } : {}, redirectUris, authMethod: "none", grantTypes: grantTypesOf(meta.grant_types, "invalid_client"), source: "metadata" };
}
var digest2 = (value) => createHash3("sha256").update(value, "utf8").digest();
var sameSecret = (a, b) => timingSafeEqual2(digest2(a), digest2(b));
var sameHash = (hex, value) => {
  const left = Buffer.from(hex, "hex");
  const right = Buffer.from(hashSecret(value), "hex");
  return left.length === right.length && timingSafeEqual2(left, right);
};
function pkceMatches(verifier, challenge) {
  if (!PKCE.test(verifier)) return false;
  const computed = createHash3("sha256").update(verifier, "ascii").digest("base64url");
  return sameSecret(computed, challenge);
}
var escapeHtml = (value) => value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
function normalizeResource(value) {
  try {
    const url = new URL(value);
    if (url.hash) return void 0;
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.href.replace(/\/$/, "");
  } catch {
    return void 0;
  }
}
function single(params, name) {
  const values = params.getAll(name);
  if (values.length > 1) throw new OAuthError("invalid_request", `${name} must not be repeated`);
  return values[0];
}
async function readBody(req, max) {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > max) throw new OAuthError("invalid_request", `request body is larger than ${max} bytes`, 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new OAuthError("invalid_request", `request body is larger than ${max} bytes`, 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
var isForm = (req) => (req.headers["content-type"] ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded");
var isJson = (req) => (req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json");
function cookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return void 0;
}
var NO_STORE = { "cache-control": "no-store", pragma: "no-cache" };
var PAGE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  ...NO_STORE,
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"
};
function json(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", ...NO_STORE, ...headers });
  res.end(JSON.stringify(body));
}
function oauthError(res, error) {
  json(res, error.status, { error: error.code, error_description: error.message }, error.headers);
}
var OAuthServer = class {
  constructor(opts) {
    this.opts = opts;
    this.issuer = opts.issuer;
    this.resource = opts.resource;
    this.now = opts.now ?? Date.now;
  }
  opts;
  issuer;
  resource;
  now;
  pending = /* @__PURE__ */ new Map();
  codes = /* @__PURE__ */ new Map();
  metadataCache = /* @__PURE__ */ new Map();
  secretFailures = [];
  /** RFC 8414 metadata. */
  metadata() {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}${AUTHORIZE_PATH}`,
      token_endpoint: `${this.issuer}${TOKEN_PATH}`,
      registration_endpoint: `${this.issuer}${REGISTER_PATH}`,
      revocation_endpoint: `${this.issuer}${REVOKE_PATH}`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: SUPPORTED_GRANTS,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: [...AUTH_METHODS],
      revocation_endpoint_auth_methods_supported: [...AUTH_METHODS],
      scopes_supported: scopesSupported(this.opts.profile, this.opts.policy),
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true
    };
  }
  /** Whether this path is one of the authorization server's routes. */
  handles(path) {
    return [AUTHORIZATION_SERVER_METADATA_PATH, AUTHORIZE_PATH, TOKEN_PATH, REGISTER_PATH, REVOKE_PATH].includes(path);
  }
  async handle(req, res, url) {
    const method = req.method ?? "GET";
    try {
      switch (url.pathname) {
        case AUTHORIZATION_SERVER_METADATA_PATH:
          if (method !== "GET" && method !== "HEAD") return json(res, 405, { error: "invalid_request", error_description: "use GET" }, { allow: "GET, HEAD" });
          return json(res, 200, this.metadata());
        case AUTHORIZE_PATH:
          if (method === "GET") return await this.authorizePage(req, res, url.searchParams);
          if (method === "POST") return await this.authorizeDecision(req, res);
          return json(res, 405, { error: "invalid_request", error_description: "use GET or POST" }, { allow: "GET, POST" });
        case TOKEN_PATH:
          if (method !== "POST") return json(res, 405, { error: "invalid_request", error_description: "use POST" }, { allow: "POST" });
          return await this.token(req, res);
        case REGISTER_PATH:
          if (method !== "POST") return json(res, 405, { error: "invalid_request", error_description: "use POST" }, { allow: "POST" });
          return await this.register(req, res);
        case REVOKE_PATH:
          if (method !== "POST") return json(res, 405, { error: "invalid_request", error_description: "use POST" }, { allow: "POST" });
          return await this.revoke(req, res);
        default:
          return json(res, 404, { error: "not_found" });
      }
    } catch (error) {
      if (error instanceof OAuthError) return oauthError(res, error);
      throw error;
    }
  }
  /** The grant behind an access token, or undefined when it is unknown, expired, revoked or bound elsewhere. */
  authenticate(token) {
    const record = this.opts.store.token(token);
    if (!record || record.kind !== "access" || record.used) return void 0;
    if (record.resource !== this.resource || record.profile !== this.opts.profile.id) return void 0;
    return { family: record.family, clientId: record.client_id, scope: record.scope };
  }
  /** The scopes of the grant's live access tokens here: none once it is revoked or every token expired. */
  liveScopes(family) {
    return this.opts.store.familyAccess(family).filter((record) => record.resource === this.resource && record.profile === this.opts.profile.id).map((record) => record.scope);
  }
  sameResource(value) {
    return normalizeResource(value) === normalizeResource(this.resource);
  }
  async resolveClient(id) {
    const registered = this.opts.store.client(id);
    if (registered) {
      return {
        id,
        ...registered.client_name ? { name: registered.client_name } : {},
        redirectUris: registered.redirect_uris,
        authMethod: registered.token_endpoint_auth_method,
        ...registered.client_secret_hash ? { secretHash: registered.client_secret_hash } : {},
        grantTypes: registered.grant_types,
        source: "registered"
      };
    }
    if (!id.startsWith("https://")) return void 0;
    validateClientMetadataUrl(id);
    const cached = this.metadataCache.get(id);
    if (cached && cached.expiresAt > this.now()) return cached.client;
    const doc = this.opts.fetchClientMetadata ? await this.opts.fetchClientMetadata(id) : await fetchClientMetadataDocument(id);
    const client = parseClientMetadataDocument(id, doc);
    if (this.metadataCache.size >= MAX_CIMD_CACHE) this.metadataCache.delete(this.metadataCache.keys().next().value);
    this.metadataCache.set(id, { client, expiresAt: this.now() + CIMD_CACHE_MS });
    return client;
  }
  redirectWith(res, status, redirectUri, params) {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) if (value !== void 0) target.searchParams.set(key, value);
    target.searchParams.set("iss", this.issuer);
    res.writeHead(status, { location: target.href, ...NO_STORE, "referrer-policy": "no-referrer" });
    res.end();
  }
  page(res, status, title, body, headers = {}) {
    res.writeHead(status, { ...PAGE_HEADERS, ...headers });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;color:#1b1b1f;background:#fafafa}
main{background:#fff;border:1px solid #ddd;border-radius:12px;padding:1.5rem}h1{font-size:1.3rem;margin-top:0}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:.4rem 1rem}dt{color:#555}dd{margin:0;overflow-wrap:anywhere}
code{font-size:.9em}.warn{background:#fff4e5;border:1px solid #f0b46c;border-radius:8px;padding:.6rem .8rem}
.danger{background:#fdecec;border:1px solid #e08a8a;border-radius:8px;padding:.6rem .8rem}.error{color:#a40000;font-weight:600}
label{display:block;margin:.8rem 0 .3rem}input[type=password]{width:100%;box-sizing:border-box;padding:.5rem;font:inherit}
.actions{display:flex;gap:.8rem;margin-top:1rem}button{font:inherit;padding:.5rem 1.2rem;border-radius:8px;border:1px solid #888;cursor:pointer}
button[value=approve]{background:#1b1b1f;color:#fff}</style></head><body><main>${body}</main></body></html>`);
  }
  errorPage(res, status, message) {
    this.page(res, status, "Edu authorization", `<h1>Edu could not authorize this client</h1><p class="error">${escapeHtml(message)}</p><p>Start the connection again from your MCP client.</p>`);
  }
  access(scope) {
    const policy = grantPolicy(this.opts.policy, scope);
    if (policy.readonly) return "Read-only: recall, read and brief. No writes, no agents.";
    if (policy.writeFolders?.length) return `Read and write, writes only in: ${policy.writeFolders.join(", ")}`;
    return "Read and write anywhere in the brain, including starting agents";
  }
  consent(res, pending, error) {
    const csrf = newSecret("", 32);
    this.prunePending();
    this.pending.set(csrf, pending);
    const { client } = pending;
    const cheil = this.opts.profile.id === "cheil";
    const origin = client.source === "metadata" ? new URL(client.id).host : void 0;
    const who = client.name ? escapeHtml(client.name) : "<em>unnamed client</em>";
    const notes = pending.notes.map((note) => `<p class="warn">${escapeHtml(note)}</p>`).join("");
    const body = `<h1>Allow ${who} to use your Edu brain?</h1>
${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
<dl>
<dt>Client</dt><dd>${who}${origin ? ` <small>(metadata hosted at <code>${escapeHtml(origin)}</code>)</small>` : " <small>(registered with this server)</small>"}</dd>
<dt>Client ID</dt><dd><code>${escapeHtml(client.id)}</code></dd>
<dt>Redirects to</dt><dd><code>${escapeHtml(pending.redirectUri)}</code></dd>
<dt>Profile</dt><dd>${escapeHtml(this.opts.profile.id)}</dd>
<dt>Access</dt><dd>${escapeHtml(this.access(pending.scope))}</dd>
<dt>Stays signed in</dt><dd>${pending.scope.includes(SCOPE_OFFLINE) ? "Yes, with refresh tokens until revoked" : "No, about one hour"}</dd>
<dt>Scopes</dt><dd><code>${escapeHtml(pending.scope.join(" "))}</code></dd>
</dl>${notes}
${cheil ? '<p class="danger">This server serves the <strong>Cheil</strong> profile: work data. Approve only if this client is cleared for Cheil data.</p>' : ""}
<form method="post" action="${AUTHORIZE_PATH}">
<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<label for="approval_secret">Owner approval secret (printed where <code>edu mcp --http --oauth</code> started)</label>
<input type="password" id="approval_secret" name="approval_secret" autocomplete="off" autofocus>
${cheil ? '<label><input type="checkbox" name="approve_cheil" value="yes"> I approve sharing the Cheil profile with this client</label>' : ""}
<div class="actions"><button type="submit" name="decision" value="approve">Approve</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
    const secure = this.issuer.startsWith("https:") ? "; Secure" : "";
    this.page(res, error ? 403 : 200, "Authorize Edu access", body, {
      "set-cookie": `${BINDING_COOKIE}=${pending.binding}; Path=${AUTHORIZE_PATH}; HttpOnly; SameSite=Strict; Max-Age=${CONSENT_TTL_MS / 1e3}${secure}`
    });
  }
  prunePending() {
    const now = this.now();
    for (const [key, entry] of this.pending) if (entry.expiresAt <= now) this.pending.delete(key);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value);
  }
  async authorizePage(req, res, query) {
    let client;
    let redirectUri;
    try {
      const clientId = single(query, "client_id");
      if (!clientId) return this.errorPage(res, 400, "client_id is missing.");
      client = await this.resolveClient(clientId);
      if (!client) return this.errorPage(res, 400, "Unknown client_id: register the client first.");
      redirectUri = single(query, "redirect_uri");
      if (!redirectUri) return this.errorPage(res, 400, "redirect_uri is missing.");
      if (!redirectMatches(client.redirectUris, redirectUri)) return this.errorPage(res, 400, "redirect_uri is not registered for this client.");
    } catch (error) {
      if (error instanceof OAuthError) return this.errorPage(res, 400, error.message);
      throw error;
    }
    let state;
    try {
      state = single(query, "state");
      if (single(query, "response_type") !== "code") throw new OAuthError("unsupported_response_type", "response_type must be code");
      const challenge = single(query, "code_challenge");
      if (!challenge) throw new OAuthError("invalid_request", "code_challenge is required (PKCE with S256)");
      if (single(query, "code_challenge_method") !== "S256") throw new OAuthError("invalid_request", "code_challenge_method must be S256");
      if (!PKCE.test(challenge)) throw new OAuthError("invalid_request", "code_challenge must be 43 to 128 base64url characters");
      const resource = single(query, "resource");
      if (resource !== void 0 && !this.sameResource(resource)) throw new OAuthError("invalid_target", `resource must be ${this.resource}`);
      if (!client.grantTypes.includes("authorization_code")) throw new OAuthError("unauthorized_client", "this client is not registered for the authorization code grant");
      if (this.opts.profile.id === "cheil" && !this.opts.allowCheilHttp) throw new OAuthError("access_denied", "the cheil profile is not served over HTTP");
      const { scope, notes } = grantScopes(parseScopes(single(query, "scope") ?? SCOPE_READ), {
        policy: this.opts.policy,
        profile: this.opts.profile.id,
        refresh: client.grantTypes.includes("refresh_token")
      });
      const existing = cookie(req, BINDING_COOKIE);
      const binding = existing && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : newSecret("", 32);
      this.consent(res, { client, redirectUri, ...state !== void 0 ? { state } : {}, challenge, scope, notes, binding, expiresAt: this.now() + CONSENT_TTL_MS, attempts: 0 });
    } catch (error) {
      if (!(error instanceof OAuthError)) throw error;
      this.redirectWith(res, 302, redirectUri, { error: error.code, error_description: error.message, state });
    }
  }
  throttled() {
    const cutoff = this.now() - SECRET_FAILURE_WINDOW_MS;
    this.secretFailures = this.secretFailures.filter((at) => at > cutoff);
    return this.secretFailures.length >= MAX_SECRET_FAILURES;
  }
  async authorizeDecision(req, res) {
    if (!isForm(req)) return this.errorPage(res, 415, "The approval form must be posted as a form.");
    const origin = req.headers.origin;
    if (origin !== void 0 && origin !== new URL(this.issuer).origin) return this.errorPage(res, 403, "This approval did not come from Edu's consent page.");
    const site = req.headers["sec-fetch-site"];
    if (site !== void 0 && site !== "same-origin") return this.errorPage(res, 403, "This approval did not come from Edu's consent page.");
    let form;
    try {
      form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES));
    } catch (error) {
      if (error instanceof OAuthError) return this.errorPage(res, error.status, error.message);
      throw error;
    }
    let csrf;
    try {
      csrf = single(form, "csrf");
    } catch {
      return this.errorPage(res, 400, "The approval form was malformed.");
    }
    const pending = csrf ? this.pending.get(csrf) : void 0;
    if (csrf) this.pending.delete(csrf);
    if (!pending || pending.expiresAt <= this.now()) return this.errorPage(res, 400, "This approval request expired or was already used.");
    const binding = cookie(req, BINDING_COOKIE);
    if (!binding || !sameSecret(binding, pending.binding)) return this.errorPage(res, 403, "CSRF check failed: this approval was not started in this browser.");
    let decision, secret, cheil;
    try {
      decision = single(form, "decision");
      secret = single(form, "approval_secret");
      cheil = single(form, "approve_cheil");
    } catch {
      return this.errorPage(res, 400, "The approval form was malformed.");
    }
    if (decision === "deny") return this.redirectWith(res, 303, pending.redirectUri, { error: "access_denied", error_description: "the owner denied access", state: pending.state });
    if (decision !== "approve") return this.errorPage(res, 400, "Choose Approve or Deny.");
    if (this.throttled()) return this.errorPage(res, 429, "Too many wrong approval secrets. Wait ten minutes and start again.");
    if (!sameSecret(secret ?? "", this.opts.approvalSecret)) {
      this.secretFailures.push(this.now());
      pending.attempts += 1;
      if (pending.attempts >= MAX_SECRET_ATTEMPTS) {
        return this.redirectWith(res, 303, pending.redirectUri, { error: "access_denied", error_description: "wrong owner approval secret", state: pending.state });
      }
      return this.consent(res, pending, "Wrong owner approval secret.");
    }
    if (this.opts.profile.id === "cheil") {
      if (!this.opts.allowCheilHttp) return this.redirectWith(res, 303, pending.redirectUri, { error: "access_denied", error_description: "the cheil profile is not served over HTTP", state: pending.state });
      if (cheil !== "yes") return this.consent(res, pending, "Tick the Cheil approval to share the Cheil profile, or deny.");
    }
    const code = newSecret("edu_ac_");
    const now = this.now();
    for (const [key, entry] of this.codes) if (entry.expiresAt + CONSENT_TTL_MS <= now) this.codes.delete(key);
    while (this.codes.size >= MAX_CODES) this.codes.delete(this.codes.keys().next().value);
    this.codes.set(hashSecret(code), {
      clientId: pending.client.id,
      redirectUri: pending.redirectUri,
      challenge: pending.challenge,
      resource: this.resource,
      scope: pending.scope,
      profile: this.opts.profile.id,
      expiresAt: now + AUTHORIZATION_CODE_TTL_MS,
      used: false
    });
    this.redirectWith(res, 303, pending.redirectUri, { code, state: pending.state });
  }
  /**
   * Client authentication at the token and revocation endpoints: `none`, `client_secret_post` or
   * `client_secret_basic`. A client must use the method it registered, and exactly one: Basic credentials and a form
   * `client_secret` together are refused (RFC 6749 §2.3).
   */
  async authenticateClient(req, form) {
    const basic = basicCredentials(req.headers.authorization);
    const formId = single(form, "client_id");
    const formSecret = single(form, "client_secret");
    if (basic && formSecret !== void 0) throw new OAuthError("invalid_request", "send client credentials once: HTTP Basic or client_secret, not both");
    if (basic && formId !== void 0 && formId !== basic.id) throw new OAuthError("invalid_client", "client_id does not match the HTTP Basic credentials", 401, BASIC_CHALLENGE);
    const clientId = basic?.id ?? formId;
    const challenge = basic ? BASIC_CHALLENGE : void 0;
    if (!clientId) throw new OAuthError("invalid_client", "client_id is missing", 401, challenge);
    let client;
    try {
      client = await this.resolveClient(clientId);
    } catch (error) {
      if (error instanceof OAuthError) throw new OAuthError("invalid_client", error.message, 401, challenge);
      throw error;
    }
    if (!client) throw new OAuthError("invalid_client", "unknown client", 401, challenge);
    const used = basic ? "client_secret_basic" : formSecret !== void 0 ? "client_secret_post" : "none";
    if (client.authMethod === "none") {
      if (used !== "none") throw new OAuthError("invalid_client", "this is a public client; send no client secret", 401, challenge);
      return client;
    }
    if (used !== client.authMethod) throw new OAuthError("invalid_client", `this client authenticates with ${client.authMethod}`, 401, client.authMethod === "client_secret_basic" ? BASIC_CHALLENGE : void 0);
    const secret = basic?.secret ?? formSecret ?? "";
    if (!client.secretHash || !sameHash(client.secretHash, secret)) throw new OAuthError("invalid_client", "client authentication failed", 401, challenge);
    return client;
  }
  /** New tokens for a grant. Synchronous on purpose: callers store them before anything else can interleave. */
  issue(client, family, scope, resource) {
    const now = this.now();
    const access = newSecret("edu_at_");
    const base = { family, client_id: client.id, scope, resource, profile: this.opts.profile.id };
    const entries = [[access, { kind: "access", ...base, expires_at: now + ACCESS_TOKEN_TTL_MS }]];
    const body = { access_token: access, token_type: "Bearer", expires_in: ACCESS_TOKEN_TTL_MS / 1e3, scope: scope.join(" ") };
    if (scope.includes(SCOPE_OFFLINE) && client.grantTypes.includes("refresh_token")) {
      const refresh = newSecret("edu_rt_");
      entries.push([refresh, { kind: "refresh", ...base, expires_at: now + REFRESH_TOKEN_TTL_MS }]);
      body.refresh_token = refresh;
    }
    return { body, entries };
  }
  async token(req, res) {
    if (!isForm(req)) throw new OAuthError("invalid_request", "send application/x-www-form-urlencoded");
    const form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES));
    const client = await this.authenticateClient(req, form);
    const grantType = single(form, "grant_type");
    const resource = single(form, "resource");
    if (resource !== void 0 && !this.sameResource(resource)) throw new OAuthError("invalid_target", `resource must be ${this.resource}`);
    if (grantType === "authorization_code") {
      const code = single(form, "code");
      const redirectUri = single(form, "redirect_uri");
      const verifier = single(form, "code_verifier");
      if (!code) throw new OAuthError("invalid_request", "code is missing");
      if (!verifier) throw new OAuthError("invalid_request", "code_verifier is required (PKCE)");
      const key = hashSecret(code);
      const record = this.codes.get(key);
      if (!record) throw new OAuthError("invalid_grant", "unknown or expired authorization code");
      if (record.used) {
        record.replayed = true;
        if (record.family) await this.revokeGrant(record.family);
        throw new OAuthError("invalid_grant", "authorization code was already used; the tokens it issued are revoked");
      }
      if (record.expiresAt <= this.now()) {
        this.codes.delete(key);
        throw new OAuthError("invalid_grant", "authorization code expired");
      }
      if (record.clientId !== client.id) {
        this.codes.delete(key);
        throw new OAuthError("invalid_grant", "authorization code was issued to another client");
      }
      if (redirectUri !== record.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri does not match the authorization request");
      if (!pkceMatches(verifier, record.challenge)) throw new OAuthError("invalid_grant", "code_verifier does not match the code_challenge");
      if (record.resource !== this.resource || record.profile !== this.opts.profile.id) throw new OAuthError("invalid_grant", "authorization code was issued for another resource");
      record.used = true;
      record.family = newSecret("fam_", 16);
      const { body, entries } = this.issue(client, record.family, record.scope, record.resource);
      try {
        await this.opts.store.addTokens(entries);
      } catch (error) {
        if (error instanceof StoreDurabilityError) {
          await this.revokeGrant(record.family).catch(() => void 0);
          throw new OAuthError("server_error", "the tokens could not be saved durably and were revoked; start the authorization again", 500);
        }
        if (record.replayed) this.codes.delete(key);
        else {
          record.used = false;
          delete record.family;
        }
        throw new OAuthError("server_error", "the tokens could not be saved; try again", 500);
      }
      return json(res, 200, body);
    }
    if (grantType === "refresh_token") {
      const value = single(form, "refresh_token");
      if (!value) throw new OAuthError("invalid_request", "refresh_token is missing");
      const requested = single(form, "scope");
      const narrowed = requested === void 0 ? void 0 : parseScopes(requested);
      let body = {};
      const outcome = await this.opts.store.consumeRefresh(value, {
        check: (record) => {
          if (record.client_id !== client.id) throw new OAuthError("invalid_grant", "refresh token was issued to another client");
          if (record.resource !== this.resource || record.profile !== this.opts.profile.id) throw new OAuthError("invalid_grant", "refresh token was issued for another resource");
        },
        successors: (record) => {
          let scope = record.scope;
          if (narrowed) {
            const extra = narrowed.filter((item) => !record.scope.includes(item));
            if (extra.length) throw new OAuthError("invalid_scope", `refresh cannot add scopes: ${extra.join(" ")}`);
            scope = [.../* @__PURE__ */ new Set([SCOPE_READ, `${PROFILE_PREFIX}${this.opts.profile.id}`, ...narrowed])];
          }
          const issued = this.issue(client, record.family, scope, record.resource);
          body = issued.body;
          return issued.entries;
        }
      });
      if (outcome.status === "unknown") throw new OAuthError("invalid_grant", "unknown, expired or revoked refresh token");
      if (outcome.status === "reused") {
        this.opts.onGrantChanged?.(outcome.family);
        throw new OAuthError("invalid_grant", "refresh token reuse detected; every token of this authorization is revoked");
      }
      this.opts.onGrantChanged?.(outcome.record.family, String(body.scope).split(" "));
      return json(res, 200, body);
    }
    throw new OAuthError("unsupported_grant_type", "grant_type must be authorization_code or refresh_token");
  }
  async revoke(req, res) {
    if (!isForm(req)) throw new OAuthError("invalid_request", "send application/x-www-form-urlencoded");
    const form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES));
    const client = await this.authenticateClient(req, form);
    const value = single(form, "token");
    if (!value) throw new OAuthError("invalid_request", "token is missing");
    const record = this.opts.store.token(value);
    if (record && record.client_id === client.id) {
      if (record.kind === "refresh") await this.revokeGrant(record.family);
      else {
        try {
          await this.opts.store.revokeToken(value);
        } finally {
          this.opts.onGrantChanged?.(record.family);
        }
      }
    }
    await this.opts.store.settle();
    res.writeHead(200, NO_STORE);
    res.end();
  }
  /** Revokes every token of a grant, then lets the HTTP server close its sessions. */
  async revokeGrant(family) {
    try {
      await this.opts.store.revokeFamily(family);
    } finally {
      this.opts.onGrantChanged?.(family);
    }
  }
  async register(req, res) {
    if (!isJson(req)) throw new OAuthError("invalid_client_metadata", "send application/json");
    const full = () => new OAuthError("invalid_client_metadata", `this server holds its maximum of ${MAX_CLIENTS} registered clients`, 403);
    if (this.opts.store.clientCount() >= MAX_CLIENTS) throw full();
    let meta;
    try {
      meta = JSON.parse(await readBody(req, MAX_REGISTRATION_BYTES));
    } catch (error) {
      if (error instanceof OAuthError) throw error;
      throw new OAuthError("invalid_client_metadata", "body is not JSON");
    }
    if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new OAuthError("invalid_client_metadata", "body must be a JSON object");
    const redirectUris = redirectUrisOf(meta.redirect_uris);
    const method = meta.token_endpoint_auth_method ?? "none";
    if (!AUTH_METHODS.includes(method)) throw new OAuthError("invalid_client_metadata", `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(", ")}`);
    const authMethod = method;
    if (meta.response_types !== void 0 && (!Array.isArray(meta.response_types) || meta.response_types.some((item) => item !== "code"))) {
      throw new OAuthError("invalid_client_metadata", 'response_types must be ["code"]');
    }
    const grantTypes = grantTypesOf(meta.grant_types, "invalid_client_metadata");
    const name = cleanName(meta.client_name);
    const clientId = newSecret("edu_client_", 16);
    const secret = authMethod === "none" ? void 0 : newSecret("edu_cs_");
    const issuedAt = Math.floor(this.now() / 1e3);
    const added = await this.opts.store.addClient({
      client_id: clientId,
      ...secret ? { client_secret_hash: hashSecret(secret) } : {},
      redirect_uris: redirectUris,
      ...name ? { client_name: name } : {},
      token_endpoint_auth_method: authMethod,
      grant_types: grantTypes,
      issued_at: issuedAt
    }, MAX_CLIENTS);
    if (!added) throw full();
    json(res, 201, {
      client_id: clientId,
      ...secret ? { client_secret: secret, client_secret_expires_at: 0 } : {},
      client_id_issued_at: issuedAt,
      redirect_uris: redirectUris,
      ...name ? { client_name: name } : {},
      token_endpoint_auth_method: authMethod,
      grant_types: grantTypes,
      response_types: ["code"]
    });
  }
};

// src/mcp/http.ts
var DEFAULT_HTTP_HOST = "127.0.0.1";
var DEFAULT_HTTP_PORT = 8787;
var MCP_PATH = "/mcp";
var PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
var MAX_HTTP_SESSIONS = 16;
var SESSION_IDLE_MS = 30 * 6e4;
var SHUTDOWN_DRAIN_MS = 5e3;
var REVALIDATE_MS = 5e3;
var MCP_METHODS = ["GET", "POST", "DELETE"];
var CORS_ALLOW_HEADERS = "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID";
var CORS_EXPOSE_HEADERS = "Mcp-Session-Id, WWW-Authenticate";
var NOT_AN_AUTHORITY = /[@/\\?#\s\p{Cc}]/u;
function isLoopbackHost(host) {
  if (NOT_AN_AUTHORITY.test(host.trim())) return false;
  const bare = host.trim().replace(/^\[(.*)\]$/, "$1").toLowerCase();
  if (bare === "localhost" || bare === "::1") return true;
  return isIP2(bare) === 4 && bare.startsWith("127.");
}
function assertBindAllowed(host, allowRemote, token, oauthOrFlag = false, remoteFlagArg = "--allow-remote") {
  const oauth = typeof oauthOrFlag === "boolean" ? oauthOrFlag : false;
  const remoteFlag = typeof oauthOrFlag === "string" ? oauthOrFlag : remoteFlagArg;
  if (isLoopbackHost(host)) return;
  if (!allowRemote) throw new Error(`Refusing to bind ${host}: it is not a loopback address. Pass --allow-remote (or --remote <host>) and set EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE to serve the brain beyond this machine.`);
  if (!token && !oauth) throw new Error(`Refusing to bind ${host}: ${remoteFlag} needs a Bearer token in EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE (at least 32 characters, no whitespace), or --oauth.`);
}
function assertProfileAllowed(profile, allowCheilHttp) {
  if (profile.id === "cheil" && !allowCheilHttp) throw new Error("Refusing to serve the cheil profile over HTTP. Pass --allow-cheil-http only if this endpoint is approved for Cheil work data.");
}
function httpsUrl(value, name) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL`);
  }
  const local = url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (url.protocol !== "https:" && !local) throw new Error(`${name} must use https (http only on loopback)`);
  if (url.username || url.password) throw new Error(`${name} must not carry credentials`);
  if (url.hash) throw new Error(`${name} must not have a fragment`);
  return url;
}
function oauthDiscovery(env, endpoint) {
  const issuer = env.EDU_OAUTH_ISSUER?.trim();
  if (!issuer) return void 0;
  const issuerUrl = httpsUrl(issuer, "EDU_OAUTH_ISSUER");
  if (issuerUrl.search) throw new Error("EDU_OAUTH_ISSUER must not have a query");
  const resource = httpsUrl(env.EDU_OAUTH_RESOURCE?.trim() || endpoint, "EDU_OAUTH_RESOURCE");
  return { issuer, resource: resource.href };
}
function protectedResourceMetadata(discovery) {
  return {
    resource: discovery.resource,
    authorization_servers: [discovery.issuer],
    ...discovery.scopes ? { scopes_supported: discovery.scopes } : {},
    bearer_methods_supported: ["header"],
    resource_name: "Edu"
  };
}
function builtInIssuer(value) {
  const url = httpsUrl(value.trim(), "--oauth-issuer");
  if (url.search || url.pathname !== "/" && url.pathname !== "") throw new Error("--oauth-issuer must be an origin, with no path or query (e.g. https://edu.example.ts.net)");
  return url.origin;
}
function metadataUrl(resource) {
  const url = new URL(resource);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return `${url.origin}${PROTECTED_RESOURCE_PATH}${path}`;
}
function sendJson(res, status, body, headers = {}) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}
var rpcError = (res, status, message, headers) => sendJson(res, status, { jsonrpc: "2.0", error: { code: -32e3, message }, id: null }, headers);
var bareAuthority = (url) => !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
function hostnameOf(value) {
  if (!value || NOT_AN_AUTHORITY.test(value)) return void 0;
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i.test(value)) return void 0;
  let url;
  try {
    url = new URL(`http://${value}`);
  } catch {
    return void 0;
  }
  return bareAuthority(url) ? url.hostname : void 0;
}
function originHostname(value) {
  return parseOrigin(value)?.hostname;
}
function parseOrigin(value) {
  if (!value || /[@\\?#\s\p{Cc}]/u.test(value)) return void 0;
  let url;
  try {
    url = new URL(value);
  } catch {
    return void 0;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:" || !bareAuthority(url)) return void 0;
  return value.toLowerCase() === `${url.protocol}//${url.host}` ? url : void 0;
}
function parseCorsOrigin(value) {
  if (value === void 0) return void 0;
  const trimmed = value.trim();
  if (trimmed === "*") throw new Error("--cors-origin must name one origin; * is refused");
  const url = parseOrigin(trimmed);
  if (!url) throw new Error(`--cors-origin must be an origin like https://app.example (scheme, host, optional port), got "${value}"`);
  return `${url.protocol}//${url.host}`;
}
function loopbackRequest(req, issuer, corsOrigin) {
  const allowed = (hostname) => isLoopbackHost(hostname) || issuer !== void 0 && hostname === issuer.hostname;
  const host = typeof req.headers.host === "string" ? hostnameOf(req.headers.host) : void 0;
  if (!host || !allowed(host)) return false;
  const origin = req.headers.origin;
  if (origin === void 0) return true;
  if (corsOrigin !== void 0 && origin.toLowerCase() === corsOrigin) return true;
  const url = parseOrigin(origin);
  if (!url) return false;
  return isLoopbackHost(url.hostname) || issuer !== void 0 && url.origin === issuer.origin;
}
function calledTools(body) {
  const messages = Array.isArray(body) ? body : [body];
  return messages.flatMap((message) => {
    const m = message;
    return m && m.method === "tools/call" && typeof m.params?.name === "string" ? [m.params.name] : [];
  });
}
var MAX_MCP_BODY_BYTES = 4 * 1024 * 1024;
async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_MCP_BODY_BYTES) return { ok: false, status: 413, message: "Request body too large" };
    chunks.push(chunk);
  }
  try {
    return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  } catch {
    return { ok: false, status: 400, message: "Parse error: Invalid JSON" };
  }
}
async function resolveServedBrain(cwd, env, project) {
  if (project) {
    const selection = await selectWorkspace(project, env, cwd, { create: false });
    return { locations: selection.locations, workspace: selection.root ?? "global", eduMdPath: join2(selection.locations[0].root, "EDU.md") };
  }
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, eduMdPath: join2(locations[0].root, "EDU.md") };
}
async function physicalPath(path) {
  const absolute = resolve(path);
  const missing = [];
  let current = absolute;
  while (true) {
    try {
      return join2(await realpath(current), ...missing.reverse());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname2(current);
      if (parent === current) return absolute;
      missing.push(basename(current));
      current = parent;
    }
  }
}
async function declaredProfile(root) {
  let text;
  try {
    text = await readFile2(join2(root, "profile.json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
    throw new Error(`Refusing to serve ${root}: its profile.json cannot be read`);
  }
  try {
    const id = JSON.parse(text.replace(/^\uFEFF/, "")).id;
    return typeof id === "string" ? id : "invalid";
  } catch {
    return "invalid";
  }
}
function selfAndAncestors(path) {
  const out = [path];
  for (let parent = dirname2(path); parent !== out.at(-1); parent = dirname2(parent)) out.push(parent);
  return out;
}
async function assertBrainsBelongToProfile(locations, profile, isForeignPath, extra = []) {
  const refuse = (what) => new Error(`Refusing to serve ${what} over HTTP: it belongs to another profile than ${profile.id}`);
  for (const location of locations) {
    const physicalRoot = await physicalPath(location.root);
    const physicalBrain = await physicalPath(brainPath(location));
    for (const [spelled, physical] of [[location.root, physicalRoot], [brainPath(location), physicalBrain]]) {
      if (isForeignPath(resolve(spelled)) || isForeignPath(physical)) throw refuse(`the ${location.scope} brain`);
    }
    const declared = await declaredProfile(physicalRoot);
    if (declared !== void 0 && declared !== profile.id) throw refuse(`the ${location.scope} brain`);
    const holders = /* @__PURE__ */ new Set([...selfAndAncestors(dirname2(physicalRoot)), ...selfAndAncestors(dirname2(physicalBrain))]);
    for (const folder of holders) {
      const id = await declaredProfile(folder);
      if ((id === "personal" || id === "cheil") && id !== profile.id) throw refuse(`the ${location.scope} brain`);
    }
  }
  for (const path of extra) {
    if (isForeignPath(resolve(path)) || isForeignPath(await physicalPath(path))) throw refuse("the --instructions file");
  }
}
var policyKey = (policy) => JSON.stringify([policy.readonly, [...policy.writeFolders ?? []].sort()]);
async function startHttpServer(opts) {
  const env = opts.env ?? process.env;
  const rawHost = opts.host?.trim() || DEFAULT_HTTP_HOST;
  const bareHost = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  const host = rawHost !== bareHost && isIP2(bareHost) === 6 ? bareHost : rawHost;
  const port = opts.port ?? DEFAULT_HTTP_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got ${String(port)}`);
  if (!opts.policy) throw new Error("HTTP MCP needs an explicit tool policy");
  const token = await loadToken(env, opts.tokenSource);
  const oauthOptions = opts.oauth;
  if (oauthOptions && env.EDU_OAUTH_ISSUER?.trim()) throw new Error("EDU_OAUTH_ISSUER points clients at an external authorization server; unset it to use --oauth");
  assertBindAllowed(host, Boolean(opts.allowRemote), token, Boolean(oauthOptions), opts.remoteFlag);
  const loopback = isLoopbackHost(host);
  const fixedIssuer = oauthOptions?.issuer ? builtInIssuer(oauthOptions.issuer) : void 0;
  if (oauthOptions && !loopback && !fixedIssuer) throw new Error(`--oauth on ${host} needs --oauth-issuer: the https origin clients reach this server at`);
  const providedSecret = !oauthOptions ? void 0 : oauthOptions.approvalSecret !== void 0 ? validateApprovalSecret(oauthOptions.approvalSecret, "the approval secret") : await loadSecret(env, "EDU_OAUTH_APPROVAL_SECRET", validateApprovalSecret, opts.tokenSource);
  const approvalSecret = oauthOptions ? providedSecret ?? newSecret("", 24) : void 0;
  const profile = opts.profile;
  if (profile?.id !== "personal" && profile?.id !== "cheil") throw new Error("HTTP MCP needs the session profile of the served home");
  if (typeof opts.isForeignPath !== "function") throw new Error("HTTP MCP needs the profile path guard of the served home");
  assertProfileAllowed(profile, Boolean(opts.allowCheilHttp));
  const corsOrigin = parseCorsOrigin(opts.corsOrigin);
  const toolProfile = opts.toolProfile ?? env.EDU_MCP_PROFILE ?? "full";
  if (toolProfile !== "full" && toolProfile !== "memory") throw new Error("Unknown MCP tool profile; use full or memory");
  oauthDiscovery(env, "http://127.0.0.1/mcp");
  const cwd = opts.cwd ?? process.cwd();
  const project = opts.project?.trim() || env.EDU_PROJECT?.trim() || void 0;
  const served = await resolveServedBrain(cwd, env, project);
  await assertBrainsBelongToProfile(served.locations, profile, opts.isForeignPath, opts.instructionsPath ? [opts.instructionsPath] : []);
  const store = oauthOptions ? await OAuthStore.open(profile.home, { ...oauthOptions.now ? { now: oauthOptions.now } : {}, ...oauthOptions.storeIo ? { io: oauthOptions.storeIo } : {} }) : void 0;
  const closeStore = () => store?.close().catch(() => void 0);
  const readonly = opts.policy.readonly;
  try {
    if (!readonly) await openBrain(served.locations, { agent: identifyAgent({ env }) }).init(served.locations[0]);
  } catch (error) {
    await closeStore();
    throw error;
  }
  const releaseCache = readonly ? suspendNoteCacheSaves() : () => void 0;
  let instructions;
  try {
    instructions = await loadInstructions({ explicit: opts.instructionsPath, fallback: served.eduMdPath });
  } catch (error) {
    releaseCache();
    await closeStore();
    throw error;
  }
  const access = opts.policy.readonly ? "read-only" : opts.policy.writeFolders?.length ? `read-write in ${opts.policy.writeFolders.join(", ")}` : "read-write";
  const capabilities = () => {
    const base = getCapabilities();
    return JSON.stringify({ ...base, toolProfile, limitations: [...base.limitations, `Served over HTTP, ${access}; MCP roots do not change the workspace`] });
  };
  let toolsRunning = 0;
  let toolsIdle = [];
  const trackCall = async (run) => {
    toolsRunning++;
    try {
      return await run();
    } finally {
      if (--toolsRunning === 0) {
        const waiting = toolsIdle;
        toolsIdle = [];
        waiting.forEach((done) => done());
      }
    }
  };
  const newServer = (policy) => createEduMcpServer({
    locations: served.locations,
    now: opts.now,
    env,
    workspace: served.workspace,
    capabilities,
    toolProfile,
    policy,
    instructions,
    workspaceLocked: true,
    eduMdPath: served.eduMdPath,
    trackCall,
    ...opts.crewOptions ? { crewOptions: opts.crewOptions } : {}
  });
  const sessions = /* @__PURE__ */ new Map();
  let reserved = 0;
  let pending = 0;
  let drained = [];
  let closing = false;
  const settle = () => {
    if (--pending === 0) {
      const waiting = drained;
      drained = [];
      waiting.forEach((done) => done());
    }
  };
  const idleMs = opts.idleMs ?? SESSION_IDLE_MS;
  const closeSession = (id, session) => {
    sessions.delete(id);
    void session.server.close().catch(() => void 0);
  };
  const callerKey = (family, scope) => `oauth:${family}:${policyKey(grantPolicy(opts.policy, scope))}`;
  const stillCaller = (bearer, key) => {
    const grant = authServer?.authenticate(bearer);
    return grant !== void 0 && callerKey(grant.family, grant.scope) === key;
  };
  const familyOf = (key) => key.startsWith("oauth:") ? key.slice("oauth:".length, key.indexOf(":", "oauth:".length)) : void 0;
  const revalidate = () => {
    if (!authServer) return;
    for (const [id, session] of sessions) {
      const family = familyOf(session.caller);
      if (family === void 0) continue;
      for (const [res, bearer] of session.streams) if (bearer !== void 0 && !stillCaller(bearer, session.caller)) res.end();
      if (!authServer.liveScopes(family).some((scope) => callerKey(family, scope) === session.caller)) closeSession(id, session);
    }
  };
  const grantChanged = () => revalidate();
  let discovery;
  let authServer;
  let issuerUrl;
  const challenge = (error) => {
    const parts = ['realm="edu"'];
    if (error) parts.push(`error="${error}"`);
    if (discovery) parts.push(`resource_metadata="${metadataUrl(discovery.resource)}"`);
    if (authServer) parts.push(`scope="${SCOPE_READ} ${SCOPE_OFFLINE}"`);
    return { "www-authenticate": `Bearer ${parts.join(", ")}` };
  };
  const identify = (req) => {
    if (!token && !authServer) return { key: "open", policy: opts.policy };
    const presented = bearerToken(req.headers.authorization);
    if (presented === void 0) return void 0;
    if (token && secretsMatch(presented, token)) return { key: "static", policy: opts.policy };
    const grant = authServer?.authenticate(presented);
    if (!grant) return "invalid";
    const policy = grantPolicy(opts.policy, grant.scope);
    return { key: callerKey(grant.family, grant.scope), policy, scope: grant.scope, family: grant.family, bearer: presented };
  };
  const handle = async (req, res) => {
    if (loopback && !loopbackRequest(req, issuerUrl, corsOrigin)) return rpcError(res, 403, "Forbidden: this server answers loopback requests only");
    const url2 = new URL(req.url ?? "/", "http://edu.invalid");
    const path = url2.pathname;
    const method = req.method ?? "GET";
    const cors = corsOrigin !== void 0 && req.headers.origin?.toLowerCase() === corsOrigin;
    if (cors) {
      res.setHeader("access-control-allow-origin", corsOrigin);
      res.setHeader("access-control-expose-headers", CORS_EXPOSE_HEADERS);
      res.setHeader("vary", "Origin");
    }
    const metadata = path === PROTECTED_RESOURCE_PATH || path === `${PROTECTED_RESOURCE_PATH}${MCP_PATH}`;
    if (method === "OPTIONS" && corsOrigin !== void 0) {
      if (path !== MCP_PATH && !(metadata && discovery) && !authServer?.handles(path)) return sendJson(res, 404, { error: "not_found" });
      if (!cors) return sendJson(res, 403, { error: "origin_not_allowed" });
      res.writeHead(204, {
        "access-control-allow-methods": (metadata ? ["GET", "HEAD", "OPTIONS"] : [...MCP_METHODS, "OPTIONS"]).join(", "),
        "access-control-allow-headers": CORS_ALLOW_HEADERS,
        "access-control-max-age": "600",
        "cache-control": "no-store"
      });
      return res.end();
    }
    if (metadata) {
      if (!discovery || req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 404, { error: "not_found" });
      return sendJson(res, 200, protectedResourceMetadata(discovery));
    }
    if (authServer?.handles(path)) return authServer.handle(req, res, url2);
    if (path !== MCP_PATH) return sendJson(res, 404, { error: "not_found" });
    if (!MCP_METHODS.includes(method)) {
      return rpcError(res, 405, "Method not allowed", { allow: [...MCP_METHODS, ...corsOrigin !== void 0 ? ["OPTIONS"] : []].join(", ") });
    }
    const caller = identify(req);
    if (caller === void 0) return rpcError(res, 401, "Unauthorized", challenge());
    if (caller === "invalid") return rpcError(res, 401, "Unauthorized", challenge("invalid_token"));
    const header = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(header) ? header[0] : header;
    let session;
    if (sessionId) {
      session = sessions.get(sessionId);
      if (!session || session.caller !== caller.key) return rpcError(res, 404, "Session not found");
      const used = session;
      used.active += 1;
      used.lastSeen = Date.now();
      res.on("error", () => void 0);
      res.once("close", () => {
        used.active -= 1;
        used.lastSeen = Date.now();
        used.streams.delete(res);
      });
    } else if (method !== "POST") return rpcError(res, 400, "Bad Request: Mcp-Session-Id header is required");
    let parsed;
    if (caller.scope && method === "POST" && !opts.policy.readonly) {
      const read = await readJsonBody(req);
      if (!read.ok) return sendJson(res, read.status, { jsonrpc: "2.0", error: { code: -32700, message: read.message }, id: null });
      parsed = { body: read.body };
      const scope = caller.scope;
      const blocked = calledTools(read.body).find((tool) => !scopeAllowsTool(scope, tool, opts.policy));
      if (blocked) {
        return rpcError(res, 403, `Forbidden: ${blocked} needs the ${SCOPE_WRITE} scope`, {
          "www-authenticate": `Bearer realm="edu", error="insufficient_scope", scope="${SCOPE_READ} ${SCOPE_WRITE} ${SCOPE_OFFLINE}", resource_metadata="${metadataUrl(discovery.resource)}"`
        });
      }
    }
    if (caller.bearer !== void 0 && !stillCaller(caller.bearer, caller.key)) return rpcError(res, 401, "Unauthorized", challenge("invalid_token"));
    if (session) {
      if (sessions.get(sessionId) !== session) return rpcError(res, 404, "Session not found");
      session.streams.set(res, caller.bearer);
      return session.transport.handleRequest(req, res, parsed?.body);
    }
    if (sessions.size + reserved >= MAX_HTTP_SESSIONS) return rpcError(res, 503, "Too many open MCP sessions; close one and retry");
    reserved += 1;
    let initialized = false;
    try {
      const server = newServer(caller.policy);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id2) => {
          initialized = true;
          reserved -= 1;
          sessions.set(id2, { transport, server, lastSeen: Date.now(), caller: caller.key, active: 0, streams: /* @__PURE__ */ new Map() });
        },
        onsessionclosed: (id2) => {
          sessions.delete(id2);
        }
      });
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId);
      };
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed?.body);
      const id = transport.sessionId;
      if (id && caller.bearer !== void 0 && !stillCaller(caller.bearer, caller.key)) sessions.delete(id);
      if (!id || !sessions.has(id)) await server.close();
    } finally {
      if (!initialized) reserved -= 1;
    }
  };
  const http = createServer((req, res) => {
    if (closing) {
      res.setHeader("connection", "close");
      return rpcError(res, 503, "Server is shutting down");
    }
    if (req.method !== "GET") {
      pending++;
      res.once("close", settle);
    }
    handle(req, res).catch(() => {
      if (!res.headersSent) rpcError(res, 500, "Internal server error");
      else res.end();
    });
  });
  try {
    await new Promise((resolveListen, rejectListen) => {
      http.once("error", rejectListen);
      http.listen(port, host, () => {
        http.off("error", rejectListen);
        resolveListen();
      });
    });
  } catch (error) {
    releaseCache();
    await closeStore();
    throw error;
  }
  const address = http.address();
  const boundPort = typeof address === "object" && address ? address.port : port;
  const urlHost = isIP2(host) === 6 ? `[${host}]` : host;
  const url = `http://${urlHost}:${boundPort}${MCP_PATH}`;
  let oauth;
  try {
    if (oauthOptions && store && approvalSecret) {
      const issuer = fixedIssuer ?? `http://${urlHost}:${boundPort}`;
      const resource = `${issuer}${MCP_PATH}`;
      issuerUrl = fixedIssuer ? new URL(fixedIssuer) : void 0;
      discovery = { issuer, resource, scopes: scopesSupported(profile, opts.policy) };
      authServer = new OAuthServer({
        issuer,
        resource,
        approvalSecret,
        profile,
        allowCheilHttp: Boolean(opts.allowCheilHttp),
        policy: opts.policy,
        store,
        onGrantChanged: grantChanged,
        ...oauthOptions.now ? { now: oauthOptions.now } : {},
        ...oauthOptions.fetchClientMetadata ? { fetchClientMetadata: oauthOptions.fetchClientMetadata } : {}
      });
      oauth = { issuer, resource, approvalSecret, generatedSecret: providedSecret === void 0 };
    } else discovery = oauthDiscovery(env, url);
  } catch (error) {
    releaseCache();
    await new Promise((done) => http.close(() => done()));
    await closeStore();
    throw error;
  }
  const revalidator = setInterval(revalidate, opts.revalidateMs ?? REVALIDATE_MS);
  revalidator.unref();
  const sweep = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const [id, session] of sessions) {
      if (session.active > 0 || session.lastSeen >= cutoff) continue;
      closeSession(id, session);
    }
  }, Math.min(idleMs, 6e4));
  sweep.unref();
  let closed;
  const shutdown = async () => {
    closing = true;
    clearInterval(sweep);
    clearInterval(revalidator);
    const stopped = new Promise((done) => http.close(() => done()));
    http.closeIdleConnections();
    if (pending > 0) {
      await new Promise((done) => {
        const timer = setTimeout(done, opts.drainMs ?? SHUTDOWN_DRAIN_MS);
        timer.unref();
        drained.push(() => {
          clearTimeout(timer);
          done();
        });
      });
    }
    const open3 = [...sessions.values()];
    sessions.clear();
    await Promise.all(open3.map((session) => session.server.close().catch(() => void 0)));
    http.closeAllConnections();
    await stopped;
    if (toolsRunning > 0) await new Promise((done) => toolsIdle.push(done));
    releaseCache();
    await closeStore();
  };
  return {
    url,
    profile,
    http,
    ...oauth ? { oauth } : {},
    sessionCount: () => sessions.size,
    close() {
      closed ??= shutdown();
      return closed;
    }
  };
}
export {
  DEFAULT_HTTP_HOST,
  DEFAULT_HTTP_PORT,
  MAX_HTTP_SESSIONS,
  MCP_METHODS,
  MCP_PATH,
  PROTECTED_RESOURCE_PATH,
  REVALIDATE_MS,
  SESSION_IDLE_MS,
  SHUTDOWN_DRAIN_MS,
  assertBindAllowed,
  assertBrainsBelongToProfile,
  assertProfileAllowed,
  builtInIssuer,
  hostnameOf,
  isLoopbackHost,
  metadataUrl,
  oauthDiscovery,
  originHostname,
  parseCorsOrigin,
  parseOrigin,
  physicalPath,
  protectedResourceMetadata,
  startHttpServer
};
//# sourceMappingURL=http-YWPYF7OC.js.map