import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBrain, readJournal } from '../brain/index.js';
import { withTurn } from '../brain/note-lock.js';
import { resetNoteCache } from '../brain/store.js';
import { listPresence } from '../presence/presence.js';
import { createEduMcpServer } from './server.js';
import { runStdioServer } from './stdio.js';

// `runStdioServer` attaches to the process's stdio; the test serves it over an in-memory pair instead.
vi.mock('@modelcontextprotocol/sdk/server/stdio.js', async () => {
  const { InMemoryTransport: Memory } = await import('@modelcontextprotocol/sdk/inMemory.js');
  return { StdioServerTransport: class { constructor() { return Memory.createLinkedPair()[1]; } } };
});

const roots: string[] = [];
async function temp() { const path = await mkdtemp(join(tmpdir(), 'edu-mcp-agent-')); roots.push(path); return path; }
afterEach(async () => { resetNoteCache(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function connect(env: NodeJS.ProcessEnv) {
  const root = await temp();
  const location = { scope: 'project' as const, root };
  await openBrain([location]).init(location);
  const server = createEduMcpServer({ locations: [location], env });
  const client = new Client({ name: 'codex', version: '1.0.0' });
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

  it('refuses to start for an unknown EDU_AGENT, naming the allowed ids', () => {
    expect(() => createEduMcpServer({ locations: [{ scope: 'project', root: join(tmpdir(), 'edu-mcp-agent-none') }], env: { EDU_AGENT: 'gpt' } })).toThrow(/EDU_AGENT must be one of .*grok-bot/);
  });
});

describe('the stdio server registers its agent', () => {
  it('registers presence at start for the agent named by EDU_AGENT', async () => {
    const base = await temp();
    const env = { HOME: base, EDU_HOME: join(base, '.edu'), EDU_AGENT: 'pi', EDU_CEILING_DIRECTORIES: base };
    const server = await runStdioServer({ cwd: base, env });
    try {
      expect(await listPresence(env)).toEqual([expect.objectContaining({ agent: 'pi', profile: 'personal', pid: process.pid, live: true })]);
    } finally { await server.close(); }
  });
});
