import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { request, type ClientRequest } from 'node:http';
import { chmod, mkdir, mkdtemp, open as openFile, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { noteCacheSavesSuspended } from '../brain/store.js';
import type { CrewStore } from '../crew/store.js';
import { loadSessionProfile } from '../profile/profile.js';
import { profilePathGuard, resolveOAuthFlags } from '../cli/commands/mcp.js';
import { resolveMcpLaunch } from './launch.js';
import {
  builtInIssuer, hostnameOf, MAX_HTTP_SESSIONS, parseCorsOrigin, parseOrigin, startHttpServer,
  type HttpOAuthOptions, type HttpServerOptions, type RunningHttpServer,
} from './http.js';
import {
  basicCredentials, fetchClientMetadataDocument, scopeAllowsTool, grantPolicy, grantScopes, isBlockedAddress, MAX_CLIENTS, parseClientMetadataDocument, parseScopes,
  pkceMatches, redirectMatches, scopesSupported, validateApprovalSecret, validateClientMetadataUrl, validateRedirectUri,
} from './oauth.js';
import { discardLock, hashSecret, OAUTH_LOCK_FILE, OAUTH_STORE_FILE, OAuthStore, StoreDurabilityError, type StoreIo, type TokenRecord } from './oauth-store.js';
import { createProgram } from '../cli/program.js';
import type { AclInfo } from './acl.js';
import type { ToolPolicy } from './policy.js';

const SECRET = 'owner-approval-secret-0123456789';
const STATIC = 'a'.repeat(24) + 'B7c9D1e3F5g7';
const REDIRECT = 'http://127.0.0.1:43210/callback';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step().catch(() => undefined); });

/** A throwaway Edu home: never the real ~/Edu or ~/.edu. */
async function home(profile?: 'cheil'): Promise<{ home: string; cwd: string; env: NodeJS.ProcessEnv }> {
  const root = await mkdtemp(join(tmpdir(), 'edu-mcp-oauth-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const eduHome = join(root, 'edu-home');
  const cwd = join(root, 'work');
  await mkdir(eduHome, { recursive: true });
  await mkdir(cwd, { recursive: true });
  if (profile === 'cheil') {
    await writeFile(join(eduHome, 'profile.json'), JSON.stringify({ id: 'cheil', home: eduHome, brain: join(eduHome, 'brain'), remote: 'EduardoMCheil/cheil-vault' }));
  }
  return { home: eduHome, cwd, env: { EDU_HOME: eduHome, HOME: root } };
}

type StartOptions = Partial<Omit<HttpServerOptions, 'oauth'>> & { env: NodeJS.ProcessEnv; cwd: string; oauth?: HttpOAuthOptions | false };

async function options(given: StartOptions): Promise<HttpServerOptions> {
  const profile = await loadSessionProfile({ env: given.env });
  const { oauth, ...rest } = given;
  return {
    port: 0, policy: { readonly: true }, profile, isForeignPath: await profilePathGuard(profile), ...rest,
    ...(oauth === false ? {} : { oauth: { approvalSecret: SECRET, ...oauth } }),
  };
}

async function start(given: StartOptions): Promise<RunningHttpServer> {
  const running = await startHttpServer(await options(given));
  cleanup.push(() => running.close());
  return running;
}

interface Reply { status: number; body: string; headers: Record<string, string | string[] | undefined> }

/** A raw request (cookies, Origin and redirects stay visible). */
function send(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const headers = { ...init.headers, ...(init.body !== undefined ? { 'content-length': String(Buffer.byteLength(init.body)) } : {}) };
    const req = request({ host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: init.method ?? 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

const form = (values: Record<string, string | undefined>) => new URLSearchParams(Object.entries(values).filter((e): e is [string, string] => e[1] !== undefined)).toString();
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

const originOf = (running: RunningHttpServer) => running.oauth!.issuer;

async function register(running: RunningHttpServer, meta: Record<string, unknown> = {}): Promise<Record<string, unknown> & { client_id: string; client_secret?: string }> {
  const reply = await send(`${originOf(running)}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Test client', redirect_uris: [REDIRECT], ...meta }),
  });
  expect(reply.status, reply.body).toBe(201);
  return JSON.parse(reply.body);
}

interface Consent { reply: Reply; csrf?: string; cookie?: string }

async function consentPage(running: RunningHttpServer, params: Record<string, string | undefined>, cookie?: string): Promise<Consent> {
  const url = new URL(`${originOf(running)}/oauth/authorize`);
  for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, value);
  const reply = await send(url.href, cookie ? { headers: { cookie } } : {});
  const csrf = /name="csrf" value="([^"]+)"/.exec(reply.body)?.[1];
  const setCookie = reply.headers['set-cookie']?.[0];
  return { reply, ...(csrf ? { csrf } : {}), ...(setCookie ? { cookie: setCookie.split(';')[0] } : cookie ? { cookie } : {}) };
}

async function decide(running: RunningHttpServer, consent: Consent, extra: Record<string, string | undefined> = {}, headers: Record<string, string> = {}): Promise<Reply> {
  return send(`${originOf(running)}/oauth/authorize`, {
    method: 'POST',
    headers: { ...FORM, origin: originOf(running), ...(consent.cookie ? { cookie: consent.cookie } : {}), ...headers },
    body: form({ csrf: consent.csrf, decision: 'approve', approval_secret: SECRET, ...extra }),
  });
}

const authorizeParams = (clientId: string, challenge: string, extra: Record<string, string | undefined> = {}) => ({
  response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'state-123', ...extra,
});

/** The query of a redirect. */
const redirected = (reply: Reply) => new URL(String(reply.headers.location)).searchParams;

async function token(running: RunningHttpServer, values: Record<string, string | undefined>, headers: Record<string, string> = {}): Promise<{ status: number; json: Record<string, unknown> }> {
  const reply = await send(`${originOf(running)}/oauth/token`, { method: 'POST', headers: { ...FORM, ...headers }, body: form(values) });
  return { status: reply.status, json: reply.body ? JSON.parse(reply.body) : {} };
}

interface Tokens { access_token: string; refresh_token?: string; scope: string; client_id: string; client_secret?: string }

/** DCR (unless a client is given), consent, code, token exchange. */
async function authorize(running: RunningHttpServer, opts: { scope?: string; client?: { client_id: string; client_secret?: string }; extra?: Record<string, string> } = {}): Promise<Tokens> {
  const client = opts.client ?? await register(running);
  const { verifier, challenge } = pkce();
  const consent = await consentPage(running, authorizeParams(client.client_id, challenge, { scope: opts.scope, ...opts.extra }));
  expect(consent.reply.status, consent.reply.body).toBe(200);
  const approved = await decide(running, consent, running.profile.id === 'cheil' ? { approve_cheil: 'yes' } : {});
  expect(approved.status, approved.body).toBe(303);
  const query = redirected(approved);
  expect(query.get('iss')).toBe(running.oauth!.issuer);
  expect(query.get('state')).toBe('state-123');
  const exchanged = await token(running, {
    grant_type: 'authorization_code', code: query.get('code')!, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id,
    client_secret: client.client_secret, resource: running.oauth!.resource,
  });
  expect(exchanged.status, JSON.stringify(exchanged.json)).toBe(200);
  return { ...(exchanged.json as unknown as Tokens), client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}) };
}

async function connect(url: string, bearer: string): Promise<Client> {
  const client = new Client({ name: 'oauth-contract', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${bearer}` } } }));
  cleanup.push(() => client.close());
  return client;
}

const text = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as { type: string; text: string }[]).map(item => item.text).join('');
const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
const MCP = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const mcpPost = (running: RunningHttpServer, bearer: string | undefined, body: string, extra: Record<string, string> = {}) =>
  send(running.url, { method: 'POST', headers: { ...MCP, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...extra }, body });

/** The JSON-RPC message of a reply, whether it came as JSON or as one SSE event. */
function rpcMessage(reply: Reply): { result?: { isError?: boolean; content?: { text: string }[] }; error?: unknown } {
  const data = String(reply.headers['content-type']).includes('text/event-stream') ? /^data: (.*)$/m.exec(reply.body)?.[1] : reply.body;
  return JSON.parse(data ?? 'null');
}

/**
 * An owner-only answer for every path, at once. Tests about lock concurrency and schema open stores hundreds of
 * times; on Windows each real check starts PowerShell. Real Get-Acl is covered in acl.test.ts, and the store's
 * enforcement in the Windows access rules test below.
 */
const fastAcl = async (paths: readonly string[]): Promise<AclInfo[]> => paths.map(path => ({ path, owner: 'S-1-5-21-0-0-0-1001', user: 'S-1-5-21-0-0-0-1001', rules: [{ sid: 'S-1-5-21-0-0-0-1001', type: 'Allow' }] }));

const notes = async (dir: string) => (await readdir(dir, { recursive: true }).catch(() => [] as string[])).filter(file => file.endsWith('.md'));

describe('OAuth 2.1 discovery', () => {
  it('stays off without --oauth: no authorization server routes, no metadata', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: false });
    expect(running.oauth).toBeUndefined();
    const origin = new URL(running.url).origin;
    for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/oauth/authorize', '/oauth/register']) {
      expect((await send(`${origin}${path}`)).status, path).toBe(404);
    }
  });

  it('publishes RFC 8414 and RFC 9728 metadata naming this server as issuer and resource', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const issuer = running.oauth!.issuer;
    expect(issuer).toBe(new URL(running.url).origin);
    expect(running.oauth!.resource).toBe(running.url);
    const as = JSON.parse((await send(`${issuer}/.well-known/oauth-authorization-server`)).body);
    expect(as).toMatchObject({
      issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`, revocation_endpoint: `${issuer}/oauth/revoke`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
    });
    // Only what this server can grant: a read-only personal server offers no edu:write and no cheil profile.
    const readOnlyScopes = ['edu:read', 'offline_access', 'edu:profile:personal'];
    expect(as.scopes_supported).toEqual(readOnlyScopes);
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const prm = JSON.parse((await send(`${issuer}${path}`)).body);
      expect(prm).toMatchObject({ resource: running.url, authorization_servers: [issuer], bearer_methods_supported: ['header'] });
      expect(prm.scopes_supported).toEqual(readOnlyScopes);
    }
    await running.close();
    const writable = await start({ env, cwd, policy: { readonly: false } });
    const writableScopes = ['edu:read', 'edu:write', 'offline_access', 'edu:profile:personal'];
    expect(JSON.parse((await send(`${writable.oauth!.issuer}/.well-known/oauth-authorization-server`)).body).scopes_supported).toEqual(writableScopes);
    expect(JSON.parse((await send(`${writable.oauth!.issuer}/.well-known/oauth-protected-resource/mcp`)).body).scopes_supported).toEqual(writableScopes);
    expect(scopesSupported({ id: 'cheil' }, { readonly: true })).toEqual(['edu:read', 'offline_access', 'edu:profile:cheil']);
  });

  it('answers /mcp without a token with 401 and a challenge that points at the metadata', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const denied = await mcpPost(running, undefined, initialize);
    expect(denied.status).toBe(401);
    expect(denied.headers['www-authenticate']).toBe(`Bearer realm="edu", resource_metadata="${running.oauth!.issuer}/.well-known/oauth-protected-resource/mcp", scope="edu:read offline_access"`);
    const bad = await mcpPost(running, 'edu_at_not-a-real-token', initialize);
    expect(bad.status).toBe(401);
    expect(bad.headers['www-authenticate']).toContain('error="invalid_token"');
  });
});

describe('OAuth 2.1 happy path', () => {
  it('DCR + consent + PKCE: a read-only grant reads the brain and cannot write', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd });
    const tokens = await authorize(running);
    expect(tokens.access_token).toMatch(/^edu_at_/);
    expect(tokens.refresh_token).toBeUndefined();
    expect(tokens.scope.split(' ')).toEqual(['edu:read', 'edu:profile:personal']);
    const client = await connect(running.url, tokens.access_token);
    expect((await client.callTool({ name: 'edu_brief', arguments: {} })).isError).not.toBe(true);
    const write = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Remote', body: 'x' } });
    expect(write.isError).toBe(true);
    expect(text(write)).toContain('read-only');
    expect((await readdir(join(eduHome, 'brain', '2-episodic')).catch(() => [])).filter(f => f.endsWith('.md'))).toEqual([]);
  });

  it('confidential clients must send their secret (client_secret_post)', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running, { token_endpoint_auth_method: 'client_secret_post' });
    expect(client.client_secret).toMatch(/^edu_cs_/);
    expect(client.client_secret_expires_at).toBe(0);
    const { verifier, challenge } = pkce();
    const consent = await consentPage(running, authorizeParams(client.client_id, challenge));
    const code = redirected(await decide(running, consent)).get('code')!;
    const base = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id };
    expect((await token(running, base)).json.error).toBe('invalid_client');
    expect((await token(running, { ...base, client_secret: 'edu_cs_wrong' })).status).toBe(401);
    expect((await token(running, { ...base, client_secret: client.client_secret })).status).toBe(200);
  });

  it('offline_access: refresh tokens rotate on every use and a reused one revokes the whole family', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const first = await authorize(running, { scope: 'edu:read offline_access' });
    expect(first.refresh_token).toMatch(/^edu_rt_/);
    const refresh = (value: string, extra: Record<string, string> = {}) => token(running, { grant_type: 'refresh_token', refresh_token: value, client_id: first.client_id, ...extra });
    const second = await refresh(first.refresh_token!);
    expect(second.status).toBe(200);
    expect(second.json.refresh_token).not.toBe(first.refresh_token);
    const third = await refresh(second.json.refresh_token as string);
    expect(third.status).toBe(200);
    expect((await mcpPost(running, third.json.access_token as string, initialize)).status).toBe(200);
    // An attacker replays the first refresh token: reuse is detected and every token of the grant dies.
    const replay = await refresh(first.refresh_token!);
    expect(replay.json).toMatchObject({ error: 'invalid_grant' });
    expect(String(replay.json.error_description)).toContain('reuse');
    expect((await mcpPost(running, third.json.access_token as string, initialize)).status).toBe(401);
    expect((await refresh(third.json.refresh_token as string)).json.error).toBe('invalid_grant');
  });

  it('refresh can narrow scopes but never widen them, and only the client it was issued to may use it', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false } });
    const tokens = await authorize(running, { scope: 'edu:read edu:write offline_access' });
    const other = await register(running);
    expect((await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: other.client_id })).json.error).toBe('invalid_grant');
    const narrowed = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id, scope: 'edu:read offline_access' });
    expect(narrowed.status).toBe(200);
    expect(String(narrowed.json.scope).split(' ')).not.toContain('edu:write');
    const widened = await token(running, { grant_type: 'refresh_token', refresh_token: narrowed.json.refresh_token as string, client_id: tokens.client_id, scope: 'edu:write offline_access' });
    expect(widened.json.error).toBe('invalid_scope');
  });

  it('RFC 7009: revoking an access token or a refresh token ends access; other clients cannot revoke', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const tokens = await authorize(running, { scope: 'edu:read offline_access' });
    const revoke = (value: string, clientId: string) => send(`${originOf(running)}/oauth/revoke`, { method: 'POST', headers: FORM, body: form({ token: value, client_id: clientId }) });
    const stranger = await register(running);
    expect((await revoke(tokens.access_token, stranger.client_id)).status).toBe(200);
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(200);
    expect((await revoke(tokens.access_token, tokens.client_id)).status).toBe(200);
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(401);
    const renewed = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(renewed.status).toBe(200);
    expect((await revoke(tokens.refresh_token!, tokens.client_id)).status).toBe(200);
    expect((await mcpPost(running, renewed.json.access_token as string, initialize)).status).toBe(401);
    expect((await revoke('edu_at_unknown', tokens.client_id)).status).toBe(200);
  });

  it('access tokens expire', async () => {
    const { env, cwd } = await home();
    let clock = Date.now();
    const running = await start({ env, cwd, oauth: { now: () => clock } });
    const tokens = await authorize(running);
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(200);
    clock += 60 * 60_000 + 1;
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(401);
  });

  it('keeps the static Bearer token working beside OAuth', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_MCP_TOKEN: STATIC }, cwd });
    const client = await connect(running.url, STATIC);
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    const tokens = await authorize(running);
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(200);
  });

  it('binds an MCP session to the grant that opened it', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_MCP_TOKEN: STATIC }, cwd });
    const a = await authorize(running);
    const b = await authorize(running);
    const opened = await mcpPost(running, a.access_token, initialize);
    const session = String(opened.headers['mcp-session-id']);
    const list = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const session2 = { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' };
    expect((await mcpPost(running, b.access_token, list, session2)).status).toBe(404);
    expect((await mcpPost(running, STATIC, list, session2)).status).toBe(404);
    expect((await mcpPost(running, a.access_token, list, session2)).status).toBe(200);
  });
});

describe('OAuth refresh: narrowing, concurrency, restart', () => {
  it('a narrower refresh removes folders from existing sessions too, and retires the wider access token', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd, policy: { readonly: false, writeFolders: ['2-episodic', '3-transitive'] } });
    const wide = await authorize(running, { scope: 'edu:write:2-episodic edu:write:3-transitive offline_access' });
    const opened = await mcpPost(running, wide.access_token, initialize);
    const session = { 'mcp-session-id': String(opened.headers['mcp-session-id']), 'mcp-protocol-version': '2025-06-18' };
    await mcpPost(running, wide.access_token, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), session);
    const remember = (id: number, title: string) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'edu_remember', arguments: { tier: 'transitive', kind: 'decision', band: 'hypothesis', title, body: 'x' } } });
    const before = await mcpPost(running, wide.access_token, remember(2, 'Written while the scope was wide'), session);
    expect(before.status).toBe(200);
    expect(rpcMessage(before).result?.isError, before.body).not.toBe(true);
    const transitive = join(eduHome, 'brain', '3-transitive');
    const written = (await notes(transitive)).length;
    expect(written).toBeGreaterThan(0);

    const narrow = await token(running, { grant_type: 'refresh_token', refresh_token: wide.refresh_token, client_id: wide.client_id, scope: 'edu:write:2-episodic offline_access' });
    expect(narrow.status).toBe(200);
    expect(String(narrow.json.scope).split(' ')).not.toContain('edu:write:3-transitive');
    const narrowToken = narrow.json.access_token as string;
    // The wider access token is retired by the rotation, so it can no longer drive the old session.
    expect((await mcpPost(running, wide.access_token, remember(3, 'Old token after narrowing'), session)).status).toBe(401);
    // The narrower token cannot reach the session that runs with the wider policy.
    expect((await mcpPost(running, narrowToken, remember(4, 'Narrow token on the wide session'), session)).status).toBe(404);
    // A new session runs with the narrower policy: the removed folder stays closed.
    const client = await connect(running.url, narrowToken);
    const outside = await client.callTool({ name: 'edu_remember', arguments: { tier: 'transitive', kind: 'decision', band: 'hypothesis', title: 'Removed folder', body: 'no' } });
    expect(outside.isError).toBe(true);
    expect(text(outside)).toContain('outside --write-folders');
    const inside = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Kept folder', body: 'ok' } });
    expect(inside.isError, text(inside)).not.toBe(true);
    expect((await notes(transitive)).length).toBe(written);
  });

  it('concurrent refreshes with one token: exactly one rotates, the rest is reuse and revokes the family', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const tokens = await authorize(running, { scope: 'edu:read offline_access' });
    const results = await Promise.all(Array.from({ length: 6 }, () =>
      token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id })));
    const won = results.filter(result => result.status === 200);
    expect(won).toHaveLength(1);
    const lost = results.filter(result => result.status !== 200);
    expect(lost.every(result => result.json.error === 'invalid_grant')).toBe(true);
    expect(lost.some(result => String(result.json.error_description).includes('reuse'))).toBe(true);
    // The winner's successors die with the family: a race on one refresh token is treated as theft.
    expect((await mcpPost(running, won[0]!.json.access_token as string, initialize)).status).toBe(401);
    expect((await token(running, { grant_type: 'refresh_token', refresh_token: won[0]!.json.refresh_token as string, client_id: tokens.client_id })).json.error).toBe('invalid_grant');
    // And the revocation is on disk.
    const port = Number(new URL(running.url).port);
    await running.close();
    const again = await start({ env, cwd, port });
    expect((await token(again, { grant_type: 'refresh_token', refresh_token: won[0]!.json.refresh_token as string, client_id: tokens.client_id })).json.error).toBe('invalid_grant');
  });

  it('only the token\'s own client can trigger reuse revocation', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const tokens = await authorize(running, { scope: 'edu:read offline_access' });
    const rotated = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(rotated.status).toBe(200);
    // Another client replays the used refresh token: refused as the wrong client, and nothing is revoked.
    const stranger = await register(running);
    const foreign = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: stranger.client_id });
    expect(foreign.json).toMatchObject({ error: 'invalid_grant' });
    expect(String(foreign.json.error_description)).toContain('another client');
    expect((await mcpPost(running, rotated.json.access_token as string, initialize)).status).toBe(200);
    // Its own client replaying it is reuse: the family goes.
    const replay = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(String(replay.json.error_description)).toContain('reuse');
    expect((await mcpPost(running, rotated.json.access_token as string, initialize)).status).toBe(401);
  });

  it('rotation and reuse detection survive a restart', async () => {
    const { env, cwd } = await home();
    const first = await start({ env, cwd });
    const port = Number(new URL(first.url).port);
    const tokens = await authorize(first, { scope: 'edu:read offline_access' });
    const rotated = await token(first, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(rotated.status).toBe(200);
    await first.close();
    const second = await start({ env, cwd, port });
    expect((await mcpPost(second, rotated.json.access_token as string, initialize)).status).toBe(200);
    expect((await mcpPost(second, tokens.access_token, initialize)).status).toBe(401);
    // The used refresh token is still known as used after the restart: replaying it revokes the family.
    const replay = await token(second, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(String(replay.json.error_description)).toContain('reuse');
    expect((await mcpPost(second, rotated.json.access_token as string, initialize)).status).toBe(401);
    await second.close();
    const third = await start({ env, cwd, port });
    expect((await token(third, { grant_type: 'refresh_token', refresh_token: rotated.json.refresh_token as string, client_id: tokens.client_id })).json.error).toBe('invalid_grant');
  });
});

describe('Client ID Metadata Documents', () => {
  const CIMD = 'https://client.example.com/oauth/metadata.json';
  const doc = (extra: Record<string, unknown> = {}) => ({ client_id: CIMD, client_name: 'Metadata client', redirect_uris: [REDIRECT], ...extra });

  it('authorizes a URL client_id from its metadata document, with no registration', async () => {
    const { env, cwd } = await home();
    const fetched: string[] = [];
    const running = await start({ env, cwd, oauth: { fetchClientMetadata: async (url) => { fetched.push(url); return doc(); } } });
    const { challenge } = pkce();
    const page = await consentPage(running, authorizeParams(CIMD, challenge));
    expect(page.reply.status).toBe(200);
    expect(page.reply.body).toContain('Metadata client');
    expect(page.reply.body).toContain('metadata hosted at <code>client.example.com</code>');
    const tokens = await authorize(running, { client: { client_id: CIMD } });
    expect(tokens.access_token).toMatch(/^edu_at_/);
    expect(fetched).toEqual([CIMD]);
  });

  it('refuses a document whose client_id, redirect or auth method does not fit', async () => {
    for (const bad of [doc({ client_id: 'https://evil.example.com/x' }), doc({ redirect_uris: ['https://evil.example.com/cb'] }), doc({ client_secret: 'x' }), doc({ token_endpoint_auth_method: 'client_secret_post' }), 'not json']) {
      const { env, cwd } = await home();
      const running = await start({ env, cwd, oauth: { fetchClientMetadata: async () => bad } });
      const page = await consentPage(running, authorizeParams(CIMD, pkce().challenge));
      expect(page.reply.status, JSON.stringify(bad)).toBe(400);
      expect(page.reply.headers.location).toBeUndefined();
    }
    expect(() => parseClientMetadataDocument(CIMD, doc({ redirect_uris: ['javascript:alert(1)'] }))).toThrow('redirect_uris');
  });

  it('validates the client_id URL itself', () => {
    expect(validateClientMetadataUrl(CIMD).href).toBe(CIMD);
    for (const bad of ['http://client.example.com/m.json', 'https://client.example.com', 'https://client.example.com/', 'https://client.example.com/m.json?x=1',
      'https://client.example.com/m.json#f', 'https://u:p@client.example.com/m.json', 'https://client.example.com/a/../m.json', 'https://CLIENT.example.com/m.json']) {
      expect(() => validateClientMetadataUrl(bad), bad).toThrow();
    }
  });

  it('SSRF guard: never fetches private, loopback, link-local or metadata-service addresses', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:10.0.0.1', 'not-an-ip']) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111', '::ffff:1.1.1.1']) expect(isBlockedAddress(ip), ip).toBe(false);
    await expect(fetchClientMetadataDocument('https://127.0.0.1/m.json')).rejects.toThrow('not a public address');
    await expect(fetchClientMetadataDocument('https://[::1]/m.json')).rejects.toThrow('not a public address');
    await expect(fetchClientMetadataDocument('https://169.254.169.254/latest/meta-data')).rejects.toThrow('not a public address');
    // A public name that resolves (even partly) to a private address is refused before any socket opens.
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }];
    await expect(fetchClientMetadataDocument('https://rebind.example.com/m.json', { lookup })).rejects.toThrow('not a public address');
    await expect(fetchClientMetadataDocument('https://gone.example.com/m.json', { lookup: async () => { throw new Error('ENOTFOUND'); } })).rejects.toThrow('cannot be resolved');
    // DNS rebinding: public at the check, private at connect. The connection's own lookup refuses it.
    let calls = 0;
    const rebinding = async () => (calls++ === 0 ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
    await expect(fetchClientMetadataDocument('https://rebind.example.com/m.json', { lookup: rebinding })).rejects.toThrow('could not be fetched');
    expect(calls).toBe(2);
  });
});

describe('OAuth 2.1 security', () => {
  it('requires PKCE with S256: a missing or plain challenge is refused, with iss on the error redirect', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const { challenge } = pkce();
    for (const params of [
      authorizeParams(client.client_id, challenge, { code_challenge: undefined }),
      authorizeParams(client.client_id, challenge, { code_challenge_method: 'plain' }),
      authorizeParams(client.client_id, challenge, { code_challenge_method: undefined }),
      authorizeParams(client.client_id, 'too-short'),
    ]) {
      const page = await consentPage(running, params);
      expect(page.reply.status).toBe(302);
      const query = redirected(page.reply);
      expect(query.get('error')).toBe('invalid_request');
      expect(query.get('iss')).toBe(running.oauth!.issuer);
      expect(query.get('state')).toBe('state-123');
    }
    const consent = await consentPage(running, authorizeParams(client.client_id, challenge));
    const code = redirected(await decide(running, consent)).get('code')!;
    const base = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id };
    expect((await token(running, base)).json.error).toBe('invalid_request');
    expect((await token(running, { ...base, code_verifier: pkce().verifier })).json.error).toBe('invalid_grant');
    expect(pkceMatches('x'.repeat(43), createHash('sha256').update('x'.repeat(43)).digest('base64url'))).toBe(true);
  });

  it('CSRF: the form needs its token, the browser-binding cookie and the consent page origin; a token works once', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const fresh = () => consentPage(running, authorizeParams(client.client_id, pkce().challenge));
    const page = await fresh();
    expect(page.reply.headers['set-cookie']?.[0]).toMatch(/HttpOnly; SameSite=Strict/);
    expect(page.reply.headers['x-frame-options']).toBe('DENY');
    expect(String(page.reply.headers['content-security-policy'])).toContain("frame-ancestors 'none'");
    expect((await decide(running, { ...page, cookie: undefined })).status).toBe(403);
    const second = await fresh();
    expect((await decide(running, { ...second, cookie: 'edu_oauth_binding=forged-forged-forged-forged-forged-forged-fo' })).status).toBe(403);
    const third = await fresh();
    expect((await decide(running, third, {}, { origin: 'https://evil.example.com' })).status).toBe(403);
    expect((await decide(running, { ...(await fresh()), csrf: 'guessed' })).status).toBe(400);
    const good = await fresh();
    expect((await decide(running, good)).status).toBe(303);
    expect((await decide(running, good)).status).toBe(400);
  });

  it('never approves without the owner approval secret; three wrong tries deny the request', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    let consent = await consentPage(running, authorizeParams(client.client_id, pkce().challenge));
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const wrong = await decide(running, consent, { approval_secret: 'not-the-owner-secret' });
      expect(wrong.status).toBe(403);
      expect(wrong.body).toContain('Wrong owner approval secret');
      consent = { ...consent, csrf: /name="csrf" value="([^"]+)"/.exec(wrong.body)![1]! };
    }
    const denied = await decide(running, consent, { approval_secret: undefined });
    expect(denied.status).toBe(303);
    expect(redirected(denied).get('error')).toBe('access_denied');
    expect(redirected(denied).get('code')).toBeNull();
    const deny = await consentPage(running, authorizeParams(client.client_id, pkce().challenge));
    expect(redirected(await decide(running, deny, { decision: 'deny' })).get('error')).toBe('access_denied');
  });

  it('an authorization code works once; a replay revokes what it issued; codes expire after 60 s', async () => {
    const { env, cwd } = await home();
    let clock = Date.now();
    const running = await start({ env, cwd, oauth: { now: () => clock } });
    const client = await register(running);
    const exchange = async () => {
      const { verifier, challenge } = pkce();
      const code = redirected(await decide(running, await consentPage(running, authorizeParams(client.client_id, challenge)))).get('code')!;
      return { values: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id } };
    };
    const { values } = await exchange();
    const first = await token(running, values);
    expect(first.status).toBe(200);
    const replay = await token(running, values);
    expect(replay.json.error).toBe('invalid_grant');
    expect((await mcpPost(running, first.json.access_token as string, initialize)).status).toBe(401);
    const late = await exchange();
    clock += 61_000;
    expect((await token(running, late.values)).json.error).toBe('invalid_grant');
    const wrongRedirect = await exchange();
    expect((await token(running, { ...wrongRedirect.values, redirect_uri: 'http://127.0.0.1:1/other' })).json.error).toBe('invalid_grant');
    const stolen = await exchange();
    const thief = await register(running);
    expect((await token(running, { ...stolen.values, client_id: thief.client_id })).json.error).toBe('invalid_grant');
  });

  it('RFC 8707: a resource other than this MCP server is refused, and tokens only work where they were issued', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge, { resource: 'https://evil.example.com/mcp' }));
    expect(redirected(page.reply).get('error')).toBe('invalid_target');
    const { verifier, challenge } = pkce();
    const ok = await consentPage(running, authorizeParams(client.client_id, challenge, { resource: `${running.url}/` }));
    expect(ok.reply.status).toBe(200);
    const code = redirected(await decide(running, ok)).get('code')!;
    const values = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id };
    expect((await token(running, { ...values, resource: 'https://evil.example.com/mcp' })).json.error).toBe('invalid_target');
    const issued = await token(running, values);
    expect(issued.status).toBe(200);
    // Same home and store, another resource (a different port): the old audience does not match.
    await running.close();
    const other = await start({ env, cwd });
    expect(other.url).not.toBe(running.url);
    expect((await mcpPost(other, issued.json.access_token as string, initialize)).status).toBe(401);
  });

  it('redirect URIs: only https or loopback http; an unregistered one is never redirected to', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://evil.example.com/cb', 'https://*.example.com/cb', 'https://example.com/cb#frag',
      'https://user:pass@example.com/cb', 'claude://callback', 'file:///etc/passwd', '']) {
      const reply = await send(`${originOf(running)}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [bad] }) });
      expect(reply.status, bad).toBe(400);
      expect(JSON.parse(reply.body).error, bad).toBe('invalid_redirect_uri');
    }
    const client = await register(running);
    for (const injected of ['https://evil.example.com/callback', `${REDIRECT}/../evil`, `${REDIRECT}?next=https://evil.example.com`, 'http://127.0.0.1.evil.example.com/callback']) {
      const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge, { redirect_uri: injected }));
      expect(page.reply.status, injected).toBe(400);
      expect(page.reply.headers.location, injected).toBeUndefined();
    }
    // RFC 8252: a loopback redirect may change only its port.
    expect(redirectMatches([REDIRECT], 'http://127.0.0.1:5555/callback')).toBe(true);
    expect(redirectMatches([REDIRECT], 'http://127.0.0.1:5555/other')).toBe(false);
    expect(redirectMatches(['https://claude.ai/api/mcp/auth_callback'], 'https://claude.ai:8443/api/mcp/auth_callback')).toBe(false);
    expect(validateRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe('https://claude.ai/api/mcp/auth_callback');
  });

  it('escapes client-supplied text on the consent page', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running, { client_name: '<script>alert(1)</script>' });
    const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge));
    expect(page.reply.body).not.toContain('<script>');
    expect(page.reply.body).toContain('&lt;script&gt;');
  });

  it('caps registrations by body size and client count, and refuses malformed requests', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const huge = await send(`${originOf(running)}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'x'.repeat(20_000) }) });
    expect(huge.status).toBe(413);
    for (let i = 0; i < MAX_CLIENTS; i += 1) await register(running);
    const full = await send(`${originOf(running)}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(full.status).toBe(403);
    expect((await token(running, { grant_type: 'password', client_id: 'x' })).status).toBe(401);
    const client = (await send(`${originOf(running)}/.well-known/oauth-authorization-server`)).status;
    expect(client).toBe(200);
  });

  it('refuses mismatched HTTP Basic credentials, repeated parameters and unsupported grants at the token endpoint', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    expect((await token(running, { grant_type: 'authorization_code', client_id: client.client_id }, { authorization: 'Basic eDp5' })).json.error).toBe('invalid_client');
    expect((await token(running, { grant_type: 'password', client_id: client.client_id })).json.error).toBe('unsupported_grant_type');
    const repeated = await send(`${originOf(running)}/oauth/token`, { method: 'POST', headers: FORM, body: `client_id=${client.client_id}&grant_type=refresh_token&grant_type=authorization_code` });
    expect(JSON.parse(repeated.body).error).toBe('invalid_request');
  });
});

describe('OAuth scopes, profiles and folders', () => {
  it('a read-only server grants read-only even when edu:write is asked for', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge, { scope: 'edu:read edu:write' }));
    expect(page.reply.body).toContain('this server is read-only');
    const tokens = await authorize(running, { scope: 'edu:read edu:write' });
    expect(tokens.scope.split(' ')).not.toContain('edu:write');
  });

  it('folder scopes confine writes; writes outside them are blocked', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false, writeFolders: ['2-episodic', '3-transitive'] } });
    const tokens = await authorize(running, { scope: 'edu:write:2-episodic edu:write:1-canonical' });
    expect(tokens.scope.split(' ')).toEqual(['edu:read', 'edu:profile:personal', 'edu:write:2-episodic']);
    const client = await connect(running.url, tokens.access_token);
    const inside = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Inside the scope', body: 'ok' } });
    expect(inside.isError, text(inside)).not.toBe(true);
    const outside = await client.callTool({ name: 'edu_remember', arguments: { tier: 'transitive', kind: 'decision', title: 'Outside the scope', body: 'no' } });
    expect(outside.isError).toBe(true);
    expect(text(outside)).toContain('outside --write-folders');
  });

  it('edu:write on a read-write server writes; a read grant gets 403 insufficient_scope for a write tool', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false } });
    const writer = await authorize(running, { scope: 'edu:read edu:write' });
    const client = await connect(running.url, writer.access_token);
    const wrote = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Remote write', body: 'ok' } });
    expect(wrote.isError, text(wrote)).not.toBe(true);
    const reader = await authorize(running, { scope: 'edu:read' });
    const call = JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'edu_remember', arguments: { tier: 'episodic', title: 'x', body: 'x' } } });
    const denied = await mcpPost(running, reader.access_token, call);
    expect(denied.status).toBe(403);
    expect(denied.headers['www-authenticate']).toContain('error="insufficient_scope"');
    expect(denied.headers['www-authenticate']).toContain('scope="edu:read edu:write offline_access"');
    expect((await mcpPost(running, reader.access_token, '{not json')).status).toBe(400);
  });

  it('refuses a profile scope for another profile', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge, { scope: 'edu:read edu:profile:cheil' }));
    expect(redirected(page.reply).get('error')).toBe('invalid_scope');
    expect(redirected((await consentPage(running, authorizeParams(client.client_id, pkce().challenge, { scope: 'openid' }))).reply).get('error')).toBe('invalid_scope');
  });

  it('Cheil: refused without --allow-cheil-http; with it, the owner must tick an explicit Cheil approval', async () => {
    const { env, cwd } = await home('cheil');
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('Refusing to serve the cheil profile');
    const running = await start({ env, cwd, allowCheilHttp: true });
    const client = await register(running);
    const page = await consentPage(running, authorizeParams(client.client_id, pkce().challenge));
    expect(page.reply.body).toContain('Cheil');
    expect(page.reply.body).toContain('name="approve_cheil"');
    const unticked = await decide(running, page);
    expect(unticked.status).toBe(403);
    expect(unticked.headers.location).toBeUndefined();
    const tokens = await authorize(running);
    expect(tokens.scope.split(' ')).toContain('edu:profile:cheil');
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(200);
  });

  it('scope helpers: parse strictly, grant within the server policy', () => {
    expect(parseScopes('edu:read edu:write:2-episodic/sub offline_access')).toEqual(['edu:read', 'edu:write:2-episodic/sub', 'offline_access']);
    for (const bad of ['edu:admin', 'edu:write:../x', 'edu:write:/abs', 'edu:profile:work', 'edu:read\u0000']) expect(() => parseScopes(bad), bad).toThrow();
    const rw: ToolPolicy = { readonly: false, writeFolders: ['2-episodic'] };
    expect(grantScopes(['edu:write'], { policy: rw, profile: 'personal', refresh: false }).scope).toEqual(['edu:read', 'edu:profile:personal', 'edu:write']);
    expect(grantScopes(['offline_access'], { policy: rw, profile: 'personal', refresh: false }).notes.join(' ')).toContain('refresh');
    expect(grantPolicy(rw, ['edu:read', 'edu:write'])).toEqual(rw);
    expect(grantPolicy(rw, ['edu:read', 'edu:write:2-episodic/today'])).toEqual({ readonly: false, writeFolders: ['2-episodic/today'] });
    expect(grantPolicy(rw, ['edu:read', 'edu:write:3-transitive'])).toEqual({ readonly: true });
    expect(grantPolicy({ readonly: true }, ['edu:read', 'edu:write'])).toEqual({ readonly: true });
    expect(grantPolicy({ readonly: false }, ['edu:read'])).toEqual({ readonly: true });
  });
});

describe('OAuth store and startup', () => {
  it('persists only hashes, in a 0600 file written atomically, and survives a restart', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd, port: 0 });
    const tokens = await authorize(running, { scope: 'edu:read offline_access' });
    const file = join(eduHome, OAUTH_STORE_FILE);
    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(tokens.access_token);
    expect(raw).not.toContain(tokens.refresh_token!);
    if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await readdir(eduHome)).filter(name => name.endsWith('.tmp'))).toEqual([]);
    const port = Number(new URL(running.url).port);
    await running.close();
    const again = await start({ env, cwd, port });
    expect((await mcpPost(again, tokens.access_token, initialize)).status).toBe(200);
  });

  it('is transactional: a failed write (partial or at rename) changes nothing in memory or on disk and leaves no temp file', async () => {
    const { home: eduHome } = await home();
    let fail: 'none' | 'write' | 'rename' = 'none';
    const io: StoreIo = {
      open: async (path, flag, mode) => {
        const handle = await openFile(path, flag, mode);
        return {
          writeFile: async (data) => {
            if (fail !== 'write') return handle.writeFile(data, 'utf8');
            await handle.writeFile(data.slice(0, 10), 'utf8');
            throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
          },
          sync: () => handle.sync(),
          close: () => handle.close(),
        };
      },
      rename: async (from, to) => { if (fail === 'rename') throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }); return rename(from, to); },
    };
    const store = await OAuthStore.open(eduHome, { io });
    const record = (kind: TokenRecord['kind']): TokenRecord => ({ kind, family: 'fam_1', client_id: 'c1', scope: ['edu:read', 'offline_access'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 3_600_000 });
    await store.addTokens([['edu_at_one', record('access')], ['edu_rt_one', record('refresh')]]);
    const temps = async () => (await readdir(eduHome)).filter(name => name.endsWith('.tmp'));
    // What the file holds, read through a second store on a copy (the live store keeps the home's lock).
    const onDisk = async () => {
      const mirror = await mkdtemp(join(tmpdir(), 'edu-mcp-oauth-mirror-'));
      cleanup.push(() => rm(mirror, { recursive: true, force: true }));
      await writeFile(join(mirror, OAUTH_STORE_FILE), await readFile(join(eduHome, OAUTH_STORE_FILE)), { mode: 0o600 });
      const view = await OAuthStore.open(mirror);
      await view.close();
      return view;
    };
    const steps = (successor: string) => ({ check: () => undefined, successors: () => [[successor, record('refresh')]] as const });

    for (const mode of ['write', 'rename'] as const) {
      fail = mode;
      await expect(store.revokeToken('edu_at_one'), mode).rejects.toThrow();
      await expect(store.revokeFamily('fam_1'), mode).rejects.toThrow();
      await expect(store.consumeRefresh('edu_rt_one', steps('edu_rt_lost')), mode).rejects.toThrow();
      await expect(store.addClient({ client_id: 'c2', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], issued_at: 0 }), mode).rejects.toThrow();
      // Memory still matches the file: nothing revoked, nothing rotated, no successor, no client.
      for (const view of [store, await onDisk()]) {
        expect(view.token('edu_at_one'), mode).toBeDefined();
        expect(view.token('edu_rt_one')?.used, mode).toBeUndefined();
        expect(view.token('edu_rt_lost'), mode).toBeUndefined();
        expect(view.clientCount(), mode).toBe(0);
      }
      expect(await temps(), mode).toEqual([]);
    }
    fail = 'none';
    expect(await store.consumeRefresh('edu_rt_one', steps('edu_rt_two'))).toMatchObject({ status: 'rotated' });
    await store.revokeToken('edu_at_one');
    const reopened = await onDisk();
    expect(reopened.token('edu_rt_one')?.used).toBe(true);
    expect(reopened.token('edu_rt_two')).toBeDefined();
    expect(reopened.token('edu_at_one')).toBeUndefined();
    // A check that refuses runs before reuse handling: a used token presented by the wrong party revokes nothing.
    await expect(store.consumeRefresh('edu_rt_one', { check: () => { throw new Error('wrong client'); }, successors: () => [] })).rejects.toThrow('wrong client');
    expect(store.token('edu_rt_two')).toBeDefined();
    expect(await store.consumeRefresh('edu_rt_one', steps('edu_rt_three'))).toEqual({ status: 'reused', family: 'fam_1' });
    expect(store.token('edu_rt_two')).toBeUndefined();
    expect((await onDisk()).token('edu_rt_two')).toBeUndefined();
  });

  it('refuses a corrupt or over-shared store instead of starting fresh', async () => {
    const { env, cwd, home: eduHome } = await home();
    const file = join(eduHome, OAUTH_STORE_FILE);
    await writeFile(file, '{not json', { mode: 0o600 });
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('corrupt');
    if (process.platform !== 'win32') {
      await writeFile(file, JSON.stringify({ version: 1, clients: {}, tokens: {} }));
      await chmod(file, 0o644);
      await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('chmod 600');
    }
  });

  it.skipIf(process.platform === 'win32')('reads the store through one checked handle: no symlink, no directory, no other owner', async () => {
    const { env, cwd, home: eduHome } = await home();
    const file = join(eduHome, OAUTH_STORE_FILE);
    const elsewhere = join(eduHome, 'elsewhere.json');
    await writeFile(elsewhere, JSON.stringify({ version: 1, clients: {}, tokens: {} }), { mode: 0o600 });
    await symlink(elsewhere, file);
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('must not be a symlink');
    await rm(file);
    await mkdir(file);
    await expect(OAuthStore.open(eduHome)).rejects.toThrow('regular file');
    await rm(file, { recursive: true });
    await writeFile(file, JSON.stringify({ version: 1, clients: {}, tokens: {} }), { mode: 0o600 });
    await expect(OAuthStore.open(eduHome, { uid: (process.getuid?.() ?? 0) + 1 })).rejects.toThrow('owned by the user');
    await expect(OAuthStore.open(eduHome)).resolves.toBeInstanceOf(OAuthStore);
  });

  it('generates an approval secret when none is set, takes EDU_OAUTH_APPROVAL_SECRET, refuses a weak one', async () => {
    const { env, cwd } = await home();
    const generated = await start({ env, cwd, oauth: { approvalSecret: undefined } });
    expect(generated.oauth!.generatedSecret).toBe(true);
    expect(generated.oauth!.approvalSecret.length).toBeGreaterThanOrEqual(32);
    await generated.close();
    const fromEnv = await start({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET: SECRET }, cwd, oauth: { approvalSecret: undefined } });
    expect(fromEnv.oauth).toMatchObject({ approvalSecret: SECRET, generatedSecret: false });
    await expect(startHttpServer(await options({ env, cwd, oauth: { approvalSecret: 'short' } }))).rejects.toThrow('at least 16 characters');
    expect(() => validateApprovalSecret('has white space in it!!', 'x')).toThrow('whitespace');
  });

  it('fails closed on remote binds and conflicting issuers', async () => {
    const { env, cwd } = await home();
    await expect(startHttpServer(await options({ env, cwd, host: '0.0.0.0', allowRemote: true }))).rejects.toThrow('needs --oauth-issuer');
    await expect(startHttpServer(await options({ env, cwd, host: '0.0.0.0' }))).rejects.toThrow('not a loopback address');
    await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_ISSUER: 'https://auth.example.com' }, cwd }))).rejects.toThrow('EDU_OAUTH_ISSUER');
    const remote = await start({ env, cwd, host: '0.0.0.0', allowRemote: true, oauth: { issuer: 'https://edu.example.ts.net' } });
    expect(remote.oauth).toMatchObject({ issuer: 'https://edu.example.ts.net', resource: 'https://edu.example.ts.net/mcp' });
    expect((await mcpPost({ ...remote, url: remote.url.replace('0.0.0.0', '127.0.0.1') } as RunningHttpServer, undefined, initialize)).status).toBe(401);
    expect(builtInIssuer('https://edu.example.ts.net/')).toBe('https://edu.example.ts.net');
    for (const bad of ['http://edu.example.ts.net', 'https://edu.example.ts.net/sub', 'https://edu.example.ts.net/?q=1', 'nope']) expect(() => builtInIssuer(bad), bad).toThrow();
  });

  it('a loopback server behind a TLS proxy accepts its issuer host, and nothing else', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: { issuer: 'https://edu.example.ts.net' } });
    const port = new URL(running.url).port;
    const viaProxy = await send(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`, { headers: { host: 'edu.example.ts.net' } });
    expect(viaProxy.status).toBe(200);
    expect(JSON.parse(viaProxy.body).issuer).toBe('https://edu.example.ts.net');
    expect((await send(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`, { headers: { host: 'evil.example.com' } })).status).toBe(403);
  });

  it('OAuth flags need --http', () => {
    expect(resolveOAuthFlags({})).toBeUndefined();
    expect(() => resolveOAuthFlags({ oauth: true })).toThrow('--oauth needs --http');
    expect(resolveOAuthFlags({ http: true, oauth: true })).toEqual({});
    expect(resolveOAuthFlags({ http: true, oauthIssuer: 'https://x.example' })).toEqual({ issuer: 'https://x.example' });
  });
});

const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;
const revoke = (running: RunningHttpServer, values: Record<string, string | undefined>, headers: Record<string, string> = {}) =>
  send(`${originOf(running)}/oauth/revoke`, { method: 'POST', headers: { ...FORM, ...headers }, body: form(values) });
const sessionOf = async (running: RunningHttpServer, bearer?: string) => {
  const reply = await mcpPost(running, bearer, initialize);
  expect(reply.status, reply.body).toBe(200);
  return String(reply.headers['mcp-session-id']);
};

describe('OAuth client_secret_basic (RFC 6749 §2.3.1)', () => {
  it('decodes form-urlencoded Basic credentials and refuses malformed ones', () => {
    const header = `Basic ${Buffer.from('a%3Ab:p%2Bq+r%25').toString('base64')}`;
    expect(basicCredentials(header)).toEqual({ id: 'a:b', secret: 'p+q r%' });
    expect(basicCredentials(undefined)).toBeUndefined();
    for (const bad of ['Bearer abc', 'Basic', `Basic ${Buffer.from('no-colon').toString('base64')}`, `Basic ${Buffer.from(':secret').toString('base64')}`,
      `Basic ${Buffer.from('id:').toString('base64')}`, `Basic ${Buffer.from('id:%E0%A4%A').toString('base64')}`, 'Basic !!!!']) {
      expect(() => basicCredentials(bad), bad).toThrow();
    }
  });

  it('registers, exchanges, refreshes and revokes with HTTP Basic; one method, once', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const client = await register(running, { token_endpoint_auth_method: 'client_secret_basic' });
    expect(client.token_endpoint_auth_method).toBe('client_secret_basic');
    expect(client.client_secret).toMatch(/^edu_cs_/);
    const auth = { authorization: basic(client.client_id, client.client_secret!) };
    const { verifier, challenge } = pkce();
    const consent = await consentPage(running, authorizeParams(client.client_id, challenge, { scope: 'edu:read offline_access' }));
    const code = redirected(await decide(running, consent)).get('code')!;
    const base = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier };
    // Both Basic and a form secret: refused before anything is checked.
    const both = await token(running, { ...base, client_secret: client.client_secret }, auth);
    expect(both).toMatchObject({ status: 400, json: { error: 'invalid_request' } });
    // A Basic client sending its secret in the form uses the wrong method.
    expect((await token(running, { ...base, client_id: client.client_id, client_secret: client.client_secret })).json.error).toBe('invalid_client');
    const wrong = await send(`${originOf(running)}/oauth/token`, { method: 'POST', headers: { ...FORM, authorization: basic(client.client_id, 'edu_cs_wrong') }, body: form(base) });
    expect(wrong.status).toBe(401);
    expect(wrong.headers['www-authenticate']).toBe('Basic realm="edu"');
    expect((await token(running, { ...base, client_id: 'someone-else' }, auth)).json.error).toBe('invalid_client');
    const issued = await token(running, { ...base, client_id: client.client_id }, auth);
    expect(issued.status, JSON.stringify(issued.json)).toBe(200);
    const refreshed = await token(running, { grant_type: 'refresh_token', refresh_token: issued.json.refresh_token as string }, auth);
    expect(refreshed.status, JSON.stringify(refreshed.json)).toBe(200);
    expect((await mcpPost(running, refreshed.json.access_token as string, initialize)).status).toBe(200);
    expect((await revoke(running, { token: refreshed.json.refresh_token as string }, auth)).status).toBe(200);
    expect((await mcpPost(running, refreshed.json.access_token as string, initialize)).status).toBe(401);
  });

  it('a public or client_secret_post client cannot switch to Basic', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const pub = await register(running);
    const post = await register(running, { token_endpoint_auth_method: 'client_secret_post' });
    const values = { grant_type: 'refresh_token', refresh_token: 'edu_rt_x' };
    expect((await token(running, values, { authorization: basic(pub.client_id, 'anything') })).json.error).toBe('invalid_client');
    expect((await token(running, values, { authorization: basic(post.client_id, post.client_secret!) })).json.error).toBe('invalid_client');
    const bad = await send(`${originOf(running)}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'private_key_jwt' }) });
    expect(JSON.parse(bad.body).error).toBe('invalid_client_metadata');
  });
});

describe('OAuth store exclusivity and schema', () => {
  it('refuses a second OAuth server on the same home until the first closes; a failed start releases the lock', async () => {
    const { env, cwd, home: eduHome } = await home();
    const first = await start({ env, cwd });
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('already uses this Edu home');
    await expect(OAuthStore.open(eduHome)).rejects.toThrow('already uses this Edu home');
    await first.close();
    await expect(readFile(join(eduHome, OAUTH_LOCK_FILE))).rejects.toThrow();
    // A start that fails after taking the lock (here: a missing --instructions file) gives it back.
    await expect(startHttpServer(await options({ env, cwd, instructionsPath: join(cwd, 'missing.md') }))).rejects.toThrow('--instructions');
    const second = await start({ env, cwd });
    expect(second.oauth).toBeDefined();
  });

  it('takes over a lock whose process is gone, refuses one whose process runs', async () => {
    const { home: eduHome } = await home();
    const lock = join(eduHome, OAUTH_LOCK_FILE);
    await writeFile(lock, JSON.stringify({ pid: process.pid + 100_000, generation: 'old' }), { mode: 0o600 });
    await expect(OAuthStore.open(eduHome, { isAlive: () => true })).rejects.toThrow(`pid ${process.pid + 100_000}`);
    const store = await OAuthStore.open(eduHome, { isAlive: () => false });
    expect(JSON.parse(await readFile(lock, 'utf8')).pid).toBe(process.pid);
    await store.close();
    // A lock that does not parse may be mid-write: live while young, taken over once old.
    await writeFile(lock, 'not json', { mode: 0o600 });
    await expect(OAuthStore.open(eduHome)).rejects.toThrow('already uses this Edu home');
    const old = new Date(Date.now() - 60_000);
    await utimes(lock, old, old);
    await (await OAuthStore.open(eduHome)).close();
    // So is a reclaim lock left by a process that died mid-reclaim.
    await writeFile(lock, JSON.stringify({ pid: 4_000_001, generation: 'dead' }), { mode: 0o600 });
    await writeFile(`${lock}.reclaim`, JSON.stringify({ pid: 4_000_002, generation: 'dead-reclaimer' }), { mode: 0o600 });
    await (await OAuthStore.open(eduHome, { isAlive: pid => pid < 4_000_000 })).close();
    expect((await readdir(eduHome)).filter(name => name.startsWith(OAUTH_LOCK_FILE))).toEqual([]);
  });

  it('of concurrent opens exactly one wins: in this process, across processes, and racing to reclaim a stale lock', async () => {
    const { home: eduHome } = await home();
    const lock = join(eduHome, OAUTH_LOCK_FILE);
    const winners = async (opens: Promise<OAuthStore>[]) => {
      const results = await Promise.allSettled(opens);
      const won = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      for (const result of results) if (result.status === 'rejected') expect(String(result.reason)).toContain('already uses this Edu home');
      return won;
    };
    for (let round = 0; round < 30; round += 1) {
      // Same process, no lock yet.
      const local = await winners([OAuthStore.open(eduHome, { acl: fastAcl }), OAuthStore.open(eduHome, { acl: fastAcl })]);
      expect(local, `round ${round}`).toHaveLength(1);
      await local[0]!.close();
      // Other processes (distinct live pids), no lock yet.
      const live = new Set([5_000_001, 5_000_002, 5_000_003]);
      const isAlive = (pid: number) => live.has(pid);
      const separate = await winners([...live].map(pid => OAuthStore.open(eduHome, { pid, isAlive, acl: fastAcl })));
      expect(separate, `round ${round}`).toHaveLength(1);
      await separate[0]!.close();
      // A stale lock (its process is gone) that every opener races to take over.
      await writeFile(lock, JSON.stringify({ pid: 4_999_999, generation: `dead-${round}` }), { mode: 0o600 });
      const pids = [5_000_011, 5_000_012, 5_000_013, 5_000_014, 5_000_015, 5_000_016];
      // Staggered by a few milliseconds, so one opener's takeover lands between another's judgement and removal.
      const reclaimers = await winners(pids.map((pid, index) => new Promise<void>(done => setTimeout(done, (index * 7 + round) % 5))
        .then(() => OAuthStore.open(eduHome, { pid, isAlive: candidate => pids.includes(candidate), acl: fastAcl }))));
      expect(reclaimers, `round ${round}`).toHaveLength(1);
      // The winner's lock is the one on disk, and nothing else was left behind.
      expect(JSON.parse(await readFile(lock, 'utf8')).pid).toBe((reclaimers[0] as unknown as { pid: number }).pid);
      await reclaimers[0]!.close();
      expect((await readdir(eduHome)).filter(name => name.startsWith(OAUTH_LOCK_FILE)), `round ${round}`).toEqual([]);
    }
  });

  it('never removes a live lock: an opener that judged a lock stale and another took it over meanwhile is refused', async () => {
    const { home: eduHome } = await home();
    const lock = join(eduHome, OAUTH_LOCK_FILE);
    await writeFile(lock, JSON.stringify({ pid: 4_999_999, generation: 'dead' }), { mode: 0o600 });
    const isAlive = (pid: number) => pid !== 4_999_999;
    let first!: Promise<OAuthStore>;
    // The slow opener judges the dead lock stale, then waits until the fast one has taken it over and opened.
    const slow = OAuthStore.open(eduHome, { pid: 5_100_001, isAlive, onStale: async () => { await first; } });
    first = OAuthStore.open(eduHome, { pid: 5_100_002, isAlive });
    const winner = await first;
    await expect(slow).rejects.toThrow('already uses this Edu home (pid 5100002)');
    expect(JSON.parse(await readFile(lock, 'utf8')).pid).toBe(5_100_002);
    const record: TokenRecord = { kind: 'access', family: 'f', client_id: 'c', scope: ['edu:read'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 60_000 };
    await winner.addTokens([['edu_at_still_mine', record]]);
    await winner.close();
  });

  it('a store whose lock was taken over stops writing, and its memory stays as its file', async () => {
    const { home: eduHome } = await home();
    const store = await OAuthStore.open(eduHome);
    const record: TokenRecord = { kind: 'access', family: 'fam_1', client_id: 'c1', scope: ['edu:read'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 60_000 };
    await store.addTokens([['edu_at_one', record]]);
    const before = await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8');
    await writeFile(join(eduHome, OAUTH_LOCK_FILE), JSON.stringify({ pid: process.pid, generation: 'someone-else' }));
    await expect(store.addTokens([['edu_at_two', record]])).rejects.toThrow('owned by another');
    await expect(store.revokeToken('edu_at_one')).rejects.toThrow('owned by another');
    expect(store.token('edu_at_two')).toBeUndefined();
    expect(store.token('edu_at_one')).toBeDefined();
    expect(await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8')).toBe(before);
    // Closing leaves the new owner's lock alone.
    await store.close();
    expect(JSON.parse(await readFile(join(eduHome, OAUTH_LOCK_FILE), 'utf8')).generation).toBe('someone-else');
  });

  it('validates every persisted record and refuses the file on the first bad one', async () => {
    const { home: eduHome } = await home();
    const file = join(eduHome, OAUTH_STORE_FILE);
    const token = { kind: 'refresh', family: 'fam_1', client_id: 'c1', scope: ['edu:read'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 60_000 };
    const client = { client_id: 'c1', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], issued_at: 1 };
    const hash = hashSecret('edu_rt_one');
    const write = (clients: Record<string, unknown>, tokens: Record<string, unknown>) => writeFile(file, JSON.stringify({ version: 1, clients, tokens }), { mode: 0o600 });
    await write({ c1: client }, { [hash]: token });
    await (await OAuthStore.open(eduHome, { acl: fastAcl })).close();
    const { expires_at: _expires, ...noExpiry } = token;
    const badTokens: Record<string, unknown>[] = [
      { [hash]: noExpiry }, { [hash]: { ...token, expires_at: '2099-01-01' } }, { [hash]: { ...token, expires_at: Number.NaN } },
      { [hash]: { ...token, scope: 'edu:read' } }, { [hash]: { ...token, scope: [1] } }, { [hash]: { ...token, kind: 'code' } },
      { [hash]: { ...token, used: 'yes' } }, { [hash]: { ...token, family: '' } }, { [hash]: { ...token, resource: undefined } }, { 'not-a-hash': token }, { [hash]: null },
    ];
    for (const tokens of badTokens) {
      await write({ c1: client }, tokens);
      await expect(OAuthStore.open(eduHome, { acl: fastAcl }), JSON.stringify(tokens)).rejects.toThrow('corrupt');
    }
    const badClients: Record<string, unknown>[] = [
      { c1: { ...client, client_id: 'c2' } }, { c1: { ...client, token_endpoint_auth_method: 'private_key_jwt' } },
      { c1: { ...client, token_endpoint_auth_method: 'client_secret_basic' } }, { c1: { ...client, client_secret_hash: 'ab' } },
      { c1: { ...client, redirect_uris: [] } }, { c1: { ...client, issued_at: '1' } }, { c1: { ...client, grant_types: 'authorization_code' } },
    ];
    for (const clients of badClients) {
      await write(clients, {});
      await expect(OAuthStore.open(eduHome, { acl: fastAcl }), JSON.stringify(clients)).rejects.toThrow('corrupt');
    }
    // A refused file leaves no lock behind.
    await write({ c1: client }, { [hash]: token });
    await (await OAuthStore.open(eduHome, { acl: fastAcl })).close();
  });

  it('enforces the client cap under the lock: concurrent registrations cannot overrun it', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd });
    for (let i = 0; i < MAX_CLIENTS - 1; i += 1) await register(running);
    const replies = await Promise.all(Array.from({ length: 6 }, () => send(`${originOf(running)}/oauth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT] }),
    })));
    expect(replies.filter(reply => reply.status === 201)).toHaveLength(1);
    expect(replies.filter(reply => reply.status === 403)).toHaveLength(5);
    await running.close();
    const store = await OAuthStore.open(eduHome);
    expect(store.clientCount()).toBe(MAX_CLIENTS);
    await store.close();
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a token save that fails does not spend the authorization code', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd });
    const client = await register(running);
    const { verifier, challenge } = pkce();
    const consent = await consentPage(running, authorizeParams(client.client_id, challenge));
    const code = redirected(await decide(running, consent)).get('code')!;
    const values = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id };
    await chmod(eduHome, 0o500);
    try {
      expect(await token(running, values)).toMatchObject({ status: 500, json: { error: 'server_error' } });
    } finally { await chmod(eduHome, 0o700); }
    const retried = await token(running, values);
    expect(retried.status, JSON.stringify(retried.json)).toBe(200);
    expect((await token(running, values)).json.error).toBe('invalid_grant');
  });
});

describe('OAuth and HTTP hardening', () => {
  it('Host and Origin must be bare hosts: userinfo, paths and odd characters are refused', async () => {
    expect(hostnameOf('127.0.0.1:8787')).toBe('127.0.0.1');
    expect(hostnameOf('[::1]:8787')).toBe('[::1]');
    for (const bad of ['evil@127.0.0.1', 'evil@edu.example.ts.net', '127.0.0.1/x', '127.0.0.1?x', '127.0.0.1#x', '127.0.0.1\\x', '127.0.0.1 x', 'a:b@127.0.0.1', '127.0.0.1\u0000', '']) {
      expect(hostnameOf(bad), bad).toBeUndefined();
    }
    expect(parseOrigin('http://127.0.0.1:3000')?.origin).toBe('http://127.0.0.1:3000');
    for (const bad of ['http://evil@127.0.0.1', 'http://127.0.0.1/path', 'null', 'file://x', 'http://127.0.0.1:3000/']) expect(parseOrigin(bad), bad).toBeUndefined();

    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: { issuer: 'https://edu.example.ts.net' } });
    const port = new URL(running.url).port;
    const metadata = `http://127.0.0.1:${port}/.well-known/oauth-authorization-server`;
    expect((await send(metadata, { headers: { host: 'edu.example.ts.net' } })).status).toBe(200);
    for (const host of ['evil@edu.example.ts.net', `evil@127.0.0.1:${port}`, `127.0.0.1:${port}/x`]) {
      expect((await send(metadata, { headers: { host } })).status, host).toBe(403);
    }
    for (const origin of [`http://evil@127.0.0.1:${port}`, 'https://evil@edu.example.ts.net', `http://127.0.0.1:${port}/x`]) {
      expect((await send(metadata, { headers: { origin } })).status, origin).toBe(403);
    }
    expect((await send(metadata, { headers: { origin: 'https://edu.example.ts.net' } })).status).toBe(200);
  });

  it('step-up 403 only when edu:write would help: unknown tools, edu_project_use and refused-anyway tools pass through', async () => {
    const read = ['edu:read', 'edu:profile:personal'];
    const full: ToolPolicy = { readonly: false };
    const confined: ToolPolicy = { readonly: false, writeFolders: ['2-episodic'] };
    expect(scopeAllowsTool(read, 'edu_brief', full)).toBe(true);
    expect(scopeAllowsTool(read, 'edu_remember', full)).toBe(false);
    expect(scopeAllowsTool(read, 'edu_crew_status', full)).toBe(false);
    expect(scopeAllowsTool(read, 'edu_crew_result', full)).toBe(false);
    expect(scopeAllowsTool(read, 'edu_crew_dispatch', full)).toBe(false);
    expect(scopeAllowsTool(read, 'edu_project_use', full)).toBe(true);
    expect(scopeAllowsTool(read, 'edu_no_such_tool', full)).toBe(true);
    // A folder grant can write notes, but agents and crew refreshes need the whole brain.
    expect(scopeAllowsTool([...read, 'edu:write:2-episodic'], 'edu_remember', full)).toBe(true);
    expect(scopeAllowsTool([...read, 'edu:write:2-episodic'], 'edu_crew_dispatch', full)).toBe(false);
    // On a folder-confined server edu:write cannot unlock agents: the policy guard answers, not a 403.
    expect(scopeAllowsTool(read, 'edu_crew_dispatch', confined)).toBe(true);
    expect(scopeAllowsTool(read, 'edu_crew_status', confined)).toBe(true);
    expect(scopeAllowsTool(read, 'edu_remember', confined)).toBe(false);

    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: full });
    const reader = await authorize(running, { scope: 'edu:read' });
    const session = await sessionOf(running, reader.access_token);
    const headers = { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' };
    await mcpPost(running, reader.access_token, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), headers);
    const call = (name: string) => JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: {} } });
    for (const name of ['edu_project_use', 'edu_no_such_tool']) expect((await mcpPost(running, reader.access_token, call(name), headers)).status, name).toBe(200);
    for (const name of ['edu_crew_status', 'edu_remember']) expect((await mcpPost(running, reader.access_token, call(name), headers)).status, name).toBe(403);
  });

  it('checks the session before reading the body, and answers 405 to other methods', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false } });
    const reader = await authorize(running, { scope: 'edu:read' });
    // An unknown session is 404 even with a body that would not parse.
    expect((await mcpPost(running, reader.access_token, '{not json', { 'mcp-session-id': 'nope' })).status).toBe(404);
    const put = await send(running.url, { method: 'PUT', headers: { authorization: `Bearer ${reader.access_token}` }, body: '{}' });
    expect(put.status).toBe(405);
    expect(put.headers.allow).toBe('GET, POST, DELETE');
    expect((await send(running.url, { method: 'OPTIONS' })).status).toBe(405);
  });

  it('revoking or narrowing a grant closes the sessions it no longer covers', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false } });
    const granted = await authorize(running, { scope: 'edu:read edu:write offline_access' });
    await sessionOf(running, granted.access_token);
    expect(running.sessionCount()).toBe(1);
    // Same scope on refresh: the session's policy still holds, so it stays.
    const same = await token(running, { grant_type: 'refresh_token', refresh_token: granted.refresh_token, client_id: granted.client_id });
    expect(running.sessionCount()).toBe(1);
    // Narrowed: the write session closes.
    const narrowed = await token(running, { grant_type: 'refresh_token', refresh_token: same.json.refresh_token as string, client_id: granted.client_id, scope: 'edu:read offline_access' });
    expect(narrowed.status).toBe(200);
    expect(running.sessionCount()).toBe(0);
    await sessionOf(running, narrowed.json.access_token as string);
    expect(running.sessionCount()).toBe(1);
    expect((await revoke(running, { token: narrowed.json.refresh_token as string, client_id: granted.client_id })).status).toBe(200);
    expect(running.sessionCount()).toBe(0);
    // Revoking an access token closes its grant's sessions too.
    const other = await authorize(running, { scope: 'edu:read' });
    await sessionOf(running, other.access_token);
    await revoke(running, { token: other.access_token, client_id: other.client_id });
    expect(running.sessionCount()).toBe(0);
  });

  it('reserves session slots before initialize, so concurrent initializes cannot overrun the cap', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: false });
    // Every request sends its headers and half its body, so all of them are mid-initialize at once.
    const target = new URL(running.url);
    const half = Math.floor(initialize.length / 2);
    const finish: (() => void)[] = [];
    const pending = Array.from({ length: MAX_HTTP_SESSIONS + 4 }, () => new Promise<Reply>((resolve, reject) => {
      const req = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { ...MCP, 'content-length': String(Buffer.byteLength(initialize)) } }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
      });
      req.on('error', reject);
      req.write(initialize.slice(0, half));
      finish.push(() => req.end(initialize.slice(half)));
    }));
    await new Promise(done => setTimeout(done, 200));
    for (const step of finish) step();
    const replies = await Promise.all(pending);
    expect(replies.filter(reply => reply.status === 200)).toHaveLength(MAX_HTTP_SESSIONS);
    expect(replies.filter(reply => reply.status === 503)).toHaveLength(4);
    expect(running.sessionCount()).toBe(MAX_HTTP_SESSIONS);
  });

  it('an open stream keeps its session from idling out; an idle one is swept', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: false, idleMs: 50 });
    const id = await sessionOf(running);
    await mcpPost(running, undefined, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), { 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18' });
    const target = new URL(running.url);
    let stream!: ClientRequest;
    await new Promise<void>((resolve, reject) => {
      stream = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'GET', headers: { accept: 'text/event-stream', 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18' } }, (res) => {
        expect(res.statusCode).toBe(200);
        resolve();
      });
      stream.on('error', reject);
      stream.end();
    });
    await new Promise(done => setTimeout(done, 300));
    expect(running.sessionCount()).toBe(1);
    stream.destroy();
    await vi.waitFor(() => expect(running.sessionCount()).toBe(0), { timeout: 2_000, interval: 25 });
  });

  it('close() lets a request whose body is still arriving finish before it shuts down', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, oauth: false });
    const target = new URL(running.url);
    const half = Math.floor(initialize.length / 2);
    const reply = new Promise<number>((resolve, reject) => {
      const req = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { ...MCP, 'content-length': String(Buffer.byteLength(initialize)) } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.write(initialize.slice(0, half));
      setTimeout(() => req.end(initialize.slice(half)), 150);
    });
    await new Promise(done => setTimeout(done, 50));
    await running.close();
    expect(await reply).toBe(200);
  });

  it('CIMD fetch has a total deadline: a server dripping bytes cannot hold it open', async () => {
    const dripping = ((_url: unknown, _options: unknown, onResponse: (res: EventEmitter & { statusCode: number; resume(): void }) => void) => {
      const req = Object.assign(new EventEmitter(), {
        destroyed: false,
        destroy() { this.destroyed = true; clearInterval(timer); return this; },
        end() {
          const res = Object.assign(new EventEmitter(), { statusCode: 200, resume() { /* nothing to drain */ } });
          onResponse(res);
          timer = setInterval(() => res.emit('data', Buffer.from(' ')), 10);
          return this;
        },
      });
      let timer: NodeJS.Timeout;
      return req;
    }) as unknown as typeof import('node:https').request;
    const started = Date.now();
    await expect(fetchClientMetadataDocument('https://slow.example.com/client.json', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }], timeoutMs: 150, request: dripping,
    })).rejects.toThrow('timed out');
    expect(Date.now() - started).toBeLessThan(2_000);
    // The deadline covers DNS too: a lookup that never answers cannot hold the request.
    const hung = Date.now();
    await expect(fetchClientMetadataDocument('https://hung-dns.example.com/client.json', { lookup: () => new Promise(() => undefined), timeoutMs: 100 })).rejects.toThrow('timed out');
    expect(Date.now() - hung).toBeLessThan(2_000);
  });

  it('CIMD fetch drops a refused answer at once: the connection is destroyed, the body never drained', async () => {
    const seen = { destroyed: false, drained: false };
    const redirecting = ((_url: unknown, _options: unknown, onResponse: (res: EventEmitter & { statusCode: number; resume(): void }) => void) => {
      const req = Object.assign(new EventEmitter(), {
        destroy() { seen.destroyed = true; return this; },
        end() {
          onResponse(Object.assign(new EventEmitter(), { statusCode: 302, resume() { seen.drained = true; } }));
          return this;
        },
      });
      return req;
    }) as unknown as typeof import('node:https').request;
    await expect(fetchClientMetadataDocument('https://moved.example.com/client.json', {
      lookup: async () => [{ address: '93.184.216.34', family: 4 }], request: redirecting,
    })).rejects.toThrow('HTTP 302');
    expect(seen).toEqual({ destroyed: true, drained: false });
  });

  it('--cors-origin: preflight answers 204, responses expose Mcp-Session-Id and WWW-Authenticate, other origins get nothing', async () => {
    expect(parseCorsOrigin('https://App.example')).toBe('https://app.example');
    for (const bad of ['*', 'https://app.example/', 'https://app.example/path', 'app.example', 'https://user@app.example', 'ftp://app.example']) expect(() => parseCorsOrigin(bad), bad).toThrow('--cors-origin');
    expect(() => resolveMcpLaunch({ corsOrigin: 'https://app.example' }, { cwd: '/', env: {} })).toThrow('--cors-origin needs --http');

    const { env, cwd } = await home();
    const running = await start({ env, cwd, corsOrigin: 'https://app.example' });
    const origin = { origin: 'https://app.example' };
    const preflight = await send(running.url, { method: 'OPTIONS', headers: { ...origin, 'access-control-request-method': 'POST' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('https://app.example');
    expect(String(preflight.headers['access-control-allow-headers']).toLowerCase()).toContain('mcp-session-id');
    expect(String(preflight.headers['access-control-allow-headers']).toLowerCase()).toContain('authorization');
    expect(String(preflight.headers['access-control-allow-methods'])).toContain('DELETE');
    const denied = await mcpPost(running, undefined, initialize, origin);
    expect(denied.status).toBe(401);
    expect(denied.headers['access-control-allow-origin']).toBe('https://app.example');
    expect(denied.headers['access-control-expose-headers']).toBe('Mcp-Session-Id, WWW-Authenticate');
    const tokens = await authorize(running);
    const opened = await mcpPost(running, tokens.access_token, initialize, origin);
    expect(opened.status).toBe(200);
    expect(opened.headers['mcp-session-id']).toBeDefined();
    expect(opened.headers['access-control-expose-headers']).toContain('Mcp-Session-Id');
    const metadata = await send(`${originOf(running)}/.well-known/oauth-protected-resource/mcp`, { headers: origin });
    expect(metadata.headers['access-control-allow-origin']).toBe('https://app.example');
    // Another origin: refused on loopback, and never given CORS headers.
    const other = await send(running.url, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    expect(other.status).toBe(403);
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
  });
});

/** Opens a session's standalone SSE stream; resolves once it is open, with a promise for when the server ends it. */
async function openStream(running: RunningHttpServer, id: string, bearer?: string): Promise<{ ended: Promise<void>; stop(): void }> {
  const target = new URL(running.url);
  let stream!: ClientRequest;
  let ended!: Promise<void>;
  await new Promise<void>((resolve, reject) => {
    stream = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'GET', headers: {
      accept: 'text/event-stream', 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18', ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    } }, (res) => {
      expect(res.statusCode).toBe(200);
      ended = new Promise(done => { res.on('end', () => done()); res.on('close', () => done()); });
      res.resume();
      resolve();
    });
    stream.on('error', reject);
    stream.end();
  });
  return { ended, stop: () => stream.destroy() };
}

const initialized = (running: RunningHttpServer, id: string, bearer?: string) =>
  mcpPost(running, bearer, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), { 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18' });

describe('OAuth grants on open sessions and streams', () => {
  it('an expired grant closes its sessions and their open streams', async () => {
    const { env, cwd } = await home();
    let clock = Date.now();
    const running = await start({ env, cwd, oauth: { now: () => clock }, revalidateMs: 20 });
    const tokens = await authorize(running);
    const id = await sessionOf(running, tokens.access_token);
    await initialized(running, id, tokens.access_token);
    const stream = await openStream(running, id, tokens.access_token);
    cleanup.push(async () => stream.stop());
    await new Promise(done => setTimeout(done, 80));
    expect(running.sessionCount()).toBe(1);
    clock += 60 * 60_000 + 1;
    await stream.ended;
    await vi.waitFor(() => expect(running.sessionCount()).toBe(0), { timeout: 2_000, interval: 20 });
  });

  it('a refresh keeps the session but ends streams opened with the token it replaced', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, revalidateMs: 60_000 });
    const tokens = await authorize(running, { scope: 'edu:read offline_access' });
    const id = await sessionOf(running, tokens.access_token);
    await initialized(running, id, tokens.access_token);
    const stream = await openStream(running, id, tokens.access_token);
    cleanup.push(async () => stream.stop());
    const refreshed = await token(running, { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: tokens.client_id });
    expect(refreshed.status).toBe(200);
    // The old access token was revoked by the rotation: its stream ends now, not at the next timer tick.
    await stream.ended;
    expect(running.sessionCount()).toBe(1);
    const list = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const headers = { 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18' };
    expect((await mcpPost(running, refreshed.json.access_token as string, list, headers)).status).toBe(200);
    expect((await mcpPost(running, tokens.access_token, list, headers)).status).toBe(401);
  });

  it('a grant revoked while its initialize is still running leaves no session behind', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const tokens = await authorize(running);
    const target = new URL(running.url);
    const half = Math.floor(initialize.length / 2);
    let finish!: () => void;
    const reply = new Promise<number>((resolve, reject) => {
      const req = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: {
        ...MCP, authorization: `Bearer ${tokens.access_token}`, 'content-length': String(Buffer.byteLength(initialize)),
      } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      req.on('error', reject);
      req.write(initialize.slice(0, half));
      finish = () => req.end(initialize.slice(half));
    });
    await new Promise(done => setTimeout(done, 50));
    expect((await revoke(running, { token: tokens.access_token, client_id: tokens.client_id })).status).toBe(200);
    finish();
    await reply;
    expect(running.sessionCount()).toBe(0);
  });

  it('a read-only server keeps note-cache saves suspended until its last tool call ends, even past close()', async () => {
    const { env, cwd } = await home();
    expect(noteCacheSavesSuspended()).toBe(false);
    let release!: () => void;
    const gate = new Promise<void>(done => { release = done; });
    let called!: () => void;
    const started = new Promise<void>(done => { called = done; });
    const store = { artifact: async () => { called(); await gate; return { content: 'x', nextOffset: null }; } } as unknown as CrewStore;
    const running = await start({ env, cwd, oauth: false, drainMs: 50, crewOptions: { store } });
    const client = await connect(running.url, 'unused');
    // Never awaited: the server goes away under it, so the client's call never settles.
    void client.callTool({ name: 'edu_crew_artifact', arguments: { jobId: 'job-1', kind: 'output' } }).catch(() => undefined);
    await started;
    let closed = false;
    const closing = running.close().then(() => { closed = true; });
    // The call outlives the drain: close() waits for it, and saves stay suspended while it runs.
    await new Promise(done => setTimeout(done, 150));
    expect(closed).toBe(false);
    expect(running.sessionCount()).toBe(0);
    expect(noteCacheSavesSuspended()).toBe(true);
    release();
    await closing;
    expect(noteCacheSavesSuspended()).toBe(false);
  });
});

describe('OAuth store durability and Windows access rules', () => {
  // Built per use: a lifetime computed when the file loads can run out before a slow (Windows) run reaches the test.
  const record = (): TokenRecord => ({ kind: 'access', family: 'fam_1', client_id: 'c1', scope: ['edu:read'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 60_000 });
  const flushing = (fail: { open?: string; sync?: string }): StoreIo => ({
    open: async (path, flag, mode) => {
      const handle = await openFile(path, flag, mode);
      return { writeFile: data => handle.writeFile(data, 'utf8'), sync: () => handle.sync(), close: () => handle.close() };
    },
    rename,
    openDir: async (path) => {
      if (fail.open) throw Object.assign(new Error(fail.open), { code: fail.open });
      const handle = await openFile(path, 'r');
      return { sync: async () => { if (fail.sync) throw Object.assign(new Error(fail.sync), { code: fail.sync }); return handle.sync(); }, close: () => handle.close() };
    },
  });

  it.skipIf(process.platform === 'win32')('skips a directory flush the file system cannot do', async () => {
    for (const fail of [{ sync: 'EINVAL' }, { sync: 'ENOTSUP' }, { sync: 'EPERM' }, { sync: 'EBADF' }, { open: 'EISDIR' }, {}]) {
      const { home: eduHome } = await home();
      const store = await OAuthStore.open(eduHome, { io: flushing(fail) });
      await store.addTokens([['edu_at_one', record()]]);
      await store.revokeToken('edu_at_one');
      expect(store.token('edu_at_one'), JSON.stringify(fail)).toBeUndefined();
      await store.close();
    }
  });

  it.skipIf(process.platform === 'win32')('refuses to acknowledge a change whose directory flush failed; memory still matches the file', async () => {
    for (const code of ['EIO', 'ENOSPC', 'EROFS']) {
      const { home: eduHome } = await home();
      const fail: { sync?: string } = {};
      const store = await OAuthStore.open(eduHome, { io: flushing(fail) });
      await store.addTokens([['edu_at_one', record()]]);
      fail.sync = code;
      const revoked = store.revokeToken('edu_at_one');
      await expect(revoked, code).rejects.toBeInstanceOf(StoreDurabilityError);
      await expect(revoked, code).rejects.toThrow(`could not be flushed (${code})`);
      // The file already says revoked, and so does memory: nothing revoked can come back.
      expect(store.token('edu_at_one'), code).toBeUndefined();
      expect(JSON.parse(await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8')).tokens).toEqual({});
      fail.sync = undefined;
      await store.close();
    }
  });

  it('on Windows, refuses a home or store file that other accounts can reach, and fails closed when unverifiable', async () => {
    const user = 'S-1-5-21-7-7-7-1001';
    const ownerOnly = (path: string): AclInfo => ({ path, owner: user, user, rules: [{ sid: user, type: 'Allow' }, { sid: 'S-1-5-18', type: 'Allow' }, { sid: 'S-1-5-32-544', type: 'Allow' }] });
    const reachable = (path: string): AclInfo => ({ ...ownerOnly(path), rules: [...ownerOnly(path).rules, { sid: 'S-1-5-32-545', type: 'Allow', inheritOnly: true }] });
    const { home: eduHome } = await home();
    const asked: string[] = [];
    const reader = (judge: (path: string) => AclInfo) => async (paths: readonly string[]) => { asked.push(...paths); return paths.map(judge); };
    const lockFiles = async () => (await readdir(eduHome)).filter(name => name.startsWith(OAUTH_LOCK_FILE));

    // An Edu home whose new files would inherit access for Users: refused before any lock or store file exists.
    await expect(OAuthStore.open(eduHome, { platform: 'win32', acl: reader(reachable) })).rejects.toThrow('The Edu home that holds the OAuth store grants access to other accounts (S-1-5-32-545)');
    expect(asked).toEqual([eduHome]);
    expect(await lockFiles()).toEqual([]);
    await expect(OAuthStore.open(eduHome, { platform: 'win32', acl: async () => { throw new Error('no PowerShell'); } })).rejects.toThrow('cannot verify its Windows access rules');
    expect(await lockFiles()).toEqual([]);

    // A store file with its own wider rules is refused too (and its lock released).
    await writeFile(join(eduHome, OAUTH_STORE_FILE), JSON.stringify({ version: 1, clients: {}, tokens: {} }));
    const file = join(eduHome, OAUTH_STORE_FILE);
    await expect(OAuthStore.open(eduHome, { platform: 'win32', acl: reader(path => path === file ? { ...ownerOnly(path), rules: [...ownerOnly(path).rules, { sid: 'S-1-1-0', type: 'Allow' }] } : ownerOnly(path)) }))
      .rejects.toThrow('grants access to other accounts (S-1-1-0)');
    expect(await lockFiles()).toEqual([]);

    asked.length = 0;
    const store = await OAuthStore.open(eduHome, { platform: 'win32', acl: reader(ownerOnly) });
    expect(asked).toEqual([eduHome, file]);
    await store.addTokens([['edu_at_one', record()]]);
    expect(store.token('edu_at_one')).toBeDefined();
    await store.close();
  });
});

describe('OAuth store ownership in one process, durability retries and secret sources', () => {
  // Built per use: a lifetime computed when the file loads can run out before a slow (Windows) run reaches the test.
  const record = (): TokenRecord => ({ kind: 'access', family: 'fam_1', client_id: 'c1', scope: ['edu:read'], resource: 'http://127.0.0.1:1/mcp', profile: 'personal', expires_at: Date.now() + 60_000 });
  const lockFiles = async (dir: string) => (await readdir(dir)).filter(name => name.startsWith(OAUTH_LOCK_FILE));
  /** File operations whose directory flush fails while `fail.sync` is set; `fail.flushes` counts the attempts. */
  const flaky = (fail: { sync?: string; flushes: number }): StoreIo => ({
    open: async (path, flag, mode) => {
      const handle = await openFile(path, flag, mode);
      return { writeFile: data => handle.writeFile(data, 'utf8'), sync: () => handle.sync(), close: () => handle.close() };
    },
    rename,
    openDir: async (path) => {
      const handle = await openFile(path, 'r');
      return {
        sync: async () => { fail.flushes += 1; if (fail.sync) throw Object.assign(new Error(fail.sync), { code: fail.sync }); return handle.sync(); },
        close: () => handle.close(),
      };
    },
  });

  it('refuses a second store opened by another copy of this module in the same process', async () => {
    const { home: eduHome } = await home();
    const first = await OAuthStore.open(eduHome);
    vi.resetModules();
    const copy = await import('./oauth-store.js');
    expect(copy.OAuthStore).not.toBe(OAuthStore);
    await expect(copy.OAuthStore.open(eduHome)).rejects.toThrow(`already uses this Edu home (pid ${process.pid})`);
    await first.close();
    const second = await copy.OAuthStore.open(eduHome);
    await expect(OAuthStore.open(eduHome)).rejects.toThrow('already uses this Edu home');
    await second.close();
    expect(await lockFiles(eduHome)).toEqual([]);
  });

  it('a lock naming this pid is live unless an earlier process left it or this process released its generation', async () => {
    const { home: eduHome } = await home();
    const lock = join(eduHome, OAUTH_LOCK_FILE);
    const released = await OAuthStore.open(eduHome);
    const leftover = await readFile(lock, 'utf8');
    const { started } = JSON.parse(leftover) as { started: number };
    expect(Number.isFinite(started)).toBe(true);
    await released.close();
    // This process, a generation it never released (another module copy, a worker thread): live.
    await writeFile(lock, JSON.stringify({ pid: process.pid, generation: 'held-elsewhere-here', started }), { mode: 0o600 });
    await expect(OAuthStore.open(eduHome)).rejects.toThrow(`pid ${process.pid}`);
    // A lock of a generation this process released (a close or failed start that could not remove it): taken over.
    await writeFile(lock, leftover, { mode: 0o600 });
    await (await OAuthStore.open(eduHome)).close();
    // An earlier process that had this pid (a restart reused it): gone, for the lock and for a leftover reclaim lock.
    const before = started - 3_600_000;
    await writeFile(lock, JSON.stringify({ pid: process.pid, generation: 'before-restart', started: before }), { mode: 0o600 });
    await writeFile(`${lock}.reclaim`, JSON.stringify({ pid: process.pid, generation: 'reclaim-before-restart', started: before }), { mode: 0o600 });
    await (await OAuthStore.open(eduHome)).close();
    expect(await lockFiles(eduHome)).toEqual([]);
  });

  it('checks its lock again right before the rename: a takeover during the write leaves the new owner\'s file alone', async () => {
    const { home: eduHome } = await home();
    const lock = join(eduHome, OAUTH_LOCK_FILE);
    let takeOver = false;
    const io: StoreIo = {
      open: async (path, flag, mode) => {
        const handle = await openFile(path, flag, mode);
        return {
          writeFile: async (data) => {
            await handle.writeFile(data, 'utf8');
            if (takeOver) await writeFile(lock, JSON.stringify({ pid: 5_200_001, generation: 'new-owner' }));
          },
          sync: () => handle.sync(),
          close: () => handle.close(),
        };
      },
      rename,
    };
    const store = await OAuthStore.open(eduHome, { io });
    await store.addTokens([['edu_at_one', record()]]);
    const before = await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8');
    takeOver = true;
    await expect(store.addTokens([['edu_at_two', record()]])).rejects.toThrow('owned by another');
    expect(await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8')).toBe(before);
    expect(store.token('edu_at_two')).toBeUndefined();
    await store.close();
  });

  it('puts back a lock it claimed by mistake even where hard links are unsupported', async () => {
    const { home: dir } = await home();
    const lock = join(dir, OAUTH_LOCK_FILE);
    await writeFile(lock, 'theirs\n', { mode: 0o600 });
    const noLinks = (async () => { throw Object.assign(new Error('no links'), { code: 'EPERM' }); }) as unknown as typeof import('node:fs/promises').link;
    expect(await discardLock(lock, 'mine\n', noLinks)).toBe(false);
    expect(await readFile(lock, 'utf8')).toBe('theirs\n');
    expect(await lockFiles(dir)).toEqual([OAUTH_LOCK_FILE]);
    expect(await discardLock(lock, 'theirs\n', noLinks)).toBe(true);
    expect(await lockFiles(dir)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('after a failed flush, a change that changes nothing is acknowledged only once a flush succeeds', async () => {
    const { home: eduHome } = await home();
    const fail: { sync?: string; flushes: number } = { flushes: 0 };
    const store = await OAuthStore.open(eduHome, { io: flaky(fail) });
    await store.addTokens([['edu_at_one', record()]]);
    fail.sync = 'EIO';
    await expect(store.revokeToken('edu_at_one')).rejects.toBeInstanceOf(StoreDurabilityError);
    const flushes = fail.flushes;
    // The same revocation again changes nothing (memory already has it), yet it is not confirmed while unflushed.
    await expect(store.revokeToken('edu_at_one')).rejects.toBeInstanceOf(StoreDurabilityError);
    await expect(store.settle()).rejects.toBeInstanceOf(StoreDurabilityError);
    expect(fail.flushes).toBe(flushes + 2);
    fail.sync = undefined;
    await store.revokeToken('edu_at_one');
    await store.settle();
    // Once durable, nothing more to flush.
    const settled = fail.flushes;
    await store.settle();
    expect(fail.flushes).toBe(settled);
    await store.close();
  });

  it.skipIf(process.platform === 'win32')('RFC 7009: a revocation whose flush failed is not confirmed by a retry until the flush succeeds', async () => {
    const { env, cwd } = await home();
    const fail: { sync?: string; flushes: number } = { flushes: 0 };
    const running = await start({ env, cwd, oauth: { storeIo: flaky(fail) } });
    const tokens = await authorize(running);
    fail.sync = 'EIO';
    expect((await revoke(running, { token: tokens.access_token, client_id: tokens.client_id })).status).toBe(500);
    // The token is gone from memory already; the old code answered this retry 200 without flushing again.
    expect((await revoke(running, { token: tokens.access_token, client_id: tokens.client_id })).status).toBe(500);
    fail.sync = undefined;
    expect((await revoke(running, { token: tokens.access_token, client_id: tokens.client_id })).status).toBe(200);
    expect((await mcpPost(running, tokens.access_token, initialize)).status).toBe(401);
  });

  it.skipIf(process.platform === 'win32')('a code whose tokens were written but not flushed stays spent: a retry mints no second family', async () => {
    const { env, cwd, home: eduHome } = await home();
    const fail: { sync?: string; flushes: number } = { flushes: 0 };
    const running = await start({ env, cwd, oauth: { storeIo: flaky(fail) } });
    const client = await register(running);
    const { verifier, challenge } = pkce();
    const consent = await consentPage(running, authorizeParams(client.client_id, challenge, { scope: 'edu:read offline_access' }));
    const code = redirected(await decide(running, consent)).get('code')!;
    const exchange = () => token(running, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: client.client_id, resource: running.oauth!.resource });
    fail.sync = 'EIO';
    const failed = await exchange();
    expect(failed.status).toBe(500);
    expect(String(failed.json.error_description)).toContain('start the authorization again');
    fail.sync = undefined;
    const retried = await exchange();
    expect(retried.status, JSON.stringify(retried.json)).toBe(400);
    expect(retried.json.error).toBe('invalid_grant');
    // The family the failed exchange wrote was revoked, and none was added: the store holds no token at all.
    expect(JSON.parse(await readFile(join(eduHome, OAUTH_STORE_FILE), 'utf8')).tokens).toEqual({});
  });

  it('a body still uploading keeps its session from idling out; a body that fails to parse releases it', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false }, idleMs: 40 });
    const writer = await authorize(running, { scope: 'edu:read edu:write' });
    const id = await sessionOf(running, writer.access_token);
    const headers = { ...MCP, authorization: `Bearer ${writer.access_token}`, 'mcp-session-id': id, 'mcp-protocol-version': '2025-06-18' };
    const list = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const target = new URL(running.url);
    let uploading!: ClientRequest;
    const reply = new Promise<number>((resolve, reject) => {
      uploading = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(list)) } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      uploading.on('error', reject);
      uploading.write(list.slice(0, 5));
    });
    // Several sweeps (every 40 ms) pass while the body is still arriving.
    await new Promise(done => setTimeout(done, 300));
    expect(running.sessionCount()).toBe(1);
    uploading.end(list.slice(5));
    expect(await reply).toBe(200);
    // A body that does not parse answers 400 and still releases the session, which then idles out.
    expect((await send(running.url, { method: 'POST', headers, body: '{not json' })).status).toBe(400);
    await vi.waitFor(() => expect(running.sessionCount()).toBe(0), { timeout: 2_000, interval: 25 });
  });

  it('CIMD fetch opens no request once its deadline passed, even when DNS answers late', async () => {
    let answer!: (addresses: { address: string; family: number }[]) => void;
    const lookup = () => new Promise<{ address: string; family: number }[]>(done => { answer = done; });
    const opened = vi.fn(() => { throw new Error('a request was opened after the deadline'); });
    await expect(fetchClientMetadataDocument('https://late-dns.example.com/client.json', {
      lookup, timeoutMs: 30, request: opened as unknown as typeof import('node:https').request,
    })).rejects.toThrow('timed out');
    answer([{ address: '93.184.216.34', family: 4 }]);
    for (let turn = 0; turn < 5; turn += 1) await new Promise(done => setImmediate(done));
    expect(opened).not.toHaveBeenCalled();
  });

  it('takes the approval secret from EDU_OAUTH_APPROVAL_SECRET_FILE (owner-only), never from a command-line flag', async () => {
    const { env, cwd, home: eduHome } = await home();
    const file = join(eduHome, 'approval-secret');
    await writeFile(file, `${SECRET}\n`, { mode: 0o600 });
    const fromFile = await start({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET_FILE: file }, cwd, oauth: { approvalSecret: undefined } });
    expect(fromFile.oauth).toMatchObject({ approvalSecret: SECRET, generatedSecret: false });
    await fromFile.close();
    await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET: SECRET, EDU_OAUTH_APPROVAL_SECRET_FILE: file }, cwd, oauth: { approvalSecret: undefined } })))
      .rejects.toThrow('Set EDU_OAUTH_APPROVAL_SECRET or EDU_OAUTH_APPROVAL_SECRET_FILE, not both');
    await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET_FILE: join(eduHome, 'missing') }, cwd, oauth: { approvalSecret: undefined } })))
      .rejects.toThrow('EDU_OAUTH_APPROVAL_SECRET_FILE cannot be read');
    await writeFile(file, 'short\n', { mode: 0o600 });
    await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET_FILE: file }, cwd, oauth: { approvalSecret: undefined } })))
      .rejects.toThrow('EDU_OAUTH_APPROVAL_SECRET_FILE must be at least 16 characters');
    if (process.platform !== 'win32') {
      await writeFile(file, `${SECRET}\n`, { mode: 0o600 });
      await chmod(file, 0o644);
      await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_APPROVAL_SECRET_FILE: file }, cwd, oauth: { approvalSecret: undefined } })))
        .rejects.toThrow('chmod 600');
    }
    // The CLI has no flag that would put the secret in argv (ps, shell history); its help names the variables.
    const mcp = createProgram({}, { exitOverride: true }).commands.find(command => command.name() === 'mcp')!;
    expect(mcp.options.map(option => option.long)).not.toContain('--oauth-approval-secret');
    expect(mcp.helpInformation()).toContain('EDU_OAUTH_APPROVAL_SECRET_FILE');
  });
});
