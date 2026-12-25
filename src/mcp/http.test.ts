import { request } from 'node:http';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSessionProfile } from '../profile/profile.js';
import { profilePathGuard } from '../cli/commands/mcp.js';
import {
  assertBindAllowed, isLoopbackHost, metadataUrl, oauthDiscovery, startHttpServer,
  type HttpServerOptions, type RunningHttpServer,
} from './http.js';

const TOKEN = 'a'.repeat(24) + 'B7c9D1e3F5g7';
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

async function home(profile?: 'cheil'): Promise<{ home: string; cwd: string; env: NodeJS.ProcessEnv }> {
  const root = await mkdtemp(join(tmpdir(), 'edu-mcp-http-'));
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

type StartOptions = Partial<HttpServerOptions> & { env: NodeJS.ProcessEnv; cwd: string };

/** Options as the CLI passes them: the profile comes from the served home's profile.json. */
async function options(given: StartOptions): Promise<HttpServerOptions> {
  const profile = await loadSessionProfile({ env: given.env });
  return { port: 0, policy: { readonly: true }, profile, isForeignPath: await profilePathGuard(profile), ...given };
}

async function start(given: StartOptions): Promise<RunningHttpServer> {
  const running = await startHttpServer(await options(given));
  cleanup.push(() => running.close());
  return running;
}

async function connect(url: string, token?: string): Promise<Client> {
  const client = new Client({ name: 'http-contract', version: '1' });
  const transport = new StreamableHTTPClientTransport(new URL(url), token ? { requestInit: { headers: { Authorization: `Bearer ${token}` } } } : undefined);
  await client.connect(transport);
  cleanup.push(() => client.close());
  return client;
}

const text = (result: Awaited<ReturnType<Client['callTool']>>) => (result.content as { type: string; text: string }[]).map(item => item.text).join('');

/** A raw request, so tests can send a Host header fetch would not let them set. */
function raw(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined> }> {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ host: target.hostname, port: target.port, path: target.pathname, method: init.method ?? 'GET', headers: init.headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}

const initialize = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
const mcpHeaders = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };

describe('edu mcp --http binding', () => {
  it('treats only loopback addresses as local', () => {
    for (const host of ['127.0.0.1', '127.8.9.10', 'localhost', '::1', '[::1]']) expect(isLoopbackHost(host)).toBe(true);
    for (const host of ['0.0.0.0', '100.64.1.2', '192.168.1.5', '::', 'example.com', '127.0.0.1.evil.test']) expect(isLoopbackHost(host)).toBe(false);
  });

  it('allows a non-loopback bind only with --allow-remote and a token', () => {
    expect(() => assertBindAllowed('127.0.0.1', false, undefined)).not.toThrow();
    expect(() => assertBindAllowed('100.64.1.2', false, TOKEN)).toThrow('--allow-remote');
    expect(() => assertBindAllowed('0.0.0.0', true, undefined)).toThrow('--allow-remote needs a Bearer token');
    expect(() => assertBindAllowed('100.64.0.10', true, undefined, '--remote')).toThrow(/--remote needs a Bearer token.*EDU_MCP_TOKEN/);
    expect(() => assertBindAllowed('0.0.0.0', true, TOKEN)).not.toThrow();
  });

  it('defaults to 127.0.0.1 and refuses a remote bind before opening a port', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    await expect(startHttpServer(await options({ env, cwd, host: '0.0.0.0' }))).rejects.toThrow('not a loopback address');
    await expect(startHttpServer(await options({ env, cwd, host: '0.0.0.0', allowRemote: true }))).rejects.toThrow('needs a Bearer token');
    await expect(startHttpServer(await options({ env: { ...env, EDU_MCP_TOKEN: 'short' }, cwd, host: '0.0.0.0', allowRemote: true }))).rejects.toThrow('at least 32 characters');
    await expect(startHttpServer(await options({ env: { ...env, EDU_MCP_TOKEN: `${TOKEN} x` }, cwd, host: '0.0.0.0', allowRemote: true }))).rejects.toThrow('whitespace');
  });

  it('serves a remote bind only to requests that carry the token', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_MCP_TOKEN: TOKEN }, cwd, host: '0.0.0.0', allowRemote: true });
    const url = running.url.replace('0.0.0.0', '127.0.0.1');
    const denied = await raw(url, { method: 'POST', headers: mcpHeaders, body: initialize });
    expect(denied.status).toBe(401);
    expect(denied.headers['www-authenticate']).toBe('Bearer realm="edu"');
    expect(denied.body).not.toContain(TOKEN);
    expect((await raw(url, { method: 'POST', headers: { ...mcpHeaders, authorization: 'Bearer wrong-token-wrong-token-wrong-token' }, body: initialize })).status).toBe(401);
    const client = await connect(url, TOKEN);
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
  });
});

describe('edu mcp --http profile guard', () => {
  it('refuses a cheil profile unless --allow-cheil-http', async () => {
    const { env, cwd } = await home('cheil');
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('Refusing to serve the cheil profile over HTTP');
    const running = await start({ env, cwd, allowCheilHttp: true });
    expect(running.profile.id).toBe('cheil');
  });

  it('cannot start without the served profile', async () => {
    const { env, cwd } = await home();
    await expect(startHttpServer({ env, cwd, port: 0, policy: { readonly: true } } as unknown as HttpServerOptions)).rejects.toThrow('needs the session profile');
    await expect(startHttpServer({ env, cwd, port: 0, policy: { readonly: true }, profile: { id: 'work', home: '/x' } } as unknown as HttpServerOptions)).rejects.toThrow('needs the session profile');
  });
});

describe('edu mcp --http tools', () => {
  it('read-only by default: read tools run, mutating tools fail clearly and write nothing', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd });
    const client = await connect(running.url);
    expect(text(await client.callTool({ name: 'edu_brief', arguments: {} }))).not.toMatch(/^Error/);
    const recall = await client.callTool({ name: 'edu_recall', arguments: { query: 'anything' } });
    expect(recall.isError).not.toBe(true);
    expect((await client.callTool({ name: 'edu_commitments', arguments: {} })).isError).not.toBe(true);
    expect((await client.callTool({ name: 'edu_capabilities', arguments: {} })).isError).not.toBe(true);
    for (const [name, args] of [
      ['edu_remember', { tier: 'episodic', title: 'Remote note', body: 'x' }],
      ['edu_session_open', { title: 'Remote session' }],
      ['edu_propose_canonical', { kind: 'standard', title: 'Rule', body: 'x' }],
      ['edu_crew_dispatch', { cli: 'codex', task: 'x' }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, name).toBe(true);
      expect(text(result)).toContain(`${name} is blocked: this Edu MCP server is read-only`);
    }
    const episodic = await readdir(join(eduHome, 'brain', '2-episodic')).catch(() => []);
    expect(episodic.filter(file => file.endsWith('.md'))).toEqual([]);
  });

  it('--readwrite allows memory writes', async () => {
    const { env, cwd, home: eduHome } = await home();
    const running = await start({ env, cwd, policy: { readonly: false } });
    const client = await connect(running.url);
    const result = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Remote note', body: 'Written over HTTP' } });
    expect(result.isError).not.toBe(true);
    expect((await readdir(join(eduHome, 'brain', '2-episodic'))).some(file => file.includes('remote-note'))).toBe(true);
  });

  it('--write-folders confines writes over HTTP', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, policy: { readonly: false, writeFolders: ['2-episodic'] } });
    const client = await connect(running.url);
    expect((await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Inside', body: 'ok' } })).isError).not.toBe(true);
    const outside = await client.callTool({ name: 'edu_remember', arguments: { tier: 'transitive', kind: 'lesson', band: 'inferred', title: 'Outside', body: 'no' } });
    expect(outside.isError).toBe(true);
    expect(text(outside)).toContain('outside --write-folders');
  });

  it('sends the workspace EDU.md as initialize instructions, bounded', async () => {
    const { env, cwd, home: eduHome } = await home();
    await writeFile(join(eduHome, 'EDU.md'), `# Rules\nCite note ids.\n${'Long line of rules. '.repeat(2000)}`);
    const running = await start({ env, cwd });
    const client = await connect(running.url);
    const instructions = client.getInstructions() ?? '';
    expect(instructions.startsWith('# Rules\nCite note ids.')).toBe(true);
    expect(instructions).toContain('[Instructions truncated');
    expect(instructions.length).toBeLessThan(8000);
  });

  it('prefers --instructions over EDU.md and refuses a missing file', async () => {
    const { env, cwd, home: eduHome } = await home();
    await writeFile(join(eduHome, 'EDU.md'), 'From EDU.md');
    const file = join(cwd, 'remote.md');
    await writeFile(file, 'Remote rules only');
    const running = await start({ env, cwd, instructionsPath: file });
    expect((await connect(running.url)).getInstructions()).toBe('Remote rules only');
    await expect(startHttpServer(await options({ env, cwd, instructionsPath: join(cwd, 'missing.md') }))).rejects.toThrow('--instructions file cannot be read');
  });

  it('keeps one Edu session state per MCP session and forgets closed sessions', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const a = await connect(running.url);
    const b = await connect(running.url);
    expect(running.sessionCount()).toBe(2);
    // A session the client terminates (DELETE) is forgotten at once.
    const readwrite = await start({ env, cwd, policy: { readonly: false } });
    const writer = new StreamableHTTPClientTransport(new URL(readwrite.url));
    const w = new Client({ name: 'writer', version: '1' });
    await w.connect(writer);
    expect(text(await w.callTool({ name: 'edu_session_open', arguments: { title: 'Remote work' } }))).toContain('Session id:');
    expect(readwrite.sessionCount()).toBe(1);
    await writer.terminateSession();
    await w.close();
    expect(readwrite.sessionCount()).toBe(0);
    await a.close(); await b.close();
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, 'mcp-session-id': 'not-a-session' }, body: initialize })).status).toBe(404);
  });
});

describe('edu mcp --http request guards', () => {
  it('refuses non-loopback Host or Origin on a loopback bind (DNS rebinding)', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, host: 'evil.example:80' }, body: initialize })).status).toBe(403);
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, origin: 'https://evil.example' }, body: initialize })).status).toBe(403);
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, origin: 'http://localhost:3000' }, body: initialize })).status).toBe(200);
  });

  it('answers 404 for other paths and 400 for a GET without a session', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    expect((await raw(running.url.replace('/mcp', '/other'))).status).toBe(404);
    expect((await raw(running.url, { headers: { accept: 'text/event-stream' } })).status).toBe(400);
  });

  it('requires the token on loopback too once one is configured', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_MCP_TOKEN: TOKEN }, cwd });
    expect((await raw(running.url, { method: 'POST', headers: mcpHeaders, body: initialize })).status).toBe(401);
    await expect(connect(running.url)).rejects.toThrow();
    expect((await (await connect(running.url, TOKEN)).listTools()).tools.length).toBeGreaterThan(0);
  });
});

describe('RFC 9728 discovery', () => {
  const routes = (url: string) => {
    const origin = new URL(url).origin;
    return [`${origin}/.well-known/oauth-protected-resource`, `${origin}/.well-known/oauth-protected-resource/mcp`];
  };

  it('fails closed with 404 when EDU_OAUTH_ISSUER is unset', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    for (const route of routes(running.url)) expect((await raw(route)).status).toBe(404);
  });

  it('returns Protected Resource Metadata when EDU_OAUTH_ISSUER is set', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_OAUTH_ISSUER: 'https://auth.example.com', EDU_MCP_TOKEN: TOKEN }, cwd });
    for (const route of routes(running.url)) {
      const response = await raw(route);
      expect(response.status).toBe(200);
      expect(response.headers['content-type']).toContain('application/json');
      expect(JSON.parse(response.body)).toEqual({
        resource: running.url, authorization_servers: ['https://auth.example.com'], bearer_methods_supported: ['header'], resource_name: 'Edu',
      });
      expect((await raw(route, { method: 'POST' })).status).toBe(404);
    }
    const denied = await raw(running.url, { method: 'POST', headers: mcpHeaders, body: initialize });
    expect(denied.headers['www-authenticate']).toBe(`Bearer realm="edu", resource_metadata="${new URL(running.url).origin}/.well-known/oauth-protected-resource/mcp"`);
  });

  it('validates the issuer and resource and inserts the well-known path before the resource path', () => {
    expect(oauthDiscovery({}, 'http://127.0.0.1:1/mcp')).toBeUndefined();
    expect(() => oauthDiscovery({ EDU_OAUTH_ISSUER: 'http://auth.example.com' }, 'http://127.0.0.1:1/mcp')).toThrow('must use https');
    expect(() => oauthDiscovery({ EDU_OAUTH_ISSUER: 'not a url' }, 'http://127.0.0.1:1/mcp')).toThrow('absolute URL');
    expect(() => oauthDiscovery({ EDU_OAUTH_ISSUER: 'https://auth.example.com/?x=1' }, 'http://127.0.0.1:1/mcp')).toThrow('query');
    expect(oauthDiscovery({ EDU_OAUTH_ISSUER: 'https://auth.example.com', EDU_OAUTH_RESOURCE: 'https://edu.tail.ts.net/mcp' }, 'http://127.0.0.1:1/mcp'))
      .toEqual({ issuer: 'https://auth.example.com', resource: 'https://edu.tail.ts.net/mcp' });
    expect(metadataUrl('https://edu.tail.ts.net/mcp')).toBe('https://edu.tail.ts.net/.well-known/oauth-protected-resource/mcp');
    expect(metadataUrl('https://edu.tail.ts.net/')).toBe('https://edu.tail.ts.net/.well-known/oauth-protected-resource');
  });

  it('refuses to start on an invalid issuer', async () => {
    const { env, cwd } = await home();
    await expect(startHttpServer(await options({ env: { ...env, EDU_OAUTH_ISSUER: 'ftp://auth.example.com' }, cwd }))).rejects.toThrow('EDU_OAUTH_ISSUER');
  });

  it('strips validated outer IPv6 brackets before listen() and restores them in the formatted URL', async () => {
    const { env, cwd } = await home();
    const running = await start({ host: '[::1]', env, cwd });
    expect(running.url).toMatch(/^http:\/\/\[::1\]:\d+\/mcp$/);
  });
});
