import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ledgerPath, resetLedgerCache, updateLedger } from './ledger.js';

const dirs: string[] = [];
afterEach(async () => { resetLedgerCache(); for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

// chmod 000 does not stop root, and Windows has no Unix mode bits.
const unreadable = process.platform === 'win32' || process.getuid?.() === 0;

it.skipIf(unreadable)('never replaces a ledger it cannot read: the update fails and the history stays', async () => {
  const root = await mkdtemp(join(tmpdir(), 'edu-ledger-read-'));
  dirs.push(root);
  const path = ledgerPath(root);
  await mkdir(dirname(path), { recursive: true });
  const history = `${JSON.stringify({ version: 1, notes: { 'L-kept': { uses: 41, lastUsed: '2026-12-01T00:00:00.000Z' } } })}\n`;
  await writeFile(path, history);
  await chmod(path, 0o000);
  try {
    await expect(updateLedger(root, ledger => { ledger.notes['L-new'] = { uses: 1 }; return true; })).rejects.toMatchObject({ code: 'EACCES' });
  } finally { await chmod(path, 0o644); }
  expect(await readFile(path, 'utf8')).toBe(history);
  expect((await readdir(dirname(path))).filter(name => name.includes('corrupt'))).toEqual([]);
});

it('starts an empty ledger when there is none', async () => {
  const root = await mkdtemp(join(tmpdir(), 'edu-ledger-read-'));
  dirs.push(root);
  await updateLedger(root, ledger => { ledger.notes['L-first'] = { uses: 1 }; return true; });
  expect(JSON.parse(await readFile(ledgerPath(root), 'utf8')).notes['L-first'].uses).toBe(1);
});
