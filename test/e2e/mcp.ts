import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect, onTestFinished } from 'vitest';
import { cli, type Sandbox } from './fixture.js';

export async function connect(transport: StdioClientTransport | StreamableHTTPClientTransport, name = 'e2e') {
  const client = new Client({ name, version: '1' });
  onTestFinished(() => client.close());
  await client.connect(transport, { timeout: 15_000 });
  return client;
}

export function stdio(box: Sandbox, flags: string[] = [], name?: string) {
  return connect(new StdioClientTransport({
    command: process.execPath, args: [cli, 'mcp', '--project', 'global', ...flags], cwd: box.cwd, env: box.env,
  }), name);
}

export function httpClient(url: URL, token?: string) {
  return connect(new StreamableHTTPClientTransport(url, token ? {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  } : {}));
}

// The CLI rejects --port 0. Reserve an ephemeral port, then wait for this child's
// listening announcement rather than accepting responses from an unrelated process.
async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  probe.close();
  await once(probe, 'close');
  if (!address || typeof address === 'string') throw new Error('No loopback port');
  return address.port;
}

export async function httpServer(box: Sandbox, ...flags: string[]) {
  const port = await freePort();
  const url = new URL(`http://127.0.0.1:${port}/mcp`);
  const child = spawn(process.execPath, [cli, 'mcp', '--http', '--port', String(port), '--project', 'global', ...flags], {
    env: box.env, cwd: box.cwd, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const closed = once(child, 'close');
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await closed; } finally { clearTimeout(timer); }
  });

  await new Promise<void>((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error('HTTP startup timed out: ' + log)), 15_000);
    child.stderr.setEncoding('utf8').on('data', chunk => {
      log += chunk;
      if (log.includes('Edu MCP over HTTP: ' + url.href)) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      reject(new Error(`HTTP server exited ${code}: ${log}`));
    });
  });
  return url;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}, error?: RegExp) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[]).map(item => item.text).join('');
  expect(Boolean(result.isError), text).toBe(Boolean(error));
  if (error) expect(text).toMatch(error);
  return text;
}

export async function remember(client: Client, title: string) {
  const response = await call(client, 'edu_remember', { tier: 'episodic', title, body: 'Payload for ' + title });
  expect(response).toMatch(/^Created \S+ · /);
  return response.split(' ')[1]!;
}

export async function verifyNote(client: Client, title: string, id: string) {
  const recall = await call(client, 'edu_recall', { query: title });
  expect(recall).toContain(id);
  expect(recall).toContain(title);
  expect(await call(client, 'edu_read', { id })).toContain('Payload for ' + title);
}
