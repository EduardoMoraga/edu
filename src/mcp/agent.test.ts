import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBrain, readJournal } from '../brain/index.js';
import { withTurn } from '../brain/note-lock.js';
import { resetNoteCache } from '../brain/store.js';
import { listPresence } from '../presence/presence.js';
import { createEduMcpServer } from './server.js';
import { runStdioServer } from './stdio.js';

// `runStdioServer` attaches to the process's stdio; the test serves it over an in-memory pair instead and keeps the
// client's end, which is how a host reaches the server.
const stdio = vi.hoisted(() => ({ client: undefined as Transport | undefined }));
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', async () => {
  const { InMemoryTransport: Memory } = await import('@modelcontextprotocol/sdk/inMemory.js');
  return { StdioServerTransport: class { constructor() { const [client, server] = Memory.createLinkedPair(); stdio.client = client; return server; } } };
});

const roots: string[] = [];
async function temp() { const path = await mkdtemp(join(tmpdir(), 'edu-mcp-agent-')); roots.push(path); return path; }
afterEach(async () => { resetNoteCache(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

/** An MCP server over a project brain, and a client that names itself `clientName` in `initialize`, as each host does. */
async function connect(env: NodeJS.ProcessEnv, clientName = 'codex') {
  const root = await temp();
  const location = { scope: 'project' as const, root };
  await openBrain([location]).init(location);
  const server = createEduMcpServer({ locations: [location], env });
  const client = new Client({ name: clientName, version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const remember = (title: string) => client.callTool({ name: 'edu_remember', arguments: { tier: 'transitive', kind: 'lesson', band: 'inferred', title, body: 'x' } });
  return { root, brainDir: join(root, 'brain'), remember, close: async () => { await client.close(); await server.close(); } };
}

describe('MCP writes by agent', () => {
  it('journals a write under the agent named by EDU_AGENT', async () => {
    const t = await connect({ EDU_AGENT: 'codex' });
    try {
      expect((await t.remember('Codex wrote this')).isError).toBeFalsy();
      expect((await readJournal(t.brainDir)).map(entry => [entry.by?.endsWith('-codex'), entry.title])).toEqual([[true, 'Codex wrote this']]);
      expect(await readdir(join(t.brainDir, '0-index', 'journal'))).toEqual([expect.stringMatching(/-codex\.md$/)]);
    } finally { await t.close(); }
  });

  it('waits for the turn another agent holds before writing', async () => {
    const t = await connect({ EDU_AGENT: 'codex' });
    try {
      let release!: () => void;
      const holding = withTurn(t.brainDir, 'claude', () => new Promise<void>(resolve => { release = resolve; }));
      await vi.waitFor(() => expect(release).toBeTypeOf('function'));
      let settled = false;
      const write = t.remember('Written after the turn').then(result => { settled = true; return result; });
      await new Promise(resolve => setTimeout(resolve, 150));
      expect(settled).toBe(false);
      release();
      await holding;
      expect((await write).isError).toBeFalsy();
      expect((await readJournal(t.brainDir)).map(entry => entry.title)).toEqual(['Written after the turn']);
    } finally { await t.close(); }
  });

  it('journals a write under the agent its client names when the server has no host variable', async () => {
    // Codex starts the server with HOME, PATH and little else: initialize is the only evidence of who is writing.
    for (const [clientName, agent] of [['codex-mcp-client', 'codex'], ['antigravity-client', 'agy'], ['Cursor', 'cursor'], ['opencode', 'opencode']] as const) {
      const t = await connect({ HOME: '/home/u', PATH: '/usr/bin' }, clientName);
      try {
        expect((await t.remember(`Written by ${agent}`)).isError).toBeFalsy();
        expect(await readdir(join(t.brainDir, '0-index', 'journal'))).toEqual([expect.stringMatching(new RegExp(`-${agent}\\.md$`))]);
      } finally { await t.close(); }
    }
  });

  it('names the nested host by its client, not by the outer host variables it inherited', async () => {
    // Codex started by Claude Code: the server sees both sets of variables.
    const t = await connect({ CLAUDECODE: '1', CODEX_THREAD_ID: 't-1' }, 'codex-mcp-client');
    try {
      expect((await t.remember('Written by the inner host')).isError).toBeFalsy();
      expect(await readdir(join(t.brainDir, '0-index', 'journal'))).toEqual([expect.stringMatching(/-codex\.md$/)]);
    } finally { await t.close(); }
  });

  it('lets EDU_AGENT name the writer over what its client says', async () => {
    const t = await connect({ EDU_AGENT: 'cursor' }, 'codex-mcp-client');
    try {
      expect((await t.remember('Written as cursor')).isError).toBeFalsy();
      expect(await readdir(join(t.brainDir, '0-index', 'journal'))).toEqual([expect.stringMatching(/-cursor\.md$/)]);
    } finally { await t.close(); }
  });

  it('refuses to start for an unknown EDU_AGENT, naming the allowed ids', () => {
    expect(() => createEduMcpServer({ locations: [{ scope: 'project', root: join(tmpdir(), 'edu-mcp-agent-none') }], env: { EDU_AGENT: 'gpt' } })).toThrow(/EDU_AGENT must be one of .*grok-bot/);
  });
});

describe('the stdio server registers its agent', () => {
  async function serve(extra: NodeJS.ProcessEnv, clientName: string) {
    const base = await temp();
    const env = { HOME: base, EDU_HOME: join(base, '.edu'), EDU_CEILING_DIRECTORIES: base, ...extra };
    const server = await runStdioServer({ cwd: base, env });
    const client = new Client({ name: clientName, version: '1.0.0' });
    return { env, server, client, connect: () => client.connect(stdio.client!), close: async () => { await client.close(); await server.close(); } };
  }
  const registered = async (env: NodeJS.ProcessEnv) => (await listPresence(env)).map(entry => [entry.agent, entry.pid, entry.live]);

  it('registers presence for the agent named by EDU_AGENT once its client has initialized', async () => {
    const t = await serve({ EDU_AGENT: 'pi' }, 'pi');
    try {
      await t.connect();
      await vi.waitFor(async () => expect(await registered(t.env)).toEqual([['pi', process.pid, true]]));
    } finally { await t.close(); }
  });

  it('registers the agent its client names when the server has no host variable, and never a guess before that', async () => {
    const t = await serve({}, 'codex-mcp-client');
    try {
      expect(await registered(t.env)).toEqual([]); // before initialize the server cannot say who it serves
      await t.connect();
      await vi.waitFor(async () => expect(await registered(t.env)).toEqual([['codex', process.pid, true]]));
    } finally { await t.close(); }
  });
});
