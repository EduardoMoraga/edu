#!/usr/bin/env node
/**
 * Reproducible Edu v8 Benchmark Harness (Wave 3 Slice W3-5 / Wave 4 Round 3).
 *
 * Run via:
 *   npm run build && node --experimental-strip-types bench/run.ts [--runs 5]
 *
 * Strictly isolated: creates fresh throwaway temp directories (`mkdtemp`) per run
 * and passes a restricted allowlist env with isolated HOME, USERPROFILE, EDU_HOME,
 * host CLI config dirs, XDG_*, EDU_CEILING_DIRECTORIES, and Git config vars
 * (GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM, GIT_CONFIG_COUNT, GIT_CEILING_DIRECTORIES).
 * Note: `@modelcontextprotocol/sdk`'s StdioClientTransport merges safe POSIX defaults
 * (USER, LOGNAME, SHELL, TERM, PATH), which remain harmless because HOME, EDU_HOME,
 * and all host config paths are overridden inside the temp root.
 */

import { execFile, spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');
const CLI_PATH = join(REPO_ROOT, 'dist', 'cli.js');
const FREEZE_CLOCK_URL = pathToFileURL(join(__dirname, 'freeze-clock.mjs')).href;
const PINNED_EVAL_DATE = '2026-12-25T00:00:00.000Z';
const DEFAULT_RUNS = 5;
const CORPUS_DIR = join(__dirname, 'corpus');
const QUERIES_PATH = join(__dirname, 'queries.json');
const RESULTS_PATH = join(__dirname, 'results.json');

type QueryCategory =
  | 'exact_keyword'
  | 'conceptual_synonym'
  | 'decision_history'
  | 'negative_out_of_scope'
  | 'negative_held_out';

interface BenchmarkQuery {
  id: string;
  category: QueryCategory;
  query: string;
  relevantIds: string[];
  notes: string;
}

interface QueriesFile {
  schema: string;
  corpus: string;
  queries: BenchmarkQuery[];
}

interface CorpusDoc {
  id: string;
  relPath: string;
  status: string;
  tier: string;
  raw: string;
  lower: string;
}

interface HitDetail {
  id: string;
  score: number;
  matchedTerms: string[];
  why?: string;
}

interface QueryRun {
  ids: string[];
  hits: HitDetail[];
  latencyMs: number;
}

interface QueryEval {
  id: string;
  category: QueryCategory;
  query: string;
  relevantIds: string[];
  returnedIds: string[];
  hits: HitDetail[];
  precisionAt5: number | null;
  recallAt5: number | null;
  reciprocalRank: number | null;
  negativeRejected: boolean | null;
  supersededLeaked: string[];
  latencyMs: number;
}

interface NegativeSubsetMetrics {
  queries: number;
  rejectedCount: number;
  rejectionRate: number;
  falsePositiveHits: number;
}

interface AggregateMetrics {
  positiveQueries: number;
  negativeQueries: number;
  precisionAt5: number;
  maxPossiblePrecisionAt5: number;
  recallAt5: number;
  mrr: number;
  inSampleOriginalNegative: NegativeSubsetMetrics;
  outOfSampleHeldOutNegative: NegativeSubsetMetrics;
  allNegative: NegativeSubsetMetrics;
  supersededLeakQueries: number;
  latencyMs: { p50: number; p95: number; mean: number };
}

interface CategoryMetrics {
  count: number;
  precisionAt5: number | null;
  recallAt5: number | null;
  mrr: number | null;
  negativeRejectionRate: number | null;
  negativeFalsePositiveHits: number | null;
  supersededLeakQueries: number;
}

interface LatencyStats {
  samples: number;
  p50: number;
  p95: number;
  mean: number;
  min: number;
  max: number;
  rawSamplesMs: number[];
}

export interface MetricDistribution {
  median: number;
  min: number;
  max: number;
  perRun: number[];
}

export interface MultiRunLatencySummary {
  runs: number;
  p50: MetricDistribution;
  p95: MetricDistribution;
  mean: MetricDistribution;
}

interface TtfuSample {
  coldInitMs: number;
  copyCorpus50NotesMs: number;
  maintainIndexMs: number;
  firstBriefMs: number;
  firstRecallMs: number;
  totalTimeToFirstUseMs: number;
}

const round = (n: number, digits = 3): number => Math.round(n * 10 ** digits) / 10 ** digits;

function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function summarizeDistribution(values: readonly number[], digits = 2): MetricDistribution {
  if (!values.length) return { median: 0, min: 0, max: 0, perRun: [] };
  const rounded = values.map(v => round(v, digits));
  return {
    median: round(median(values), digits),
    min: round(Math.min(...values), digits),
    max: round(Math.max(...values), digits),
    perRun: rounded,
  };
}

export function summarizeMultiRun(
  runs: ReadonlyArray<{ p50: number; p95: number; mean: number }>,
): MultiRunLatencySummary {
  return {
    runs: runs.length,
    p50: summarizeDistribution(runs.map(r => r.p50), 2),
    p95: summarizeDistribution(runs.map(r => r.p95), 2),
    mean: summarizeDistribution(runs.map(r => r.mean), 2),
  };
}

/** Formats signed millisecond deltas cleanly without "+-0.45" or "-0.00" artifacts. */
export function formatSignedMs(value: number, digits = 2): string {
  const normalized = Math.abs(value) < 10 ** -(digits + 1) ? 0 : value;
  const sign = normalized >= 0 ? '+' : '-';
  return `${sign}${Math.abs(normalized).toFixed(digits)}`;
}

function formatRangeMs(dist: MetricDistribution, digits = 2, signed = false): string {
  const fmt = (v: number) => (signed ? formatSignedMs(v, digits) : v.toFixed(digits));
  return `${fmt(dist.median)} (${fmt(dist.min)}..${fmt(dist.max)})`;
}

function summarizeLatency(values: readonly number[]): LatencyStats {
  if (!values.length) return { samples: 0, p50: 0, p95: 0, mean: 0, min: 0, max: 0, rawSamplesMs: [] };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    samples: values.length,
    p50: round(percentile(values, 50), 2),
    p95: round(percentile(values, 95), 2),
    mean: round(sum / values.length, 2),
    min: round(Math.min(...values), 2),
    max: round(Math.max(...values), 2),
    rawSamplesMs: values.map(v => round(v, 3)),
  };
}

/** Benchmark approximation (~4 chars/token); Edu's internal estimator weights character classes and punctuation. */
function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function countWords(text: string): number {
  const matches = text.trim().match(/\S+/g);
  return matches ? matches.length : 0;
}

async function buildIsolatedEnv(tempRoot: string, homeDir: string, eduHomeDir: string): Promise<Record<string, string>> {
  const gitConfigGlobal = process.platform === 'win32' ? join(tempRoot, 'gitconfig') : '/dev/null';
  if (process.platform === 'win32') {
    await writeFile(gitConfigGlobal, '', 'utf8');
  }
  const tmpSubdir = join(tempRoot, 'tmp');
  await mkdir(tmpSubdir, { recursive: true });

  // Restricted allowlist env so no real vault, CLI config, token, or Git override leaks into subprocesses.
  // Note: StdioClientTransport merges safe POSIX defaults (USER, LOGNAME, SHELL, TERM, PATH).
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: homeDir,
    USERPROFILE: homeDir,
    EDU_HOME: eduHomeDir,
    EDU_CEILING_DIRECTORIES: tempRoot,
    EDU_LANG: 'en',
    EDU_BENCH_NOW: PINNED_EVAL_DATE,
    CODEX_HOME: join(homeDir, '.codex'),
    CLAUDE_CONFIG_DIR: join(homeDir, '.claude'),
    GEMINI_CLI_HOME: join(homeDir, '.gemini'),
    PI_CODING_AGENT_DIR: join(homeDir, '.pi', 'agent'),
    XDG_CONFIG_HOME: join(tempRoot, 'xdg-config'),
    XDG_DATA_HOME: join(tempRoot, 'xdg-data'),
    XDG_CACHE_HOME: join(tempRoot, 'xdg-cache'),
    XDG_STATE_HOME: join(tempRoot, 'xdg-state'),
    APPDATA: join(homeDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(homeDir, 'AppData', 'Local'),
    TMPDIR: tmpSubdir,
    TMP: tmpSubdir,
    TEMP: tmpSubdir,
    GIT_CONFIG_GLOBAL: gitConfigGlobal,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '0',
    GIT_CEILING_DIRECTORIES: tempRoot,
    GIT_TERMINAL_PROMPT: '0',
    NO_COLOR: '1',
  };
  if (process.platform === 'win32') {
    for (const key of ['SYSTEMROOT', 'SYSTEMDRIVE', 'COMSPEC', 'PATHEXT', 'PROGRAMFILES']) {
      const val = process.env[key];
      if (val) env[key] = val;
    }
    env.HOMEDRIVE = homeDir.slice(0, 2);
    env.HOMEPATH = homeDir.slice(2);
  }
  return env;
}

function assertInsideRoot(root: string, candidate: string, label: string): void {
  const norm = (p: string) => {
    const resolved = resolve(p);
    let real = resolved;
    try { real = realpathSync.native(resolved); } catch { /* keep resolved if absent */ }
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  const base = norm(root);
  const target = norm(candidate);
  if (target !== base && !target.startsWith(`${base}${sep}`)) {
    throw new Error(`Isolation guard failed: ${label} (${candidate}) escaped temp root (${root})`);
  }
}

/** Gracefully terminates a child process and awaits its exit before temp-dir cleanup. */
export async function stopChildProcess(
  child: ReturnType<typeof spawn> | undefined,
  timeoutMs = 3000,
): Promise<void> {
  if (!child) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>(resolveExit => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('exit', done);
      child.off('close', done);
      child.off('error', done);
      resolveExit();
    };
    child.once('exit', done);
    child.once('close', done);
    child.once('error', done);
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }, timeoutMs);
    timer.unref();
    try {
      child.kill('SIGTERM');
    } catch {
      done();
    }
  });
}

async function runCli(args: string[], env: Record<string, string>): Promise<{ stdout: string; stderr: string; ms: number }> {
  const start = performance.now();
  const { stdout, stderr } = await execFileAsync(process.execPath, ['--import', FREEZE_CLOCK_URL, CLI_PATH, ...args], {
    env,
    maxBuffer: 10 * 1024 * 1024,
  });
  return { stdout, stderr, ms: performance.now() - start };
}

async function listMarkdownFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listMarkdownFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(full);
    }
  }
  return files.sort();
}

function parseSimpleFrontmatterField(raw: string, field: string): string {
  const match = raw.match(new RegExp(`^${field}:\\s*(.+)$`, 'm'));
  if (!match) return '';
  return match[1]!.trim().replace(/^["']|["']$/g, '');
}

async function loadCorpusDocs(): Promise<CorpusDoc[]> {
  const files = await listMarkdownFiles(CORPUS_DIR);
  const docs: CorpusDoc[] = [];
  for (const file of files) {
    const raw = await readFile(file, 'utf8');
    docs.push({
      id: parseSimpleFrontmatterField(raw, 'id'),
      status: parseSimpleFrontmatterField(raw, 'status'),
      tier: parseSimpleFrontmatterField(raw, 'tier'),
      relPath: relative(CORPUS_DIR, file),
      raw,
      lower: raw.toLowerCase(),
    });
  }
  return docs;
}

const NAIVE_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was', 'were',
  'what', 'how', 'why', 'did', 'does', 'about', 'when', 'where', 'which', 'who', 'our',
  'use', 'using', 'can', 'not', 'but', 'off', 'out', 'all', 'any', 'has', 'have',
  'que', 'para', 'sobre', 'por', 'con', 'los', 'las', 'del', 'una', 'uno', 'el', 'en', 'de',
]);

/**
 * Naive baseline: grep/ripgrep-style case-insensitive substring scan across the 50 raw
 * Markdown files on disk. Ranks files by distinct matched query terms, then total raw
 * substring occurrences, with no BM25 IDF weighting, no stemming, no concept bridge,
 * no answer-coverage floor, and no lifecycle filtering of superseded/reverted decisions.
 */
function naiveSubstringSearch(query: string, docs: readonly CorpusDoc[], limit = 5): HitDetail[] {
  const terms = [...new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter(term => term.length >= 2 && !NAIVE_STOPWORDS.has(term)),
  )];
  if (!terms.length) return [];
  const scored: Array<{ id: string; matchedTerms: string[]; occurrences: number }> = [];
  for (const doc of docs) {
    const matchedTerms: string[] = [];
    let occurrences = 0;
    for (const term of terms) {
      let pos = 0;
      let count = 0;
      while (true) {
        const idx = doc.lower.indexOf(term, pos);
        if (idx === -1) break;
        count++;
        pos = idx + term.length;
      }
      if (count > 0) {
        matchedTerms.push(term);
        occurrences += count;
      }
    }
    if (matchedTerms.length > 0) {
      scored.push({ id: doc.id, matchedTerms, occurrences });
    }
  }
  scored.sort(
    (a, b) => (b.matchedTerms.length - a.matchedTerms.length) || (b.occurrences - a.occurrences) || a.id.localeCompare(b.id),
  );
  return scored.slice(0, limit).map(item => ({
    id: item.id,
    score: item.matchedTerms.length,
    matchedTerms: item.matchedTerms,
    why: `Matched ${item.matchedTerms.join(', ')} (${item.occurrences} occurrences)`,
  }));
}

function parseRecallToolOutput(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed === 'No matching notes.') return [];
  const ids: string[] = [];
  for (const line of trimmed.split('\n')) {
    const clean = line.trim();
    if (!clean || clean.startsWith('…')) continue;
    const sepIdx = clean.indexOf(' · ');
    if (sepIdx > 0) {
      ids.push(clean.slice(0, sepIdx).trim());
    }
  }
  return ids;
}

function parseMatchedTermsFromWhy(why: string): string[] {
  const match = why.match(/^Matched\s+([^;]+);/);
  if (!match) return [];
  return match[1]!.split(',').map(term => term.trim()).filter(Boolean);
}

function summarizeNegatives(items: readonly QueryEval[]): NegativeSubsetMetrics {
  const queries = items.length;
  const rejectedCount = items.filter(item => item.negativeRejected).length;
  const falsePositiveHits = items.reduce((sum, item) => sum + item.returnedIds.length, 0);
  return {
    queries,
    rejectedCount,
    rejectionRate: queries ? round(rejectedCount / queries, 4) : 0,
    falsePositiveHits,
  };
}

function evaluateQueries(
  queries: readonly BenchmarkQuery[],
  runs: readonly QueryRun[],
  supersededIds: ReadonlySet<string>,
): { overall: AggregateMetrics; byCategory: Record<string, CategoryMetrics>; perQuery: QueryEval[] } {
  const perQuery: QueryEval[] = [];
  let sumP5 = 0;
  let sumMaxP5 = 0;
  let sumR5 = 0;
  let sumRR = 0;
  let posCount = 0;
  let supersededLeakQueries = 0;

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i]!;
    const run = runs[i]!;
    const top5 = run.ids.slice(0, 5);
    const hits = run.hits.slice(0, 5);
    const leaked = top5.filter(id => supersededIds.has(id));
    if (leaked.length > 0) supersededLeakQueries++;

    if (q.relevantIds.length > 0) {
      posCount++;
      const relSet = new Set(q.relevantIds);
      const hitsInTop5 = top5.filter(id => relSet.has(id)).length;
      const p5 = hitsInTop5 / 5;
      const maxP5 = Math.min(relSet.size, 5) / 5;
      const r5 = hitsInTop5 / relSet.size;
      const firstIdx = top5.findIndex(id => relSet.has(id));
      const rr = firstIdx === -1 ? 0 : 1 / (firstIdx + 1);
      sumP5 += p5;
      sumMaxP5 += maxP5;
      sumR5 += r5;
      sumRR += rr;
      perQuery.push({
        id: q.id,
        category: q.category,
        query: q.query,
        relevantIds: q.relevantIds,
        returnedIds: top5,
        hits,
        precisionAt5: round(p5, 4),
        recallAt5: round(r5, 4),
        reciprocalRank: round(rr, 4),
        negativeRejected: null,
        supersededLeaked: leaked,
        latencyMs: round(run.latencyMs, 2),
      });
    } else {
      const rejected = top5.length === 0;
      perQuery.push({
        id: q.id,
        category: q.category,
        query: q.query,
        relevantIds: [],
        returnedIds: top5,
        hits,
        precisionAt5: null,
        recallAt5: null,
        reciprocalRank: null,
        negativeRejected: rejected,
        supersededLeaked: leaked,
        latencyMs: round(run.latencyMs, 2),
      });
    }
  }

  const origNegItems = perQuery.filter(item => item.category === 'negative_out_of_scope');
  const heldOutNegItems = perQuery.filter(item => item.category === 'negative_held_out');
  const allNegItems = perQuery.filter(item => item.relevantIds.length === 0);

  const latSummary = summarizeLatency(runs.map(r => r.latencyMs));
  const overall: AggregateMetrics = {
    positiveQueries: posCount,
    negativeQueries: allNegItems.length,
    precisionAt5: posCount ? round(sumP5 / posCount, 4) : 0,
    maxPossiblePrecisionAt5: posCount ? round(sumMaxP5 / posCount, 4) : 0,
    recallAt5: posCount ? round(sumR5 / posCount, 4) : 0,
    mrr: posCount ? round(sumRR / posCount, 4) : 0,
    inSampleOriginalNegative: summarizeNegatives(origNegItems),
    outOfSampleHeldOutNegative: summarizeNegatives(heldOutNegItems),
    allNegative: summarizeNegatives(allNegItems),
    supersededLeakQueries,
    latencyMs: { p50: latSummary.p50, p95: latSummary.p95, mean: latSummary.mean },
  };

  const categories: QueryCategory[] = [
    'exact_keyword',
    'conceptual_synonym',
    'decision_history',
    'negative_out_of_scope',
    'negative_held_out',
  ];
  const byCategory: Record<string, CategoryMetrics> = {};
  for (const cat of categories) {
    const items = perQuery.filter(item => item.category === cat);
    const leaks = items.filter(item => item.supersededLeaked.length > 0).length;
    if (cat === 'negative_out_of_scope' || cat === 'negative_held_out') {
      const neg = summarizeNegatives(items);
      byCategory[cat] = {
        count: items.length,
        precisionAt5: null,
        recallAt5: null,
        mrr: null,
        negativeRejectionRate: neg.rejectionRate,
        negativeFalsePositiveHits: neg.falsePositiveHits,
        supersededLeakQueries: leaks,
      };
    } else {
      byCategory[cat] = {
        count: items.length,
        precisionAt5: items.length ? round(items.reduce((s, x) => s + (x.precisionAt5 ?? 0), 0) / items.length, 4) : 0,
        recallAt5: items.length ? round(items.reduce((s, x) => s + (x.recallAt5 ?? 0), 0) / items.length, 4) : 0,
        mrr: items.length ? round(items.reduce((s, x) => s + (x.reciprocalRank ?? 0), 0) / items.length, 4) : 0,
        negativeRejectionRate: null,
        negativeFalsePositiveHits: null,
        supersededLeakQueries: leaks,
      };
    }
  }

  return { overall, byCategory, perQuery };
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Could not acquire free loopback port')));
        return;
      }
      const port = addr.port;
      server.close(err => (err ? reject(err) : resolvePort(port)));
    });
  });
}

/** Returns short HEAD SHA, appending "-dirty" when `git status --porcelain` is non-empty. */
export async function getGitSha(env: Record<string, string>, repoDir = REPO_ROOT): Promise<string> {
  const gitEnv = { ...env, GIT_CEILING_DIRECTORIES: dirname(repoDir) };
  try {
    const [{ stdout: shaOut }, { stdout: statusOut }] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repoDir, env: gitEnv }),
      execFileAsync('git', ['status', '--porcelain'], { cwd: repoDir, env: gitEnv }),
    ]);
    const sha = shaOut.trim();
    if (!sha) return 'unknown';
    return statusOut.trim().length > 0 ? `${sha}-dirty` : sha;
  } catch {
    return 'unknown';
  }
}

async function getOsLabel(env: Record<string, string>): Promise<string> {
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('sw_vers', ['-productVersion'], { env });
      return `macOS ${stdout.trim()} (${process.arch})`;
    } catch {
      return `macOS (${process.arch})`;
    }
  }
  return `${os.type()} ${os.release()} (${process.arch})`;
}

async function getCpuModel(): Promise<string> {
  const cpus = os.cpus();
  return cpus[0]?.model?.trim() || 'unknown';
}

function extractText(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.filter(item => item.type === 'text').map(item => item.text ?? '').join('');
}

async function callToolChecked(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  label: string,
): Promise<{ text: string; ms: number }> {
  const start = performance.now();
  const res = await client.callTool({ name, arguments: args });
  const ms = performance.now() - start;
  const text = extractText(res);
  if (res.isError) {
    throw new Error(`MCP tool ${name} failed (${label}): ${text || 'unknown error'}`);
  }
  return { text, ms };
}

async function waitForHttpServerReady(
  child: ReturnType<typeof spawn>,
  timeoutMs = 15_000,
): Promise<string> {
  return new Promise((resolveUrl, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for edu mcp --http to start. stderr:\n${stderrBuf}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/Edu MCP over HTTP:\s+(http:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        child.stderr?.off('data', onData);
        resolveUrl(match[1]!);
      }
    };
    child.stderr?.on('data', onData);
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`edu mcp --http exited early (code ${String(code)}). stderr:\n${stderrBuf}`));
    });
  });
}

function parseRunsArg(argv: readonly string[]): number {
  const idx = argv.indexOf('--runs');
  if (idx === -1) return DEFAULT_RUNS;
  const raw = argv[idx + 1];
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 25) {
    throw new Error(`Invalid --runs value "${raw ?? ''}" (expected integer 1..25)`);
  }
  return parsed;
}

interface SingleRunOutput {
  statusJson: {
    locations: Array<{ scope: string; root: string }>;
    total: number;
    byTier: Record<string, number>;
    byKind: Record<string, number>;
  };
  ttfu: TtfuSample;
  defaultBriefText: string;
  focusedBriefText: string;
  eduMcpRuns: QueryRun[];
  eduMcpLatency: LatencyStats;
  eduCliLatency: LatencyStats;
  naiveRuns: QueryRun[];
  naiveLatency: LatencyStats;
  transport: {
    eduRecall: { stdio: LatencyStats; http: LatencyStats; overheadMs: { p50: number; p95: number; mean: number } };
    eduBrief: { stdio: LatencyStats; http: LatencyStats; overheadMs: { p50: number; p95: number; mean: number } };
  };
  gitSha: string;
  osLabel: string;
}

async function runSingleTrial(
  trialIndex: number,
  corpusDocs: readonly CorpusDoc[],
  queries: readonly BenchmarkQuery[],
): Promise<SingleRunOutput> {
  // Resolve symlinks (e.g. macOS /var -> /private/var) so EDU_CEILING_DIRECTORIES matches canonical paths.
  const tempRoot = realpathSync.native(await mkdtemp(join(os.tmpdir(), `edu-v8-bench-r${trialIndex + 1}-`)));
  const homeDir = join(tempRoot, 'home');
  const eduHomeDir = join(tempRoot, 'edu-home');
  const projectDir = join(tempRoot, 'project');
  await mkdir(homeDir, { recursive: true });
  await mkdir(eduHomeDir, { recursive: true });
  await mkdir(projectDir, { recursive: true });
  const env = await buildIsolatedEnv(tempRoot, homeDir, eduHomeDir);

  let stdioClient: Client | undefined;
  let httpClient: Client | undefined;
  let httpProc: ReturnType<typeof spawn> | undefined;

  try {
    // ── 1. Time-to-First-Use (cold init + ingest 50 notes + maintain + first brief + first recall) ──
    const ttfuStart = performance.now();
    const initRes = await runCli(['--lang', 'en', '--cwd', projectDir, 'init', '--name', 'Northwind'], env);

    const copyStart = performance.now();
    const brainRoot = join(projectDir, '.edu', 'brain');
    for (const doc of corpusDocs) {
      const dest = join(brainRoot, doc.relPath);
      await mkdir(dirname(dest), { recursive: true });
      await copyFile(join(CORPUS_DIR, doc.relPath), dest);
    }
    const copyCorpusMs = performance.now() - copyStart;

    const maintainRes = await runCli(['--lang', 'en', '--cwd', projectDir, 'brain', 'maintain'], env);
    const firstBriefRes = await runCli(['--lang', 'en', '--cwd', projectDir, 'brief'], env);
    const firstRecallRes = await runCli(
      ['--lang', 'en', '--cwd', projectDir, 'brain', 'recall', queries[0]!.query, '--limit', '5', '--json'],
      env,
    );
    const totalTimeToFirstUseMs = performance.now() - ttfuStart;

    // Verify all 50 notes loaded cleanly AND every resolved brain location stays inside tempRoot.
    const statusRes = await runCli(['--lang', 'en', '--cwd', projectDir, 'brain', 'status', '--json'], env);
    const statusJson = JSON.parse(statusRes.stdout) as SingleRunOutput['statusJson'];
    for (const loc of statusJson.locations) {
      assertInsideRoot(tempRoot, loc.root, `brain location (${loc.scope})`);
    }
    if (statusJson.total !== 50) {
      throw new Error(`Expected 50 loaded notes in Edu brain status, got ${statusJson.total}`);
    }

    const focusedBriefRes = await runCli(
      ['--lang', 'en', '--cwd', projectDir, 'brief', 'ClickHouse Keeper split-brain'],
      env,
    );

    // ── 2. Recall Quality & Latency: Edu v8 (MCP stdio --readonly) vs Naive Baseline + Cold CLI ──
    const usageLedger = join(projectDir, '.edu', '.edu-local', 'usage.json');
    await rm(usageLedger, { force: true });

    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', FREEZE_CLOCK_URL, CLI_PATH, '--lang', 'en', '--cwd', projectDir, 'mcp', '--readonly'],
      env,
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: `edu-bench-stdio-r${trialIndex + 1}`, version: '1.0.0' });
    await stdioClient.connect(stdioTransport);

    // Warmup persistent MCP stdio server (3 calls)
    for (let i = 0; i < 3; i++) {
      await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `r${trialIndex + 1}-stdio-warmup-${i}`,
      );
    }

    const eduMcpRaw: Array<{ ids: string[]; latencyMs: number }> = [];
    for (const q of queries) {
      const { text, ms } = await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: q.query, limit: 5, maxTokens: 4000 },
        `r${trialIndex + 1}-stdio-eval-${q.id}`,
      );
      const ids = parseRecallToolOutput(text);
      eduMcpRaw.push({ ids, latencyMs: ms });
    }

    // Measure cold CLI subprocess latency across all queries, assert exact parity with MCP recall,
    // and capture per-hit BM25 scores and matched terms.
    const eduCliLatencies: number[] = [];
    const eduMcpRuns: QueryRun[] = [];
    for (let i = 0; i < queries.length; i++) {
      await rm(usageLedger, { force: true });
      const q = queries[i]!;
      const res = await runCli(
        ['--lang', 'en', '--cwd', projectDir, 'brain', 'recall', q.query, '--limit', '5', '--json'],
        env,
      );
      eduCliLatencies.push(res.ms);
      const parsed = JSON.parse(res.stdout) as Array<{ id: string; score: number; why: string }>;
      const cliIds = parsed.map(h => h.id);
      const mcpIds = eduMcpRaw[i]!.ids;
      if (JSON.stringify(cliIds) !== JSON.stringify(mcpIds)) {
        throw new Error(`CLI vs MCP recall mismatch on ${q.id}: CLI=${JSON.stringify(cliIds)} MCP=${JSON.stringify(mcpIds)}`);
      }
      const hits: HitDetail[] = parsed.map(h => ({
        id: h.id,
        score: round(h.score, 4),
        matchedTerms: parseMatchedTermsFromWhy(h.why),
        why: h.why.split(' Passage:')[0]!.trim(),
      }));
      eduMcpRuns.push({ ids: mcpIds, hits, latencyMs: eduMcpRaw[i]!.latencyMs });
    }
    await rm(usageLedger, { force: true });

    // Measure Naive Substring Baseline (re-reading the 50 raw files from disk on each query)
    const naiveRuns: QueryRun[] = [];
    for (let i = 0; i < 3; i++) {
      const docs = await loadCorpusDocs();
      naiveSubstringSearch(queries[i]!.query, docs, 5);
    }
    for (const q of queries) {
      const t0 = performance.now();
      const docs = await loadCorpusDocs();
      const hits = naiveSubstringSearch(q.query, docs, 5);
      const elapsed = performance.now() - t0;
      naiveRuns.push({ ids: hits.map(h => h.id), hits, latencyMs: elapsed });
    }

    // ── 3. MCP Transport Overhead: Stdio vs Streamable HTTP (`edu mcp --http`) ──
    const httpPort = await getFreePort();
    httpProc = spawn(
      process.execPath,
      ['--import', FREEZE_CLOCK_URL, CLI_PATH, '--lang', 'en', '--cwd', projectDir, 'mcp', '--http', '--host', '127.0.0.1', '--port', String(httpPort), '--readonly'],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const httpUrl = await waitForHttpServerReady(httpProc);

    httpClient = new Client({ name: `edu-bench-http-r${trialIndex + 1}`, version: '1.0.0' });
    const httpTransport = new StreamableHTTPClientTransport(new URL(httpUrl));
    await httpClient.connect(httpTransport);

    // Warmup both transports equally (5 calls each)
    for (let i = 0; i < 5; i++) {
      await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `r${trialIndex + 1}-transport-stdio-warmup-${i}`,
      );
      await callToolChecked(
        httpClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `r${trialIndex + 1}-transport-http-warmup-${i}`,
      );
    }

    // 40 measured edu_recall round-trips (2 passes over q01-q20) on each transport
    const transportQueries = queries.slice(0, 20);
    const stdioRecallMs: number[] = [];
    const httpRecallMs: number[] = [];
    for (let pass = 0; pass < 2; pass++) {
      for (const q of transportQueries) {
        const stdioRes = await callToolChecked(
          stdioClient,
          'edu_recall',
          { query: q.query, limit: 5, maxTokens: 4000 },
          `r${trialIndex + 1}-stdio-recall-p${pass}-${q.id}`,
        );
        stdioRecallMs.push(stdioRes.ms);

        const httpRes = await callToolChecked(
          httpClient,
          'edu_recall',
          { query: q.query, limit: 5, maxTokens: 4000 },
          `r${trialIndex + 1}-http-recall-p${pass}-${q.id}`,
        );
        httpRecallMs.push(httpRes.ms);
      }
    }

    // 20 measured edu_brief round-trips on each transport
    const stdioBriefMs: number[] = [];
    const httpBriefMs: number[] = [];
    for (let i = 0; i < 20; i++) {
      const stdioRes = await callToolChecked(stdioClient, 'edu_brief', {}, `r${trialIndex + 1}-stdio-brief-${i}`);
      stdioBriefMs.push(stdioRes.ms);

      const httpRes = await callToolChecked(httpClient, 'edu_brief', {}, `r${trialIndex + 1}-http-brief-${i}`);
      httpBriefMs.push(httpRes.ms);
    }

    const stdioRecallStats = summarizeLatency(stdioRecallMs);
    const httpRecallStats = summarizeLatency(httpRecallMs);
    const stdioBriefStats = summarizeLatency(stdioBriefMs);
    const httpBriefStats = summarizeLatency(httpBriefMs);

    return {
      statusJson,
      ttfu: {
        coldInitMs: round(initRes.ms, 2),
        copyCorpus50NotesMs: round(copyCorpusMs, 2),
        maintainIndexMs: round(maintainRes.ms, 2),
        firstBriefMs: round(firstBriefRes.ms, 2),
        firstRecallMs: round(firstRecallRes.ms, 2),
        totalTimeToFirstUseMs: round(totalTimeToFirstUseMs, 2),
      },
      defaultBriefText: firstBriefRes.stdout,
      focusedBriefText: focusedBriefRes.stdout,
      eduMcpRuns,
      eduMcpLatency: summarizeLatency(eduMcpRuns.map(r => r.latencyMs)),
      eduCliLatency: summarizeLatency(eduCliLatencies),
      naiveRuns,
      naiveLatency: summarizeLatency(naiveRuns.map(r => r.latencyMs)),
      transport: {
        eduRecall: {
          stdio: stdioRecallStats,
          http: httpRecallStats,
          overheadMs: {
            p50: round(httpRecallStats.p50 - stdioRecallStats.p50, 2),
            p95: round(httpRecallStats.p95 - stdioRecallStats.p95, 2),
            mean: round(httpRecallStats.mean - stdioRecallStats.mean, 2),
          },
        },
        eduBrief: {
          stdio: stdioBriefStats,
          http: httpBriefStats,
          overheadMs: {
            p50: round(httpBriefStats.p50 - stdioBriefStats.p50, 2),
            p95: round(httpBriefStats.p95 - stdioBriefStats.p95, 2),
            mean: round(httpBriefStats.mean - stdioBriefStats.mean, 2),
          },
        },
      },
      gitSha: await getGitSha(env),
      osLabel: await getOsLabel(env),
    };
  } finally {
    await httpClient?.close().catch(() => {});
    await stdioClient?.close().catch(() => {});
    await stopChildProcess(httpProc);
    await rm(tempRoot, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main(): Promise<void> {
  try {
    await readFile(CLI_PATH, 'utf8');
  } catch {
    throw new Error(`Built CLI not found at ${CLI_PATH}. Run "npm run build" first.`);
  }

  const runCount = parseRunsArg(process.argv.slice(2));
  const queriesFile = JSON.parse(await readFile(QUERIES_PATH, 'utf8')) as QueriesFile;
  const queries = queriesFile.queries;
  const corpusDocs = await loadCorpusDocs();
  if (corpusDocs.length !== 50) {
    throw new Error(`Expected 50 corpus notes in ${CORPUS_DIR}, found ${corpusDocs.length}`);
  }
  const supersededIds = new Set(
    corpusDocs.filter(doc => doc.status === 'superseded' || doc.status === 'reverted').map(doc => doc.id),
  );

  const trials: SingleRunOutput[] = [];
  for (let i = 0; i < runCount; i++) {
    trials.push(await runSingleTrial(i, corpusDocs, queries));
  }

  const first = trials[0]!;
  // Assert deterministic outputs stay identical across every independent run.
  const baselineEduIds = first.eduMcpRuns.map(r => r.ids);
  const baselineNaiveIds = first.naiveRuns.map(r => r.ids);
  for (let i = 1; i < trials.length; i++) {
    const t = trials[i]!;
    if (JSON.stringify(t.eduMcpRuns.map(r => r.ids)) !== JSON.stringify(baselineEduIds)) {
      throw new Error(`Non-deterministic Edu recall IDs detected on run ${i + 1}`);
    }
    if (JSON.stringify(t.naiveRuns.map(r => r.ids)) !== JSON.stringify(baselineNaiveIds)) {
      throw new Error(`Non-deterministic naive recall IDs detected on run ${i + 1}`);
    }
    if (t.defaultBriefText !== first.defaultBriefText || t.focusedBriefText !== first.focusedBriefText) {
      throw new Error(`Non-deterministic brief output detected on run ${i + 1}`);
    }
  }

  // Build per-query evaluation using median per-query latency across runs, preserving exact deterministic hits.
  const eduMedianRuns: QueryRun[] = queries.map((_, qIdx) => ({
    ids: first.eduMcpRuns[qIdx]!.ids,
    hits: first.eduMcpRuns[qIdx]!.hits,
    latencyMs: round(median(trials.map(t => t.eduMcpRuns[qIdx]!.latencyMs)), 2),
  }));
  const naiveMedianRuns: QueryRun[] = queries.map((_, qIdx) => ({
    ids: first.naiveRuns[qIdx]!.ids,
    hits: first.naiveRuns[qIdx]!.hits,
    latencyMs: round(median(trials.map(t => t.naiveRuns[qIdx]!.latencyMs)), 2),
  }));

  const eduEval = evaluateQueries(queries, eduMedianRuns, supersededIds);
  const naiveEval = evaluateQueries(queries, naiveMedianRuns, supersededIds);

  const eduMcpMultiRun = summarizeMultiRun(trials.map(t => t.eduMcpLatency));
  const eduCliMultiRun = summarizeMultiRun(trials.map(t => t.eduCliLatency));
  const naiveMultiRun = summarizeMultiRun(trials.map(t => t.naiveLatency));

  const ttfuSummary = {
    runs: runCount,
    coldInitMs: summarizeDistribution(trials.map(t => t.ttfu.coldInitMs), 1),
    copyCorpus50NotesMs: summarizeDistribution(trials.map(t => t.ttfu.copyCorpus50NotesMs), 1),
    maintainIndexMs: summarizeDistribution(trials.map(t => t.ttfu.maintainIndexMs), 1),
    firstBriefMs: summarizeDistribution(trials.map(t => t.ttfu.firstBriefMs), 1),
    firstRecallMs: summarizeDistribution(trials.map(t => t.ttfu.firstRecallMs), 1),
    totalTimeToFirstUseMs: summarizeDistribution(trials.map(t => t.ttfu.totalTimeToFirstUseMs), 1),
    perRun: trials.map(t => t.ttfu),
  };

  const transportRecallStdioMulti = summarizeMultiRun(trials.map(t => t.transport.eduRecall.stdio));
  const transportRecallHttpMulti = summarizeMultiRun(trials.map(t => t.transport.eduRecall.http));
  const transportRecallOverheadMulti = summarizeMultiRun(trials.map(t => t.transport.eduRecall.overheadMs));
  const transportBriefStdioMulti = summarizeMultiRun(trials.map(t => t.transport.eduBrief.stdio));
  const transportBriefHttpMulti = summarizeMultiRun(trials.map(t => t.transport.eduBrief.http));
  const transportBriefOverheadMulti = summarizeMultiRun(trials.map(t => t.transport.eduBrief.overheadMs));

  const corpusRawCombined = corpusDocs.map(doc => doc.raw).join('\n\n');
  const corpusChars = corpusRawCombined.length;
  const corpusWords = countWords(corpusRawCombined);
  const corpusTokensApprox = approxTokens(corpusRawCombined);

  const defaultBriefChars = first.defaultBriefText.length;
  const defaultBriefWords = countWords(first.defaultBriefText);
  const defaultBriefTokensApprox = approxTokens(first.defaultBriefText);

  const focusedBriefChars = first.focusedBriefText.length;
  const focusedBriefWords = countWords(first.focusedBriefText);
  const focusedBriefTokensApprox = approxTokens(first.focusedBriefText);

  const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
  const results = {
    schema: 'edu-v8-benchmark-results/3',
    generatedAt: new Date().toISOString(),
    pinnedEvaluationDate: PINNED_EVAL_DATE,
    runs: runCount,
    command: `npm run build && node --experimental-strip-types bench/run.ts${runCount === DEFAULT_RUNS ? '' : ` --runs ${runCount}`}`,
    environment: {
      eduPackageVersion: pkg.version,
      gitSha: first.gitSha,
      os: first.osLabel,
      cpu: await getCpuModel(),
      ramGb: round(os.totalmem() / (1024 ** 3), 1),
      node: process.version,
    },
    corpus: {
      name: queriesFile.corpus,
      notesCount: first.statusJson.total,
      byTier: first.statusJson.byTier,
      byKind: first.statusJson.byKind,
      supersededOrRevertedCount: supersededIds.size,
      totalBytes: Buffer.byteLength(corpusRawCombined, 'utf8'),
      totalChars: corpusChars,
      totalWords: corpusWords,
      approxTokensCharsDiv4: corpusTokensApprox,
      queriesCount: queries.length,
      positiveQueriesCount: eduEval.overall.positiveQueries,
      inSampleOriginalNegativeQueriesCount: eduEval.overall.inSampleOriginalNegative.queries,
      outOfSampleHeldOutNegativeQueriesCount: eduEval.overall.outOfSampleHeldOutNegative.queries,
    },
    timeToFirstUse: ttfuSummary,
    installSteps: {
      eduV8DesktopMcpb: { steps: 1, description: 'Double-click edu.mcpb desktop extension bundle (zero manual JSON editing)' },
      eduV8CliQuickstart: { steps: 1, description: 'Single verified installer command (curl ... | bash) running edu setup across detected CLIs' },
      eduV8ProjectMcpConnection: { steps: 2, description: 'edu init + edu install --scope project --cli claude --yes' },
    },
    briefCompression: {
      tokenFormulaNote: 'Benchmark approximation: Math.ceil(chars / 4). Edu internal budget estimator (src/context/tokens.ts) weights character classes and punctuation.',
      fullCorpus: { chars: corpusChars, words: corpusWords, approxTokens: corpusTokensApprox },
      defaultBrief: {
        chars: defaultBriefChars,
        words: defaultBriefWords,
        approxTokens: defaultBriefTokensApprox,
        compressionRatio: round(corpusTokensApprox / Math.max(defaultBriefTokensApprox, 1), 2),
        tokenReductionPct: round((1 - defaultBriefTokensApprox / Math.max(corpusTokensApprox, 1)) * 100, 1),
      },
      goalFocusedBrief: {
        query: 'ClickHouse Keeper split-brain',
        chars: focusedBriefChars,
        words: focusedBriefWords,
        approxTokens: focusedBriefTokensApprox,
        compressionRatio: round(corpusTokensApprox / Math.max(focusedBriefTokensApprox, 1), 2),
        tokenReductionPct: round((1 - focusedBriefTokensApprox / Math.max(corpusTokensApprox, 1)) * 100, 1),
      },
    },
    recall: {
      eduV8McpStdio: {
        ...eduEval,
        multiRunLatencyMs: eduMcpMultiRun,
        perRunRawSamplesMs: trials.map(t => t.eduMcpLatency.rawSamplesMs),
      },
      eduV8ColdCliLatencyMs: {
        ...eduCliMultiRun,
        perRunRawSamplesMs: trials.map(t => t.eduCliLatency.rawSamplesMs),
      },
      naiveSubstringBaseline: {
        ...naiveEval,
        multiRunLatencyMs: naiveMultiRun,
        perRunRawSamplesMs: trials.map(t => t.naiveLatency.rawSamplesMs),
      },
    },
    mcpTransportOverhead: {
      eduRecall: {
        querySubset: 'q01-q20 (2 passes = 40 calls per run)',
        stdio: transportRecallStdioMulti,
        http: transportRecallHttpMulti,
        overheadMs: transportRecallOverheadMulti,
        perRun: trials.map(t => t.transport.eduRecall),
      },
      eduBrief: {
        samplesPerRun: 20,
        stdio: transportBriefStdioMulti,
        http: transportBriefHttpMulti,
        overheadMs: transportBriefOverheadMulti,
        perRun: trials.map(t => t.transport.eduBrief),
      },
    },
  };

  await writeFile(RESULTS_PATH, `${JSON.stringify(results, null, 2)}\n`, 'utf8');

  // Print clean Markdown summary table (median-of-runs + min..max range across independent runs)
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  console.log('');
  console.log(`# Edu v8 Reproducible Benchmark Summary (${results.environment.gitSha}, ${runCount} independent runs)`);
  console.log(`Machine: ${results.environment.cpu} · ${results.environment.ramGb} GB RAM · ${results.environment.os} · Node ${results.environment.node}`);
  console.log(`Pinned evaluation clock: ${results.pinnedEvaluationDate}`);
  console.log('');
  console.log(`## 1. Time-to-First-Use (50-note corpus, cold throwaway brain, median [min..max] over ${runCount} runs)`);
  console.log('| Step | Median (min..max) ms |');
  console.log('|---|---:|');
  console.log(`| Cold \`edu init\` | ${formatRangeMs(ttfuSummary.coldInitMs, 1)} |`);
  console.log(`| Copy 50 Markdown notes | ${formatRangeMs(ttfuSummary.copyCorpus50NotesMs, 1)} |`);
  console.log(`| Index & catalog (\`edu brain maintain\`) | ${formatRangeMs(ttfuSummary.maintainIndexMs, 1)} |`);
  console.log(`| First \`edu brief\` | ${formatRangeMs(ttfuSummary.firstBriefMs, 1)} |`);
  console.log(`| First \`edu brain recall\` | ${formatRangeMs(ttfuSummary.firstRecallMs, 1)} |`);
  console.log(`| **Total Time-to-First-Use** | **${formatRangeMs(ttfuSummary.totalTimeToFirstUseMs, 1)}** |`);
  console.log('');
  console.log(`## 2. Recall Quality & Latency (${queries.length} labeled queries: ${eduEval.overall.positiveQueries} positive, ${eduEval.overall.inSampleOriginalNegative.queries} in-sample dev negative, ${eduEval.overall.outOfSampleHeldOutNegative.queries} out-of-sample held-out negative)`);
  console.log(`*Max theoretical Precision@5: ${pct(eduEval.overall.maxPossiblePrecisionAt5)}. Latency shows median (min..max) across ${runCount} independent runs.*`);
  console.log('');
  console.log('| System | P@5 | R@5 | MRR | Out-of-Sample Neg (10) | In-Sample Dev Neg (4) | All Neg (14) | Leaks | p50 median (range) ms | p95 median (range) ms |');
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  console.log(`| **Edu v8 (\`edu_recall\` via MCP stdio)** | ${pct(eduEval.overall.precisionAt5)} | ${pct(eduEval.overall.recallAt5)} | ${eduEval.overall.mrr.toFixed(3)} | ${pct(eduEval.overall.outOfSampleHeldOutNegative.rejectionRate)} (${eduEval.overall.outOfSampleHeldOutNegative.falsePositiveHits} FP) | ${pct(eduEval.overall.inSampleOriginalNegative.rejectionRate)} (${eduEval.overall.inSampleOriginalNegative.falsePositiveHits} FP) | ${pct(eduEval.overall.allNegative.rejectionRate)} (${eduEval.overall.allNegative.falsePositiveHits} FP) | ${eduEval.overall.supersededLeakQueries} | ${formatRangeMs(eduMcpMultiRun.p50)} | ${formatRangeMs(eduMcpMultiRun.p95)} |`);
  console.log(`| Naive substring baseline (grep-style) | ${pct(naiveEval.overall.precisionAt5)} | ${pct(naiveEval.overall.recallAt5)} | ${naiveEval.overall.mrr.toFixed(3)} | ${pct(naiveEval.overall.outOfSampleHeldOutNegative.rejectionRate)} (${naiveEval.overall.outOfSampleHeldOutNegative.falsePositiveHits} FP) | ${pct(naiveEval.overall.inSampleOriginalNegative.rejectionRate)} (${naiveEval.overall.inSampleOriginalNegative.falsePositiveHits} FP) | ${pct(naiveEval.overall.allNegative.rejectionRate)} (${naiveEval.overall.allNegative.falsePositiveHits} FP) | ${naiveEval.overall.supersededLeakQueries} | ${formatRangeMs(naiveMultiRun.p50)} | ${formatRangeMs(naiveMultiRun.p95)} |`);
  console.log(`| *Edu v8 cold CLI subprocess (reference)* | *same* | *same* | *same* | *same* | *same* | *same* | *same* | ${formatRangeMs(eduCliMultiRun.p50)} | ${formatRangeMs(eduCliMultiRun.p95)} |`);
  console.log('');
  console.log('## 3. Brief Token Cost & Compression Ratio (benchmark approx: ceil(chars/4))');
  console.log('| Context Payload | Chars | Words | Approx. Tokens | Compression Ratio | Token Savings |');
  console.log('|---|---:|---:|---:|---:|---:|');
  console.log(`| Full 50-note corpus dump | ${corpusChars} | ${corpusWords} | ${corpusTokensApprox} | 1.00x | 0.0% |`);
  console.log(`| \`edu brief\` (default budget) | ${defaultBriefChars} | ${defaultBriefWords} | ${defaultBriefTokensApprox} | **${results.briefCompression.defaultBrief.compressionRatio}x** | **${results.briefCompression.defaultBrief.tokenReductionPct}%** |`);
  console.log(`| \`edu brief "<goal>"\` (goal-focused) | ${focusedBriefChars} | ${focusedBriefWords} | ${focusedBriefTokensApprox} | **${results.briefCompression.goalFocusedBrief.compressionRatio}x** | **${results.briefCompression.goalFocusedBrief.tokenReductionPct}%** |`);
  console.log('');
  console.log(`## 4. MCP Transport Latency: Stdio vs Streamable HTTP (median [min..max] across ${runCount} runs)`);
  console.log('| Tool | Stdio p50 (range) ms | HTTP p50 (range) ms | HTTP Overhead p50 (range) ms | HTTP Overhead p95 (range, noisy tail) ms |');
  console.log('|---|---:|---:|---:|---:|');
  console.log(`| \`edu_recall\` (40/run × ${runCount}) | ${formatRangeMs(transportRecallStdioMulti.p50)} | ${formatRangeMs(transportRecallHttpMulti.p50)} | ${formatRangeMs(transportRecallOverheadMulti.p50, 2, true)} | ${formatRangeMs(transportRecallOverheadMulti.p95, 2, true)} |`);
  console.log(`| \`edu_brief\` (20/run × ${runCount}) | ${formatRangeMs(transportBriefStdioMulti.p50)} | ${formatRangeMs(transportBriefHttpMulti.p50)} | ${formatRangeMs(transportBriefOverheadMulti.p50, 2, true)} | ${formatRangeMs(transportBriefOverheadMulti.p95, 2, true)} |`);
  console.log('');
  console.log(`Saved detailed JSON report to ${relative(REPO_ROOT, RESULTS_PATH)}`);
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]!) === resolve(__filename);
if (isDirectRun) {
  await main();
}
