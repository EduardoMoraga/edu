import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, expect, it } from 'vitest';
import { createEduMcpServer } from './server.js';
import { TOOL_ANNOTATIONS } from './tools/annotations.js';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

async function connect(toolProfile: 'full' | 'memory') {
  const base = await mkdtemp(join(tmpdir(), 'edu-mcp-route-'));
  dirs.push(base);
  const server = createEduMcpServer({ locations: [{ scope: 'project', root: join(base, 'project', '.edu') }], env: { EDU_HOME: join(base, 'home') }, toolProfile });
  const client = new Client({ name: 'route-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

it('answers edu_route with the report of edu route, read-only and only in the full profile', async () => {
  const full = await connect('full'), memory = await connect('memory');
  try {
    expect(TOOL_ANNOTATIONS.edu_route).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect((await full.client.listTools()).tools.map(tool => tool.name)).toContain('edu_route');
    expect((await memory.client.listTools()).tools.map(tool => tool.name)).not.toContain('edu_route');

    const result = await full.client.callTool({ name: 'edu_route', arguments: { task: 'investigate why the sync is slow, read only' } });
    expect(result.isError).not.toBe(true);
    const report = JSON.parse((result.content as { text: string }[])[0]!.text) as { playbook: string; picks: { playbook: { candidate: { name: string; source: string }; matched: string[] } } };
    expect(report.playbook).toBe('research');
    expect(report.picks.playbook).toMatchObject({ candidate: { name: 'research', source: 'bundled' }, matched: ['read', 'only'] });

    const none = JSON.parse(((await full.client.callTool({ name: 'edu_route', arguments: { task: 'paint the garage blue' } })).content as { text: string }[])[0]!.text) as { playbook: string };
    expect(none.playbook).toBe('default');
    expect((await full.client.callTool({ name: 'edu_route', arguments: { task: '' } })).isError).toBe(true);
  } finally { await full.close(); await memory.close(); }
});
