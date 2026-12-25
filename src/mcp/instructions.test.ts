import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, open, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { estimateTokens } from '../context/tokens.js';
import { readGuidanceFile } from '../context/guidance.js';
import { boundInstructions, INSTRUCTIONS_BYTE_CAP, INSTRUCTIONS_TOKEN_BUDGET, InstructionsLinkError, loadInstructions } from './instructions.js';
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

  it.skipIf(process.platform === 'win32')('reads only a regular file: a directory or a FIFO is refused without blocking', async () => {
    const root = await dir();
    await mkdir(join(root, 'folder.md'));
    await expect(loadInstructions({ explicit: join(root, 'folder.md') })).rejects.toThrow('--instructions file cannot be read');
    // A FIFO would block a plain read forever; it is refused before (and, if swapped in, at) the open.
    execFileSync('mkfifo', [join(root, 'pipe.md')]);
    await expect(loadInstructions({ explicit: join(root, 'pipe.md') })).rejects.toThrow('--instructions file cannot be read');
    expect(await loadInstructions({ fallback: join(root, 'pipe.md') })).toBeUndefined();
    await writeFile(join(root, 'real.md'), 'Real rules');
    const swapped = readInstructionsFile(join(root, 'real.md'), undefined, { afterCheck: async () => { await rm(join(root, 'real.md')); await rename(join(root, 'pipe.md'), join(root, 'real.md')); } });
    await expect(swapped).rejects.toBeInstanceOf(InstructionsLinkError);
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

  it.skipIf(process.platform === 'win32')('never follows a symbolic link, for EDU.md or --instructions', async () => {
    const root = await dir();
    const secret = join(root, 'secret.txt');
    await writeFile(secret, 'SENTINEL-SECRET\n');
    const eduMd = join(root, 'EDU.md');
    await symlink(secret, eduMd);
    await expect(loadInstructions({ fallback: eduMd })).rejects.toBeInstanceOf(InstructionsLinkError);
    await expect(loadInstructions({ explicit: eduMd })).rejects.toThrow('symbolic link');
    const error = await loadInstructions({ fallback: eduMd }).catch((caught: Error) => caught);
    expect(String(error)).not.toContain('SENTINEL');
    expect(String(error)).not.toContain(secret);
  });

  it('requires a regular file and reads at most the byte cap', async () => {
    const root = await dir();
    const folder = join(root, 'rules');
    await mkdir(folder);
    await expect(loadInstructions({ explicit: folder })).rejects.toThrow('--instructions file cannot be read');
    expect(await loadInstructions({ fallback: folder })).toBeUndefined();
    const huge = join(root, 'huge.md');
    await writeFile(huge, `# Rules\n${'x'.repeat(INSTRUCTIONS_BYTE_CAP)}SENTINEL-PAST-CAP`);
    const read = await readGuidanceFile(huge);
    expect(Buffer.byteLength(read!)).toBe(INSTRUCTIONS_BYTE_CAP);
    expect(read).not.toContain('SENTINEL-PAST-CAP');
    expect(await loadInstructions({ fallback: join(root, 'missing.md') })).toBeUndefined();
  });

  it('refuses a file swapped between the check and the open (the Windows race, where O_NOFOLLOW is missing)', async () => {
    const root = await dir();
    const secret = join(root, 'secret.txt');
    await writeFile(secret, 'SENTINEL-SECRET\n');
    const eduMd = join(root, 'EDU.md');
    await writeFile(eduMd, '# Rules\n');
    // Replace the checked file with another regular file: a swapped-in link target looks exactly like this.
    // The replacement exists before the original goes, so it can never reuse the original's inode.
    const swap = async () => { await writeFile(`${eduMd}.new`, 'SENTINEL-SWAPPED\n'); await rename(`${eduMd}.new`, eduMd); };
    await expect(readGuidanceFile(eduMd, INSTRUCTIONS_BYTE_CAP, { afterCheck: swap })).rejects.toBeInstanceOf(InstructionsLinkError);
    expect(await readGuidanceFile(eduMd)).toBe('SENTINEL-SWAPPED\n');
  });
});
describe('MCP instructions opened after a swap to a FIFO', () => {
  it.skipIf(process.platform === 'win32')('refuses at once instead of blocking until a writer connects', async () => {
    const root = await mkdtemp(join(tmpdir(), 'edu-instructions-fifo-'));
    roots.push(root);
    const eduMd = join(root, 'EDU.md');
    await writeFile(eduMd, '# Rules\n');
    // The checked regular file is replaced by a named pipe nobody writes to.
    const swap = async () => { await rm(eduMd); execFileSync('mkfifo', [eduMd]); };
    const outcome = await Promise.race([
      readGuidanceFile(eduMd, INSTRUCTIONS_BYTE_CAP, { afterCheck: swap }).then(() => 'read', error => error instanceof InstructionsLinkError ? 'refused' : String(error)),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 3000)),
    ]);
    // A blocked reader would hold a thread forever: connect a writer to release it before failing.
    if (outcome === 'blocked') await (await open(eduMd, 'w')).close();
    expect(outcome).toBe('refused');
  });
});

