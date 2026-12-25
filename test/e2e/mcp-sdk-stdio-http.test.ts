import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, onTestFinished } from 'vitest';
import { e2e, instructions, sandbox } from './fixture.js';
import { call, httpClient, httpServer, remember, stdio, verifyNote } from './mcp.js';

function snapshot(root: string) {
  return readdirSync(root, { recursive: true, encoding: 'utf8' }).sort().map(name => {
    const path = join(root, name);
    const stat = statSync(path);
    return [name, stat.mtimeMs, stat.isFile() && readFileSync(path, 'utf8')];
  });
}

for (const transport of ['stdio', 'http']) {
  e2e(`${transport} delivers instructions and persists a note`, async () => {
    const box = sandbox();
    const client = transport === 'stdio'
      ? await stdio(box, ['--instructions', join(box.home, 'EDU.md')])
      : await httpClient(await httpServer(box, '--readwrite'));
    expect(client.getInstructions()).toBe(instructions);
    expect(await call(client, 'edu_brief')).toContain('amber lighthouse');
    const id = await remember(client, 'Copperwind');
    await verifyNote(client, 'Copperwind', id);
  });

  e2e(`${transport} ${transport === 'stdio' ? '--readonly' : 'by default'} leaves the entire fixture unchanged`, async () => {
    const box = sandbox();
    const writer = await stdio(box);
    const id = await remember(writer, 'Copperwind');
    await writer.close();
    const before = snapshot(box.root);
    // Runs after the client and server have stopped, before the fixture is removed.
    onTestFinished(() => { expect(snapshot(box.root)).toEqual(before); });
    const client = transport === 'stdio' ? await stdio(box, ['--readonly']) : await httpClient(await httpServer(box));
    expect(await call(client, 'edu_brief')).toContain('amber lighthouse');
    await verifyNote(client, 'Copperwind', id);
    await call(client, 'edu_remember', { tier: 'episodic', title: 'Blocked', body: 'No writes' }, /blocked: .*read-only/);
    await call(client, 'edu_session_open', { title: 'Blocked' }, /blocked: .*read-only/);
    await call(client, 'edu_propose_canonical', { kind: 'standard', title: 'Blocked', body: 'No writes' }, /blocked: .*read-only/);
  });

  e2e(`${transport} confines writes to --write-folders`, async () => {
    const box = sandbox();
    const flags = ['--readwrite', '--write-folders', '2-episodic'];
    const client = transport === 'stdio' ? await stdio(box, flags) : await httpClient(await httpServer(box, ...flags));
    const id = await remember(client, 'Whalebone');
    const allowed = join(box.brain, '2-episodic');
    const files = readdirSync(allowed).filter(file => file.endsWith('.md'));
    expect(files).toHaveLength(1);
    expect(readFileSync(join(allowed, files[0]!), 'utf8')).toContain('id: ' + id);
    const before = snapshot(box.brain);
    await call(client, 'edu_remember', {
      tier: 'transitive', kind: 'lesson', band: 'inferred', title: 'Outside', body: 'No writes',
    }, /outside --write-folders/);
    expect(snapshot(box.brain)).toEqual(before);
  });
}

e2e('HTTP rejects parent traversal in the folder list before listening', async () => {
  await expect(httpServer(sandbox(), '--readwrite', '--write-folders', '2-episodic/../3-transitive'))
    .rejects.toThrow('Write folder must not contain ".."');
});

e2e('HTTP refuses a Cheil home even when explicitly selected by name', async () => {
  const box = sandbox();
  await expect(httpServer(box, '--profile', 'cheil', '--home', box.cheil)).rejects.toThrow(/Refusing to serve the cheil profile/);
});

e2e('HTTP refuses a personal brain physically linked into a Cheil home', async () => {
  const box = sandbox();
  const target = join(box.cheil, 'brain');
  mkdirSync(target);
  symlinkSync(target, box.brain, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(httpServer(box, '--profile', 'personal', '--readwrite')).rejects.toThrow(/belongs to another profile than personal/);
  expect(readdirSync(target)).toEqual([]);
});

e2e('HTTP rejects missing, wrong and malformed credentials and accepts the correct Bearer token', async () => {
  const box = sandbox();
  const token = randomUUID();
  box.env.EDU_MCP_TOKEN = token;
  const url = await httpServer(box);
  for (const authorization of [undefined, 'Bearer ' + randomUUID(), 'Basic ' + token, 'Bearer  ' + token]) {
    const response = await fetch(url, {
      method: 'POST', headers: authorization ? { authorization } : {}, signal: AbortSignal.timeout(5000),
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toMatch(/^Bearer/);
    expect(await response.text()).not.toContain(token);
  }
  expect(await call(await httpClient(url, token), 'edu_brief')).toContain('amber lighthouse');
});
