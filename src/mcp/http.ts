/**
 * `edu mcp --http`: the same Edu MCP server over Streamable HTTP, reading the real brain (never a separate store).
 *
 * Fail-closed defaults:
 * - binds 127.0.0.1; any other address needs `allowRemote` and a valid Bearer token;
 * - a configured token is required on every `/mcp` request, loopback included;
 * - on loopback, requests whose Host or Origin is not loopback are refused (DNS rebinding); a Host or Origin with
 *   credentials, a path, a query, a fragment, whitespace or control characters is never loopback;
 * - a `cheil` session profile is refused unless `allowCheilHttp` (the caller loads the profile from the home's
 *   `profile.json` and must pass it: there is no default);
 * - every brain the server would serve (workspace and global, through symlinks and junctions) must belong to that
 *   profile; this is checked before anything is created, read or bound;
 * - the tool policy is the caller's (read-only unless `--readwrite`); a read-only server writes nothing at all:
 *   no brain initialization, no note cache, no usage ledger, no crew job refresh;
 * - RFC 9728 discovery answers 404 until OAuth is configured: `oauth` runs Edu's own authorization server (see
 *   oauth.ts), EDU_OAUTH_ISSUER alone only points clients at an external one;
 * - with `oauth`, every `/mcp` request needs a Bearer token (an OAuth access token, or the configured static token),
 *   loopback included; an OAuth session runs with the grant's scopes, never wider than the server's policy, and is
 *   bound to that grant: another token's requests cannot join it, and revoking, narrowing or letting the grant
 *   expire closes it (each open stream also closes once the token it was opened with is no longer valid);
 * - no CORS unless `corsOrigin` names one exact browser origin (never `*`);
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
import { bearerToken, loadSecret, loadToken, secretsMatch, type TokenSource } from './auth.js';
import { loadInstructions } from './instructions.js';
import { grantPolicy, OAuthServer, SCOPE_OFFLINE, SCOPE_READ, SCOPE_WRITE, scopeAllowsTool, scopesSupported, validateApprovalSecret } from './oauth.js';
import { newSecret, OAuthStore, type StoreIo } from './oauth-store.js';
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
/** How often open OAuth sessions and streams are checked against their grant (expiry; revocation is immediate). */
export const REVALIDATE_MS = 5_000;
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
  /** The CLI flag that opted into remote binding, for accurate error messages. */
  remoteFlag?: '--allow-remote' | '--remote';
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
  /** Crew wiring (tests inject a herdr runner). */
  crewOptions?: CrewOptions;
  /** Runs Edu's built-in OAuth 2.1 authorization server (`--oauth`). Off by default. */
  oauth?: HttpOAuthOptions;
  /** `--cors-origin`: the one browser origin allowed to call the server (`scheme://host[:port]`, never `*`). */
  corsOrigin?: string;
  /** `close()` waits this long for requests in progress; default SHUTDOWN_DRAIN_MS. */
  drainMs?: number;
  /** Tests: how often OAuth sessions and streams are checked for an expired grant. */
  revalidateMs?: number;
}

export interface HttpOAuthOptions {
  /**
   * The public origin clients reach this server at (`--oauth-issuer`), e.g. https://edu.example.ts.net behind a
   * TLS proxy. Default: the bound loopback origin. Required on a non-loopback bind.
   */
  issuer?: string;
  /**
   * Programmatic callers and tests only (the CLI never takes a secret on its command line, where `ps` and shell
   * history would show it). Else EDU_OAUTH_APPROVAL_SECRET or EDU_OAUTH_APPROVAL_SECRET_FILE; else one is generated
   * for this run.
   */
  approvalSecret?: string;
  /** Tests: replaces the SSRF-guarded Client ID Metadata Document fetch. */
  fetchClientMetadata?: (clientId: string) => Promise<unknown>;
  /** Tests: the clock for codes, consent and token lifetimes. */
  now?: () => number;
  /** Tests: the OAuth store's file operations (to inject write and flush failures). */
  storeIo?: StoreIo;
}

/** The running authorization server, as the CLI reports it. */
export interface RunningOAuth {
  readonly issuer: string;
  readonly resource: string;
  readonly approvalSecret: string;
  /** True when the secret was generated for this run (and must be shown to the owner). */
  readonly generatedSecret: boolean;
}

export interface RunningHttpServer {
  /** The MCP endpoint, e.g. http://127.0.0.1:8787/mcp. */
  readonly url: string;
  readonly profile: ServedProfile;
  readonly http: Server;
  /** Set when the built-in OAuth authorization server runs. */
  readonly oauth?: RunningOAuth;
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

/** Throws unless this bind is allowed: loopback, or `allowRemote` with a token or OAuth configured. */
export function assertBindAllowed(
  host: string,
  allowRemote: boolean,
  token: string | undefined,
  oauthOrFlag: boolean | '--allow-remote' | '--remote' = false,
  remoteFlagArg: '--allow-remote' | '--remote' = '--allow-remote',
): void {
  const oauth = typeof oauthOrFlag === 'boolean' ? oauthOrFlag : false;
  const remoteFlag = typeof oauthOrFlag === 'string' ? oauthOrFlag : remoteFlagArg;
  if (isLoopbackHost(host)) return;
  if (!allowRemote) throw new Error(`Refusing to bind ${host}: it is not a loopback address. Pass --allow-remote (or --remote <host>) and set EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE to serve the brain beyond this machine.`);
  if (!token && !oauth) throw new Error(`Refusing to bind ${host}: ${remoteFlag} needs a Bearer token in EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE (at least 32 characters, no whitespace), or --oauth.`);
}

/** Throws when the session profile may not be served over HTTP. */
export function assertProfileAllowed(profile: ServedProfile, allowCheilHttp: boolean): void {
  if (profile.id === 'cheil' && !allowCheilHttp) throw new Error('Refusing to serve the cheil profile over HTTP. Pass --allow-cheil-http only if this endpoint is approved for Cheil work data.');
}

export interface OAuthDiscovery { issuer: string; resource: string; scopes?: readonly string[] }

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
    ...(discovery.scopes ? { scopes_supported: discovery.scopes } : {}),
    bearer_methods_supported: ['header'],
    resource_name: 'Edu',
  };
}

/** The built-in authorization server's issuer: an origin (https, or http on loopback) with no path or query. */
export function builtInIssuer(value: string): string {
  const url = httpsUrl(value.trim(), '--oauth-issuer');
  if (url.search || (url.pathname !== '/' && url.pathname !== '')) throw new Error('--oauth-issuer must be an origin, with no path or query (e.g. https://edu.example.ts.net)');
  return url.origin;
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

/** An `Origin` header as a URL, or undefined unless it is exactly `http(s)://host[:port]` as written. */
export function parseOrigin(value: string): URL | undefined {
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
 * On a loopback bind, a request must also name loopback (Host, and Origin when a browser sends one). With an
 * `--oauth-issuer`, a TLS proxy in front of the loopback port forwards the issuer's own host, which is allowed too.
 * The one configured CORS origin is the only other Origin accepted; the Host must still be loopback or the issuer's.
 */
function loopbackRequest(req: IncomingMessage, issuer: URL | undefined, corsOrigin: string | undefined): boolean {
  const allowed = (hostname: string) => isLoopbackHost(hostname) || (issuer !== undefined && hostname === issuer.hostname);
  const host = typeof req.headers.host === 'string' ? hostnameOf(req.headers.host) : undefined;
  if (!host || !allowed(host)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  if (corsOrigin !== undefined && origin.toLowerCase() === corsOrigin) return true;
  const url = parseOrigin(origin);
  if (!url) return false;
  return isLoopbackHost(url.hostname) || (issuer !== undefined && url.origin === issuer.origin);
}

/** The tool names a JSON-RPC body (one message or a batch) calls. */
function calledTools(body: unknown): string[] {
  const messages = Array.isArray(body) ? body : [body];
  return messages.flatMap((message) => {
    const m = message as { method?: unknown; params?: { name?: unknown } } | null;
    return m && m.method === 'tools/call' && typeof m.params?.name === 'string' ? [m.params.name] : [];
  });
}

/** The SDK's own request cap, kept when Edu reads the body first. */
const MAX_MCP_BODY_BYTES = 4 * 1024 * 1024;

async function readJsonBody(req: IncomingMessage): Promise<{ ok: true; body: unknown } | { ok: false; status: number; message: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_MCP_BODY_BYTES) return { ok: false, status: 413, message: 'Request body too large' };
    chunks.push(chunk as Buffer);
  }
  try { return { ok: true, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }; }
  catch { return { ok: false, status: 400, message: 'Parse error: Invalid JSON' }; }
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
 * Who a request is (no auth configured, the static token, or one OAuth grant: all tokens of one authorization) and
 * the policy its token carries. `key` holds both, so a session answers only to tokens with the policy it runs.
 */
interface Caller { key: string; policy: ToolPolicy; scope?: readonly string[]; family?: string; bearer?: string }

/** A stable spelling of a policy, for session binding. */
const policyKey = (policy: ToolPolicy) => JSON.stringify([policy.readonly, [...(policy.writeFolders ?? [])].sort()]);

interface Session {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastSeen: number;
  caller: string;
  /** Requests and streams of this session still open: a session in use is never idled out. */
  active: number;
  /** Open responses (SSE streams included) and the OAuth token each was opened with. */
  streams: Map<ServerResponse, string | undefined>;
}

/** Starts the HTTP server; resolves once it listens. Every refusal happens before a port is opened. */
export async function startHttpServer(opts: HttpServerOptions): Promise<RunningHttpServer> {
  const env = opts.env ?? process.env;
  const rawHost = opts.host?.trim() || DEFAULT_HTTP_HOST;
  const bareHost = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const host = rawHost !== bareHost && isIP(bareHost) === 6 ? bareHost : rawHost;
  const port = opts.port ?? DEFAULT_HTTP_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got ${String(port)}`);
  if (!opts.policy) throw new Error('HTTP MCP needs an explicit tool policy');
  const token = await loadToken(env, opts.tokenSource);
  const oauthOptions = opts.oauth;
  if (oauthOptions && env.EDU_OAUTH_ISSUER?.trim()) throw new Error('EDU_OAUTH_ISSUER points clients at an external authorization server; unset it to use --oauth');
  assertBindAllowed(host, Boolean(opts.allowRemote), token, Boolean(oauthOptions), opts.remoteFlag);
  const loopback = isLoopbackHost(host);
  const fixedIssuer = oauthOptions?.issuer ? builtInIssuer(oauthOptions.issuer) : undefined;
  if (oauthOptions && !loopback && !fixedIssuer) throw new Error(`--oauth on ${host} needs --oauth-issuer: the https origin clients reach this server at`);
  const providedSecret = !oauthOptions ? undefined : oauthOptions.approvalSecret !== undefined
    ? validateApprovalSecret(oauthOptions.approvalSecret, 'the approval secret')
    : await loadSecret(env, 'EDU_OAUTH_APPROVAL_SECRET', validateApprovalSecret, opts.tokenSource);
  const approvalSecret = oauthOptions ? providedSecret ?? newSecret('', 24) : undefined;
  const profile = opts.profile;
  if (profile?.id !== 'personal' && profile?.id !== 'cheil') throw new Error('HTTP MCP needs the session profile of the served home');
  if (typeof opts.isForeignPath !== 'function') throw new Error('HTTP MCP needs the profile path guard of the served home');
  assertProfileAllowed(profile, Boolean(opts.allowCheilHttp));
  const corsOrigin = parseCorsOrigin(opts.corsOrigin);
  const toolProfile = opts.toolProfile ?? env.EDU_MCP_PROFILE ?? 'full';
  if (toolProfile !== 'full' && toolProfile !== 'memory') throw new Error('Unknown MCP tool profile; use full or memory');
  // Validate OAuth settings before listening; the resource default needs the bound port, so it is computed again below.
  oauthDiscovery(env, 'http://127.0.0.1/mcp');

  const cwd = opts.cwd ?? process.cwd();
  const project = opts.project?.trim() || env.EDU_PROJECT?.trim() || undefined;
  const served = await resolveServedBrain(cwd, env, project);
  // Before anything is created, read or bound: a personal server never reaches a Cheil brain, and the reverse.
  await assertBrainsBelongToProfile(served.locations, profile, opts.isForeignPath, opts.instructionsPath ? [opts.instructionsPath] : []);
  // The OAuth store sits in the Edu home, never in a brain; a corrupt or over-shared one stops the server here.
  // It is also locked: a second OAuth server on this home is refused here.
  const store = oauthOptions
    ? await OAuthStore.open(profile.home, { ...(oauthOptions.now ? { now: oauthOptions.now } : {}), ...(oauthOptions.storeIo ? { io: oauthOptions.storeIo } : {}) })
    : undefined;
  const closeStore = () => store?.close().catch(() => undefined);
  // A read-only server writes nothing: no brain initialization and no note-cache saves while it runs.
  const readonly = opts.policy.readonly;
  try { if (!readonly) await openBrain(served.locations, { agent: identifyAgent({ env }) }).init(served.locations[0]!); }
  catch (error) { await closeStore(); throw error; }
  const releaseCache = readonly ? suspendNoteCacheSaves() : () => undefined;
  let instructions: string | undefined;
  try { instructions = await loadInstructions({ explicit: opts.instructionsPath, fallback: served.eduMdPath }); }
  catch (error) { releaseCache(); await closeStore(); throw error; }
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
  const newServer = (policy: ToolPolicy) => createEduMcpServer({
    locations: served.locations, now: opts.now, env, workspace: served.workspace, capabilities, toolProfile,
    policy, instructions, workspaceLocked: true, eduMdPath: served.eduMdPath, trackCall,
    ...(opts.crewOptions ? { crewOptions: opts.crewOptions } : {}),
  });

  const sessions = new Map<string, Session>();
  /** Sessions being initialized: they hold a slot before their first await, so the cap cannot be overrun. */
  let reserved = 0;
  // Requests doing work (POST, DELETE); a GET is a long-lived event stream, closed with its session.
  let pending = 0;
  let drained: (() => void)[] = [];
  let closing = false;
  const settle = () => { if (--pending === 0) { const waiting = drained; drained = []; waiting.forEach(done => done()); } };
  const idleMs = opts.idleMs ?? SESSION_IDLE_MS;
  const closeSession = (id: string, session: Session) => {
    sessions.delete(id);
    void session.server.close().catch(() => undefined);
  };
  const callerKey = (family: string, scope: readonly string[]) => `oauth:${family}:${policyKey(grantPolicy(opts.policy, scope))}`;
  /** Whether an OAuth token still authenticates as this session's caller (not expired, revoked or narrowed). */
  const stillCaller = (bearer: string, key: string) => {
    const grant = authServer?.authenticate(bearer);
    return grant !== undefined && callerKey(grant.family, grant.scope) === key;
  };
  const familyOf = (key: string) => key.startsWith('oauth:') ? key.slice('oauth:'.length, key.indexOf(':', 'oauth:'.length)) : undefined;
  /**
   * Checks every open OAuth session against its grant: a stream whose token is no longer valid is ended, and a
   * session no live token of its grant (with its policy) covers is closed. Runs on every grant change and on a timer
   * (tokens expire without an event).
   */
  const revalidate = () => {
    if (!authServer) return;
    for (const [id, session] of sessions) {
      const family = familyOf(session.caller);
      if (family === undefined) continue;
      for (const [res, bearer] of session.streams) if (bearer !== undefined && !stillCaller(bearer, session.caller)) res.end();
      if (!authServer.liveScopes(family).some(scope => callerKey(family, scope) === session.caller)) closeSession(id, session);
    }
  };
  const grantChanged = () => revalidate();
  let discovery: OAuthDiscovery | undefined;
  let authServer: OAuthServer | undefined;
  let issuerUrl: URL | undefined;
  const challenge = (error?: string) => {
    const parts = ['realm="edu"'];
    if (error) parts.push(`error="${error}"`);
    if (discovery) parts.push(`resource_metadata="${metadataUrl(discovery.resource)}"`);
    // offline_access too: a client that may refresh asks for it up front instead of re-consenting every hour.
    if (authServer) parts.push(`scope="${SCOPE_READ} ${SCOPE_OFFLINE}"`);
    return { 'www-authenticate': `Bearer ${parts.join(', ')}` };
  };

  /** The caller behind a request, or undefined when it must be refused with 401. */
  const identify = (req: IncomingMessage): Caller | 'invalid' | undefined => {
    if (!token && !authServer) return { key: 'open', policy: opts.policy };
    const presented = bearerToken(req.headers.authorization);
    if (presented === undefined) return undefined;
    if (token && secretsMatch(presented, token)) return { key: 'static', policy: opts.policy };
    const grant = authServer?.authenticate(presented);
    if (!grant) return 'invalid';
    // The policy comes from this very token on every request: a narrower refresh narrows the request, not only
    // sessions opened later.
    const policy = grantPolicy(opts.policy, grant.scope);
    return { key: callerKey(grant.family, grant.scope), policy, scope: grant.scope, family: grant.family, bearer: presented };
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (loopback && !loopbackRequest(req, issuerUrl, corsOrigin)) return rpcError(res, 403, 'Forbidden: this server answers loopback requests only');
    const url = new URL(req.url ?? '/', 'http://edu.invalid');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    // CORS only for the configured origin; any other cross-origin page gets no CORS headers, so its browser blocks it.
    const cors = corsOrigin !== undefined && req.headers.origin?.toLowerCase() === corsOrigin;
    if (cors) {
      res.setHeader('access-control-allow-origin', corsOrigin);
      res.setHeader('access-control-expose-headers', CORS_EXPOSE_HEADERS);
      res.setHeader('vary', 'Origin');
    }
    const metadata = path === PROTECTED_RESOURCE_PATH || path === `${PROTECTED_RESOURCE_PATH}${MCP_PATH}`;
    // A preflight carries no credentials; it is answered only for the configured origin and only on a route this
    // server serves, before any route, so a browser can also fetch the discovery metadata cross-origin.
    if (method === 'OPTIONS' && corsOrigin !== undefined) {
      if (path !== MCP_PATH && !(metadata && discovery) && !authServer?.handles(path)) return sendJson(res, 404, { error: 'not_found' });
      if (!cors) return sendJson(res, 403, { error: 'origin_not_allowed' });
      res.writeHead(204, {
        'access-control-allow-methods': (metadata ? ['GET', 'HEAD', 'OPTIONS'] : [...MCP_METHODS, 'OPTIONS']).join(', '),
        'access-control-allow-headers': CORS_ALLOW_HEADERS, 'access-control-max-age': '600', 'cache-control': 'no-store',
      });
      return res.end();
    }
    if (metadata) {
      if (!discovery || (req.method !== 'GET' && req.method !== 'HEAD')) return sendJson(res, 404, { error: 'not_found' });
      return sendJson(res, 200, protectedResourceMetadata(discovery));
    }
    if (authServer?.handles(path)) return authServer.handle(req, res, url);
    if (path !== MCP_PATH) return sendJson(res, 404, { error: 'not_found' });
    if (!(MCP_METHODS as readonly string[]).includes(method)) {
      return rpcError(res, 405, 'Method not allowed', { allow: [...MCP_METHODS, ...(corsOrigin !== undefined ? ['OPTIONS'] : [])].join(', ') });
    }
    const caller = identify(req);
    if (caller === undefined) return rpcError(res, 401, 'Unauthorized', challenge());
    // RFC 6750 §3.1: a token that was presented but is unknown, expired, revoked or for another resource.
    if (caller === 'invalid') return rpcError(res, 401, 'Unauthorized', challenge('invalid_token'));

    // The session comes first, before any body is read: an unknown or foreign session costs no parsing.
    const header = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(header) ? header[0] : header;
    let session: Session | undefined;
    if (sessionId) {
      session = sessions.get(sessionId);
      // A session belongs to the caller that opened it, with the policy it was opened with: another grant cannot even
      // learn it exists, and a token whose policy changed (a narrower refresh) must start a new session (MCP clients
      // re-initialize on 404), which then runs with the narrower policy.
      if (!session || session.caller !== caller.key) return rpcError(res, 404, 'Session not found');
      // In use from here: a body still uploading (or one that fails to parse) keeps the idle sweep away until this
      // response closes, however it ends.
      const used = session;
      used.active += 1;
      used.lastSeen = Date.now();
      // Writes after a stream was ended for an invalid token are dropped, not thrown.
      res.on('error', () => undefined);
      res.once('close', () => { used.active -= 1; used.lastSeen = Date.now(); used.streams.delete(res); });
    } else if (method !== 'POST') return rpcError(res, 400, 'Bad Request: Mcp-Session-Id header is required');

    // Step-up (MCP authorization, RFC 6750 insufficient_scope): a grant calling a tool that only `edu:write` would
    // let run is told which scope to ask for. On a read-only server the policy guard answers instead.
    let parsed: { body: unknown } | undefined;
    if (caller.scope && method === 'POST' && !opts.policy.readonly) {
      const read = await readJsonBody(req);
      if (!read.ok) return sendJson(res, read.status, { jsonrpc: '2.0', error: { code: -32700, message: read.message }, id: null });
      parsed = { body: read.body };
      const scope = caller.scope;
      const blocked = calledTools(read.body).find(tool => !scopeAllowsTool(scope, tool, opts.policy));
      if (blocked) {
        return rpcError(res, 403, `Forbidden: ${blocked} needs the ${SCOPE_WRITE} scope`, {
          'www-authenticate': `Bearer realm="edu", error="insufficient_scope", scope="${SCOPE_READ} ${SCOPE_WRITE} ${SCOPE_OFFLINE}", resource_metadata="${metadataUrl(discovery!.resource)}"`,
        });
      }
    }

    // Re-checked after the body read: the token may have been revoked meanwhile.
    if (caller.bearer !== undefined && !stillCaller(caller.bearer, caller.key)) return rpcError(res, 401, 'Unauthorized', challenge('invalid_token'));
    if (session) {
      // Re-checked too: the session may have been closed (revoked grant, idle sweep) meanwhile.
      if (sessions.get(sessionId!) !== session) return rpcError(res, 404, 'Session not found');
      session.streams.set(res, caller.bearer);
      return session.transport.handleRequest(req, res, parsed?.body);
    }
    // The slot is taken before the first await, so concurrent initializes cannot overrun the cap.
    if (sessions.size + reserved >= MAX_HTTP_SESSIONS) return rpcError(res, 503, 'Too many open MCP sessions; close one and retry');
    reserved += 1;
    let initialized = false;
    try {
      const server = newServer(caller.policy);
      const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          initialized = true;
          reserved -= 1;
          sessions.set(id, { transport, server, lastSeen: Date.now(), caller: caller.key, active: 0, streams: new Map() });
        },
        onsessionclosed: (id) => { sessions.delete(id); },
      });
      transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
      await server.connect(transport);
      await transport.handleRequest(req, res, parsed?.body);
      const id = transport.sessionId;
      // A grant revoked while this initialize ran (its change event came before the session existed) leaves no
      // orphan: the new session is checked against the grant once it exists.
      if (id && caller.bearer !== undefined && !stillCaller(caller.bearer, caller.key)) sessions.delete(id);
      // Anything but a successful initialize leaves no session behind.
      if (!id || !sessions.has(id)) await server.close();
    } finally {
      if (!initialized) reserved -= 1;
    }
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
  } catch (error) { releaseCache(); await closeStore(); throw error; }
  const address = http.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;
  const urlHost = isIP(host) === 6 ? `[${host}]` : host;
  const url = `http://${urlHost}:${boundPort}${MCP_PATH}`;
  let oauth: RunningOAuth | undefined;
  try {
    if (oauthOptions && store && approvalSecret) {
      const issuer = fixedIssuer ?? `http://${urlHost}:${boundPort}`;
      const resource = `${issuer}${MCP_PATH}`;
      issuerUrl = fixedIssuer ? new URL(fixedIssuer) : undefined;
      discovery = { issuer, resource, scopes: scopesSupported(profile, opts.policy) };
      authServer = new OAuthServer({
        issuer, resource, approvalSecret, profile, allowCheilHttp: Boolean(opts.allowCheilHttp), policy: opts.policy, store, onGrantChanged: grantChanged,
        ...(oauthOptions.now ? { now: oauthOptions.now } : {}),
        ...(oauthOptions.fetchClientMetadata ? { fetchClientMetadata: oauthOptions.fetchClientMetadata } : {}),
      });
      oauth = { issuer, resource, approvalSecret, generatedSecret: providedSecret === undefined };
    } else discovery = oauthDiscovery(env, url);
  } catch (error) { releaseCache(); await new Promise<void>(done => http.close(() => done())); await closeStore(); throw error; }

  const revalidator = setInterval(revalidate, opts.revalidateMs ?? REVALIDATE_MS);
  revalidator.unref();
  const sweep = setInterval(() => {
    const cutoff = Date.now() - idleMs;
    for (const [id, session] of sessions) {
      if (session.active > 0 || session.lastSeen >= cutoff) continue;
      closeSession(id, session);
    }
  }, Math.min(idleMs, 60_000));
  sweep.unref();

  /**
   * Graceful shutdown, in order: stop accepting connections and new requests, let requests in progress finish
   * (up to drainMs), close the MCP sessions, drop the remaining connections, wait for every tool call that is
   * still running (a dropped connection does not stop one), and only then let note-cache saves resume (a read-only
   * server must not write while any of its work is still running) and release the OAuth store.
   */
  let closed: Promise<void> | undefined;
  const shutdown = async () => {
    closing = true;
    clearInterval(sweep);
    clearInterval(revalidator);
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
    await closeStore();
  };

  return {
    url,
    profile,
    http,
    ...(oauth ? { oauth } : {}),
    sessionCount: () => sessions.size,
    close() {
      closed ??= shutdown();
      return closed;
    },
  };
}
