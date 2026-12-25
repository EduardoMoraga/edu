#!/usr/bin/env node
/**
 * Reproducible Edu v8 Benchmark Harness (Wave 3 Slice W3-5).
 *
 * Run via:
 *   npm run build && node --experimental-strip-types bench/run.ts
 *
 * Strictly isolated: creates a throwaway temp directory (fs.mkdtempSync) and
 * uses an allowlisted environment with isolated HOME, USERPROFILE, EDU_HOME,
 * host CLI config dirs, XDG_*, EDU_CEILING_DIRECTORIES, and Git config vars
 * (GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM, GIT_CONFIG_COUNT, GIT_CEILING_DIRECTORIES)
 * so real vaults and user configs are never read or modified.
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

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const CLI_PATH = join(REPO_ROOT, 'dist', 'cli.js');
const FREEZE_CLOCK_URL = pathToFileURL(join(__dirname, 'freeze-clock.mjs')).href;
const PINNED_EVAL_DATE = '2026-12-25T00:00:00.000Z';
const CORPUS_DIR = join(__dirname, 'corpus');
const QUERIES_PATH = join(__dirname, 'queries.json');
const RESULTS_PATH = join(__dirname, 'results.json');

interface BenchmarkQuery {
  id: string;
  category: 'exact_keyword' | 'conceptual_synonym' | 'decision_history' | 'negative_out_of_scope';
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

interface QueryEval {
  id: string;
  category: BenchmarkQuery['category'];
  query: string;
  relevantIds: string[];
  returnedIds: string[];
  precisionAt5: number | null;
  recallAt5: number | null;
  reciprocalRank: number | null;
  negativeRejected: boolean | null;
  supersededLeaked: string[];
  latencyMs: number;
}

interface AggregateMetrics {
  positiveQueries: number;
  negativeQueries: number;
  precisionAt5: number;
  maxPossiblePrecisionAt5: number;
  recallAt5: number;
  mrr: number;
  negativeRejectionRate: number;
  negativeFalsePositiveHits: number;
  supersededLeakQueries: number;
  latencyMs: { p50: number; p95: number; mean: number };
}

interface CategoryMetrics {
  count: number;
  precisionAt5: number | null;
  recallAt5: number | null;
  mrr: number | null;
  negativeRejectionRate: number | null;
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

const round = (n: number, digits = 3): number => Math.round(n * 10 ** digits) / 10 ** digits;

function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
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

function estimateTokens(text: string): number {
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

  // Allowlist-only environment so no real vault, CLI config, token, or Git override leaks into subprocesses.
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
  'que', 'para', 'sobre', 'por', 'con', 'los', 'las', 'del', 'una', 'uno',
]);

/**
 * Naive baseline: grep/ripgrep-style case-insensitive substring scan across the 50 raw
 * Markdown files on disk. Ranks files by distinct matched query terms, then total raw
 * substring occurrences, with no BM25 IDF weighting, no stemming, no concept bridge,
 * and no lifecycle filtering of superseded/reverted decisions.
 */
function naiveSubstringSearch(query: string, docs: readonly CorpusDoc[], limit = 5): string[] {
  const terms = [...new Set(
    query
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter(term => term.length >= 2 && !NAIVE_STOPWORDS.has(term)),
  )];
  if (!terms.length) return [];
  const scored: Array<{ id: string; matchedTerms: number; occurrences: number }> = [];
  for (const doc of docs) {
    let matchedTerms = 0;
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
        matchedTerms++;
        occurrences += count;
      }
    }
    if (matchedTerms > 0) {
      scored.push({ id: doc.id, matchedTerms, occurrences });
    }
  }
  scored.sort((a, b) => (b.matchedTerms - a.matchedTerms) || (b.occurrences - a.occurrences) || a.id.localeCompare(b.id));
  return scored.slice(0, limit).map(item => item.id);
}

function parseRecallToolOutput(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed || trimmed === 'No matching notes.') return [];
  const ids: string[] = [];
  for (const line of trimmed.split('\n')) {
    const clean = line.trim();
    if (!clean || clean.startsWith('…')) continue;
    const sep = clean.indexOf(' · ');
    if (sep > 0) {
      ids.push(clean.slice(0, sep).trim());
    }
  }
  return ids;
}

function evaluateQueries(
  queries: readonly BenchmarkQuery[],
  runs: ReadonlyArray<{ ids: string[]; latencyMs: number }>,
  supersededIds: ReadonlySet<string>,
): { overall: AggregateMetrics; byCategory: Record<string, CategoryMetrics>; perQuery: QueryEval[] } {
  const perQuery: QueryEval[] = [];
  let sumP5 = 0;
  let sumMaxP5 = 0;
  let sumR5 = 0;
  let sumRR = 0;
  let posCount = 0;
  let negCount = 0;
  let negRejected = 0;
  let negFpHits = 0;
  let supersededLeakQueries = 0;

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i]!;
    const run = runs[i]!;
    const top5 = run.ids.slice(0, 5);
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
        precisionAt5: round(p5, 4),
        recallAt5: round(r5, 4),
        reciprocalRank: round(rr, 4),
        negativeRejected: null,
        supersededLeaked: leaked,
        latencyMs: round(run.latencyMs, 2),
      });
    } else {
      negCount++;
      const rejected = top5.length === 0;
      if (rejected) negRejected++;
      negFpHits += top5.length;
      perQuery.push({
        id: q.id,
        category: q.category,
        query: q.query,
        relevantIds: [],
        returnedIds: top5,
        precisionAt5: null,
        recallAt5: null,
        reciprocalRank: null,
        negativeRejected: rejected,
        supersededLeaked: leaked,
        latencyMs: round(run.latencyMs, 2),
      });
    }
  }

  const latSummary = summarizeLatency(runs.map(r => r.latencyMs));
  const overall: AggregateMetrics = {
    positiveQueries: posCount,
    negativeQueries: negCount,
    precisionAt5: posCount ? round(sumP5 / posCount, 4) : 0,
    maxPossiblePrecisionAt5: posCount ? round(sumMaxP5 / posCount, 4) : 0,
    recallAt5: posCount ? round(sumR5 / posCount, 4) : 0,
    mrr: posCount ? round(sumRR / posCount, 4) : 0,
    negativeRejectionRate: negCount ? round(negRejected / negCount, 4) : 0,
    negativeFalsePositiveHits: negFpHits,
    supersededLeakQueries,
    latencyMs: { p50: latSummary.p50, p95: latSummary.p95, mean: latSummary.mean },
  };

  const categories: BenchmarkQuery['category'][] = [
    'exact_keyword',
    'conceptual_synonym',
    'decision_history',
    'negative_out_of_scope',
  ];
  const byCategory: Record<string, CategoryMetrics> = {};
  for (const cat of categories) {
    const items = perQuery.filter(item => item.category === cat);
    const leaks = items.filter(item => item.supersededLeaked.length > 0).length;
    if (cat === 'negative_out_of_scope') {
      const rejected = items.filter(item => item.negativeRejected).length;
      byCategory[cat] = {
        count: items.length,
        precisionAt5: null,
        recallAt5: null,
        mrr: null,
        negativeRejectionRate: items.length ? round(rejected / items.length, 4) : 0,
        supersededLeakQueries: leaks,
      };
    } else {
      byCategory[cat] = {
        count: items.length,
        precisionAt5: items.length ? round(items.reduce((s, x) => s + (x.precisionAt5 ?? 0), 0) / items.length, 4) : 0,
        recallAt5: items.length ? round(items.reduce((s, x) => s + (x.recallAt5 ?? 0), 0) / items.length, 4) : 0,
        mrr: items.length ? round(items.reduce((s, x) => s + (x.reciprocalRank ?? 0), 0) / items.length, 4) : 0,
        negativeRejectionRate: null,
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

async function getGitSha(env: Record<string, string>): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      env: { ...env, GIT_CEILING_DIRECTORIES: dirname(REPO_ROOT) },
    });
    return stdout.trim();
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

async function main(): Promise<void> {
  try {
    await readFile(CLI_PATH, 'utf8');
  } catch {
    throw new Error(`Built CLI not found at ${CLI_PATH}. Run "npm run build" first.`);
  }

  const queriesFile = JSON.parse(await readFile(QUERIES_PATH, 'utf8')) as QueriesFile;
  const queries = queriesFile.queries;
  const corpusDocs = await loadCorpusDocs();
  if (corpusDocs.length !== 50) {
    throw new Error(`Expected 50 corpus notes in ${CORPUS_DIR}, found ${corpusDocs.length}`);
  }
  const supersededIds = new Set(
    corpusDocs.filter(doc => doc.status === 'superseded' || doc.status === 'reverted').map(doc => doc.id),
  );

  // Resolve symlinks (e.g. macOS /var -> /private/var) so EDU_CEILING_DIRECTORIES matches canonical paths.
  const tempRoot = realpathSync.native(await mkdtemp(join(os.tmpdir(), 'edu-v8-bench-')));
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
    const statusJson = JSON.parse(statusRes.stdout) as {
      locations: Array<{ scope: string; root: string }>;
      total: number;
      byTier: Record<string, number>;
      byKind: Record<string, number>;
    };
    for (const loc of statusJson.locations) {
      assertInsideRoot(tempRoot, loc.root, `brain location (${loc.scope})`);
    }
    if (statusJson.total !== 50) {
      throw new Error(`Expected 50 loaded notes in Edu brain status, got ${statusJson.total}`);
    }

    // ── 2. Brief Token Cost & Compression Ratio ──
    const corpusRawCombined = corpusDocs.map(doc => doc.raw).join('\n\n');
    const corpusChars = corpusRawCombined.length;
    const corpusWords = countWords(corpusRawCombined);
    const corpusTokensEst = estimateTokens(corpusRawCombined);

    const defaultBriefText = firstBriefRes.stdout;
    const defaultBriefChars = defaultBriefText.length;
    const defaultBriefWords = countWords(defaultBriefText);
    const defaultBriefTokensEst = estimateTokens(defaultBriefText);

    const focusedBriefRes = await runCli(
      ['--lang', 'en', '--cwd', projectDir, 'brief', 'ClickHouse Keeper split-brain'],
      env,
    );
    const focusedBriefText = focusedBriefRes.stdout;
    const focusedBriefChars = focusedBriefText.length;
    const focusedBriefWords = countWords(focusedBriefText);
    const focusedBriefTokensEst = estimateTokens(focusedBriefText);

    // ── 3. Recall Quality & Latency: Edu v8 (MCP stdio --readonly) vs Naive Baseline + Cold CLI ──
    // Reset any exposure written during the Time-to-First-Use probe so all recall measurements run on an identical brain.
    const usageLedger = join(projectDir, '.edu', '.edu-local', 'usage.json');
    await rm(usageLedger, { force: true });

    const stdioTransport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', FREEZE_CLOCK_URL, CLI_PATH, '--lang', 'en', '--cwd', projectDir, 'mcp', '--readonly'],
      env,
      stderr: 'pipe',
    });
    stdioClient = new Client({ name: 'edu-bench-stdio', version: '1.0.0' });
    await stdioClient.connect(stdioTransport);

    // Warmup persistent MCP stdio server (3 calls)
    for (let i = 0; i < 3; i++) {
      await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `stdio-warmup-${i}`,
      );
    }

    const eduMcpRuns: Array<{ ids: string[]; latencyMs: number }> = [];
    for (const q of queries) {
      const { text, ms } = await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: q.query, limit: 5, maxTokens: 4000 },
        `stdio-eval-${q.id}`,
      );
      const ids = parseRecallToolOutput(text);
      eduMcpRuns.push({ ids, latencyMs: ms });
    }

    // Measure cold CLI subprocess latency across the 20 queries and verify parity with MCP recall.
    // Reset the machine-local usage ledger before each CLI call so exposure writes do not bias later queries.
    const eduCliLatencies: number[] = [];
    for (let i = 0; i < queries.length; i++) {
      await rm(usageLedger, { force: true });
      const q = queries[i]!;
      const res = await runCli(
        ['--lang', 'en', '--cwd', projectDir, 'brain', 'recall', q.query, '--limit', '5', '--json'],
        env,
      );
      eduCliLatencies.push(res.ms);
      const parsed = JSON.parse(res.stdout) as Array<{ id: string }>;
      const cliIds = parsed.map(h => h.id);
      const mcpIds = eduMcpRuns[i]!.ids;
      if (JSON.stringify(cliIds) !== JSON.stringify(mcpIds)) {
        throw new Error(`CLI vs MCP recall mismatch on ${q.id}: CLI=${JSON.stringify(cliIds)} MCP=${JSON.stringify(mcpIds)}`);
      }
    }
    await rm(usageLedger, { force: true });

    // Measure Naive Substring Baseline (re-reading the 50 raw files from disk on each query, like ripgrep)
    const naiveRuns: Array<{ ids: string[]; latencyMs: number }> = [];
    // Warmup filesystem cache
    for (let i = 0; i < 3; i++) {
      const docs = await loadCorpusDocs();
      naiveSubstringSearch(queries[i]!.query, docs, 5);
    }
    for (const q of queries) {
      const t0 = performance.now();
      const docs = await loadCorpusDocs();
      const ids = naiveSubstringSearch(q.query, docs, 5);
      const elapsed = performance.now() - t0;
      naiveRuns.push({ ids, latencyMs: elapsed });
    }

    const eduEval = evaluateQueries(queries, eduMcpRuns, supersededIds);
    const naiveEval = evaluateQueries(queries, naiveRuns, supersededIds);

    // ── 4. MCP Transport Overhead: Stdio vs Streamable HTTP (`edu mcp --http`) ──
    const httpPort = await getFreePort();
    httpProc = spawn(
      process.execPath,
      ['--import', FREEZE_CLOCK_URL, CLI_PATH, '--lang', 'en', '--cwd', projectDir, 'mcp', '--http', '--host', '127.0.0.1', '--port', String(httpPort), '--readonly'],
      { env, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const httpUrl = await waitForHttpServerReady(httpProc);

    httpClient = new Client({ name: 'edu-bench-http', version: '1.0.0' });
    const httpTransport = new StreamableHTTPClientTransport(new URL(httpUrl));
    await httpClient.connect(httpTransport);

    // Warmup both transports equally (5 calls each)
    for (let i = 0; i < 5; i++) {
      await callToolChecked(
        stdioClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `transport-stdio-warmup-${i}`,
      );
      await callToolChecked(
        httpClient,
        'edu_recall',
        { query: queries[i]!.query, limit: 5, maxTokens: 4000 },
        `transport-http-warmup-${i}`,
      );
    }

    // 40 measured edu_recall round-trips (2 passes over the 20 queries) on each transport
    const stdioRecallMs: number[] = [];
    const httpRecallMs: number[] = [];
    for (let pass = 0; pass < 2; pass++) {
      for (const q of queries) {
        const stdioRes = await callToolChecked(
          stdioClient,
          'edu_recall',
          { query: q.query, limit: 5, maxTokens: 4000 },
          `stdio-recall-p${pass}-${q.id}`,
        );
        stdioRecallMs.push(stdioRes.ms);

        const httpRes = await callToolChecked(
          httpClient,
          'edu_recall',
          { query: q.query, limit: 5, maxTokens: 4000 },
          `http-recall-p${pass}-${q.id}`,
        );
        httpRecallMs.push(httpRes.ms);
      }
    }

    // 20 measured edu_brief round-trips on each transport
    const stdioBriefMs: number[] = [];
    const httpBriefMs: number[] = [];
    for (let i = 0; i < 20; i++) {
      const stdioRes = await callToolChecked(stdioClient, 'edu_brief', {}, `stdio-brief-${i}`);
      stdioBriefMs.push(stdioRes.ms);

      const httpRes = await callToolChecked(httpClient, 'edu_brief', {}, `http-brief-${i}`);
      httpBriefMs.push(httpRes.ms);
    }

    const stdioRecallStats = summarizeLatency(stdioRecallMs);
    const httpRecallStats = summarizeLatency(httpRecallMs);
    const stdioBriefStats = summarizeLatency(stdioBriefMs);
    const httpBriefStats = summarizeLatency(httpBriefMs);

    const pkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
    const results = {
      schema: 'edu-v8-benchmark-results/1',
      generatedAt: new Date().toISOString(),
      pinnedEvaluationDate: PINNED_EVAL_DATE,
      command: 'npm run build && node --experimental-strip-types bench/run.ts',
      environment: {
        eduPackageVersion: pkg.version,
        gitSha: await getGitSha(env),
        os: await getOsLabel(env),
        cpu: await getCpuModel(),
        ramGb: round(os.totalmem() / (1024 ** 3), 1),
        node: process.version,
      },
      corpus: {
        name: queriesFile.corpus,
        notesCount: statusJson.total,
        byTier: statusJson.byTier,
        byKind: statusJson.byKind,
        supersededOrRevertedCount: supersededIds.size,
        totalBytes: Buffer.byteLength(corpusRawCombined, 'utf8'),
        totalChars: corpusChars,
        totalWords: corpusWords,
        estimatedTokens: corpusTokensEst,
        queriesCount: queries.length,
      },
      timeToFirstUse: {
        coldInitMs: round(initRes.ms, 2),
        copyCorpus50NotesMs: round(copyCorpusMs, 2),
        maintainIndexMs: round(maintainRes.ms, 2),
        firstBriefMs: round(firstBriefRes.ms, 2),
        firstRecallMs: round(firstRecallRes.ms, 2),
        totalTimeToFirstUseMs: round(totalTimeToFirstUseMs, 2),
      },
      installSteps: {
        eduV8DesktopMcpb: { steps: 1, description: 'Double-click edu.mcpb desktop extension bundle (zero manual JSON editing)' },
        eduV8CliQuickstart: { steps: 1, description: 'Single verified installer command (curl ... | bash) running edu setup across detected CLIs' },
        eduV8ProjectInit: { steps: 1, description: 'edu init inside any workspace (zero database/container setup)' },
      },
      briefCompression: {
        fullCorpus: { chars: corpusChars, words: corpusWords, estimatedTokens: corpusTokensEst },
        defaultBrief: {
          chars: defaultBriefChars,
          words: defaultBriefWords,
          estimatedTokens: defaultBriefTokensEst,
          compressionRatio: round(corpusTokensEst / Math.max(defaultBriefTokensEst, 1), 2),
          tokenReductionPct: round((1 - defaultBriefTokensEst / Math.max(corpusTokensEst, 1)) * 100, 1),
        },
        goalFocusedBrief: {
          query: 'ClickHouse Keeper split-brain',
          chars: focusedBriefChars,
          words: focusedBriefWords,
          estimatedTokens: focusedBriefTokensEst,
          compressionRatio: round(corpusTokensEst / Math.max(focusedBriefTokensEst, 1), 2),
          tokenReductionPct: round((1 - focusedBriefTokensEst / Math.max(corpusTokensEst, 1)) * 100, 1),
        },
      },
      recall: {
        eduV8McpStdio: eduEval,
        eduV8ColdCliLatencyMs: summarizeLatency(eduCliLatencies),
        naiveSubstringBaseline: naiveEval,
      },
      mcpTransportOverhead: {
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
    };

    await writeFile(RESULTS_PATH, `${JSON.stringify(results, null, 2)}\n`, 'utf8');

    // Print clean Markdown summary table
    const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
    console.log('');
    console.log(`# Edu v8 Reproducible Benchmark Summary (${results.environment.gitSha})`);
    console.log(`Machine: ${results.environment.cpu} · ${results.environment.ramGb} GB RAM · ${results.environment.os} · Node ${results.environment.node}`);
    console.log(`Pinned evaluation clock: ${results.pinnedEvaluationDate}`);
    console.log('');
    console.log('## 1. Time-to-First-Use (50-note corpus, cold throwaway brain)');
    console.log('| Step | Measured Time (ms) |');
    console.log('|---|---:|');
    console.log(`| Cold \`edu init\` | ${results.timeToFirstUse.coldInitMs.toFixed(1)} |`);
    console.log(`| Copy 50 Markdown notes | ${results.timeToFirstUse.copyCorpus50NotesMs.toFixed(1)} |`);
    console.log(`| Index & catalog (\`edu brain maintain\`) | ${results.timeToFirstUse.maintainIndexMs.toFixed(1)} |`);
    console.log(`| First \`edu brief\` | ${results.timeToFirstUse.firstBriefMs.toFixed(1)} |`);
    console.log(`| First \`edu brain recall\` | ${results.timeToFirstUse.firstRecallMs.toFixed(1)} |`);
    console.log(`| **Total Time-to-First-Use** | **${results.timeToFirstUse.totalTimeToFirstUseMs.toFixed(1)}** |`);
    console.log('');
    console.log('## 2. Recall Quality & Latency (20 labeled queries: 16 positive, 4 negative)');
    console.log(`*Note: Max theoretical Precision@5 on this corpus is ${pct(eduEval.overall.maxPossiblePrecisionAt5)} (1–2 relevant notes per positive query).*`);
    console.log('');
    console.log('| System | P@5 | R@5 | MRR | Neg. Rejection | Superseded Leaks | p50 (ms) | p95 (ms) |');
    console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
    console.log(`| **Edu v8 (\`edu_recall\` via MCP stdio)** | ${pct(eduEval.overall.precisionAt5)} | ${pct(eduEval.overall.recallAt5)} | ${eduEval.overall.mrr.toFixed(3)} | ${pct(eduEval.overall.negativeRejectionRate)} (${eduEval.overall.negativeFalsePositiveHits} FP hits) | ${eduEval.overall.supersededLeakQueries} | ${eduEval.overall.latencyMs.p50.toFixed(2)} | ${eduEval.overall.latencyMs.p95.toFixed(2)} |`);
    console.log(`| Naive substring baseline (grep-style) | ${pct(naiveEval.overall.precisionAt5)} | ${pct(naiveEval.overall.recallAt5)} | ${naiveEval.overall.mrr.toFixed(3)} | ${pct(naiveEval.overall.negativeRejectionRate)} (${naiveEval.overall.negativeFalsePositiveHits} FP hits) | ${naiveEval.overall.supersededLeakQueries} | ${naiveEval.overall.latencyMs.p50.toFixed(2)} | ${naiveEval.overall.latencyMs.p95.toFixed(2)} |`);
    console.log(`| *Edu v8 cold CLI subprocess (reference)* | *same* | *same* | *same* | *same* | *same* | ${results.recall.eduV8ColdCliLatencyMs.p50.toFixed(2)} | ${results.recall.eduV8ColdCliLatencyMs.p95.toFixed(2)} |`);
    console.log('');
    console.log('## 3. Brief Token Cost & Compression Ratio');
    console.log('| Context Payload | Chars | Words | Est. Tokens (chars/4) | Compression Ratio | Token Savings |');
    console.log('|---|---:|---:|---:|---:|---:|');
    console.log(`| Full 50-note corpus dump | ${corpusChars} | ${corpusWords} | ${corpusTokensEst} | 1.00x | 0.0% |`);
    console.log(`| \`edu brief\` (default budget) | ${defaultBriefChars} | ${defaultBriefWords} | ${defaultBriefTokensEst} | **${results.briefCompression.defaultBrief.compressionRatio}x** | **${results.briefCompression.defaultBrief.tokenReductionPct}%** |`);
    console.log(`| \`edu brief "<goal>"\` (goal-focused) | ${focusedBriefChars} | ${focusedBriefWords} | ${focusedBriefTokensEst} | **${results.briefCompression.goalFocusedBrief.compressionRatio}x** | **${results.briefCompression.goalFocusedBrief.tokenReductionPct}%** |`);
    console.log('');
    console.log('## 4. MCP Transport Latency: Stdio vs Streamable HTTP (`edu mcp --http`)');
    console.log('| Tool | Stdio p50 (ms) | Stdio p95 (ms) | HTTP p50 (ms) | HTTP p95 (ms) | HTTP Overhead p50 (ms) | HTTP Overhead p95 (ms) |');
    console.log('|---|---:|---:|---:|---:|---:|---:|');
    console.log(`| \`edu_recall\` (n=${stdioRecallStats.samples}) | ${stdioRecallStats.p50.toFixed(2)} | ${stdioRecallStats.p95.toFixed(2)} | ${httpRecallStats.p50.toFixed(2)} | ${httpRecallStats.p95.toFixed(2)} | +${results.mcpTransportOverhead.eduRecall.overheadMs.p50.toFixed(2)} | +${results.mcpTransportOverhead.eduRecall.overheadMs.p95.toFixed(2)} |`);
    console.log(`| \`edu_brief\` (n=${stdioBriefStats.samples}) | ${stdioBriefStats.p50.toFixed(2)} | ${stdioBriefStats.p95.toFixed(2)} | ${httpBriefStats.p50.toFixed(2)} | ${httpBriefStats.p95.toFixed(2)} | +${results.mcpTransportOverhead.eduBrief.overheadMs.p50.toFixed(2)} | +${results.mcpTransportOverhead.eduBrief.overheadMs.p95.toFixed(2)} |`);
    console.log('');
    console.log(`Saved detailed JSON report to ${relative(REPO_ROOT, RESULTS_PATH)}`);
  } finally {
    await httpClient?.close().catch(() => {});
    await stdioClient?.close().catch(() => {});
    if (httpProc && !httpProc.killed) {
      httpProc.kill('SIGTERM');
    }
    await rm(tempRoot, { recursive: true, force: true });
  }
}

await main();
