import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as benchRun from '../bench/run.js';

const REPO_ROOT = resolve(import.meta.dirname, '..');

function isolatedGitEnv(dir: string): Record<string, string> {
  const gitConfigGlobal = process.platform === 'win32' ? join(dir, 'gitconfig') : '/dev/null';
  if (process.platform === 'win32') writeFileSync(gitConfigGlobal, '', 'utf8');
  return {
    PATH: process.env.PATH ?? '',
    HOME: dir,
    USERPROFILE: dir,
    GIT_CONFIG_GLOBAL: gitConfigGlobal,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '0',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Bench Test',
    GIT_AUTHOR_EMAIL: 'bench@example.invalid',
    GIT_COMMITTER_NAME: 'Bench Test',
    GIT_COMMITTER_EMAIL: 'bench@example.invalid',
    ...(process.platform === 'win32' && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
  };
}

describe('bench/run.ts Round 3 regression tests', () => {
  it('formats signed millisecond deltas without "+-" artifacts', () => {
    const fn = (benchRun as Record<string, unknown>).formatSignedMs as
      | ((value: number, digits?: number) => string)
      | undefined;
    expect(typeof fn).toBe('function');
    expect(fn!(0.87)).toBe('+0.87');
    expect(fn!(-0.45)).toBe('-0.45');
    expect(fn!(-0.45)).not.toContain('+-');
    expect(fn!(0)).toBe('+0.00');
    expect(fn!(-0)).toBe('+0.00');
  });

  it('appends -dirty to git SHA when the working tree has uncommitted changes', async () => {
    const getGitSha = (benchRun as Record<string, unknown>).getGitSha as
      | ((env: Record<string, string>, repoDir?: string) => Promise<string>)
      | undefined;
    expect(typeof getGitSha).toBe('function');

    const tmp = mkdtempSync(join(os.tmpdir(), 'edu-bench-sha-'));
    try {
      const repoDir = join(tmp, 'repo');
      const env = isolatedGitEnv(tmp);
      execFileSync('git', ['init', '-b', 'main', repoDir], { env });
      writeFileSync(join(repoDir, 'file.txt'), 'clean\n', 'utf8');
      execFileSync('git', ['add', 'file.txt'], { cwd: repoDir, env });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, env });

      const cleanSha = await getGitSha!(env, repoDir);
      expect(cleanSha).toMatch(/^[0-9a-f]{7,}$/);
      expect(cleanSha.endsWith('-dirty')).toBe(false);

      writeFileSync(join(repoDir, 'file.txt'), 'modified\n', 'utf8');
      const dirtySha = await getGitSha!(env, repoDir);
      expect(dirtySha).toBe(`${cleanSha}-dirty`);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('awaits HTTP server process exit before returning during teardown', async () => {
    const stopChildProcess = (benchRun as Record<string, unknown>).stopChildProcess as
      | ((child: ReturnType<typeof spawn> | undefined, timeoutMs?: number) => Promise<void>)
      | undefined;
    expect(typeof stopChildProcess).toBe('function');

    // Child delays exit by 120ms after SIGTERM to prove stopChildProcess actually waits for exit.
    const child = spawn(
      process.execPath,
      ['-e', 'process.on("SIGTERM", () => setTimeout(() => process.exit(0), 120)); console.log("READY"); setInterval(() => {}, 1000);'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    await new Promise<void>(resolveReady => {
      child.stdout?.once('data', () => resolveReady());
    });

    await stopChildProcess!(child, 3000);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });

  it('aggregates multi-run latency variance into median and min-max range', () => {
    const summarizeMultiRun = (benchRun as Record<string, unknown>).summarizeMultiRun as
      | ((runs: ReadonlyArray<{ p50: number; p95: number; mean: number }>) => {
          runs: number;
          p50: { median: number; min: number; max: number; perRun: number[] };
          p95: { median: number; min: number; max: number; perRun: number[] };
        })
      | undefined;
    expect(typeof summarizeMultiRun).toBe('function');

    const summary = summarizeMultiRun!([
      { p50: 1.9, p95: 3.1, mean: 2.0 },
      { p50: 1.7, p95: -0.45, mean: 1.8 },
      { p50: 2.1, p95: 4.2, mean: 2.3 },
      { p50: 1.8, p95: 2.8, mean: 1.9 },
      { p50: 2.0, p95: 3.5, mean: 2.1 },
    ]);
    expect(summary.runs).toBe(5);
    expect(summary.p50.median).toBe(1.9);
    expect(summary.p50.min).toBe(1.7);
    expect(summary.p50.max).toBe(2.1);
    expect(summary.p95.median).toBe(3.1);
    expect(summary.p95.min).toBe(-0.45);
    expect(summary.p95.max).toBe(4.2);
  });
});

describe('docs/BENCHMARK.md Round 3 honesty guards', () => {
  const md = readFileSync(join(REPO_ROOT, 'docs', 'BENCHMARK.md'), 'utf8');

  it('labels q17-q20 as in-sample/development and q21-q30 as out-of-sample', () => {
    expect(md).toMatch(/in-sample/i);
    expect(md).toMatch(/out-of-sample/i);
    expect(md).toMatch(/answer-coverage\.test\.ts/);
  });

  it('reports 5-run latency variance instead of unqualified single-run p95 claims', () => {
    expect(md).toMatch(/5 independent runs|5 runs/i);
    expect(md).toMatch(/median-of-runs|median across 5/i);
    expect(md).not.toMatch(/\+-/);
  });

  it('documents Before SHA e9d57b7, n=20 vs n=30 query-set difference, SDK env defaults, and Snowflake footnote', () => {
    expect(md).toContain('e9d57b7');
    expect(md).toMatch(/n=20.*n=30|different query sets/i);
    expect(md).toContain('StdioClientTransport');
    expect(md).toMatch(/answer-coverage\.test\.ts:71.*Snowflake|Snowflake.*answer-coverage\.test\.ts:71/i);
  });
});
