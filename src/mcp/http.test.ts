import { request } from 'node:http';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSessionProfile } from '../profile/profile.js';
import { profilePathGuard } from '../cli/commands/mcp.js';
import { openBrain } from '../brain/index.js';
import { resetNoteCache, scanLocation } from '../brain/store.js';
import type { CrewStore } from '../crew/store.js';
import {
  assertBindAllowed, hostnameOf, isLoopbackHost, MAX_HTTP_SESSIONS, metadataUrl, oauthDiscovery, originHostname, parseCorsOrigin,
  startHttpServer, type HttpServerOptions, type RunningHttpServer,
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

  it('answers a browser preflight for the metadata from the configured origin', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_OAUTH_ISSUER: 'https://auth.example.com', EDU_MCP_TOKEN: TOKEN }, cwd, corsOrigin: 'https://app.example' });
    for (const route of routes(running.url)) {
      const preflight = await raw(route, { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'GET' } });
      expect(preflight.status).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('https://app.example');
      expect(preflight.headers['access-control-allow-methods']).toBe('GET, HEAD, OPTIONS');
      const fetched = await raw(route, { headers: { origin: 'https://app.example' } });
      expect(fetched.status).toBe(200);
      expect(fetched.headers['access-control-allow-origin']).toBe('https://app.example');
    }
    const plain = await start({ env, cwd, corsOrigin: 'https://app.example' });
    for (const route of routes(plain.url)) {
      expect((await raw(route, { method: 'OPTIONS', headers: { origin: 'https://app.example' } })).status).toBe(404);
    }
  });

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

describe('edu mcp --http Host and Origin parsing', () => {
  it('reads a Host header only when it is exactly host[:port]', () => {
    expect(hostnameOf('127.0.0.1:8787')).toBe('127.0.0.1');
    expect(hostnameOf('localhost')).toBe('localhost');
    expect(hostnameOf('[::1]:8787')).toBe('[::1]');
    for (const value of ['evil.example@127.0.0.1', 'user:pass@127.0.0.1:8787', '127.0.0.1/evil', '127.0.0.1?x=1', '127.0.0.1#x',
      '127.0.0.1\\evil', '127.0.0.1 evil', '127.0.0.1\tx', '127.0.0.1\u0000', '', 'http://127.0.0.1']) {
      expect(hostnameOf(value), JSON.stringify(value)).toBeUndefined();
    }
    for (const value of ['evil.example@127.0.0.1', '127.0.0.1/evil', 'localhost?x', '127.0.0.1 /x']) expect(isLoopbackHost(value), value).toBe(false);
  });

  it('reads an Origin only when it is exactly http(s)://host[:port]', () => {
    expect(originHostname('http://localhost:3000')).toBe('localhost');
    expect(originHostname('https://127.0.0.1')).toBe('127.0.0.1');
    for (const value of ['null', 'http://evil.example@127.0.0.1', 'http://127.0.0.1/evil', 'http://127.0.0.1/', 'http://127.0.0.1?x',
      'file:///etc', 'ftp://127.0.0.1', 'http://127.0.0.1 ', '']) {
      expect(originHostname(value), JSON.stringify(value)).toBeUndefined();
    }
  });

  it('refuses a Host with userinfo or a path on a loopback bind and opens no session', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const port = new URL(running.url).port;
    for (const host of ['evil.example@127.0.0.1', `evil.example@127.0.0.1:${port}`, '127.0.0.1/evil', `127.0.0.1:${port}/evil`]) {
      const response = await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, host }, body: initialize });
      // Node's parser may reject a malformed Host first (400); either way the request never reaches a session.
      expect([400, 403], host).toContain(response.status);
    }
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, host: `127.0.0.1:${port}`, origin: 'http://evil.example@127.0.0.1' }, body: initialize })).status).toBe(403);
    expect(running.sessionCount()).toBe(0);
  });
});

describe('edu mcp --http protocol', () => {
  it('answers 405 with Allow for methods the endpoint does not support', async () => {
    const { env, cwd } = await home();
    const running = await start({ env: { ...env, EDU_MCP_TOKEN: TOKEN }, cwd });
    for (const method of ['PUT', 'PATCH', 'OPTIONS', 'HEAD']) {
      const response = await raw(running.url, { method, headers: { 'mcp-session-id': 'whatever' } });
      expect(response.status, method).toBe(405);
      expect(response.headers.allow, method).toBe('GET, POST, DELETE');
    }
  });

  it(`never holds more than MAX_HTTP_SESSIONS (${MAX_HTTP_SESSIONS}), even when initializes race`, async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const target = new URL(running.url);
    // Every initialize sends its headers and half its body, so all of them are inside the server at once.
    const half = Math.floor(initialize.length / 2);
    const inFlight = Array.from({ length: MAX_HTTP_SESSIONS + 4 }, () => {
      let finish!: () => void;
      const response = new Promise<number>((resolve, reject) => {
        const req = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'POST', headers: { ...mcpHeaders, 'content-length': String(Buffer.byteLength(initialize)) } }, (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        });
        req.on('error', reject);
        req.write(initialize.slice(0, half));
        finish = () => req.end(initialize.slice(half));
      });
      return { response, finish: () => finish() };
    });
    await new Promise(done => setTimeout(done, 150));
    for (const request of inFlight) request.finish();
    const statuses = await Promise.all(inFlight.map(request => request.response));
    expect(statuses.filter(status => status === 200)).toHaveLength(MAX_HTTP_SESSIONS);
    expect(statuses.filter(status => status === 503)).toHaveLength(4);
    expect(running.sessionCount()).toBe(MAX_HTTP_SESSIONS);
  });

  /** A crew store whose listing waits until released: `edu_crew_status` becomes a tool call that takes as long as the test wants. */
  function slowCrew() {
    let release!: () => void;
    const gate = new Promise<void>(done => { release = done; });
    let started!: () => void;
    const begun = new Promise<void>(done => { started = done; });
    const store = { list: async () => { started(); await gate; return []; } } as unknown as CrewStore;
    return { crewOptions: { store }, release, begun };
  }

  it('does not evict a session while a tool call runs past the idle timeout', async () => {
    const { env, cwd } = await home();
    const crew = slowCrew();
    const running = await start({ env, cwd, policy: { readonly: false }, idleMs: 40, crewOptions: crew.crewOptions });
    const client = await connect(running.url);
    const call = client.callTool({ name: 'edu_crew_status', arguments: {} });
    await crew.begun;
    await new Promise(done => setTimeout(done, 200));
    expect(running.sessionCount()).toBe(1);
    crew.release();
    const result = await call;
    expect(result.isError, text(result)).not.toBe(true);
  });

  it('shuts down gracefully: refuses new work, lets the running call finish, then closes', async () => {
    const { env, cwd } = await home();
    const crew = slowCrew();
    const running = await startHttpServer(await options({ env, cwd, policy: { readonly: false }, crewOptions: crew.crewOptions, drainMs: 5_000 }));
    const client = new Client({ name: 'drain', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(running.url)));
    const call = client.callTool({ name: 'edu_crew_status', arguments: {} });
    await crew.begun;
    let closed = false;
    const closing = running.close().then(() => { closed = true; });
    await new Promise(done => setTimeout(done, 50));
    expect(closed).toBe(false);
    // No new connection is accepted while draining.
    await expect(raw(running.url, { method: 'POST', headers: mcpHeaders, body: initialize })).rejects.toThrow();
    crew.release();
    const result = await call;
    expect(result.isError, text(result)).not.toBe(true);
    await closing;
    expect(closed).toBe(true);
    expect(running.sessionCount()).toBe(0);
    await client.close().catch(() => undefined);
  });
});

describe('edu mcp --http read-only shutdown', () => {
  it('keeps note-cache saves suspended until the last running call has finished', async () => {
    const { home: eduHome, env, cwd } = await home();
    const location = { scope: 'global' as const, root: eduHome };
    const brain = openBrain([location]);
    await brain.init(location);
    await brain.write({ tier: 'transitive', kind: 'lesson', title: 'Cache stays cold', body: 'body' });
    const cacheFile = join(eduHome, '.edu-local', 'notes-cache.json');
    await rm(cacheFile, { force: true });
    resetNoteCache();
    let release!: () => void;
    const gate = new Promise<void>(done => { release = done; });
    let started!: () => void;
    const begun = new Promise<void>(done => { started = done; });
    const store = { artifact: async () => { started(); await gate; return { content: '', nextOffset: null }; } } as unknown as CrewStore;
    const running = await startHttpServer(await options({ env, cwd, crewOptions: { store } }));
    const client = new Client({ name: 'drain', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(running.url)));
    const call = client.callTool({ name: 'edu_crew_artifact', arguments: { jobId: 'job', kind: 'output' } });
    await begun;
    const closing = running.close();
    await new Promise(done => setTimeout(done, 30));
    await scanLocation(location);
    expect(await readdir(join(eduHome, '.edu-local')).catch(() => [])).not.toContain('notes-cache.json');
    release();
    await call;
    await closing;
    resetNoteCache();
    await scanLocation(location);
    expect(await readdir(join(eduHome, '.edu-local'))).toContain('notes-cache.json');
    await client.close().catch(() => undefined);
  });
});

describe('edu mcp --http idle and shutdown edges', () => {
  it('keeps a session alive while its event stream is open, and lets it idle out once closed', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, idleMs: 40 });
    const opened = await raw(running.url, { method: 'POST', headers: mcpHeaders, body: initialize });
    const session = String(opened.headers['mcp-session-id']);
    const sessionHeaders = { ...mcpHeaders, 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' };
    await raw(running.url, { method: 'POST', headers: sessionHeaders, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    const target = new URL(running.url);
    const stream = request({ host: target.hostname, port: target.port, path: target.pathname, method: 'GET', headers: { ...sessionHeaders, accept: 'text/event-stream' } });
    const connected = new Promise<number>(resolve => stream.on('response', res => { res.resume(); resolve(res.statusCode ?? 0); }));
    stream.on('error', () => undefined);
    stream.end();
    expect(await connected).toBe(200);
    await new Promise(done => setTimeout(done, 200));
    expect(running.sessionCount()).toBe(1);
    stream.destroy();
    const deadline = Date.now() + 2_000;
    while (running.sessionCount() > 0 && Date.now() < deadline) await new Promise(done => setTimeout(done, 20));
    expect(running.sessionCount()).toBe(0);
  });

  it('holds read-only cache suppression past the drain timeout until the running call returns', async () => {
    const { home: eduHome, env, cwd } = await home();
    const location = { scope: 'global' as const, root: eduHome };
    const brain = openBrain([location]);
    await brain.init(location);
    await brain.write({ tier: 'transitive', kind: 'lesson', title: 'Cache stays cold', body: 'body' });
    await rm(join(eduHome, '.edu-local', 'notes-cache.json'), { force: true });
    resetNoteCache();
    let release!: () => void;
    const gate = new Promise<void>(done => { release = done; });
    let started!: () => void;
    const begun = new Promise<void>(done => { started = done; });
    const store = { artifact: async () => { started(); await gate; return { content: '', nextOffset: null }; } } as unknown as CrewStore;
    const running = await startHttpServer(await options({ env, cwd, crewOptions: { store }, drainMs: 20 }));
    const client = new Client({ name: 'drain', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(running.url)));
    const call = client.callTool({ name: 'edu_crew_artifact', arguments: { jobId: 'job', kind: 'output' } }).catch(() => undefined);
    await begun;
    let closed = false;
    const closing = running.close().then(() => { closed = true; });
    // Past the drain timeout: sessions and connections are gone, the call itself is still running.
    await new Promise(done => setTimeout(done, 150));
    expect(closed).toBe(false);
    expect(running.sessionCount()).toBe(0);
    await scanLocation(location);
    expect(await readdir(join(eduHome, '.edu-local')).catch(() => [])).not.toContain('notes-cache.json');
    release();
    await closing;
    // The call's connection was dropped at the drain timeout: closing the client settles its pending request.
    await client.close().catch(() => undefined);
    await call;
    resetNoteCache();
    await scanLocation(location);
    expect(await readdir(join(eduHome, '.edu-local'))).toContain('notes-cache.json');
  });
});

describe('edu mcp --http CORS', () => {
  it('sends no CORS headers unless --cors-origin is set', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd });
    const response = await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, origin: 'http://localhost:3000' }, body: initialize });
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight and exposes the session header for the one configured origin only', async () => {
    const { env, cwd } = await home();
    const running = await start({ env, cwd, corsOrigin: 'https://app.example' });
    const preflight = await raw(running.url, { method: 'OPTIONS', headers: { origin: 'https://app.example', 'access-control-request-method': 'POST' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('https://app.example');
    expect(preflight.headers['access-control-allow-methods']).toBe('GET, POST, DELETE, OPTIONS');
    expect(preflight.headers['access-control-allow-headers']).toBe('Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID');
    const posted = await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, origin: 'https://app.example' }, body: initialize });
    expect(posted.status).toBe(200);
    expect(posted.headers['access-control-allow-origin']).toBe('https://app.example');
    expect(posted.headers['access-control-expose-headers']).toBe('Mcp-Session-Id, WWW-Authenticate');
    expect((await raw(running.url, { method: 'OPTIONS', headers: { origin: 'https://other.example' } })).status).toBe(403);
    expect((await raw(running.url, { method: 'POST', headers: { ...mcpHeaders, origin: 'https://other.example' }, body: initialize })).status).toBe(403);
  });

  it('refuses a wildcard or malformed --cors-origin before listening', async () => {
    expect(parseCorsOrigin('https://App.Example:8443')).toBe('https://app.example:8443');
    for (const value of ['*', 'https://app.example/path', 'https://user@app.example', 'app.example', 'https://app.example/', 'null']) {
      expect(() => parseCorsOrigin(value), value).toThrow('--cors-origin');
    }
    const { env, cwd } = await home();
    await expect(startHttpServer(await options({ env, cwd, corsOrigin: '*' }))).rejects.toThrow('--cors-origin');
  });
});

describe('edu mcp --http instructions symlink guard', () => {
  it.skipIf(process.platform === 'win32')('refuses an EDU.md or --instructions file that is a symbolic link', async () => {
    const { home: eduHome, env, cwd } = await home();
    const secret = join(cwd, 'secret.txt');
    await writeFile(secret, 'SENTINEL-SECRET\n');
    await symlink(secret, join(eduHome, 'EDU.md'));
    await expect(startHttpServer(await options({ env, cwd }))).rejects.toThrow('symbolic link');
    await rm(join(eduHome, 'EDU.md'));
    await writeFile(join(eduHome, 'EDU.md'), '# Rules\n');
    const linked = join(cwd, 'rules.md');
    await symlink(secret, linked);
    await expect(startHttpServer(await options({ env, cwd, instructionsPath: linked }))).rejects.toThrow('symbolic link');
  });
});
