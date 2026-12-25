import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { openBrain } from '../brain/index.js';
import type { BrainLocation } from '../core/contracts.js';
import { isWritable, parseWriteFolders, READ_ONLY_TOOLS, type ToolPolicy } from './policy.js';
import { createEduMcpServer } from './server.js';

const roots: string[] = [];
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close()));
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

async function serve(policy?: ToolPolicy) {
  const root = await mkdtemp(join(tmpdir(), 'edu-mcp-policy-'));
  roots.push(root);
  const location: BrainLocation = { scope: 'project', root };
  const brain = openBrain([location]);
  await brain.init(location);
  const server = createEduMcpServer({ locations: [location], env: {}, ...(policy ? { policy } : {}) });
  const client = new Client({ name: 'policy-contract', version: '1' });
  clients.push(client);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return { error: result.isError === true, text: (result.content as { text: string }[]).map(item => item.text).join('') };
  };
  return { root, brain, call };
}

describe('--write-folders parsing', () => {
  it('normalizes brain-relative folders', () => {
    expect(parseWriteFolders(' 2-episodic , ./3-transitive/,1-canonical\\standard,2-episodic')).toEqual(['2-episodic', '3-transitive', '1-canonical/standard']);
  });

  it('refuses absolute, home, drive, traversal and whole-brain entries', () => {
    expect(() => parseWriteFolders('/etc')).toThrow('relative to the brain folder');
    expect(() => parseWriteFolders('~/notes')).toThrow('relative to the brain folder');
    expect(() => parseWriteFolders('C:\\Cheil')).toThrow('relative to the brain folder');
    expect(() => parseWriteFolders('2-episodic/../..')).toThrow('".."');
    expect(() => parseWriteFolders('..')).toThrow('".."');
    expect(() => parseWriteFolders('.')).toThrow('not the brain itself');
    expect(() => parseWriteFolders(' , ')).toThrow('at least one folder');
  });
});

describe('write targets', () => {
  const locations: BrainLocation[] = [{ scope: 'project', root: '/work/.edu' }, { scope: 'global', root: '/home/u/.edu' }];

  it('accepts targets inside an allowed folder of the brain that holds them', () => {
    expect(isWritable('/work/.edu/brain/2-episodic', locations, ['2-episodic'])).toBe(true);
    expect(isWritable('/work/.edu/brain/2-episodic/note.md', locations, ['2-episodic'])).toBe(true);
    expect(isWritable('/home/u/.edu/brain/3-transitive/L-x.md', locations, ['3-transitive'])).toBe(true);
  });

  it('blocks targets outside the allowlist, `..` traversal and paths outside every brain', () => {
    expect(isWritable('/work/.edu/brain/3-transitive/L-x.md', locations, ['2-episodic'])).toBe(false);
    expect(isWritable('/work/.edu/brain/2-episodic/../3-transitive/L-x.md', locations, ['2-episodic'])).toBe(false);
    expect(isWritable('/work/.edu/brain/2-episodic/../../../etc/passwd', locations, ['2-episodic'])).toBe(false);
    expect(isWritable('/elsewhere/brain/2-episodic/n.md', locations, ['2-episodic'])).toBe(false);
    expect(isWritable('/work/.edu/brain/2-episodic-evil/n.md', locations, ['2-episodic'])).toBe(false);
    // A folder deeper than where notes land does not cover the tier folder itself.
    expect(isWritable('/work/.edu/brain/2-episodic', locations, ['2-episodic/sub'])).toBe(false);
  });
});

describe('tool policy over MCP', () => {
  it('keeps every tool available without a policy (stdio default)', async () => {
    const { call } = await serve();
    expect((await call('edu_remember', { tier: 'episodic', title: 'Local', body: 'x' })).error).toBe(false);
  });

  it('read-only allows only tools annotated read-only', async () => {
    const { call, brain } = await serve({ readonly: true });
    expect(READ_ONLY_TOOLS).toEqual(expect.arrayContaining(['edu_brief', 'edu_recall', 'edu_read', 'edu_commitments', 'edu_projects', 'edu_capabilities']));
    expect(READ_ONLY_TOOLS).not.toContain('edu_remember');
    for (const name of ['edu_brief', 'edu_projects', 'edu_commitments', 'edu_capabilities']) expect((await call(name)).error, name).toBe(false);
    expect((await call('edu_recall', { query: 'x' })).error).toBe(false);
    for (const [name, args] of [
      ['edu_remember', { tier: 'episodic', title: 'Blocked', body: 'x' }],
      ['edu_feedback', { id: 'x', helpful: true }],
      ['edu_session_close', { id: 'x', summary: 'x' }],
      ['edu_project_use', { workspace: 'global' }],
      ['edu_orchestrate', { goal: 'x' }],
    ] as const) {
      const result = await call(name, args);
      expect(result.error, name).toBe(true);
      expect(result.text).toContain('read-only');
      expect(result.text).toContain('--readwrite');
    }
    expect(await brain.list({})).toEqual([]);
  });

  it('still validates arguments before the policy, so errors stay specific', async () => {
    const { call } = await serve({ readonly: true });
    expect((await call('edu_read', {})).text).toContain('Invalid arguments');
  });

  it('confines writes to --write-folders and refuses tools it cannot confine', async () => {
    const { call, brain } = await serve({ readonly: false, writeFolders: ['2-episodic', '1-canonical/standard'] });
    expect((await call('edu_remember', { tier: 'episodic', title: 'Allowed', body: 'x' })).error).toBe(false);
    expect((await call('edu_session_open', { title: 'Allowed session' })).error).toBe(false);
    expect((await call('edu_propose_canonical', { kind: 'standard', title: 'Allowed rule', body: 'x' })).error).toBe(false);

    const transitive = await call('edu_remember', { tier: 'transitive', kind: 'decision', band: 'inferred', title: 'Blocked', body: 'x' });
    expect(transitive).toMatchObject({ error: true });
    expect(transitive.text).toContain('outside --write-folders (2-episodic, 1-canonical/standard)');
    expect((await call('edu_propose_canonical', { kind: 'preference', title: 'Blocked rule', body: 'x' })).text).toContain('outside --write-folders');
    // Closing runs maintenance across tiers, so it needs all of them.
    expect((await call('edu_session_close', { id: 'x', summary: 'x' })).text).toContain('outside --write-folders');
    for (const [name, args] of [['edu_crew_dispatch', { cli: 'codex', task: 'x' }], ['edu_orchestrate', { goal: 'x' }]] as const) {
      expect((await call(name, args)).text, name).toContain('cannot be confined to --write-folders');
    }
    // Switching workspace writes no note.
    expect((await call('edu_project_use', { workspace: 'global' })).text).not.toContain('--write-folders');
    expect((await brain.list({ tier: 'transitive' })).length).toBe(0);
  });

  it('checks feedback against the folder of the note it would change', async () => {
    const { call, brain } = await serve({ readonly: false, writeFolders: ['2-episodic'] });
    const lesson = await brain.write({ tier: 'transitive', kind: 'lesson', band: 'inferred', title: 'Existing lesson', body: 'x' });
    const episode = await brain.write({ tier: 'episodic', title: 'Existing episode', body: 'x' });
    expect((await call('edu_feedback', { id: lesson.meta.id, helpful: true })).text).toContain('outside --write-folders');
    expect((await call('edu_feedback', { id: episode.meta.id, helpful: true })).error).toBe(false);
    expect((await call('edu_feedback', { id: 'missing-note', helpful: true })).text).toContain('cannot be checked against --write-folders');
  });

  it('checks the note a remembered lesson supersedes', async () => {
    const { call, brain } = await serve({ readonly: false, writeFolders: ['3-transitive'] });
    const old = await brain.write({ tier: 'transitive', kind: 'lesson', band: 'inferred', title: 'Old lesson', body: 'x' });
    const result = await call('edu_remember', { tier: 'transitive', kind: 'lesson', band: 'inferred', title: 'New lesson', body: 'y', supersedes: old.meta.id });
    expect(result.error).toBe(false);
  });
});
