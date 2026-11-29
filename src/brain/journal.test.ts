import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openBrain } from './brain.js';
import { appendLog, journalName, readJournal } from './catalog.js';

const host = vi.hoisted(() => ({ name: 'omarchy' }));
vi.mock('node:os', async importOriginal => ({ ...await importOriginal<typeof import('node:os')>(), hostname: () => host.name }));

const dirs: string[] = [];
async function temp() { const path = await mkdtemp(join(tmpdir(), 'edu-journal-')); dirs.push(path); return path; }
beforeEach(() => { host.name = 'omarchy'; });
afterEach(async () => { await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true }))); });

const at = (stamp: string) => new Date(`${stamp}:00Z`);

describe('journals', () => {
  it('gives each agent on a host its own file', async () => {
    const brain = await temp();
    await appendLog(brain, { op: 'write', id: 'L-a', title: 'from claude', agent: 'claude' });
    await appendLog(brain, { op: 'write', id: 'L-b', title: 'from codex', agent: 'codex' });
    await appendLog(brain, { op: 'write', id: 'L-c', title: 'from a person' });
    expect((await readdir(join(brain, '0-index', 'journal'))).sort()).toEqual(['omarchy-claude.md', 'omarchy-cli.md', 'omarchy-codex.md']);
    expect(await readFile(join(brain, '0-index', 'journal', 'omarchy-codex.md'), 'utf8')).toContain('## [');
    expect(await readFile(join(brain, '0-index', 'journal', 'omarchy-codex.md'), 'utf8')).not.toContain('L-a');
  });

  it('turns a host name into a valid file name part', () => {
    host.name = 'MacBook Pro/M3:Edu?';
    expect(journalName('claude')).toBe('MacBook-Pro-M3-Edu--claude.md');
    host.name = '..\\..\\etc';
    expect(journalName('codex')).toBe('etc-codex.md');
    host.name = '';
    expect(journalName('cli')).toBe('host-cli.md');
    host.name = 'x'.repeat(200);
    expect(journalName('pi')).toBe(`${'x'.repeat(64)}-pi.md`);
  });

  it('merges the journals of two agents and the legacy log in time order', async () => {
    const brain = await temp();
    const index = join(brain, '0-index');
    await mkdir(index, { recursive: true });
    await writeFile(join(index, 'log.md'), '# Brain log\n\n## [2026-11-01 08:00] write | L-old | before journals\n## [2026-11-03 12:00] write | L-late | legacy but late\n');
    await appendLog(brain, { op: 'write', id: 'L-1', title: 'claude first', at: at('2026-11-02 09:00'), agent: 'claude' });
    await appendLog(brain, { op: 'write', id: 'L-3', title: 'claude third', at: at('2026-11-02 11:00'), agent: 'claude' });
    await appendLog(brain, { op: 'accept', id: 'L-2', title: 'codex second', at: at('2026-11-02 10:00'), agent: 'codex' });
    await appendLog(brain, { op: 'write', id: 'L-tie', title: 'codex tie', at: at('2026-11-02 11:00'), agent: 'codex' });

    const merged = await readJournal(brain);
    expect(merged.map(entry => `${entry.at} ${entry.id}`)).toEqual([
      '2026-11-01 08:00 L-old',
      '2026-11-02 09:00 L-1',
      '2026-11-02 10:00 L-2',
      '2026-11-02 11:00 L-3',
      '2026-11-02 11:00 L-tie',
      '2026-11-03 12:00 L-late',
    ]);
    expect(merged.map(entry => entry.by)).toEqual([undefined, 'omarchy-claude', 'omarchy-codex', 'omarchy-claude', 'omarchy-codex', undefined]);
    expect(merged[2]).toMatchObject({ op: 'accept', title: 'codex second' });
  });

  it('is empty for a brain with no journal and no log', async () => {
    expect(await readJournal(await temp())).toEqual([]);
  });

  it('records a brain write under the agent that opened the brain', async () => {
    const root = await temp();
    const codex = openBrain([{ scope: 'project', root }], { agent: 'codex' });
    const claude = openBrain([{ scope: 'project', root }], { agent: 'claude' });
    await codex.write({ tier: 'transitive', kind: 'lesson', title: 'Codex learned this', body: 'x' });
    await claude.write({ tier: 'transitive', kind: 'lesson', title: 'Claude learned that', body: 'y' });
    const journal = await readJournal(join(root, 'brain'));
    expect(journal.map(entry => [entry.by, entry.title])).toEqual(expect.arrayContaining([['omarchy-codex', 'Codex learned this'], ['omarchy-claude', 'Claude learned that']]));
    expect(await readdir(join(root, 'brain', '0-index'))).not.toContain('log.md');
  });
});
