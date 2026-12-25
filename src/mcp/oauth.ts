/**
 * Edu's built-in OAuth 2.1 authorization server for `edu mcp --http --oauth`, so remote MCP clients (Claude on the
 * web and mobile, Claude Code, any MCP client) can connect with no external identity provider.
 *
 * What it implements, per the MCP authorization spec:
 * - authorization code grant with mandatory PKCE S256 (`plain` and a missing challenge are refused);
 * - RFC 8414 authorization server metadata and RFC 9207 `iss` on every authorization response;
 * - RFC 7591 dynamic client registration, and OAuth Client ID Metadata Documents (an `https://` client_id is
 *   fetched with an SSRF guard: no redirects, a size and time cap, and no private, loopback or link-local address);
 * - RFC 8707 resource indicators: tokens are bound to the canonical MCP URL and refused elsewhere;
 * - refresh tokens only with `offline_access`, rotated on every use; a reused refresh token revokes its family;
 * - RFC 7009 revocation;
 * - client authentication `none`, `client_secret_post` and `client_secret_basic` (RFC 6749 §2.3.1).
 *
 * Nothing is ever auto-approved. The consent page shows the client, its redirect, the served profile and the access
 * it would get; approving needs the per-request CSRF token, the browser-binding cookie and the owner approval secret
 * (compared in constant time). A Cheil profile also needs its own explicit approval, on a server started with
 * `--allow-cheil-http`.
 *
 * Scopes: `edu:read`, `edu:write`, `edu:write:<folder>`, `edu:profile:<personal|cheil>`, `offline_access`. They can
 * only narrow what the server allows: a read-only server grants read-only, and folder scopes outside the server's
 * `--write-folders` are dropped. Granted scopes are what the consent page shows and the token response returns.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import type { ClientRequest, IncomingMessage, ServerResponse } from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import { TOOL_ANNOTATIONS } from './tools/annotations.js';
import { parseWriteFolders, REFRESHING_READS, type ToolPolicy } from './policy.js';
import { hashSecret, newSecret, StoreDurabilityError, type ClientAuthMethod, type OAuthStore, type TokenRecord } from './oauth-store.js';

export const SCOPE_READ = 'edu:read';
export const SCOPE_WRITE = 'edu:write';
export const SCOPE_OFFLINE = 'offline_access';
const WRITE_FOLDER_PREFIX = 'edu:write:';
const PROFILE_PREFIX = 'edu:profile:';

/**
 * The scopes this server can actually grant, for RFC 8414 and RFC 9728 metadata: `edu:write` only when the server
 * allows writes, and only the served profile. (`edu:write:<folder>` is a family, not one scope, so it is not listed.)
 */
export function scopesSupported(profile: { id: string }, policy: ToolPolicy): string[] {
  return [SCOPE_READ, ...(policy.readonly ? [] : [SCOPE_WRITE]), SCOPE_OFFLINE, `${PROFILE_PREFIX}${profile.id}`];
}

export const AUTHORIZATION_SERVER_METADATA_PATH = '/.well-known/oauth-authorization-server';
export const AUTHORIZE_PATH = '/oauth/authorize';
export const TOKEN_PATH = '/oauth/token';
export const REGISTER_PATH = '/oauth/register';
export const REVOKE_PATH = '/oauth/revoke';

export const ACCESS_TOKEN_TTL_MS = 60 * 60_000;
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60_000;
export const AUTHORIZATION_CODE_TTL_MS = 60_000;
export const CONSENT_TTL_MS = 10 * 60_000;
export const MAX_CLIENTS = 64;
const MAX_PENDING = 64;
const MAX_CODES = 256;
const MAX_FORM_BYTES = 8 * 1024;
const MAX_REGISTRATION_BYTES = 16 * 1024;
const MAX_REDIRECT_URIS = 10;
const MAX_SECRET_ATTEMPTS = 3;
/** Wrong approval secrets the whole server tolerates per window before it refuses approvals for the window. */
const MAX_SECRET_FAILURES = 10;
const SECRET_FAILURE_WINDOW_MS = 10 * 60_000;
export const MIN_APPROVAL_SECRET_LENGTH = 16;
const BINDING_COOKIE = 'edu_oauth_binding';

export const CIMD_MAX_BYTES = 5 * 1024;
export const CIMD_TIMEOUT_MS = 5_000;
const CIMD_CACHE_MS = 5 * 60_000;
const MAX_CIMD_CACHE = 64;

const SUPPORTED_GRANTS = ['authorization_code', 'refresh_token'];
const AUTH_METHODS: readonly ClientAuthMethod[] = ['none', 'client_secret_post', 'client_secret_basic'];
const PKCE = /^[A-Za-z0-9\-._~]{43,128}$/;
const SCOPE_TOKEN = /^[\x21\x23-\x5B\x5D-\x7E]+$/;

/** An OAuth error response: `error`, `error_description`, and the HTTP status it goes out with. */
export class OAuthError extends Error {
  constructor(readonly code: string, description: string, readonly status = 400, readonly headers: Record<string, string> = {}) { super(description); }
}

const BASIC_CHALLENGE = { 'www-authenticate': 'Basic realm="edu"' };

/**
 * The client credentials of an `Authorization: Basic` header, or undefined when there is no such header. RFC 6749
 * §2.3.1: the id and secret are form-urlencoded before base64, so they are decoded after the split. Any other
 * Authorization scheme, or malformed Basic credentials, is refused.
 */
export function basicCredentials(header: string | string[] | undefined): { id: string; secret: string } | undefined {
  if (header === undefined) return undefined;
  const match = typeof header === 'string' ? /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header.trim()) : null;
  if (!match) throw new OAuthError('invalid_client', 'the Authorization header must carry HTTP Basic client credentials', 401, BASIC_CHALLENGE);
  const decoded = Buffer.from(match[1]!, 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  const formDecode = (value: string) => decodeURIComponent(value.replace(/\+/g, ' '));
  try {
    if (colon < 1) throw new Error('no id');
    const id = formDecode(decoded.slice(0, colon));
    const secret = formDecode(decoded.slice(colon + 1));
    if (!id || !secret) throw new Error('empty');
    return { id, secret };
  } catch { throw new OAuthError('invalid_client', 'malformed HTTP Basic client credentials', 401, BASIC_CHALLENGE); }
}

/** Throws unless the owner approval secret is long enough and holds no whitespace. Never echoes the value. */
export function validateApprovalSecret(secret: string, source: string): string {
  if (secret.length < MIN_APPROVAL_SECRET_LENGTH) throw new Error(`${source} must be at least ${MIN_APPROVAL_SECRET_LENGTH} characters`);
  if (/\s/.test(secret)) throw new Error(`${source} must not contain whitespace`);
  return secret;
}

const loopbackName = (hostname: string) => ['127.0.0.1', '[::1]', '::1', 'localhost'].includes(hostname.toLowerCase());

/**
 * Validates a redirect URI a client registers: https, or http on a loopback host (127.0.0.1, [::1], localhost).
 * No wildcard, fragment, credentials, or other scheme (javascript:, data:, custom schemes).
 */
export function validateRedirectUri(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 2000) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be non-empty strings');
  if (value.includes('*')) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must not contain wildcards');
  if (value.includes('#')) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must not contain a fragment');
  if (/[\s<>"`]/.test(value)) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must not contain spaces or markup');
  let url: URL;
  try { url = new URL(value); }
  catch { throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be absolute URLs'); }
  if (url.username || url.password) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must not carry credentials');
  if (url.protocol === 'https:' && url.hostname) return value;
  if (url.protocol === 'http:' && loopbackName(url.hostname)) return value;
  throw new OAuthError('invalid_redirect_uri', 'redirect_uris must use https, or http on 127.0.0.1, [::1] or localhost');
}

/**
 * Whether a presented redirect URI is one the client registered: exact string match, except that a loopback http
 * redirect may use any port (RFC 8252 §7.3; native clients pick a free port at runtime).
 */
export function redirectMatches(registered: readonly string[], presented: string): boolean {
  if (registered.includes(presented)) return true;
  let wanted: URL;
  try { wanted = new URL(presented); }
  catch { return false; }
  if (wanted.protocol !== 'http:' || !loopbackName(wanted.hostname) || wanted.hash || wanted.username || wanted.password) return false;
  return registered.some((entry) => {
    try {
      const url = new URL(entry);
      return url.protocol === 'http:' && url.hostname === wanted.hostname && url.pathname === wanted.pathname && url.search === wanted.search;
    } catch { return false; }
  });
}

/** Splits and checks a scope parameter. Unknown scopes are refused rather than ignored. */
export function parseScopes(raw: string | undefined): string[] {
  const items = (raw ?? '').split(' ').filter(Boolean);
  const out: string[] = [];
  for (const item of items) {
    if (!SCOPE_TOKEN.test(item)) throw new OAuthError('invalid_scope', 'scope holds an invalid character');
    if (item === SCOPE_READ || item === SCOPE_WRITE || item === SCOPE_OFFLINE) { if (!out.includes(item)) out.push(item); continue; }
    if (item.startsWith(PROFILE_PREFIX)) {
      const id = item.slice(PROFILE_PREFIX.length);
      if (id !== 'personal' && id !== 'cheil') throw new OAuthError('invalid_scope', `unknown profile scope ${item}`);
      if (!out.includes(item)) out.push(item);
      continue;
    }
    if (item.startsWith(WRITE_FOLDER_PREFIX)) {
      let folder: string;
      try { folder = parseWriteFolders([item.slice(WRITE_FOLDER_PREFIX.length)])[0]!; }
      catch (error) { throw new OAuthError('invalid_scope', `${item}: ${(error as Error).message}`); }
      const scope = `${WRITE_FOLDER_PREFIX}${folder}`;
      if (!out.includes(scope)) out.push(scope);
      continue;
    }
    throw new OAuthError('invalid_scope', `unknown scope ${item}; supported: ${SCOPE_READ}, ${SCOPE_WRITE}, ${WRITE_FOLDER_PREFIX}<folder>, ${SCOPE_OFFLINE}, ${PROFILE_PREFIX}<profile>`);
  }
  return out;
}

const inside = (folder: string, allowed: readonly string[] | undefined) => !allowed?.length || allowed.some(base => folder === base || folder.startsWith(`${base}/`));
const scopeFolders = (scope: readonly string[]) => scope.filter(item => item.startsWith(WRITE_FOLDER_PREFIX)).map(item => item.slice(WRITE_FOLDER_PREFIX.length));

export interface GrantedScopes { scope: string[]; notes: string[] }

/**
 * What the server grants for requested scopes: always `edu:read` and the served profile; writes only when the server
 * allows them, confined to folder scopes that lie inside its own `--write-folders`; `offline_access` only for clients
 * registered for refresh tokens. A profile scope for another profile is refused.
 */
export function grantScopes(requested: readonly string[], server: { policy: ToolPolicy; profile: string; refresh: boolean }): GrantedScopes {
  const notes: string[] = [];
  for (const item of requested) {
    if (item.startsWith(PROFILE_PREFIX) && item !== `${PROFILE_PREFIX}${server.profile}`) {
      throw new OAuthError('invalid_scope', `this server serves the ${server.profile} profile, not ${item.slice(PROFILE_PREFIX.length)}`);
    }
  }
  const scope = [SCOPE_READ, `${PROFILE_PREFIX}${server.profile}`];
  const folders = scopeFolders(requested);
  const wantsWrite = requested.includes(SCOPE_WRITE) || folders.length > 0;
  if (wantsWrite && server.policy.readonly) notes.push('Write access was requested, but this server is read-only: read-only access is granted.');
  else if (folders.length) {
    const allowed = folders.filter(folder => inside(folder, server.policy.writeFolders));
    const dropped = folders.filter(folder => !allowed.includes(folder));
    if (dropped.length) notes.push(`Not granted (outside this server's --write-folders): ${dropped.join(', ')}.`);
    scope.push(...allowed.map(folder => `${WRITE_FOLDER_PREFIX}${folder}`));
  } else if (wantsWrite) scope.push(SCOPE_WRITE);
  if (requested.includes(SCOPE_OFFLINE)) {
    if (server.refresh) scope.push(SCOPE_OFFLINE);
    else notes.push('offline_access was requested, but this client is not registered for refresh tokens.');
  }
  return { scope, notes };
}

/**
 * The tool policy for an MCP session opened with a granted scope: never wider than the server's own policy.
 * Checked again on every session, so a server restarted with a narrower policy narrows old tokens too.
 */
export function grantPolicy(server: ToolPolicy, scope: readonly string[]): ToolPolicy {
  if (server.readonly) return { readonly: true };
  const folders = scopeFolders(scope);
  if (folders.length) {
    const allowed = folders.filter(folder => inside(folder, server.writeFolders));
    return allowed.length ? { readonly: false, writeFolders: allowed } : { readonly: true };
  }
  return scope.includes(SCOPE_WRITE) ? server : { readonly: true };
}

/** Whether a policy lets this (known) tool run, as far as the policy guard decides without the tool's input. */
function policyRuns(policy: ToolPolicy, tool: string): boolean {
  const annotations = TOOL_ANNOTATIONS[tool]!;
  const confined = Boolean(policy.writeFolders?.length);
  // Crew-refreshing reads and agent tools have effects no folder can confine: they need the full write policy.
  if (REFRESHING_READS.has(tool) || annotations.destructiveHint) return !policy.readonly && !confined;
  return annotations.readOnlyHint || !policy.readonly;
}

/**
 * Whether a call needs no step-up: false only when this grant's scope is what refuses the tool and `edu:write`
 * would let it run on this server. Anything else is the server's to answer (an unknown tool, `edu_project_use` on a
 * locked HTTP workspace, a tool this server refuses whatever the scope, folder checks), never a 403 asking for a
 * scope that would not help.
 */
export function scopeAllowsTool(scope: readonly string[], tool: string, server: ToolPolicy): boolean {
  if (!TOOL_ANNOTATIONS[tool] || tool === 'edu_project_use') return true;
  if (policyRuns(grantPolicy(server, scope), tool)) return true;
  return !policyRuns(grantPolicy(server, [SCOPE_READ, SCOPE_WRITE]), tool);
}

/** Private, loopback, link-local, shared, documentation, multicast and reserved ranges: never fetched. */
const BLOCKED = (() => {
  const list = new BlockList();
  for (const [net, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
    ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ] as const) list.addSubnet(net, bits, 'ipv4');
  for (const [net, bits] of [
    ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23],
    ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  ] as const) list.addSubnet(net, bits, 'ipv6');
  return list;
})();

/** Whether an IP address may not be fetched (anything not plainly public). Unparsable input counts as blocked. */
export function isBlockedAddress(address: string): boolean {
  const bare = address.replace(/^\[(.*)\]$/, '$1');
  const family = isIP(bare);
  if (family === 4) return BLOCKED.check(bare, 'ipv4');
  if (family !== 6) return true;
  // An IPv4-mapped address (::ffff:a.b.c.d, or its hex form) is judged as the IPv4 address it carries. (A
  // ::ffff:0:0/96 rule cannot be used: BlockList would match every IPv4 address against it.)
  const mapped = /^(?:0{0,4}:){0,4}:?(?:0{0,4}:)?ffff:(.+)$/i.exec(bare)?.[1];
  if (mapped !== undefined) {
    if (isIP(mapped) === 4) return BLOCKED.check(mapped, 'ipv4');
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(mapped);
    if (!hex) return true;
    const value = (parseInt(hex[1]!, 16) << 16 | parseInt(hex[2]!, 16)) >>> 0;
    return BLOCKED.check([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255].join('.'), 'ipv4');
  }
  return BLOCKED.check(bare, 'ipv6');
}

/** Checks a Client ID Metadata Document URL: https, a path, no credentials, query, fragment or dot segments. */
export function validateClientMetadataUrl(clientId: string): URL {
  let url: URL;
  try { url = new URL(clientId); }
  catch { throw new OAuthError('invalid_client', 'client_id is not a valid URL'); }
  if (url.protocol !== 'https:') throw new OAuthError('invalid_client', 'a URL client_id must use https');
  if (url.username || url.password || url.search || url.hash || clientId.includes('#') || clientId.includes('?')) {
    throw new OAuthError('invalid_client', 'a URL client_id must not carry credentials, a query or a fragment');
  }
  if (url.pathname === '/' || !url.pathname) throw new OAuthError('invalid_client', 'a URL client_id must have a path');
  // The parser removes dot segments and lowercases the host, so any of those makes the spelling differ.
  if (url.href !== clientId) throw new OAuthError('invalid_client', 'a URL client_id must be in canonical form, with no dot segments');
  return url;
}

export interface MetadataFetchOptions {
  /** DNS lookup (tests inject one); every address it returns must be public. */
  lookup?: (hostname: string) => Promise<LookupAddress[]>;
  timeoutMs?: number;
  maxBytes?: number;
  /** The HTTPS request function (tests inject a slow server). */
  request?: typeof httpsRequest;
}

const defaultLookup = (hostname: string) => new Promise<LookupAddress[]>((done, fail) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => error ? fail(error) : done(addresses));
});

/**
 * Fetches a Client ID Metadata Document with an SSRF guard: the host must resolve only to public addresses (checked
 * on the connection's own lookup, so DNS cannot rebind between check and connect), redirects are refused, and the
 * body is capped in size and time.
 */
export async function fetchClientMetadataDocument(clientId: string, opts: MetadataFetchOptions = {}): Promise<unknown> {
  const url = validateClientMetadataUrl(clientId);
  const resolveHost = opts.lookup ?? defaultLookup;
  const maxBytes = opts.maxBytes ?? CIMD_MAX_BYTES;
  const timeoutMs = opts.timeoutMs ?? CIMD_TIMEOUT_MS;
  const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1');
  // One wall-clock deadline for the whole operation: DNS, connect, headers and body. Whatever is in progress when it
  // fires (a lookup that never answers, a server dripping one byte at a time) is abandoned and its request destroyed,
  // and nothing starts after it: a lookup answering late opens no request.
  let req: ClientRequest | undefined;
  let cancelled = false;
  const timedOut = () => new OAuthError('invalid_client', 'client metadata fetch timed out');
  let expire!: (error: OAuthError) => void;
  const expired = new Promise<never>((_, fail) => { expire = fail; });
  expired.catch(() => undefined);
  const deadline = setTimeout(() => { cancelled = true; req?.destroy(); expire(timedOut()); }, timeoutMs);
  const fetch = async (): Promise<string> => {
    if (isIP(hostname)) {
      if (isBlockedAddress(hostname)) throw new OAuthError('invalid_client', 'client metadata host is not a public address');
    } else {
      // Resolve once up front so a blocked host fails before any socket opens.
      const addresses = await resolveHost(hostname).catch(() => { throw new OAuthError('invalid_client', 'client metadata host cannot be resolved'); });
      if (cancelled) throw timedOut();
      if (!addresses.length || addresses.some(entry => isBlockedAddress(entry.address))) throw new OAuthError('invalid_client', 'client metadata host is not a public address');
    }
    const guardedLookup: LookupFunction = (host, options, callback) => {
      resolveHost(host).then((addresses) => {
        if (cancelled) { callback(timedOut() as unknown as NodeJS.ErrnoException, '', 0); return; }
        if (!addresses.length || addresses.some(entry => isBlockedAddress(entry.address))) {
          callback(new Error('blocked address'), '', 0);
          return;
        }
        if ((options as { all?: boolean }).all) (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
        else callback(null, addresses[0]!.address, addresses[0]!.family);
      }, (error: Error) => callback(error as NodeJS.ErrnoException, '', 0));
    };
    if (cancelled) throw timedOut();
    return new Promise<string>((done, fail) => {
      const request = (opts.request ?? httpsRequest)(url, { method: 'GET', lookup: guardedLookup, headers: { accept: 'application/json' }, timeout: timeoutMs }, (res) => {
        // A refused answer is not read at all: its body is dropped with the connection, never drained.
        if (res.statusCode !== 200) { request.destroy(); fail(new OAuthError('invalid_client', `client metadata answered HTTP ${res.statusCode ?? 0} (redirects are not followed)`)); return; }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) { request.destroy(); fail(new OAuthError('invalid_client', `client metadata is larger than ${maxBytes} bytes`)); return; }
          chunks.push(chunk);
        });
        res.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
        res.on('error', () => fail(new OAuthError('invalid_client', 'client metadata could not be read')));
      });
      req = request;
      // `timeout` fires on an idle socket; the deadline above bounds the total.
      request.on('timeout', () => { request.destroy(); fail(new OAuthError('invalid_client', 'client metadata fetch timed out')); });
      request.on('error', (error) => fail(error instanceof OAuthError ? error : new OAuthError('invalid_client', 'client metadata could not be fetched')));
      request.end();
    });
  };
  let body: string;
  try { body = await Promise.race([fetch(), expired]); }
  finally { clearTimeout(deadline); req?.destroy(); }
  try { return JSON.parse(body); }
  catch { throw new OAuthError('invalid_client', 'client metadata is not JSON'); }
}

/** A client as the authorization server sees it, registered through DCR or described by a metadata document. */
export interface ResolvedClient {
  id: string;
  name?: string;
  redirectUris: string[];
  authMethod: ClientAuthMethod;
  secretHash?: string;
  grantTypes: string[];
  source: 'registered' | 'metadata';
}

const cleanName = (value: unknown, max = 100): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new OAuthError('invalid_client_metadata', 'client_name must be a string');
  const name = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return name ? name.slice(0, max) : undefined;
};

function grantTypesOf(value: unknown, error: string): string[] {
  if (value === undefined) return [...SUPPORTED_GRANTS];
  if (!Array.isArray(value) || !value.length || value.some(item => typeof item !== 'string' || !SUPPORTED_GRANTS.includes(item))) {
    throw new OAuthError(error, `grant_types must be a subset of ${SUPPORTED_GRANTS.join(', ')}`);
  }
  if (!value.includes('authorization_code')) throw new OAuthError(error, 'grant_types must include authorization_code');
  return [...new Set(value as string[])];
}

function redirectUrisOf(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be a non-empty array');
  if (value.length > MAX_REDIRECT_URIS) throw new OAuthError('invalid_redirect_uri', `at most ${MAX_REDIRECT_URIS} redirect_uris`);
  return [...new Set(value.map(validateRedirectUri))];
}

/** Validates a fetched Client ID Metadata Document against the URL it was fetched from. */
export function parseClientMetadataDocument(clientId: string, doc: unknown): ResolvedClient {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new OAuthError('invalid_client', 'client metadata must be a JSON object');
  const meta = doc as Record<string, unknown>;
  if (meta.client_id !== clientId) throw new OAuthError('invalid_client', 'client metadata client_id does not match its URL');
  if ('client_secret' in meta || 'client_secret_expires_at' in meta) throw new OAuthError('invalid_client', 'client metadata must not carry a client secret');
  const method = meta.token_endpoint_auth_method ?? 'none';
  if (method !== 'none') throw new OAuthError('invalid_client', 'metadata-document clients must use token_endpoint_auth_method "none"');
  if (meta.response_types !== undefined && (!Array.isArray(meta.response_types) || meta.response_types.some(item => item !== 'code'))) {
    throw new OAuthError('invalid_client', 'response_types must be ["code"]');
  }
  let redirectUris: string[];
  try { redirectUris = redirectUrisOf(meta.redirect_uris); }
  catch (error) { throw new OAuthError('invalid_client', `client metadata: ${(error as Error).message}`); }
  let name: string | undefined;
  try { name = cleanName(meta.client_name); }
  catch { throw new OAuthError('invalid_client', 'client metadata client_name must be a string'); }
  return { id: clientId, ...(name ? { name } : {}), redirectUris, authMethod: 'none', grantTypes: grantTypesOf(meta.grant_types, 'invalid_client'), source: 'metadata' };
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const sameHash = (hex: string, value: string) => {
  const left = Buffer.from(hex, 'hex');
  const right = Buffer.from(hashSecret(value), 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
};

/** base64url(SHA-256(verifier)) === challenge, in constant time. */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!PKCE.test(verifier)) return false;
  const computed = createHash('sha256').update(verifier, 'ascii').digest('base64url');
  return sameSecret(computed, challenge);
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** Strips the trailing slash of a URL's path so `https://h/mcp/` and `https://h/mcp` compare equal. */
function normalizeResource(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.hash) return undefined;
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.href.replace(/\/$/, '');
  } catch { return undefined; }
}

interface PendingConsent {
  client: ResolvedClient;
  redirectUri: string;
  state?: string;
  challenge: string;
  scope: string[];
  notes: string[];
  binding: string;
  expiresAt: number;
  attempts: number;
}

interface CodeRecord {
  clientId: string;
  redirectUri: string;
  challenge: string;
  resource: string;
  scope: string[];
  profile: string;
  expiresAt: number;
  used: boolean;
  family?: string;
  /** A replay arrived while the code's tokens were being saved: the code stays consumed even if the save fails. */
  replayed?: boolean;
}

/** An authenticated OAuth access token: its family (one authorization) and granted scope. */
export interface OAuthGrant { readonly family: string; readonly clientId: string; readonly scope: readonly string[] }

export interface OAuthServerOptions {
  /** The issuer: an origin (https, or http on loopback), published exactly as given. */
  issuer: string;
  /** The canonical MCP resource tokens are bound to, e.g. https://edu.example.ts.net/mcp. */
  resource: string;
  approvalSecret: string;
  profile: { id: string };
  allowCheilHttp: boolean;
  /** The server's own tool policy; grants never exceed it. */
  policy: ToolPolicy;
  store: OAuthStore;
  now?: () => number;
  /** Replaces the guarded CIMD fetch (tests). Returns the parsed document. */
  fetchClientMetadata?: (clientId: string) => Promise<unknown>;
  /**
   * Called once a grant changed in the store: `scope` undefined when its tokens were revoked, else the scope it now
   * carries (after a refresh). The HTTP server closes the sessions the grant no longer covers.
   */
  onGrantChanged?: (family: string, scope?: readonly string[]) => void;
}

type Params = URLSearchParams;

/** One value of a parameter; a repeated parameter is refused (RFC 6749 §3.1). */
function single(params: Params, name: string): string | undefined {
  const values = params.getAll(name);
  if (values.length > 1) throw new OAuthError('invalid_request', `${name} must not be repeated`);
  return values[0];
}

async function readBody(req: IncomingMessage, max: number): Promise<string> {
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > max) throw new OAuthError('invalid_request', `request body is larger than ${max} bytes`, 413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new OAuthError('invalid_request', `request body is larger than ${max} bytes`, 413);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const isForm = (req: IncomingMessage) => (req.headers['content-type'] ?? '').toLowerCase().startsWith('application/x-www-form-urlencoded');
const isJson = (req: IncomingMessage) => (req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json');

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

const NO_STORE = { 'cache-control': 'no-store', pragma: 'no-cache' };
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8', ...NO_STORE, 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...NO_STORE, ...headers });
  res.end(JSON.stringify(body));
}

function oauthError(res: ServerResponse, error: OAuthError): void {
  json(res, error.status, { error: error.code, error_description: error.message }, error.headers);
}

export class OAuthServer {
  readonly issuer: string;
  readonly resource: string;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingConsent>();
  private readonly codes = new Map<string, CodeRecord>();
  private readonly metadataCache = new Map<string, { client: ResolvedClient; expiresAt: number }>();
  private secretFailures: number[] = [];

  constructor(private readonly opts: OAuthServerOptions) {
    this.issuer = opts.issuer;
    this.resource = opts.resource;
    this.now = opts.now ?? Date.now;
  }

  /** RFC 8414 metadata. */
  metadata(): Record<string, unknown> {
    return {
      issuer: this.issuer,
      authorization_endpoint: `${this.issuer}${AUTHORIZE_PATH}`,
      token_endpoint: `${this.issuer}${TOKEN_PATH}`,
      registration_endpoint: `${this.issuer}${REGISTER_PATH}`,
      revocation_endpoint: `${this.issuer}${REVOKE_PATH}`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: SUPPORTED_GRANTS,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: [...AUTH_METHODS],
      revocation_endpoint_auth_methods_supported: [...AUTH_METHODS],
      scopes_supported: scopesSupported(this.opts.profile, this.opts.policy),
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    };
  }

  /** Whether this path is one of the authorization server's routes. */
  handles(path: string): boolean {
    return [AUTHORIZATION_SERVER_METADATA_PATH, AUTHORIZE_PATH, TOKEN_PATH, REGISTER_PATH, REVOKE_PATH].includes(path);
  }

  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method ?? 'GET';
    try {
      switch (url.pathname) {
        case AUTHORIZATION_SERVER_METADATA_PATH:
          if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { error: 'invalid_request', error_description: 'use GET' }, { allow: 'GET, HEAD' });
          return json(res, 200, this.metadata());
        case AUTHORIZE_PATH:
          if (method === 'GET') return await this.authorizePage(req, res, url.searchParams);
          if (method === 'POST') return await this.authorizeDecision(req, res);
          return json(res, 405, { error: 'invalid_request', error_description: 'use GET or POST' }, { allow: 'GET, POST' });
        case TOKEN_PATH:
          if (method !== 'POST') return json(res, 405, { error: 'invalid_request', error_description: 'use POST' }, { allow: 'POST' });
          return await this.token(req, res);
        case REGISTER_PATH:
          if (method !== 'POST') return json(res, 405, { error: 'invalid_request', error_description: 'use POST' }, { allow: 'POST' });
          return await this.register(req, res);
        case REVOKE_PATH:
          if (method !== 'POST') return json(res, 405, { error: 'invalid_request', error_description: 'use POST' }, { allow: 'POST' });
          return await this.revoke(req, res);
        default:
          return json(res, 404, { error: 'not_found' });
      }
    } catch (error) {
      if (error instanceof OAuthError) return oauthError(res, error);
      throw error;
    }
  }

  /** The grant behind an access token, or undefined when it is unknown, expired, revoked or bound elsewhere. */
  authenticate(token: string): OAuthGrant | undefined {
    const record = this.opts.store.token(token);
    if (!record || record.kind !== 'access' || record.used) return undefined;
    if (record.resource !== this.resource || record.profile !== this.opts.profile.id) return undefined;
    return { family: record.family, clientId: record.client_id, scope: record.scope };
  }

  /** The scopes of the grant's live access tokens here: none once it is revoked or every token expired. */
  liveScopes(family: string): (readonly string[])[] {
    return this.opts.store.familyAccess(family)
      .filter(record => record.resource === this.resource && record.profile === this.opts.profile.id)
      .map(record => record.scope);
  }

  private sameResource(value: string): boolean {
    return normalizeResource(value) === normalizeResource(this.resource);
  }

  private async resolveClient(id: string): Promise<ResolvedClient | undefined> {
    const registered = this.opts.store.client(id);
    if (registered) {
      return {
        id, ...(registered.client_name ? { name: registered.client_name } : {}), redirectUris: registered.redirect_uris,
        authMethod: registered.token_endpoint_auth_method, ...(registered.client_secret_hash ? { secretHash: registered.client_secret_hash } : {}),
        grantTypes: registered.grant_types, source: 'registered',
      };
    }
    if (!id.startsWith('https://')) return undefined;
    validateClientMetadataUrl(id);
    const cached = this.metadataCache.get(id);
    if (cached && cached.expiresAt > this.now()) return cached.client;
    const doc = this.opts.fetchClientMetadata ? await this.opts.fetchClientMetadata(id) : await fetchClientMetadataDocument(id);
    const client = parseClientMetadataDocument(id, doc);
    if (this.metadataCache.size >= MAX_CIMD_CACHE) this.metadataCache.delete(this.metadataCache.keys().next().value!);
    this.metadataCache.set(id, { client, expiresAt: this.now() + CIMD_CACHE_MS });
    return client;
  }

  private redirectWith(res: ServerResponse, status: 302 | 303, redirectUri: string, params: Record<string, string | undefined>): void {
    const target = new URL(redirectUri);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) target.searchParams.set(key, value);
    // RFC 9207: every authorization response names its issuer.
    target.searchParams.set('iss', this.issuer);
    res.writeHead(status, { location: target.href, ...NO_STORE, 'referrer-policy': 'no-referrer' });
    res.end();
  }

  private page(res: ServerResponse, status: number, title: string, body: string, headers: Record<string, string> = {}): void {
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

  private errorPage(res: ServerResponse, status: number, message: string): void {
    this.page(res, status, 'Edu authorization', `<h1>Edu could not authorize this client</h1><p class="error">${escapeHtml(message)}</p><p>Start the connection again from your MCP client.</p>`);
  }

  private access(scope: readonly string[]): string {
    const policy = grantPolicy(this.opts.policy, scope);
    if (policy.readonly) return 'Read-only: recall, read and brief. No writes, no agents.';
    if (policy.writeFolders?.length) return `Read and write, writes only in: ${policy.writeFolders.join(', ')}`;
    return 'Read and write anywhere in the brain, including starting agents';
  }

  private consent(res: ServerResponse, pending: PendingConsent, error?: string): void {
    const csrf = newSecret('', 32);
    this.prunePending();
    this.pending.set(csrf, pending);
    const { client } = pending;
    const cheil = this.opts.profile.id === 'cheil';
    const origin = client.source === 'metadata' ? new URL(client.id).host : undefined;
    const who = client.name ? escapeHtml(client.name) : '<em>unnamed client</em>';
    const notes = pending.notes.map(note => `<p class="warn">${escapeHtml(note)}</p>`).join('');
    const body = `<h1>Allow ${who} to use your Edu brain?</h1>
${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
<dl>
<dt>Client</dt><dd>${who}${origin ? ` <small>(metadata hosted at <code>${escapeHtml(origin)}</code>)</small>` : ' <small>(registered with this server)</small>'}</dd>
<dt>Client ID</dt><dd><code>${escapeHtml(client.id)}</code></dd>
<dt>Redirects to</dt><dd><code>${escapeHtml(pending.redirectUri)}</code></dd>
<dt>Profile</dt><dd>${escapeHtml(this.opts.profile.id)}</dd>
<dt>Access</dt><dd>${escapeHtml(this.access(pending.scope))}</dd>
<dt>Stays signed in</dt><dd>${pending.scope.includes(SCOPE_OFFLINE) ? 'Yes, with refresh tokens until revoked' : 'No, about one hour'}</dd>
<dt>Scopes</dt><dd><code>${escapeHtml(pending.scope.join(' '))}</code></dd>
</dl>${notes}
${cheil ? '<p class="danger">This server serves the <strong>Cheil</strong> profile: work data. Approve only if this client is cleared for Cheil data.</p>' : ''}
<form method="post" action="${AUTHORIZE_PATH}">
<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<label for="approval_secret">Owner approval secret (printed where <code>edu mcp --http --oauth</code> started)</label>
<input type="password" id="approval_secret" name="approval_secret" autocomplete="off" autofocus>
${cheil ? '<label><input type="checkbox" name="approve_cheil" value="yes"> I approve sharing the Cheil profile with this client</label>' : ''}
<div class="actions"><button type="submit" name="decision" value="approve">Approve</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
    const secure = this.issuer.startsWith('https:') ? '; Secure' : '';
    this.page(res, error ? 403 : 200, 'Authorize Edu access', body, {
      'set-cookie': `${BINDING_COOKIE}=${pending.binding}; Path=${AUTHORIZE_PATH}; HttpOnly; SameSite=Strict; Max-Age=${CONSENT_TTL_MS / 1000}${secure}`,
    });
  }

  private prunePending(): void {
    const now = this.now();
    for (const [key, entry] of this.pending) if (entry.expiresAt <= now) this.pending.delete(key);
    while (this.pending.size >= MAX_PENDING) this.pending.delete(this.pending.keys().next().value!);
  }

  private async authorizePage(req: IncomingMessage, res: ServerResponse, query: Params): Promise<void> {
    // Until the redirect URI is known to be the client's, errors are shown here, never redirected.
    let client: ResolvedClient | undefined;
    let redirectUri: string | undefined;
    try {
      const clientId = single(query, 'client_id');
      if (!clientId) return this.errorPage(res, 400, 'client_id is missing.');
      client = await this.resolveClient(clientId);
      if (!client) return this.errorPage(res, 400, 'Unknown client_id: register the client first.');
      redirectUri = single(query, 'redirect_uri');
      if (!redirectUri) return this.errorPage(res, 400, 'redirect_uri is missing.');
      if (!redirectMatches(client.redirectUris, redirectUri)) return this.errorPage(res, 400, 'redirect_uri is not registered for this client.');
    } catch (error) {
      if (error instanceof OAuthError) return this.errorPage(res, 400, error.message);
      throw error;
    }
    let state: string | undefined;
    try {
      state = single(query, 'state');
      if (single(query, 'response_type') !== 'code') throw new OAuthError('unsupported_response_type', 'response_type must be code');
      const challenge = single(query, 'code_challenge');
      if (!challenge) throw new OAuthError('invalid_request', 'code_challenge is required (PKCE with S256)');
      if (single(query, 'code_challenge_method') !== 'S256') throw new OAuthError('invalid_request', 'code_challenge_method must be S256');
      if (!PKCE.test(challenge)) throw new OAuthError('invalid_request', 'code_challenge must be 43 to 128 base64url characters');
      const resource = single(query, 'resource');
      if (resource !== undefined && !this.sameResource(resource)) throw new OAuthError('invalid_target', `resource must be ${this.resource}`);
      if (!client.grantTypes.includes('authorization_code')) throw new OAuthError('unauthorized_client', 'this client is not registered for the authorization code grant');
      if (this.opts.profile.id === 'cheil' && !this.opts.allowCheilHttp) throw new OAuthError('access_denied', 'the cheil profile is not served over HTTP');
      const { scope, notes } = grantScopes(parseScopes(single(query, 'scope') ?? SCOPE_READ), {
        policy: this.opts.policy, profile: this.opts.profile.id, refresh: client.grantTypes.includes('refresh_token'),
      });
      const existing = cookie(req, BINDING_COOKIE);
      const binding = existing && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : newSecret('', 32);
      this.consent(res, { client, redirectUri, ...(state !== undefined ? { state } : {}), challenge, scope, notes, binding, expiresAt: this.now() + CONSENT_TTL_MS, attempts: 0 });
    } catch (error) {
      if (!(error instanceof OAuthError)) throw error;
      this.redirectWith(res, 302, redirectUri, { error: error.code, error_description: error.message, state });
    }
  }

  private throttled(): boolean {
    const cutoff = this.now() - SECRET_FAILURE_WINDOW_MS;
    this.secretFailures = this.secretFailures.filter(at => at > cutoff);
    return this.secretFailures.length >= MAX_SECRET_FAILURES;
  }

  private async authorizeDecision(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isForm(req)) return this.errorPage(res, 415, 'The approval form must be posted as a form.');
    // A browser names where a form came from; only this server's own consent page may post here.
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== new URL(this.issuer).origin) return this.errorPage(res, 403, 'This approval did not come from Edu\'s consent page.');
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin') return this.errorPage(res, 403, 'This approval did not come from Edu\'s consent page.');
    let form: Params;
    try { form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES)); }
    catch (error) { if (error instanceof OAuthError) return this.errorPage(res, error.status, error.message); throw error; }
    let csrf: string | undefined;
    try { csrf = single(form, 'csrf'); }
    catch { return this.errorPage(res, 400, 'The approval form was malformed.'); }
    const pending = csrf ? this.pending.get(csrf) : undefined;
    // Single use: whatever happens next, this form cannot be posted again.
    if (csrf) this.pending.delete(csrf);
    if (!pending || pending.expiresAt <= this.now()) return this.errorPage(res, 400, 'This approval request expired or was already used.');
    const binding = cookie(req, BINDING_COOKIE);
    if (!binding || !sameSecret(binding, pending.binding)) return this.errorPage(res, 403, 'CSRF check failed: this approval was not started in this browser.');
    let decision: string | undefined, secret: string | undefined, cheil: string | undefined;
    try { decision = single(form, 'decision'); secret = single(form, 'approval_secret'); cheil = single(form, 'approve_cheil'); }
    catch { return this.errorPage(res, 400, 'The approval form was malformed.'); }
    if (decision === 'deny') return this.redirectWith(res, 303, pending.redirectUri, { error: 'access_denied', error_description: 'the owner denied access', state: pending.state });
    if (decision !== 'approve') return this.errorPage(res, 400, 'Choose Approve or Deny.');
    if (this.throttled()) return this.errorPage(res, 429, 'Too many wrong approval secrets. Wait ten minutes and start again.');
    if (!sameSecret(secret ?? '', this.opts.approvalSecret)) {
      this.secretFailures.push(this.now());
      pending.attempts += 1;
      if (pending.attempts >= MAX_SECRET_ATTEMPTS) {
        return this.redirectWith(res, 303, pending.redirectUri, { error: 'access_denied', error_description: 'wrong owner approval secret', state: pending.state });
      }
      return this.consent(res, pending, 'Wrong owner approval secret.');
    }
    if (this.opts.profile.id === 'cheil') {
      if (!this.opts.allowCheilHttp) return this.redirectWith(res, 303, pending.redirectUri, { error: 'access_denied', error_description: 'the cheil profile is not served over HTTP', state: pending.state });
      if (cheil !== 'yes') return this.consent(res, pending, 'Tick the Cheil approval to share the Cheil profile, or deny.');
    }
    const code = newSecret('edu_ac_');
    const now = this.now();
    for (const [key, entry] of this.codes) if (entry.expiresAt + CONSENT_TTL_MS <= now) this.codes.delete(key);
    while (this.codes.size >= MAX_CODES) this.codes.delete(this.codes.keys().next().value!);
    this.codes.set(hashSecret(code), {
      clientId: pending.client.id, redirectUri: pending.redirectUri, challenge: pending.challenge, resource: this.resource,
      scope: pending.scope, profile: this.opts.profile.id, expiresAt: now + AUTHORIZATION_CODE_TTL_MS, used: false,
    });
    this.redirectWith(res, 303, pending.redirectUri, { code, state: pending.state });
  }

  /**
   * Client authentication at the token and revocation endpoints: `none`, `client_secret_post` or
   * `client_secret_basic`. A client must use the method it registered, and exactly one: Basic credentials and a form
   * `client_secret` together are refused (RFC 6749 §2.3).
   */
  private async authenticateClient(req: IncomingMessage, form: Params): Promise<ResolvedClient> {
    const basic = basicCredentials(req.headers.authorization);
    const formId = single(form, 'client_id');
    const formSecret = single(form, 'client_secret');
    if (basic && formSecret !== undefined) throw new OAuthError('invalid_request', 'send client credentials once: HTTP Basic or client_secret, not both');
    if (basic && formId !== undefined && formId !== basic.id) throw new OAuthError('invalid_client', 'client_id does not match the HTTP Basic credentials', 401, BASIC_CHALLENGE);
    const clientId = basic?.id ?? formId;
    const challenge = basic ? BASIC_CHALLENGE : undefined;
    if (!clientId) throw new OAuthError('invalid_client', 'client_id is missing', 401, challenge);
    let client: ResolvedClient | undefined;
    try { client = await this.resolveClient(clientId); }
    catch (error) { if (error instanceof OAuthError) throw new OAuthError('invalid_client', error.message, 401, challenge); throw error; }
    if (!client) throw new OAuthError('invalid_client', 'unknown client', 401, challenge);
    const used: ClientAuthMethod = basic ? 'client_secret_basic' : formSecret !== undefined ? 'client_secret_post' : 'none';
    if (client.authMethod === 'none') {
      if (used !== 'none') throw new OAuthError('invalid_client', 'this is a public client; send no client secret', 401, challenge);
      return client;
    }
    if (used !== client.authMethod) throw new OAuthError('invalid_client', `this client authenticates with ${client.authMethod}`, 401, client.authMethod === 'client_secret_basic' ? BASIC_CHALLENGE : undefined);
    const secret = basic?.secret ?? formSecret ?? '';
    if (!client.secretHash || !sameHash(client.secretHash, secret)) throw new OAuthError('invalid_client', 'client authentication failed', 401, challenge);
    return client;
  }

  /** New tokens for a grant. Synchronous on purpose: callers store them before anything else can interleave. */
  private issue(client: ResolvedClient, family: string, scope: string[], resource: string): { body: Record<string, unknown>; entries: [string, TokenRecord][] } {
    const now = this.now();
    const access = newSecret('edu_at_');
    const base = { family, client_id: client.id, scope, resource, profile: this.opts.profile.id };
    const entries: [string, TokenRecord][] = [[access, { kind: 'access', ...base, expires_at: now + ACCESS_TOKEN_TTL_MS }]];
    const body: Record<string, unknown> = { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_MS / 1000, scope: scope.join(' ') };
    if (scope.includes(SCOPE_OFFLINE) && client.grantTypes.includes('refresh_token')) {
      const refresh = newSecret('edu_rt_');
      entries.push([refresh, { kind: 'refresh', ...base, expires_at: now + REFRESH_TOKEN_TTL_MS }]);
      body.refresh_token = refresh;
    }
    return { body, entries };
  }

  private async token(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isForm(req)) throw new OAuthError('invalid_request', 'send application/x-www-form-urlencoded');
    const form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES));
    const client = await this.authenticateClient(req, form);
    const grantType = single(form, 'grant_type');
    const resource = single(form, 'resource');
    if (resource !== undefined && !this.sameResource(resource)) throw new OAuthError('invalid_target', `resource must be ${this.resource}`);
    if (grantType === 'authorization_code') {
      const code = single(form, 'code');
      const redirectUri = single(form, 'redirect_uri');
      const verifier = single(form, 'code_verifier');
      if (!code) throw new OAuthError('invalid_request', 'code is missing');
      if (!verifier) throw new OAuthError('invalid_request', 'code_verifier is required (PKCE)');
      const key = hashSecret(code);
      const record = this.codes.get(key);
      if (!record) throw new OAuthError('invalid_grant', 'unknown or expired authorization code');
      if (record.used) {
        // RFC 6749 §4.1.2: a replayed code revokes what it already issued.
        record.replayed = true;
        if (record.family) await this.revokeGrant(record.family);
        throw new OAuthError('invalid_grant', 'authorization code was already used; the tokens it issued are revoked');
      }
      if (record.expiresAt <= this.now()) { this.codes.delete(key); throw new OAuthError('invalid_grant', 'authorization code expired'); }
      if (record.clientId !== client.id) { this.codes.delete(key); throw new OAuthError('invalid_grant', 'authorization code was issued to another client'); }
      if (redirectUri !== record.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri does not match the authorization request');
      if (!pkceMatches(verifier, record.challenge)) throw new OAuthError('invalid_grant', 'code_verifier does not match the code_challenge');
      if (record.resource !== this.resource || record.profile !== this.opts.profile.id) throw new OAuthError('invalid_grant', 'authorization code was issued for another resource');
      // Marking the code used and queueing its tokens happen with no await between them, so a replay's
      // revocation is always queued after the tokens it must revoke.
      record.used = true;
      record.family = newSecret('fam_', 16);
      const { body, entries } = this.issue(client, record.family, record.scope, record.resource);
      try { await this.opts.store.addTokens(entries); }
      catch (error) {
        if (error instanceof StoreDurabilityError) {
          // The tokens are in the store (only their durability is unknown) but never reached the client: the code
          // stays spent, so a retry cannot mint a second family, and the orphaned family is revoked. A retry is a
          // replay: it revokes again (flushing what is still pending) and is refused.
          await this.revokeGrant(record.family).catch(() => undefined);
          throw new OAuthError('server_error', 'the tokens could not be saved durably and were revoked; start the authorization again', 500);
        }
        // Nothing was issued, so the code is not spent: the client may retry. Unless a replay was seen meanwhile.
        if (record.replayed) this.codes.delete(key);
        else { record.used = false; delete record.family; }
        throw new OAuthError('server_error', 'the tokens could not be saved; try again', 500);
      }
      return json(res, 200, body);
    }
    if (grantType === 'refresh_token') {
      const value = single(form, 'refresh_token');
      if (!value) throw new OAuthError('invalid_request', 'refresh_token is missing');
      const requested = single(form, 'scope');
      const narrowed = requested === undefined ? undefined : parseScopes(requested);
      let body: Record<string, unknown> = {};
      // Validation and consumption are one step under the store lock: of two concurrent refreshes only one rotates.
      // Client and resource are checked before reuse: only the token's own client, here, can trigger a revocation.
      const outcome = await this.opts.store.consumeRefresh(value, {
        check: (record) => {
          if (record.client_id !== client.id) throw new OAuthError('invalid_grant', 'refresh token was issued to another client');
          if (record.resource !== this.resource || record.profile !== this.opts.profile.id) throw new OAuthError('invalid_grant', 'refresh token was issued for another resource');
        },
        successors: (record) => {
          let scope = record.scope;
          if (narrowed) {
            const extra = narrowed.filter(item => !record.scope.includes(item));
            if (extra.length) throw new OAuthError('invalid_scope', `refresh cannot add scopes: ${extra.join(' ')}`);
            scope = [...new Set([SCOPE_READ, `${PROFILE_PREFIX}${this.opts.profile.id}`, ...narrowed])];
          }
          const issued = this.issue(client, record.family, scope, record.resource);
          body = issued.body;
          return issued.entries;
        },
      });
      if (outcome.status === 'unknown') throw new OAuthError('invalid_grant', 'unknown, expired or revoked refresh token');
      if (outcome.status === 'reused') {
        this.opts.onGrantChanged?.(outcome.family);
        throw new OAuthError('invalid_grant', 'refresh token reuse detected; every token of this authorization is revoked');
      }
      this.opts.onGrantChanged?.(outcome.record.family, String(body.scope).split(' '));
      return json(res, 200, body);
    }
    throw new OAuthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token');
  }

  private async revoke(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isForm(req)) throw new OAuthError('invalid_request', 'send application/x-www-form-urlencoded');
    const form = new URLSearchParams(await readBody(req, MAX_FORM_BYTES));
    const client = await this.authenticateClient(req, form);
    const value = single(form, 'token');
    if (!value) throw new OAuthError('invalid_request', 'token is missing');
    const record = this.opts.store.token(value);
    // RFC 7009 §2.2: an unknown token, or another client's, still answers 200 and changes nothing.
    if (record && record.client_id === client.id) {
      if (record.kind === 'refresh') await this.revokeGrant(record.family);
      else {
        // The sessions this token opened belong to its grant: they close with it.
        try { await this.opts.store.revokeToken(value); }
        finally { this.opts.onGrantChanged?.(record.family); }
      }
    }
    // A token already gone may be gone only in memory (an earlier revocation whose flush failed): the 200 waits for
    // the store to be durable, so a retry never confirms a revocation that a crash could undo.
    await this.opts.store.settle();
    res.writeHead(200, NO_STORE);
    res.end();
  }

  /** Revokes every token of a grant, then lets the HTTP server close its sessions. */
  private async revokeGrant(family: string): Promise<void> {
    // Even when the save's durability is uncertain the revocation is live in memory: sessions close either way.
    try { await this.opts.store.revokeFamily(family); }
    finally { this.opts.onGrantChanged?.(family); }
  }

  private async register(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!isJson(req)) throw new OAuthError('invalid_client_metadata', 'send application/json');
    const full = () => new OAuthError('invalid_client_metadata', `this server holds its maximum of ${MAX_CLIENTS} registered clients`, 403);
    if (this.opts.store.clientCount() >= MAX_CLIENTS) throw full();
    let meta: Record<string, unknown>;
    try { meta = JSON.parse(await readBody(req, MAX_REGISTRATION_BYTES)) as Record<string, unknown>; }
    catch (error) { if (error instanceof OAuthError) throw error; throw new OAuthError('invalid_client_metadata', 'body is not JSON'); }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new OAuthError('invalid_client_metadata', 'body must be a JSON object');
    const redirectUris = redirectUrisOf(meta.redirect_uris);
    const method = meta.token_endpoint_auth_method ?? 'none';
    if (!AUTH_METHODS.includes(method as ClientAuthMethod)) throw new OAuthError('invalid_client_metadata', `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(', ')}`);
    const authMethod = method as ClientAuthMethod;
    if (meta.response_types !== undefined && (!Array.isArray(meta.response_types) || meta.response_types.some(item => item !== 'code'))) {
      throw new OAuthError('invalid_client_metadata', 'response_types must be ["code"]');
    }
    const grantTypes = grantTypesOf(meta.grant_types, 'invalid_client_metadata');
    const name = cleanName(meta.client_name);
    const clientId = newSecret('edu_client_', 16);
    const secret = authMethod === 'none' ? undefined : newSecret('edu_cs_');
    const issuedAt = Math.floor(this.now() / 1000);
    // The cap is checked again under the store lock: concurrent registrations cannot all pass the check above.
    const added = await this.opts.store.addClient({
      client_id: clientId, ...(secret ? { client_secret_hash: hashSecret(secret) } : {}), redirect_uris: redirectUris,
      ...(name ? { client_name: name } : {}), token_endpoint_auth_method: authMethod, grant_types: grantTypes, issued_at: issuedAt,
    }, MAX_CLIENTS);
    if (!added) throw full();
    json(res, 201, {
      client_id: clientId, ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}), client_id_issued_at: issuedAt,
      redirect_uris: redirectUris, ...(name ? { client_name: name } : {}), token_endpoint_auth_method: authMethod, grant_types: grantTypes, response_types: ['code'],
    });
  }
}
