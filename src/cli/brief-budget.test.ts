import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { openBrain } from '../brain/index.js';
import { brief, DEFAULT_BRIEF_TOKENS, estimateTokens } from '../context/index.js';
import { createEduMcpServer } from '../mcp/server.js';
import { captureContext, err, out, runCli, type Captured } from '../test-support/cli.js';
import { defaultConfig, EduConfigSchema } from '../workspace/config.js';

const FILLER = 'The rollout needs a checksum review before the weekly report goes out. '.repeat(6);

async function populated(env: NodeJS.ProcessEnv = {}): Promise<Captured> {
  const c = await captureContext({ detected: ['claude'], env });
  await runCli(c, ['init']);
  const brain = openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]);
  for (let i = 1; i <= 40; i++) await brain.write({ tier: 'transitive', kind: 'decision', band: 'inferred', source: 'claude', title: `Decision ${String(i).padStart(2, '0')}`, body: FILLER, created: `2026-02-${String(i % 28 + 1).padStart(2, '0')}T00:00:00Z` });
  await brain.write({ tier: 'transitive', kind: 'decision', band: 'verified', source: 'user', title: 'Pin checksum V9', body: FILLER, created: '2026-01-01T00:00:00Z' });
  c.stdout.length = 0;
  return c;
}

const configPath = (c: Captured) => join(c.dirs.cwd, '.edu', 'config.json');
async function setBriefBudget(c: Captured, budgetTokens: number): Promise<void> {
  const current = JSON.parse(await readFile(configPath(c), 'utf8')) as Record<string, unknown>;
  await writeFile(configPath(c), JSON.stringify({ ...current, brief: { budgetTokens } }));
}

async function briefJson(c: Captured, ...args: string[]) {
  c.stdout.length = 0;
  await runCli(c, ['brief', '--json', ...args]);
  return JSON.parse(out(c)) as { text: string; budgetTokens: number; tokens: number; deferred: { count: number; ids: string[] } };
}

describe('edu brief budget', () => {
  it('resolves flag, then EDU_BRIEF_TOKENS, then config, then the default', async () => {
    const c = await populated();
    expect((await briefJson(c)).budgetTokens).toBe(DEFAULT_BRIEF_TOKENS);
    await setBriefBudget(c, 700);
    expect((await briefJson(c)).budgetTokens).toBe(700);
    c.ctx.env.EDU_BRIEF_TOKENS = '900';
    expect((await briefJson(c)).budgetTokens).toBe(900);
    expect((await briefJson(c, '--budget', '1100')).budgetTokens).toBe(1100);
    c.ctx.env.EDU_BRIEF_TOKENS = 'lots';
    expect((await briefJson(c)).budgetTokens).toBe(700);
  });

  it('fits every budget it is given and reports what it left out', async () => {
    const c = await populated();
    const counts: number[] = [];
    for (const budget of [200, 600, 1500, 4000]) {
      const result = await briefJson(c, '--budget', String(budget));
      expect(estimateTokens(result.text)).toBeLessThanOrEqual(budget);
      expect(result.tokens).toBe(estimateTokens(result.text));
      expect(result.budgetTokens).toBe(budget);
      expect(result.deferred.count).toBe(result.deferred.ids.length);
      counts.push(result.deferred.count);
    }
    expect(counts[0]).toBeGreaterThan(counts[3]!);
    expect(counts[0]).toBeGreaterThan(0);
  });

  it('names the same dropped notes in the json that the brief does not show', async () => {
    const c = await populated();
    const { text, deferred } = await briefJson(c, '--budget', '600');
    expect(deferred.count).toBeGreaterThan(0);
    for (const id of deferred.ids) expect(text).not.toContain(`[[${id}]]`);
    expect(text).toContain('Pin checksum V9');
  });

  it('rejects a budget that is not a positive integer', async () => {
    const c = await populated();
    for (const bad of ['0', '-3', '1.5', 'many']) {
      c.stderr.length = 0;
      c.exitCode = undefined;
      await runCli(c, ['brief', '--budget', bad]);
      expect(c.exitCode).toBe(1);
      expect(err(c)).toContain('--budget must be a positive integer');
    }
  });

  it('sizes the session-start hook brief from the configured budget', async () => {
    const c = await populated();
    await runCli(c, ['hook', 'session-start']);
    const fallback = out(c);
    expect(estimateTokens(fallback)).toBeGreaterThan(900);
    expect(estimateTokens(fallback)).toBeLessThanOrEqual(DEFAULT_BRIEF_TOKENS);
    await setBriefBudget(c, 500);
    c.stdout.length = 0;
    await runCli(c, ['hook', 'session-start']);
    const configured = out(c);
    expect(estimateTokens(configured)).toBeLessThanOrEqual(500);
    expect(configured.length).toBeLessThan(fallback.length);
    c.ctx.env.EDU_BRIEF_TOKENS = '300';
    c.stdout.length = 0;
    await runCli(c, ['hook', 'session-start']);
    expect(estimateTokens(out(c))).toBeLessThanOrEqual(300);
  });

  it('prints the hook brief and `edu brief` byte for byte at the configured budget', async () => {
    const c = await populated();
    await setBriefBudget(c, 650);
    await runCli(c, ['hook', 'session-start']);
    const hook = out(c);
    c.stdout.length = 0;
    await runCli(c, ['brief']);
    expect(out(c)).toBe(hook);
  });
});

describe('brief.budgetTokens in the config schema', () => {
  const withBrief = (value: unknown) => EduConfigSchema.safeParse({ ...defaultConfig('claude'), brief: value });

  it('accepts a positive integer and no section at all', () => {
    expect(withBrief({ budgetTokens: 2500 }).success).toBe(true);
    expect(withBrief(undefined).success).toBe(true);
  });

  it.each([0, -1, 1.5, '1500', null])('rejects %j', (value) => {
    expect(withBrief({ budgetTokens: value }).success).toBe(false);
  });

  it('rejects an unknown key beside it', () => {
    expect(withBrief({ budgetTokens: 1500, tokens: 3 }).success).toBe(false);
  });
});

describe('edu_brief budget', () => {
  async function connect(c: Captured, env: NodeJS.ProcessEnv) {
    const server = createEduMcpServer({ locations: [{ scope: 'project', root: join(c.dirs.cwd, '.edu') }], env, now: new Date('2026-10-08T00:00:00Z') });
    const client = new Client({ name: 'edu-test', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = async (args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name: 'edu_brief', arguments: args });
      return (result.content as { text: string }[]).map(item => item.text).join('');
    };
    return { call, close: () => client.close() };
  }

  it('is not cut at the old 800-token reply bound when the config asks for more', async () => {
    const c = await populated();
    await setBriefBudget(c, 2500);
    const { call, close } = await connect(c, {});
    try {
      const text = await call();
      const expected = await brief(openBrain([{ scope: 'project', root: join(c.dirs.cwd, '.edu') }]), 2500, { eduMdPath: join(c.dirs.cwd, '.edu', 'EDU.md'), now: new Date('2026-10-08T00:00:00Z') });
      expect(text).toBe(expected);
      expect(estimateTokens(text)).toBeGreaterThan(800);
      expect(estimateTokens(text)).toBeLessThanOrEqual(2500);
    } finally { await close(); }
  });

  it('resolves maxTokens, then EDU_BRIEF_TOKENS, then the config, then the default', async () => {
    const c = await populated();
    const tokens = async (env: NodeJS.ProcessEnv, args?: Record<string, unknown>) => {
      const { call, close } = await connect(c, env);
      try { return estimateTokens(await call(args)); } finally { await close(); }
    };
    const fallback = await tokens({});
    expect(fallback).toBeGreaterThan(1000);
    expect(fallback).toBeLessThanOrEqual(DEFAULT_BRIEF_TOKENS);
    await setBriefBudget(c, 700);
    const configured = await tokens({});
    expect(configured).toBeLessThanOrEqual(700);
    const fromEnv = await tokens({ EDU_BRIEF_TOKENS: '400' });
    expect(fromEnv).toBeLessThanOrEqual(400);
    const requested = await tokens({ EDU_BRIEF_TOKENS: '400' }, { maxTokens: 1200 });
    expect(requested).toBeGreaterThan(400);
    expect(requested).toBeLessThanOrEqual(1200);
    expect(fromEnv).toBeLessThan(configured);
    expect(configured).toBeLessThan(fallback);
  });
});
