import {
  loadInstructions
} from "./chunk-3Y5TP5VF.js";
import {
  createEduMcpServer
} from "./chunk-NR5A2GB4.js";
import "./chunk-7ZXZRJ2Z.js";
import "./chunk-6PHQT7MX.js";
import {
  selectWorkspace
} from "./chunk-4PFA4K6T.js";
import "./chunk-ODJ5SLDI.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-CVMKEXYX.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-DUPZAXIO.js";
import {
  getCapabilities
} from "./chunk-VM2K73ZW.js";
import "./chunk-3DTKHKWX.js";
import {
  identifyAgent
} from "./chunk-H7MNQKTR.js";
import "./chunk-VMEXKWFI.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-BGW6FMNX.js";
import "./chunk-JSRG42I5.js";
import "./chunk-R37WVHIK.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  openBrain
} from "./chunk-ICQSSS7F.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-4I5C4YVQ.js";
import "./chunk-ICQNXX6J.js";
import "./chunk-AVXPB3LX.js";
import "./chunk-DPFVK5VF.js";
import "./chunk-OYME2TO2.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import {
  suspendNoteCacheSaves
} from "./chunk-TYL44YMH.js";
import "./chunk-BJ2FMJLF.js";
import {
  brainPath
} from "./chunk-TN77SU3F.js";
import "./chunk-4WUGZPWF.js";
import "./chunk-U76EFX5G.js";

// src/mcp/http.ts
import { randomUUID } from "crypto";
import { createServer } from "http";
import { readFile as readFile2, realpath } from "fs/promises";
import { isIP } from "net";
import { basename, dirname, join, resolve } from "path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

// src/mcp/auth.ts
import { createHash, timingSafeEqual } from "crypto";
import { readFile, stat } from "fs/promises";
var MIN_TOKEN_LENGTH = 32;
function validateToken(token, source) {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`${source} must be at least ${MIN_TOKEN_LENGTH} characters`);
  if (/\s/.test(token)) throw new Error(`${source} must not contain whitespace`);
  return token;
}
async function loadToken(env, source = {}) {
  const inline = env.EDU_MCP_TOKEN;
  const file = env.EDU_MCP_TOKEN_FILE?.trim();
  const hasInline = inline !== void 0 && inline !== "";
  if (hasInline && file) throw new Error("Set EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, not both");
  if (hasInline) return validateToken(inline, "EDU_MCP_TOKEN");
  if (!file) return void 0;
  const platform = source.platform ?? process.platform;
  if (platform !== "win32") {
    const mode = await (source.mode ?? (async (path) => (await stat(path)).mode))(file).catch(() => void 0);
    if (mode === void 0) throw new Error("EDU_MCP_TOKEN_FILE cannot be read");
    if (mode & 63) throw new Error("EDU_MCP_TOKEN_FILE must be readable only by its owner (chmod 600)");
  }
  let text;
  try {
    text = await (source.readFile ?? ((path) => readFile(path, "utf8")))(file);
  } catch {
    throw new Error("EDU_MCP_TOKEN_FILE cannot be read");
  }
  return validateToken(text.replace(/^\uFEFF/, "").replace(/\r?\n$/, ""), "EDU_MCP_TOKEN_FILE");
}
var digest = (value) => createHash("sha256").update(value, "utf8").digest();
function bearerMatches(header, token) {
  if (typeof header !== "string") return false;
  const presented = /^Bearer ([^\s]+)$/i.exec(header.trim())?.[1];
  if (!presented) return false;
  return timingSafeEqual(digest(presented), digest(token));
}

// src/mcp/http.ts
var DEFAULT_HTTP_HOST = "127.0.0.1";
var DEFAULT_HTTP_PORT = 8787;
var MCP_PATH = "/mcp";
var PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
var MAX_HTTP_SESSIONS = 16;
var SESSION_IDLE_MS = 30 * 6e4;
var SHUTDOWN_DRAIN_MS = 5e3;
var MCP_METHODS = ["GET", "POST", "DELETE"];
var CORS_ALLOW_HEADERS = "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID";
var CORS_EXPOSE_HEADERS = "Mcp-Session-Id, WWW-Authenticate";
var NOT_AN_AUTHORITY = /[@/\\?#\s\p{Cc}]/u;
function isLoopbackHost(host) {
  if (NOT_AN_AUTHORITY.test(host.trim())) return false;
  const bare = host.trim().replace(/^\[(.*)\]$/, "$1").toLowerCase();
  if (bare === "localhost" || bare === "::1") return true;
  return isIP(bare) === 4 && bare.startsWith("127.");
}
function assertBindAllowed(host, allowRemote, token) {
  if (isLoopbackHost(host)) return;
  if (!allowRemote) throw new Error(`Refusing to bind ${host}: it is not a loopback address. Pass --allow-remote and set EDU_MCP_TOKEN (or EDU_MCP_TOKEN_FILE) to serve the brain beyond this machine.`);
  if (!token) throw new Error(`Refusing to bind ${host}: --allow-remote needs a Bearer token in EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE (at least 32 characters, no whitespace).`);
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
    bearer_methods_supported: ["header"],
    resource_name: "Edu"
  };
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
function loopbackRequest(req, corsOrigin) {
  const host = req.headers.host ? hostnameOf(req.headers.host) : void 0;
  if (!host || !isLoopbackHost(host)) return false;
  const origin = req.headers.origin;
  if (origin === void 0) return true;
  if (corsOrigin !== void 0 && origin.toLowerCase() === corsOrigin) return true;
  const hostname = originHostname(origin);
  return hostname !== void 0 && isLoopbackHost(hostname);
}
async function resolveServedBrain(cwd, env, project) {
  if (project) {
    const selection = await selectWorkspace(project, env, cwd, { create: false });
    return { locations: selection.locations, workspace: selection.root ?? "global", eduMdPath: join(selection.locations[0].root, "EDU.md") };
  }
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, eduMdPath: join(locations[0].root, "EDU.md") };
}
async function physicalPath(path) {
  const absolute = resolve(path);
  const missing = [];
  let current = absolute;
  while (true) {
    try {
      return join(await realpath(current), ...missing.reverse());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname(current);
      if (parent === current) return absolute;
      missing.push(basename(current));
      current = parent;
    }
  }
}
async function declaredProfile(root) {
  let text;
  try {
    text = await readFile2(join(root, "profile.json"), "utf8");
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
  for (let parent = dirname(path); parent !== out.at(-1); parent = dirname(parent)) out.push(parent);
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
    const holders = /* @__PURE__ */ new Set([...selfAndAncestors(dirname(physicalRoot)), ...selfAndAncestors(dirname(physicalBrain))]);
    for (const folder of holders) {
      const id = await declaredProfile(folder);
      if ((id === "personal" || id === "cheil") && id !== profile.id) throw refuse(`the ${location.scope} brain`);
    }
  }
  for (const path of extra) {
    if (isForeignPath(resolve(path)) || isForeignPath(await physicalPath(path))) throw refuse("the --instructions file");
  }
}
async function startHttpServer(opts) {
  const env = opts.env ?? process.env;
  const host = opts.host?.trim() || DEFAULT_HTTP_HOST;
  const port = opts.port ?? DEFAULT_HTTP_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got ${String(port)}`);
  if (!opts.policy) throw new Error("HTTP MCP needs an explicit tool policy");
  const token = await loadToken(env, opts.tokenSource);
  assertBindAllowed(host, Boolean(opts.allowRemote), token);
  const loopback = isLoopbackHost(host);
  const profile = opts.profile;
  if (profile?.id !== "personal" && profile?.id !== "cheil") throw new Error("HTTP MCP needs the session profile of the served home");
  if (typeof opts.isForeignPath !== "function") throw new Error("HTTP MCP needs the profile path guard of the served home");
  assertProfileAllowed(profile, Boolean(opts.allowCheilHttp));
  const toolProfile = opts.toolProfile ?? env.EDU_MCP_PROFILE ?? "full";
  if (toolProfile !== "full" && toolProfile !== "memory") throw new Error("Unknown MCP tool profile; use full or memory");
  const corsOrigin = parseCorsOrigin(opts.corsOrigin);
  oauthDiscovery(env, "http://127.0.0.1/mcp");
  const cwd = opts.cwd ?? process.cwd();
  const project = opts.project?.trim() || env.EDU_PROJECT?.trim() || void 0;
  const served = await resolveServedBrain(cwd, env, project);
  await assertBrainsBelongToProfile(served.locations, profile, opts.isForeignPath, opts.instructionsPath ? [opts.instructionsPath] : []);
  const readonly = opts.policy.readonly;
  if (!readonly) await openBrain(served.locations, { agent: identifyAgent({ env }) }).init(served.locations[0]);
  const releaseCache = readonly ? suspendNoteCacheSaves() : () => void 0;
  let instructions;
  try {
    instructions = await loadInstructions({ explicit: opts.instructionsPath, fallback: served.eduMdPath });
  } catch (error) {
    releaseCache();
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
  const newServer = () => createEduMcpServer({
    locations: served.locations,
    now: opts.now,
    env,
    workspace: served.workspace,
    capabilities,
    toolProfile,
    policy: opts.policy,
    instructions,
    workspaceLocked: true,
    eduMdPath: served.eduMdPath,
    trackCall,
    ...opts.crewOptions ? { crewOptions: opts.crewOptions } : {}
  });
  const sessions = /* @__PURE__ */ new Map();
  const idleMs = opts.idleMs ?? SESSION_IDLE_MS;
  let discovery;
  const challenge = () => ({ "www-authenticate": discovery ? `Bearer realm="edu", resource_metadata="${metadataUrl(discovery.resource)}"` : 'Bearer realm="edu"' });
  let initializing = 0;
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
  const handle = async (req, res) => {
    if (loopback && !loopbackRequest(req, corsOrigin)) return rpcError(res, 403, "Forbidden: this server answers loopback requests only");
    const origin = req.headers.origin;
    const corsAllowed = corsOrigin !== void 0 && origin?.toLowerCase() === corsOrigin;
    if (corsAllowed) {
      res.setHeader("access-control-allow-origin", corsOrigin);
      res.setHeader("access-control-expose-headers", CORS_EXPOSE_HEADERS);
      res.setHeader("vary", "Origin");
    }
    const path = new URL(req.url ?? "/", "http://edu.invalid").pathname;
    const metadata = path === PROTECTED_RESOURCE_PATH || path === `${PROTECTED_RESOURCE_PATH}${MCP_PATH}`;
    if (path !== MCP_PATH && !(metadata && discovery)) return sendJson(res, 404, { error: "not_found" });
    if (req.method === "OPTIONS" && corsAllowed) {
      res.writeHead(204, {
        "access-control-allow-methods": (metadata ? ["GET", "HEAD", "OPTIONS"] : [...MCP_METHODS, "OPTIONS"]).join(", "),
        "access-control-allow-headers": CORS_ALLOW_HEADERS,
        "access-control-max-age": "600"
      });
      return res.end();
    }
    if (metadata && discovery) {
      if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 404, { error: "not_found" });
      return sendJson(res, 200, protectedResourceMetadata(discovery));
    }
    if (!MCP_METHODS.includes(req.method ?? "")) {
      return rpcError(res, 405, "Method Not Allowed", { allow: MCP_METHODS.join(", ") });
    }
    if (token && !bearerMatches(req.headers.authorization, token)) return rpcError(res, 401, "Unauthorized", challenge());
    const header = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(header) ? header[0] : header;
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return rpcError(res, 404, "Session not found");
      session.lastSeen = Date.now();
      session.active++;
      res.once("close", () => {
        session.active--;
        session.lastSeen = Date.now();
      });
      return session.transport.handleRequest(req, res);
    }
    if (req.method !== "POST") return rpcError(res, 400, "Bad Request: Mcp-Session-Id header is required");
    if (sessions.size + initializing >= MAX_HTTP_SESSIONS) return rpcError(res, 503, "Too many open MCP sessions; close one and retry");
    initializing++;
    try {
      const server = newServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, { transport, server, lastSeen: Date.now(), active: 0 });
        },
        onsessionclosed: (id) => {
          sessions.delete(id);
        }
      });
      transport.onclose = () => {
        if (transport.sessionId) sessions.delete(transport.sessionId);
      };
      await server.connect(transport);
      await transport.handleRequest(req, res);
      if (!transport.sessionId || !sessions.has(transport.sessionId)) await server.close();
    } finally {
      initializing--;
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
    throw error;
  }
  const address = http.address();
  const boundPort = typeof address === "object" && address ? address.port : port;
  const urlHost = isIP(host) === 6 ? `[${host}]` : host;
  const url = `http://${urlHost}:${boundPort}${MCP_PATH}`;
  try {
    discovery = oauthDiscovery(env, url);
  } catch (error) {
    releaseCache();
    await new Promise((done) => http.close(() => done()));
    throw error;
  }
  const sweep = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const [id, session] of sessions) {
      if (session.active > 0 || session.lastSeen >= cutoff) continue;
      sessions.delete(id);
      void session.server.close().catch(() => void 0);
    }
  }, Math.min(idleMs, 6e4));
  sweep.unref();
  let closed;
  const shutdown = async () => {
    closing = true;
    clearInterval(sweep);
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
    const open = [...sessions.values()];
    sessions.clear();
    await Promise.all(open.map((session) => session.server.close().catch(() => void 0)));
    http.closeAllConnections();
    await stopped;
    if (toolsRunning > 0) await new Promise((done) => toolsIdle.push(done));
    releaseCache();
  };
  return {
    url,
    profile,
    http,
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
  SESSION_IDLE_MS,
  SHUTDOWN_DRAIN_MS,
  assertBindAllowed,
  assertBrainsBelongToProfile,
  assertProfileAllowed,
  hostnameOf,
  isLoopbackHost,
  metadataUrl,
  oauthDiscovery,
  originHostname,
  parseCorsOrigin,
  physicalPath,
  protectedResourceMetadata,
  startHttpServer
};
//# sourceMappingURL=http-KQ3NZMEX.js.map