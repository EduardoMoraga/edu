import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captureContext, err, out, runCli, type Captured } from '../../test-support/cli.js';

const captures: Captured[] = [];
afterEach(async () => { await Promise.all(captures.splice(0).map(c => rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }))); });

async function context(env: NodeJS.ProcessEnv = {}): Promise<Captured> {
  const c = await captureContext({ detected: ['claude'], env });
  captures.push(c);
  return c;
}
const listed = async (c: Captured) => { c.stdout.length = 0; await runCli(c, ['presence', '--json']); return JSON.parse(out(c)) as Array<Record<string, unknown>>; };

describe('edu presence', () => {
  it('lists no one before an agent registers', async () => {
    const c = await context();
    await runCli(c, ['presence']);
    expect(out(c)).toMatch(/No agent has registered/);
    expect(await listed(c)).toEqual([]);
  });

  it('registers the agent named by EDU_AGENT and shows it live', async () => {
    const c = await context({ EDU_AGENT: 'claude' });
    await runCli(c, ['presence', 'touch']);
    expect(out(c)).toBe(`Registered claude in personal (${hostname()}, pid ${process.pid})`);
    expect(await listed(c)).toEqual([expect.objectContaining({ agent: 'claude', profile: 'personal', host: hostname(), pid: process.pid, live: true })]);
    expect(await readdir(join(c.dirs.eduHome, 'state', 'presence'))).toEqual(['claude.json']);
    c.stdout.length = 0;
    await runCli(c, ['presence']);
    expect(out(c)).toMatch(/^claude\s+live\s+personal\s+/);
  });

  it('registers a person at a terminal as cli when EDU_AGENT is unset', async () => {
    const c = await context();
    await runCli(c, ['presence', 'touch', '--json']);
    expect(JSON.parse(out(c))).toMatchObject({ agent: 'cli', profile: 'personal' });
  });

  it('names the host from the one set of variables it sets, and a person at a terminal when they say nothing', async () => {
    const touch = async (env: NodeJS.ProcessEnv) => { const c = await context(env); await runCli(c, ['presence', 'touch', '--json']); return (JSON.parse(out(c)) as { agent: string }).agent; };
    expect(await touch({ CODEX_THREAD_ID: 't-1', CODEX_CI: '1' })).toBe('codex');
    expect(await touch({ CODEX_HOME: '/home/u/.codex', PI_OFFLINE: '1' })).toBe('cli');
    // Codex started by Claude Code: both sets of variables, so no host is named.
    expect(await touch({ CLAUDECODE: '1', CODEX_THREAD_ID: 't-1' })).toBe('cli');
    // A Grok Bot shell looks like Cursor's, plus SAND_AGENT.
    expect(await touch({ CURSOR_AGENT: '1', SAND_AGENT: '1' })).toBe('cli');
    expect(await touch({ CURSOR_AGENT: '1', SAND_AGENT: '1', EDU_AGENT: 'grok-bot' })).toBe('grok-bot');
  });

  it('shows an agent idle once it has not been seen for two minutes', async () => {
    const c = await context({ EDU_AGENT: 'codex' });
    await runCli(c, ['presence', 'touch']);
    const file = join(c.dirs.eduHome, 'state', 'presence', 'codex.json');
    const record = JSON.parse(await readFile(file, 'utf8'));
    const stale = new Date(Date.now() - 5 * 60_000).toISOString();
    await writeFile(file, JSON.stringify({ ...record, seenAt: stale }));
    expect(await listed(c)).toEqual([expect.objectContaining({ agent: 'codex', seenAt: stale, live: false })]);
    c.stdout.length = 0;
    await runCli(c, ['presence']);
    expect(out(c)).toMatch(/^codex\s+idle\s+/);
  });

  it('refuses an unknown EDU_AGENT and names the allowed ids', async () => {
    const c = await context({ EDU_AGENT: 'gpt' });
    await runCli(c, ['presence', 'touch']);
    expect(c.exitCode).toBe(1);
    expect(err(c)).toMatch(/EDU_AGENT must be one of cli, claude, codex, pi, opencode, agy, cursor, grok, grok-bot/);
    expect(await listed(c)).toEqual([]);
  });

  it('is registered by a brain-writing command, which writes to the agent\'s own journal', async () => {
    const c = await context({ EDU_AGENT: 'codex' });
    await runCli(c, ['init']);
    await runCli(c, ['brain', 'remember', 'Pin', 'the', 'Node', 'runtime', '--kind', 'decision', '--body', 'Node 22.']);
    const id = /Remembered (\S+)/.exec(out(c))![1]!;
    const journalDir = join(c.dirs.cwd, '.edu', 'brain', '0-index', 'journal');
    const files = await readdir(journalDir);
    expect(files).toEqual([expect.stringMatching(/^[A-Za-z0-9._-]+-codex\.md$/)]);
    expect(await readFile(join(journalDir, files[0]!), 'utf8')).toMatch(new RegExp(`^## \\[\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}\\] write \\| ${id} \\| Pin the Node runtime$`, 'm'));
    expect(await readdir(join(c.dirs.cwd, '.edu', 'brain', '0-index'))).not.toContain('log.md');
    expect(await listed(c)).toEqual([expect.objectContaining({ agent: 'codex', live: true })]);
  });
});
