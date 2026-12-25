/**
 * `edu mcp --http`: the same Edu MCP server over Streamable HTTP, reading the real brain (never a separate store).
 *
 * Fail-closed defaults:
 * - binds 127.0.0.1; any other address needs `allowRemote` and a valid Bearer token;
 * - a configured token is required on every `/mcp` request, loopback included;
 * - on loopback, requests whose Host or Origin is not loopback are refused (DNS rebinding); a Host or Origin with
 *   credentials, a path, a query, a fragment, whitespace or control characters is never loopback;
 * - no CORS unless `corsOrigin` names one exact browser origin (never `*`);
 * - a `cheil` session profile is refused unless `allowCheilHttp` (the caller loads the profile from the home's
 *   `profile.json` and must pass it: there is no default);
 * - every brain the server would serve (workspace and global, through symlinks and junctions) must belong to that
 *   profile; this is checked before anything is created, read or bound;
 * - the tool policy is the caller's (read-only unless `--readwrite`); a read-only server writes nothing at all:
 *   no brain initialization, no note cache, no usage ledger, no crew job refresh;
 * - RFC 9728 discovery answers 404 until EDU_OAUTH_ISSUER is set.
 *
 * Each MCP session gets its own server instance (its own Edu session state) over one shared, locked workspace:
 * MCP roots name folders on the client's machine, so they never rebind the brain here.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import { basename, dirname, join, resolve } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { openBrain } from '../brain/index.js';
import { brainPath } from '../brain/location.js';
import { resolveBrainLocations } from '../brain/locations.js';
import { suspendNoteCacheSaves } from '../brain/store.js';
import { identifyAgent } from '../core/agent.js';
import type { BrainLocation } from '../core/contracts.js';
import type { CrewOptions } from '../crew/index.js';
import { getCapabilities } from '../release/capabilities.js';
import { bearerMatches, loadToken, type TokenSource } from './auth.js';
import { loadInstructions } from './instructions.js';
import type { ToolPolicy } from './policy.js';
import { selectWorkspace } from './projects.js';
import { createEduMcpServer } from './server.js';

export const DEFAULT_HTTP_HOST = '127.0.0.1';
export const DEFAULT_HTTP_PORT = 8787;
export const MCP_PATH = '/mcp';
export const PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource';
/** Concurrent MCP sessions one server holds; more get 503 until one closes or idles out. */
export const MAX_HTTP_SESSIONS = 16;
export const SESSION_IDLE_MS = 30 * 60_000;
/** How long `close()` waits for requests in progress (tool calls) before closing sessions anyway. */
export const SHUTDOWN_DRAIN_MS = 5_000;
/** Methods the MCP endpoint answers (Streamable HTTP); anything else is 405. */
export const MCP_METHODS = ['GET', 'POST', 'DELETE'] as const;
const CORS_ALLOW_HEADERS = 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID';
const CORS_EXPOSE_HEADERS = 'Mcp-Session-Id, WWW-Authenticate';

/** The session profile being served, as `loadSessionProfile` returns it. */
export interface ServedProfile { readonly id: 'personal' | 'cheil'; readonly home: string }

export interface HttpServerOptions {
  host?: string;
  /** 0 picks a free port (tests). */
  port?: number;
  allowRemote?: boolean;
  allowCheilHttp?: boolean;
  /** Required: HTTP never runs without an explicit policy. */
  policy: ToolPolicy;
  /** Required: the session profile of the served home, checked against `allowCheilHttp`. */
  profile: ServedProfile;
  /**
   * Required: whether a physical path (symlinks and junctions resolved) belongs to another profile than `profile`,
   * e.g. a path inside `C:\Cheil` for a personal profile. The CLI builds it from the profile rules.
   */
  isForeignPath: (physicalPath: string) => boolean;
  /** `--instructions <file>`; otherwise the workspace's EDU.md. */
  instructionsPath?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  project?: string;
  toolProfile?: 'full' | 'memory';
  now?: Date;
  tokenSource?: TokenSource;
  idleMs?: number;
  /** `close()` waits this long for requests in progress; default SHUTDOWN_DRAIN_MS. */
  drainMs?: number;
  /** `--cors-origin`: the one browser origin allowed to call the server (`scheme://host[:port]`, never `*`). */
  corsOrigin?: string;
  /** Crew wiring (tests inject a herdr runner). */
  crewOptions?: CrewOptions;
}

export interface RunningHttpServer {
  /** The MCP endpoint, e.g. http://127.0.0.1:8787/mcp. */
  readonly url: string;
  readonly profile: ServedProfile;
  readonly http: Server;
  /** Open MCP sessions. */
  sessionCount(): number;
  close(): Promise<void>;
}

/** Characters no plain hostname, `host[:port]` or origin has: credentials, path, query, fragment, space, control. */
const NOT_AN_AUTHORITY = /[@/\\?#\s\p{Cc}]/u;

/** Literal loopback addresses and `localhost`. Anything else (a LAN, Tailscale or wildcard address) is remote. */
export function isLoopbackHost(host: string): boolean {
  if (NOT_AN_AUTHORITY.test(host.trim())) return false;
  const bare = host.trim().replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (bare === 'localhost' || bare === '::1') return true;
  return isIP(bare) === 4 && bare.startsWith('127.');
}

/** Throws unless this bind is allowed: loopback, or `allowRemote` with a token configured. */
export function assertBindAllowed(host: string, allowRemote: boolean, token: string | undefined): void {
  if (isLoopbackHost(host)) return;
  if (!allowRemote) throw new Error(`Refusing to bind ${host}: it is not a loopback address. Pass --allow-remote and set EDU_MCP_TOKEN (or EDU_MCP_TOKEN_FILE) to serve the brain beyond this machine.`);
  if (!token) throw new Error(`Refusing to bind ${host}: --allow-remote needs a Bearer token in EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE (at least 32 characters, no whitespace).`);
}

/** Throws when the session profile may not be served over HTTP. */
export function assertProfileAllowed(profile: ServedProfile, allowCheilHttp: boolean): void {
  if (profile.id === 'cheil' && !allowCheilHttp) throw new Error('Refusing to serve the cheil profile over HTTP. Pass --allow-cheil-http only if this endpoint is approved for Cheil work data.');
}

export interface OAuthDiscovery { issuer: string; resource: string }

function httpsUrl(value: string, name: string): URL {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error(`${name} must be an absolute URL`); }
  const local = url.protocol === 'http:' && isLoopbackHost(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error(`${name} must use https (http only on loopback)`);
  if (url.username || url.password) throw new Error(`${name} must not carry credentials`);
  if (url.hash) throw new Error(`${name} must not have a fragment`);
  return url;
}

/**
 * RFC 9728 settings: undefined (discovery answers 404) unless EDU_OAUTH_ISSUER is set. The resource is
 * EDU_OAUTH_RESOURCE, else this server's own MCP URL.
 */
export function oauthDiscovery(env: NodeJS.ProcessEnv, endpoint: string): OAuthDiscovery | undefined {
  const issuer = env.EDU_OAUTH_ISSUER?.trim();
  if (!issuer) return undefined;
  const issuerUrl = httpsUrl(issuer, 'EDU_OAUTH_ISSUER');
  if (issuerUrl.search) throw new Error('EDU_OAUTH_ISSUER must not have a query');
  const resource = httpsUrl(env.EDU_OAUTH_RESOURCE?.trim() || endpoint, 'EDU_OAUTH_RESOURCE');
  // An issuer identifier is compared as an exact string (RFC 8414), so it is published as configured.
  return { issuer, resource: resource.href };
}

/** RFC 9728 Protected Resource Metadata for the MCP endpoint. */
export function protectedResourceMetadata(discovery: OAuthDiscovery): Record<string, unknown> {
  return {
    resource: discovery.resource,
    authorization_servers: [discovery.issuer],
    bearer_methods_supported: ['header'],
    resource_name: 'Edu',
  };
}

/** The metadata URL for a resource: the well-known path inserted before the resource's own path (RFC 9728 §3.1). */
export function metadataUrl(resource: string): string {
  const url = new URL(resource);
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  return `${url.origin}${PROTECTED_RESOURCE_PATH}${path}`;
}

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) { res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

const rpcError = (res: ServerResponse, status: number, message: string, headers?: Record<string, string>) =>
  sendJson(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers);

/** A URL that is only a scheme and an authority: no credentials, path, query or fragment. */
const bareAuthority = (url: URL) => !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash;

/**
 * The hostname of a `Host` header, or undefined unless the value is exactly `host[:port]`. `evil.example@127.0.0.1`
 * (userinfo) and `127.0.0.1/evil` (a path) are refused here, not left to the URL parser.
 */
export function hostnameOf(value: string): string | undefined {
  if (!value || NOT_AN_AUTHORITY.test(value)) return undefined;
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/i.test(value)) return undefined;
  let url: URL;
  try { url = new URL(`http://${value}`); }
  catch { return undefined; }
  return bareAuthority(url) ? url.hostname : undefined;
}

/** The hostname of an `Origin` header, or undefined unless it is exactly `http(s)://host[:port]`. */
export function originHostname(value: string): string | undefined {
  return parseOrigin(value)?.hostname;
}

function parseOrigin(value: string): URL | undefined {
  if (!value || /[@\\?#\s\p{Cc}]/u.test(value)) return undefined;
  let url: URL;
  try { url = new URL(value); }
  catch { return undefined; }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !bareAuthority(url)) return undefined;
  // The header must be the origin as written: no trailing slash, no path, nothing the parser normalized away.
  return value.toLowerCase() === `${url.protocol}//${url.host}` ? url : undefined;
}

/** `--cors-origin`: one exact origin, validated; `*` and anything with a path or credentials are refused. */
export function parseCorsOrigin(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '*') throw new Error('--cors-origin must name one origin; * is refused');
  const url = parseOrigin(trimmed);
  if (!url) throw new Error(`--cors-origin must be an origin like https://app.example (scheme, host, optional port), got "${value}"`);
  return `${url.protocol}//${url.host}`;
}

/**
 * On a loopback bind, a request must also name loopback (Host, and Origin when a browser sends one). The one
 * configured CORS origin is the only non-loopback Origin accepted; the Host must still be loopback.
 */
function loopbackRequest(req: IncomingMessage, corsOrigin: string | undefined): boolean {
  const host = req.headers.host ? hostnameOf(req.headers.host) : undefined;
  if (!host || !isLoopbackHost(host)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (corsOrigin !== undefined && origin.toLowerCase() === corsOrigin) return true;
  const hostname = originHostname(origin);
  return hostname !== undefined && isLoopbackHost(hostname);
}

interface Served { locations: BrainLocation[]; workspace?: string; eduMdPath: string }

/**
 * The brains this server would serve, found without creating anything: `--project` must name a workspace that
 * already has a brain (HTTP never creates one), otherwise the launch directory decides.
 */
async function resolveServedBrain(cwd: string, env: NodeJS.ProcessEnv, project: string | undefined): Promise<Served> {
  if (project) {
    const selection = await selectWorkspace(project, env, cwd, { create: false });
    return { locations: selection.locations, workspace: selection.root ?? 'global', eduMdPath: join(selection.locations[0]!.root, 'EDU.md') };
  }
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, eduMdPath: join(locations[0]!.root, 'EDU.md') };
}

/** A path with every existing part resolved through symlinks and junctions; a missing tail is kept as spelled. */
export async function physicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  const missing: string[] = [];
  let current = absolute;
  while (true) {
    try { return join(await realpath(current), ...missing.reverse()); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(current);
      if (parent === current) return absolute;
      missing.push(basename(current));
      current = parent;
    }
  }
}

/** The profile id a folder declares in its own `profile.json` (an Edu home does), if any; 'invalid' when unparsable. */
async function declaredProfile(root: string): Promise<string | undefined> {
  let text: string;
  try { text = await readFile(join(root, 'profile.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw new Error(`Refusing to serve ${root}: its profile.json cannot be read`);
  }
  try {
    const id = (JSON.parse(text.replace(/^\uFEFF/, '')) as { id?: unknown }).id;
    return typeof id === 'string' ? id : 'invalid';
  } catch { return 'invalid'; }
}

/** The folder and each of its ancestors, nearest first. */
function selfAndAncestors(path: string): string[] {
  const out = [path];
  for (let parent = dirname(path); parent !== out.at(-1); parent = dirname(parent)) out.push(parent);
  return out;
}

/**
 * Throws unless every served brain belongs to the served profile:
 * - each location's `.edu` root and brain folder, as spelled and resolved, must not be another profile's path;
 * - the `.edu` root must not declare another profile (or an unreadable one) in its own `profile.json`;
 * - no folder holding the resolved root or brain may be another profile's home: on POSIX, where profile paths carry
 *   no Cheil root, this is what catches a `.edu/brain` linked into another home's `brain/` (whose `profile.json`
 *   sits one level up). Only a `profile.json` naming an Edu profile counts there; other tools' files are ignored.
 * Extra paths (an `--instructions` file) get the path check too.
 */
export async function assertBrainsBelongToProfile(
  locations: readonly BrainLocation[], profile: ServedProfile, isForeignPath: (physicalPath: string) => boolean, extra: readonly string[] = [],
): Promise<void> {
  const refuse = (what: string) => new Error(`Refusing to serve ${what} over HTTP: it belongs to another profile than ${profile.id}`);
  for (const location of locations) {
    const physicalRoot = await physicalPath(location.root);
    const physicalBrain = await physicalPath(brainPath(location));
    for (const [spelled, physical] of [[location.root, physicalRoot], [brainPath(location), physicalBrain]] as const) {
      if (isForeignPath(resolve(spelled)) || isForeignPath(physical)) throw refuse(`the ${location.scope} brain`);
    }
    const declared = await declaredProfile(physicalRoot);
    if (declared !== undefined && declared !== profile.id) throw refuse(`the ${location.scope} brain`);
    const holders = new Set([...selfAndAncestors(dirname(physicalRoot)), ...selfAndAncestors(dirname(physicalBrain))]);
    for (const folder of holders) {
      const id = await declaredProfile(folder);
      if ((id === 'personal' || id === 'cheil') && id !== profile.id) throw refuse(`the ${location.scope} brain`);
    }
  }
  for (const path of extra) {
    if (isForeignPath(resolve(path)) || isForeignPath(await physicalPath(path))) throw refuse('the --instructions file');
  }
}

/**
 * `active`: requests in progress on the session (a long tool call) and its open event stream (GET); the idle
 * sweep never closes an active session.
 */
interface Session { transport: StreamableHTTPServerTransport; server: McpServer; lastSeen: number; active: number }

/** Starts the HTTP server; resolves once it listens. Every refusal happens before a port is opened. */
export async function startHttpServer(opts: HttpServerOptions): Promise<RunningHttpServer> {
  const env = opts.env ?? process.env;
  const host = opts.host?.trim() || DEFAULT_HTTP_HOST;
  const port = opts.port ?? DEFAULT_HTTP_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got ${String(port)}`);
  if (!opts.policy) throw new Error('HTTP MCP needs an explicit tool policy');
  const token = await loadToken(env, opts.tokenSource);
  assertBindAllowed(host, Boolean(opts.allowRemote), token);
  const loopback = isLoopbackHost(host);
  const profile = opts.profile;
  if (profile?.id !== 'personal' && profile?.id !== 'cheil') throw new Error('HTTP MCP needs the session profile of the served home');
  if (typeof opts.isForeignPath !== 'function') throw new Error('HTTP MCP needs the profile path guard of the served home');
  assertProfileAllowed(profile, Boolean(opts.allowCheilHttp));
  const toolProfile = opts.toolProfile ?? env.EDU_MCP_PROFILE ?? 'full';
  if (toolProfile !== 'full' && toolProfile !== 'memory') throw new Error('Unknown MCP tool profile; use full or memory');
  const corsOrigin = parseCorsOrigin(opts.corsOrigin);
  // Validate OAuth settings before listening; the resource default needs the bound port, so it is computed again below.
  oauthDiscovery(env, 'http://127.0.0.1/mcp');

  const cwd = opts.cwd ?? process.cwd();
  const project = opts.project?.trim() || env.EDU_PROJECT?.trim() || undefined;
  const served = await resolveServedBrain(cwd, env, project);
  // Before anything is created, read or bound: a personal server never reaches a Cheil brain, and the reverse.
  await assertBrainsBelongToProfile(served.locations, profile, opts.isForeignPath, opts.instructionsPath ? [opts.instructionsPath] : []);
  // A read-only server writes nothing: no brain initialization and no note-cache saves while it runs.
  const readonly = opts.policy.readonly;
  if (!readonly) await openBrain(served.locations, { agent: identifyAgent({ env }) }).init(served.locations[0]!);
  const releaseCache = readonly ? suspendNoteCacheSaves() : () => undefined;
  let instructions: string | undefined;
  try { instructions = await loadInstructions({ explicit: opts.instructionsPath, fallback: served.eduMdPath }); }
  catch (error) { releaseCache(); throw error; }
  const access = opts.policy.readonly ? 'read-only' : opts.policy.writeFolders?.length ? `read-write in ${opts.policy.writeFolders.join(', ')}` : 'read-write';
  const capabilities = () => {
    const base = getCapabilities();
    return JSON.stringify({ ...base, toolProfile, limitations: [...base.limitations, `Served over HTTP, ${access}; MCP roots do not change the workspace`] });
  };
  // Tool calls still running, wherever their request went: a call outlives its connection when shutdown drops it.
  let toolsRunning = 0;
  let toolsIdle: (() => void)[] = [];
  const trackCall = async <T>(run: () => Promise<T>): Promise<T> => {
    toolsRunning++;
    try { return await run(); }
    finally {
      if (--toolsRunning === 0) { const waiting = toolsIdle; toolsIdle = []; waiting.forEach(done => done()); }
    }
  };
  const newServer = () => createEduMcpServer({
    locations: served.locations, now: opts.now, env, workspace: served.workspace, capabilities, toolProfile,
    policy: opts.policy, instructions, workspaceLocked: true, eduMdPath: served.eduMdPath, trackCall,
    ...(opts.crewOptions ? { crewOptions: opts.crewOptions } : {}),
  });

  const sessions = new Map<string, Session>();
  const idleMs = opts.idleMs ?? SESSION_IDLE_MS;
  let discovery: OAuthDiscovery | undefined;
  const challenge = () => ({ 'www-authenticate': discovery ? `Bearer realm="edu", resource_metadata="${metadataUrl(discovery.resource)}"` : 'Bearer realm="edu"' });
  // Sessions being initialized hold a slot too, so concurrent initializes cannot overshoot MAX_HTTP_SESSIONS.
  let initializing = 0;
  // Requests doing work (POST, DELETE); a GET is a long-lived event stream, closed with its session.
  let pending = 0;
  let drained: (() => void)[] = [];
  let closing = false;
  const settle = () => { if (--pending === 0) { const waiting = drained; drained = []; waiting.forEach(done => done()); } };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (loopback && !loopbackRequest(req, corsOrigin)) return rpcError(res, 403, 'Forbidden: this server answers loopback requests only');
    const origin = req.headers.origin;
    const corsAllowed = corsOrigin !== undefined && origin?.toLowerCase() === corsOrigin;
    if (corsAllowed) {
      res.setHeader('access-control-allow-origin', corsOrigin);
      res.setHeader('access-control-expose-headers', CORS_EXPOSE_HEADERS);
      res.setHeader('vary', 'Origin');
    }
    const path = new URL(req.url ?? '/', 'http://edu.invalid').pathname;
    const metadata = path === PROTECTED_RESOURCE_PATH || path === `${PROTECTED_RESOURCE_PATH}${MCP_PATH}`;
    if (path !== MCP_PATH && !(metadata && discovery)) return sendJson(res, 404, { error: 'not_found' });
    // A preflight carries no credentials; it is answered only for the configured origin, before
    // any route so a browser can also fetch the discovery metadata cross-origin.
    if (req.method === 'OPTIONS' && corsAllowed) {
      res.writeHead(204, {
        'access-control-allow-methods': (metadata ? ['GET', 'HEAD', 'OPTIONS'] : [...MCP_METHODS, 'OPTIONS']).join(', '),
        'access-control-allow-headers': CORS_ALLOW_HEADERS,
        'access-control-max-age': '600',
      });
      return res.end();
    }
    if (metadata && discovery) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 404, { error: 'not_found' });
      return sendJson(res, 200, protectedResourceMetadata(discovery));
    }
    if (!(MCP_METHODS as readonly string[]).includes(req.method ?? '')) {
      return rpcError(res, 405, 'Method Not Allowed', { allow: MCP_METHODS.join(', ') });
    }
    if (token && !bearerMatches(req.headers.authorization, token)) return rpcError(res, 401, 'Unauthorized', challenge());

    const header = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(header) ? header[0] : header;
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return rpcError(res, 404, 'Session not found');
      session.lastSeen = Date.now();
      // Counted until the response ends: for a tool call answered over SSE that is after handleRequest returns,
      // and an open event stream (GET) keeps its session alive for as long as the client holds it.
      session.active++;
      res.once('close', () => { session.active--; session.lastSeen = Date.now(); });
      return session.transport.handleRequest(req, res);
    }
    if (req.method !== 'POST') return rpcError(res, 400, 'Bad Request: Mcp-Session-Id header is required');
    if (sessions.size + initializing >= MAX_HTTP_SESSIONS) return rpcError(res, 503, 'Too many open MCP sessions; close one and retry');
    initializing++;
    try {
      const server = newServer();
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => { sessions.set(id, { transport, server, lastSeen: Date.now(), active: 0 }); },
        onsessionclosed: (id) => { sessions.delete(id); },
      });
      transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
      await server.connect(transport);
      await transport.handleRequest(req, res);
      // Anything but a successful initialize leaves no session behind.
      if (!transport.sessionId || !sessions.has(transport.sessionId)) await server.close();
    } finally { initializing--; }
  };

  const http = createServer((req, res) => {
    // Shutting down: no new work, even on a kept-alive connection.
    if (closing) { res.setHeader('connection', 'close'); return rpcError(res, 503, 'Server is shutting down'); }
    if (req.method !== 'GET') { pending++; res.once('close', settle); }
    handle(req, res).catch(() => {
      // Never echo request details (headers carry the token).
      if (!res.headersSent) rpcError(res, 500, 'Internal server error');
      else res.end();
    });
  });

  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      http.once('error', rejectListen);
      http.listen(port, host, () => { http.off('error', rejectListen); resolveListen(); });
    });
  } catch (error) { releaseCache(); throw error; }
  const address = http.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const urlHost = isIP(host) === 6 ? `[${host}]` : host;
  const url = `http://${urlHost}:${boundPort}${MCP_PATH}`;
  try { discovery = oauthDiscovery(env, url); }
  catch (error) { releaseCache(); await new Promise<void>(done => http.close(() => done())); throw error; }

  const sweep = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const [id, session] of sessions) {
      if (session.active > 0 || session.lastSeen >= cutoff) continue;
      sessions.delete(id);
      void session.server.close().catch(() => undefined);
    }
  }, Math.min(idleMs, 60_000));
  sweep.unref();

  /**
   * Graceful shutdown, in order: stop accepting connections and new requests, let requests in progress finish
   * (up to drainMs), close the MCP sessions, drop the remaining connections, wait for every tool call that is
   * still running (a dropped connection does not stop one), and only then let note-cache saves resume: a
   * read-only server must not write while any of its work is still running.
   */
  let closed: Promise<void> | undefined;
  const shutdown = async () => {
    closing = true;
    clearInterval(sweep);
    const stopped = new Promise<void>(done => http.close(() => done()));
    http.closeIdleConnections();
    if (pending > 0) {
      await new Promise<void>(done => {
        const timer = setTimeout(done, opts.drainMs ?? SHUTDOWN_DRAIN_MS);
        timer.unref();
        drained.push(() => { clearTimeout(timer); done(); });
      });
    }
    const open = [...sessions.values()];
    sessions.clear();
    await Promise.all(open.map(session => session.server.close().catch(() => undefined)));
    http.closeAllConnections();
    await stopped;
    if (toolsRunning > 0) await new Promise<void>(done => toolsIdle.push(done));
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
    },
  };
}
