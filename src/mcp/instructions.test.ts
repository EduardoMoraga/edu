import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { estimateTokens } from '../context/tokens.js';
import { boundInstructions, INSTRUCTIONS_TOKEN_BUDGET, loadInstructions } from './instructions.js';
import { createEduMcpServer } from './server.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const dir = async () => { const root = await mkdtemp(join(tmpdir(), 'edu-mcp-instr-')); roots.push(root); return root; };

describe('MCP instructions', () => {
  it('keeps short text whole and cuts long text at a line boundary within budget', () => {
    expect(boundInstructions('Short rules.')).toBe('Short rules.');
    const long = Array.from({ length: 400 }, (_, i) => `Rule ${i}: cite note ids and claim bands.`).join('\n');
    const bounded = boundInstructions(long);
    expect(estimateTokens(bounded)).toBeLessThanOrEqual(INSTRUCTIONS_TOKEN_BUDGET);
    expect(bounded).toMatch(/Rule \d+: cite note ids and claim bands\.\n\n\[Instructions truncated/);
    const oneLine = boundInstructions('word '.repeat(5000), 50);
    expect(estimateTokens(oneLine)).toBeLessThanOrEqual(50);
  });

  it('reads the explicit file first, falls back to EDU.md, and treats a missing EDU.md as none', async () => {
    const root = await dir();
    await writeFile(join(root, 'EDU.md'), '\uFEFF# Edu\r\nRules\r\n');
    await writeFile(join(root, 'remote.md'), 'Remote');
    expect(await loadInstructions({ fallback: join(root, 'EDU.md') })).toBe('# Edu\nRules');
    expect(await loadInstructions({ explicit: join(root, 'remote.md'), fallback: join(root, 'EDU.md') })).toBe('Remote');
    expect(await loadInstructions({ fallback: join(root, 'missing.md') })).toBeUndefined();
    await writeFile(join(root, 'empty.md'), '  \n');
    expect(await loadInstructions({ fallback: join(root, 'empty.md') })).toBeUndefined();
    await expect(loadInstructions({ explicit: join(root, 'missing.md') })).rejects.toThrow('--instructions file cannot be read');
  });

  it.skipIf(process.platform === 'win32')('opens the file without following a symlink, and reads only a regular file', async () => {
    const root = await dir();
    await writeFile(join(root, 'real.md'), 'Real rules');
    await symlink(join(root, 'real.md'), join(root, 'EDU.md'));
    await expect(loadInstructions({ fallback: join(root, 'EDU.md') })).rejects.toThrow('EDU.md must not be a symlink');
    await expect(loadInstructions({ explicit: join(root, 'EDU.md') })).rejects.toThrow('--instructions file must not be a symlink');
    await mkdir(join(root, 'folder.md'));
    await expect(loadInstructions({ explicit: join(root, 'folder.md') })).rejects.toThrow('must be a regular file');
    // A FIFO would block a plain read forever; it is opened without blocking and refused.
    execFileSync('mkfifo', [join(root, 'pipe.md')]);
    await expect(loadInstructions({ explicit: join(root, 'pipe.md') })).rejects.toThrow('must be a regular file');
    expect(await loadInstructions({ explicit: join(root, 'real.md') })).toBe('Real rules');
  });

  it.skipIf(process.platform === 'win32')('without O_NOFOLLOW (Windows), checks the path with lstat before opening', async () => {
    const root = await dir();
    const windowsLike = { noFollowFlag: null };
    await writeFile(join(root, 'real.md'), 'Real rules');
    await symlink(join(root, 'real.md'), join(root, 'EDU.md'));
    await expect(loadInstructions({ fallback: join(root, 'EDU.md'), ...windowsLike })).rejects.toThrow('EDU.md must not be a symlink');
    await mkdir(join(root, 'folder.md'));
    await expect(loadInstructions({ explicit: join(root, 'folder.md'), ...windowsLike })).rejects.toThrow('must be a regular file');
    expect(await loadInstructions({ fallback: join(root, 'missing.md'), ...windowsLike })).toBeUndefined();
    await expect(loadInstructions({ explicit: join(root, 'missing.md'), ...windowsLike })).rejects.toThrow('cannot be read');
    expect(await loadInstructions({ explicit: join(root, 'real.md'), ...windowsLike })).toBe('Real rules');
  });

  it('sends instructions on initialize only when given', async () => {
    const root = await dir();
    const instructionsOf = async (instructions?: string) => {
      const server = createEduMcpServer({ locations: [{ root, scope: 'project' }], env: {}, ...(instructions ? { instructions } : {}) });
      const client = new Client({ name: 'instr', version: '1' });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await server.connect(b); await client.connect(a);
      const value = client.getInstructions();
      await client.close();
      return value;
    };
    expect(await instructionsOf()).toBeUndefined();
    expect(await instructionsOf('Cite note ids.')).toBe('Cite note ids.');
  });
});
