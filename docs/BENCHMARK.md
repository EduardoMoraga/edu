# Edu v8 Reproducible Benchmark & Competitive Comparison

> **Strict Honesty Policy:** All latency, recall, byte, character, and word measurements in this document come directly from a real local execution of [`bench/run.ts`](../bench/run.ts) recorded with full per-query hit scores, matched terms, and per-run raw latency sample arrays in [`bench/results.json`](../bench/results.json). Token counts use `Math.ceil(chars / 4)` as a simple **benchmark approximation** (Edu's internal budget estimator in [`src/context/tokens.ts`](../src/context/tokens.ts) instead weights ASCII, CJK, non-ASCII, and code punctuation separately). Latency figures come from **5 independent runs** (reported as **median-of-runs** with **min..max range**) because single-run local latencies—especially p95 tails—are noisy. Zero numbers are fabricated or extrapolated. Competitors not installed locally are compared strictly in the **Architecture & Capability Matrix** below using facts verified from their official repositories and documentation.

---

## Executive Summary

On a fixed, synthetic 50-note engineering brain (**Northwind Telemetry**, 41,843 chars / 10,461 approximate `ceil(chars / 4)` tokens across canonical specs, decisions, postmortems, hypotheses, commitments, and episodic sessions) evaluated over **30 labeled queries** (16 positive, 10 out-of-sample held-out negatives, and 4 in-sample development negatives) across **5 independent runs** on an Apple M3 Pro (18 GB RAM, macOS 26.6.2, Node `v22.22.3`, commit `c195415` on merged `#45` `f3433f0` + `#46` `6d382dd` including the BM25 answer-coverage floor `4af388f`, evaluation clock pinned to `2026-12-25T00:00:00.000Z`):

- **Time-to-first-use (cold throwaway brain, 5-run median [range]):** **561.3 ms (555.5..725.4 ms)** end-to-end (`edu init` → copy 50 notes → `edu brain maintain` → first `edu brief` → first `edu brain recall`), with **0** databases, **0** Docker containers, and **0** API keys.
- **Recall quality (16 positive queries, deterministic across all 5 runs):** **1.000 MRR**, **93.8% Recall@5**, **23.8% Precision@5** (against a 26.3% corpus ceiling), and **0 superseded/reverted decision leaks** — outperforming a naive grep-style substring baseline (**0.844 MRR**, **90.6% Recall@5**, **22.5% P@5**, **6 queries leaking superseded/reverted decisions**).
- **Out-of-sample negative rejection (`q21`–`q30`, n=10 held-out realistic queries with question framing, kind cues, and shared generic terms):** **90.0% (9/10 rejected, 3 FP hits)** for Edu v8 vs **0.0% (47 FP hits)** for naive substring search. These queries were introduced after the 0.3 floor value was set in `4af388f` and were never used to tune the floor.[^snowflake-footnote]
  - *In-sample / development negative set (`q17`–`q20`, n=4):* **100.0% (0 FP hits)** after `4af388f`, up from **25.0% (14 FP hits)** pre-floor (naive baseline: **50.0%**, 10 FP hits). Because `src/brain/answer-coverage.test.ts:54-56,96` encodes `q17` and `q18` nearly verbatim, `q17`–`q20` served as **in-sample development queries** rather than an independent generalization test. Combined across all 14 negative queries: **92.9% (13/14, 3 FP hits)** vs **14.3% (57 FP hits)** naive.
- **Recall latency (30-query suite, 5-run median [range]):** **1.95 ms (1.81..2.95 ms) p50** over persistent MCP stdio (`--readonly`), compared to **3.54 ms (3.13..6.85 ms) p50** for naive disk scans and **123.99 ms (121.08..129.96 ms) p50** for cold CLI subprocess invocations. Tail p95 latencies are noisy on single runs (**4.61 ms [2.89..7.59 ms]** Edu stdio vs **5.42 ms [4.17..12.14 ms]** naive across 5 runs).
- **Context compression (`edu brief`, deterministic across all 5 runs):** Reduces a 10,461-token corpus to **2,142 approximate tokens** (**4.88x compression**, **79.5% token savings**) at the default budget, or **2,291 approximate tokens** (**4.57x**, **78.1% savings**) with a goal query.
- **Streamable HTTP overhead (`edu mcp --http` vs stdio, 5-run median [range]):** Median p50 overhead is **+0.74 ms (+0.54..+1.77 ms)** on `edu_recall` (HTTP **2.78 ms** vs stdio **2.18 ms** median p50, 40 calls/run × 5) and **+6.69 ms (+5.55..+6.84 ms)** on `edu_brief` (HTTP **14.32 ms** vs stdio **7.63 ms** median p50, 20 calls/run × 5). Tail p95 overhead fluctuates widely between runs (`+0.16..+5.20 ms` on `edu_recall` here, and independent single runs on the same code have observed `-0.45 ms`), so we treat p95 overhead as noisy tail variance rather than a stable finding.

[^snowflake-footnote]: `src/brain/answer-coverage.test.ts:71` was added later in `663c2c2` after `q24` existed and shares `Snowflake` vocabulary with `q24`; the 0.3 floor constant itself was set earlier in `4af388f` and never changed.

---

## Before vs After: BM25 Answer-Coverage Floor (`4af388f` + `663c2c2` + `6d382dd`)

Commit `4af388f` (*"feat(brain): answer-coverage floor for recall"*) returns zero hits when the top candidate covers less than 30% of the question's IDF-weighted content units (treating words absent from the brain as maximum IDF, and counting kind cues only beside a content match), `663c2c2` refines kind-only queries (e.g. a note titled `"Theory"`) without loosening mixed-query filtering, and `6d382dd` adds recoverable exclusive writes, crash recovery for supersession/move, and locked index rebuilds. Below is the exact measured before/after comparison on the same Apple M3 Pro and 50-note corpus:

| Metric | Before (`369fa9d`, recorded `gitSha: e9d57b7`, pre-floor) | After (`c195415`, 5-run median [range], with `4af388f` + `6d382dd`) | Notes / Delta |
|---|---:|---:|---|
| **Positive MRR (16 queries)** | 1.000 | **1.000** | 0.000 (no regression) |
| **Positive Recall@5 (16 queries)** | 93.8% | **93.8%** | 0.0 pp (no regression) |
| **Positive Precision@5 (max 26.3%)** | 23.8% | **23.8%** | 0.0 pp (no regression) |
| **Superseded/Reverted Leaks** | 0 | **0** | 0 |
| **Out-of-Sample Held-Out Negatives (`q21`–`q30`, n=10)** | *not in v1 query set* | **90.0% (3 FP hits)** | Primary out-of-sample result; 1 slip (`q23`) |
| **In-Sample Dev Negatives (`q17`–`q20`, n=4)** | 25.0% (14 FP hits) | **100.0% (0 FP hits)** | In-sample (`answer-coverage.test.ts:54-56,96` mirrors `q17`/`q18`) |
| **All Negatives Combined (`q17`–`q30`, n=14)** | — | **92.9% (3 FP hits)** | vs 14.3% (57 FP) naive |
| **MCP stdio `edu_recall` Latency p50 / p95** | 2.59 / 3.77 ms *(1 run, n=20)* | **1.95 (1.81..2.95) / 4.61 (2.89..7.59) ms** *(5 runs, n=30)* | Different query sets (`n=20` vs `n=30`, adding 10 zero-hit negatives) & within local run noise |

*Note on Before SHA:* Commit `369fa9d` updated `bench/results.json` from a run whose recorded `gitSha` was `e9d57b7`; no `src/` code changed between `e9d57b7` and `369fa9d` (both predate `4af388f`).

**Honest caveat on `q23` (out-of-sample slip):** On the held-out query *"what is our Terraform state locking policy for DynamoDB tables"*, Edu v8 returned 3 notes (top hit `K-database-migration-playbook`, score `4.8075`, matched `stat`, `lock`, `tabl` from `statement_timeout`, `lock_timeout`, and `tables`). Because 3 of 6 content terms overlapped existing infrastructure vocabulary, the query cleared the 30% IDF coverage floor even though `Terraform` and `DynamoDB` are absent from the brain.

---

## Environment & Reproduction

| Field | Value |
|---|---|
| **Command** | `npm run build && node --experimental-strip-types bench/run.ts` (defaults to `--runs 5`) |
| **Edu version / Git SHA** | `7.1.0` (`feat/v8-benchmark` at `c195415`; `src/`/`dist/` identical to merge `acdda9a` combining `f3433f0` from `#45` and `6d382dd` from `#46`; runner appends `-dirty` if `git status --porcelain` is non-empty) |
| **Pinned evaluation clock** | `2026-12-25T00:00:00.000Z` (via [`bench/freeze-clock.mjs`](../bench/freeze-clock.mjs)) |
| **Independent runs** | `5` (fresh throwaway temp brain and fresh stdio/HTTP server processes per run) |
| **Machine** | Apple M3 Pro, 18 GB RAM |
| **OS** | macOS 26.6.2 (`arm64`) |
| **Node.js** | `v22.22.3` |
| **Recorded run timestamp** | `2026-12-25T05:53:38.323Z` |
| **Raw machine output** | [`bench/results.json`](../bench/results.json) (includes per-query hit scores, matched terms, 5-run distributions, and raw per-run sample arrays) |

### How to Reproduce

```bash
npm run build
node --experimental-strip-types bench/run.ts
```

Each of the 5 independent runs creates a fresh isolated temporary directory (`fs.mkdtempSync`, canonicalized via `realpathSync.native`) and passes a **restricted allowlist** subprocess environment isolating `HOME`, `USERPROFILE`, `EDU_HOME`, `EDU_CEILING_DIRECTORIES`, host CLI config dirs (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `PI_CODING_AGENT_DIR`), `XDG_*`, `APPDATA`/`LOCALAPPDATA`, and Git config (`GIT_CONFIG_GLOBAL=/dev/null` or an empty temp file on Windows, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_COUNT=0`, `GIT_CEILING_DIRECTORIES`). For the stdio child process, `@modelcontextprotocol/sdk`'s `StdioClientTransport` additionally merges its default safe POSIX variables (`USER`, `LOGNAME`, `SHELL`, `TERM`, `PATH`); this is harmless because `HOME`, `EDU_HOME`, and all host config paths are explicitly overridden inside the temp root. The runner asserts at runtime that every brain location reported by `edu brain status --json` stays inside the temp root, pins subprocess `Date` to `2026-12-25T00:00:00.000Z` via `bench/freeze-clock.mjs` so `edu brain maintain` never drifts over time, asserts `!res.isError` on every MCP tool call, awaits HTTP server process exit before removing the temp directory, and asserts identical deterministic recall and brief outputs across all 5 runs.

### Corpus & Query Design

- **Corpus (`bench/corpus/`):** 50 synthetic Markdown notes for a fictional SaaS observability company (**Northwind Telemetry** — zero real personal or employer data):
  - **18 canonical notes** (`1-canonical/`): 2 identity/charter, 6 service domains, 4 engineering standards, 3 people, 2 team preferences, 1 glossary.
  - **24 transitive notes** (`3-transitive/`): 10 decisions (**7 active**, **2 superseded**, **1 reverted**), 8 lessons/postmortems (6 proven, 2 candidate), 3 open hypotheses, 3 pending commitments.
  - **8 episodic notes** (`2-episodic/`): closed session logs, load tests, and game-day drills.
  - Total raw size: **41,867 bytes** / **41,843 chars** / **4,894 words** / **10,461 approximate tokens** (`Math.ceil(chars / 4)` benchmark approximation).
- **Queries (`bench/queries.json`):** 30 labeled queries across 5 categories:
  - `exact_keyword` (5): direct service/technology keywords (`q01`–`q05`).
  - `conceptual_synonym` (6): paraphrases, symptom descriptions, and 1 cross-language Spanish query targeting English notes (`q06`–`q11`).
  - `decision_history` (5): active vs superseded/reverted decisions, lessons, and pending commitments (`q12`–`q16`).
  - `negative_out_of_scope` (4, **in-sample / development set**): original out-of-scope keyword queries (`q17`–`q20`, `relevantIds: []`), whose phrasing informed `src/brain/answer-coverage.test.ts:54-56,96`.
  - `negative_held_out` (10, **out-of-sample held-out set**): realistic out-of-scope questions with English/Spanish question framing, kind cues (`decide`, `lessons`, `commitments`, `decidimos`), and generic domain terms (`policy`, `migration`, `outage`, `queue`, `retry`, `security`, `audit`, `database`, `schema`, `rollback`) paired with absent technologies (`q21`–`q30`, `relevantIds: []`).
- **Naive Baseline:** Case-insensitive substring/grep-style scan reading the same 50 raw `.md` files per query, stripping common English/Spanish stopwords, ranking by distinct matched terms then total occurrences, returning top 5. No BM25 IDF weighting, no stemming, no ES↔EN concept bridge, no answer-coverage floor, and no lifecycle filtering.
- **Order Independence & Parity:** Recall quality is measured against `edu mcp --readonly` (which records zero usage exposure in `.edu-local/usage.json`), and cold CLI latency resets `.edu-local/usage.json` before each query so earlier queries never bias later rankings. CLI and MCP top-5 outputs are asserted identical for all 30 queries on every run, and per-query BM25 scores and matched terms are recorded in `bench/results.json`.

---

## Measured Results (5 Independent Local Runs)

### 1. Time-to-First-Use (50-Note Corpus, Cold Throwaway Brain)

| Step | Median across 5 runs (ms) | Range (min..max ms) |
|---|---:|---:|
| Cold `edu init --name Northwind` | 134.5 | 131.3..220.8 |
| Copy 50 synthetic Markdown notes into `.edu/brain/` | 8.3 | 7.0..17.7 |
| Index & catalog build (`edu brain maintain`) | 165.0 | 153.6..207.6 |
| First `edu brief` | 135.2 | 127.6..169.4 |
| First `edu brain recall` (limit 5, JSON) | 133.1 | 123.4..140.6 |
| **Total Time-to-First-Use** | **561.3** | **555.5..725.4** |

All 50 notes passed schema validation (`edu brain status --json` reported `total: 50`, 0 quarantined files), and all resolved brain roots were verified to stay inside each run's throwaway temp directory.

### 2. Recall Quality & Latency (Edu v8 vs Naive Substring Baseline)

> **Precision@5 ceiling note:** Because each of the 16 positive queries has 1 or 2 relevant ground-truth notes out of 50, the maximum theoretically achievable standard `P@5 = |top5 ∩ R| / 5` on this query set is **26.3%** (`0.2625`).
>
> **Latency variance note:** Single-run latencies on a workstation vary with OS scheduling and filesystem caching. The table reports **median (min..max)** across 5 independent runs (each with fresh processes and 3 warm-up calls). Tail p95 ranges overlap (`2.89..7.59 ms` vs `4.17..12.14 ms`) and should not be read as a precise speedup claim.

| System | P@5 (max 26.3%) | R@5 | MRR | Out-of-Sample Neg (10) | In-Sample Dev Neg (4) | All Neg (14) | Leaks | p50 median (range) ms | p95 median (range, noisy tail) ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Edu v8 (`edu_recall`, MCP stdio `--readonly`)** | **23.8%** | **93.8%** | **1.000** | **90.0% (3 FP)** | **100.0% (0 FP)** | **92.9% (3 FP)** | **0** | **1.95 (1.81..2.95)** | 4.61 (2.89..7.59) |
| Naive substring baseline (grep-style disk scan) | 22.5% | 90.6% | 0.844 | 0.0% (47 FP) | 50.0% (10 FP) | 14.3% (57 FP) | 6 | 3.54 (3.13..6.85) | 5.42 (4.17..12.14) |
| *Edu v8 cold CLI subprocess (`dist/cli.js brain recall`)* | *23.8%* | *93.8%* | *1.000* | *90.0% (3 FP)* | *100.0% (0 FP)* | *92.9% (3 FP)* | *0* | *123.99 (121.08..129.96)* | *167.58 (157.49..180.19)* |

#### Per-Category Breakdown (Deterministic Across All 5 Runs)

| Category | Queries | Edu v8 R@5 | Edu v8 MRR | Edu v8 Neg Rej / FP | Edu v8 Leaks | Naive R@5 | Naive MRR | Naive Neg Rej / FP | Naive Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `exact_keyword` (`q01`–`q05`) | 5 | 100.0% | 1.000 | — | 0 | 100.0% | 1.000 | — | 1 |
| `conceptual_synonym` (`q06`–`q11`) | 6 | 83.3% | 1.000 | — | 0 | 75.0% | 0.750 | — | 1 |
| `decision_history` (`q12`–`q16`) | 5 | 100.0% | 1.000 | — | 0 | 100.0% | 0.800 | — | 3 |
| `negative_held_out` (`q21`–`q30`, **out-of-sample**) | 10 | — | — | **90.0% (3 FP)** | 0 | — | — | 0.0% (47 FP) | 1 |
| `negative_out_of_scope` (`q17`–`q20`, **in-sample dev**) | 4 | — | — | 100.0% (0 FP) | 0 | — | — | 50.0% (10 FP) | 0 |

#### Key Observed Behaviors (From Per-Query Trace in `bench/results.json`)

1. **Lifecycle filtering prevents stale-decision hallucinations:** On `q13` (*"what JWT signing algorithm did we choose for Kestrel service tokens"*), naive substring search ranked the **superseded** `D-hs256-shared-secret-tokens` at **#1** ahead of the active `D-ed25519-jwt-signing-in-kestrel`. Across all 30 queries, naive search leaked retired/superseded notes in 6 queries; Edu v8 leaked **0** because `isOperationalNote()` excludes `superseded` and `reverted` decisions from default operational recall.
2. **Bilingual concept bridge beats literal grep:** On `q10` (*"que decidimos sobre almacenamiento columnar para consultas rapidas"*), Edu v8 ranked `D-use-clickhouse-for-harbor-rollups` at **#1** via its ES↔EN concept bridge; naive substring scored **0.000** (missed both relevant notes).
3. **Episodic down-weighting prioritizes distilled lessons:** On `q09` (*"stopping noisy pages when network packets briefly drop"*), Edu v8 ranked the proven postmortem `L-postmortem-2026-09-cinder-alert-fatigue` at #1, whereas naive search put the monthly retro session ahead of the lesson.
4. **Honest misses on lexical-only recall:** Edu v8 missed the second relevant note on `q10` (`K-harbor-query-engine`) and `q11` (`2026-11-25-harbor-partition-ttl-migration-a7b8c9d0`, where the note says *"declarative 90-day partition TTLs"* instead of *"purging expired rows"*).
5. **Out-of-sample negative rejection (`90.0%`) and remaining edge case (`q23`):** On the 10 held-out realistic negatives (`q21`–`q30`), 9 returned 0 hits (including Spanish `q29` and queries mentioning `queue`/`retry`/`timeouts`, `security`/`audit`/`rules`, and `database`/`schema`/`rollback`). Only `q23` (*Terraform state locking policy for DynamoDB tables*) slipped through with 3 hits due to 3 overlapping stems (`stat`, `lock`, `tabl`). The 4 in-sample dev negatives (`q17`–`q20`) returned 0 hits.

### 3. Session Brief Token Cost & Compression Ratio

> **Token counting note:** The token column below uses `Math.ceil(chars / 4)` as a simple benchmark approximation across both payloads so ratios remain transparent and reproducible. Edu's internal brief budgeter (`src/context/tokens.ts`) uses an upper-biased character-class cost function (weighting ASCII, CJK, non-ASCII, and code punctuation separately).

| Context Payload | Characters | Words | Approx. Tokens (`ceil(chars / 4)`) | Compression Ratio | Token Reduction |
|---|---:|---:|---:|---:|---:|
| Full 50-note corpus dump | 41,843 | 4,894 | 10,461 | 1.00x | 0.0% |
| `edu brief` (default 2,400-token budget) | 8,565 | 1,093 | 2,142 | **4.88x** | **79.5%** |
| `edu brief "ClickHouse Keeper split-brain"` | 9,164 | 1,148 | 2,291 | **4.57x** | **78.1%** |

### 4. MCP Transport Latency: Stdio vs Streamable HTTP (`edu mcp --http`)

Both transports ran against the exact same 50-note brain (`--readonly`, fresh stdio and HTTP servers per run, 5 warm-up calls each, alternating tool invocations on `127.0.0.1` across **5 independent runs**; `edu_recall` ran 2 passes over `q01`–`q20` = 40 calls/run, `edu_brief` ran 20 calls/run):

| MCP Tool | Samples | Stdio p50 median (range) ms | HTTP p50 median (range) ms | HTTP Overhead p50 median (range) ms | Stdio p95 (range) ms | HTTP p95 (range) ms | HTTP Overhead p95 (range, noisy tail) ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| `edu_recall` (`q01`–`q20` × 2) | 40 × 5 runs | 2.18 (1.94..4.20) | 2.78 (2.48..5.97) | **+0.74 (+0.54..+1.77)** | 3.77 (2.90..10.01) | 4.63 (3.73..15.21) | +0.98 (+0.16..+5.20) |
| `edu_brief` | 20 × 5 runs | 7.63 (7.36..11.42) | 14.32 (14.12..16.97) | **+6.69 (+5.55..+6.84)** | 9.29 (8.74..15.98) | 16.67 (15.63..21.84) | +6.98 (+5.86..+9.63) |

**Noise caveat:** Median p50 HTTP overhead is stable across the 5 runs (`+0.54..+1.77 ms` on `edu_recall`, `+5.55..+6.84 ms` on `edu_brief` for the ~8.5 KB payload). By contrast, p95 tail overhead on `edu_recall` spans a 30x range (`+0.16..+5.20 ms` across these 5 runs, and independent single runs on the same code have measured `-0.45 ms`), so p95 overhead is reported only as a variance range, not a stable point claim. Every sample was asserted error-free (`!res.isError`) and raw per-run sample arrays are preserved in [`bench/results.json`](../bench/results.json).

---

## Install Steps Comparison (Verified from Official Docs)

> The counts below reflect documented install paths to reach a working local MCP connection as of December 2026 (no fabricated setup timings).

| System | Primary Local Setup Path | Documented Steps | External Services Required Locally |
|---|---|---:|---|
| **Edu v8 (Desktop)** | Double-click `edu.mcpb` bundle (`npm run build:mcpb`) | **1** | None (Node 22+) |
| **Edu v8 (Multi-CLI)** | `curl -fsSL .../install.sh \| bash` (installs + runs `edu setup`) | **1** | None (Node 22+) |
| **Edu v8 (Project MCP)** | `edu init` + `edu install --scope project --cli claude --yes` | **2** | None (Node 22+) |
| **Basic Memory** | `uv tool install basic-memory` + `claude mcp add basic-memory -- uvx basic-memory mcp` | **2** | None (Python 3.12+ / `uv`; SQLite local index) |
| **claude-mem** | `npx claude-mem install` (or 2 marketplace commands + restart) | **1–3** | Local Bun worker + SQLite + Chroma vector store |
| **obsidian-sync-mcp** | Local: add `npx -y obsidian-sync-mcp` JSON with `VAULT_PATH`; Always-on: clone + `.env` + `docker compose up -d` + Obsidian LiveSync plugin | **1** (local) / **4** (always-on) | Local: Node; Always-on: Docker + CouchDB + reverse proxy/tunnel |
| **Mem0 / OpenMemory** | Local MCP: configure `uvx` + LLM/embedding keys (or Ollama); Self-hosted stack: clone + `.env` + Docker Compose (FastAPI + pgvector + optional Neo4j) | **3–4** | Vector DB (Qdrant/pgvector) + LLM API key (or Ollama) + optional Neo4j |
| **Letta** | `npm i -g @letta-ai/letta-code` + `letta` / `letta server` + `/connect` LLM provider key | **3** | LLM API key (or local model server) + Letta server state |
| **Graphiti / Zep** | `git clone` + configure `.env` (`OPENAI_API_KEY`, graph DB) + `docker compose up` (or `uv sync`) + register MCP client | **4** | FalkorDB or Neo4j 5.x + external LLM & embedding API keys |

---

## Architecture & Capability Comparison Matrix (Verified from Official Repos & Docs)

> **Note:** This matrix compares verified architectural capabilities as of December 2026. Competitors were **not** benchmarked for latency or recall accuracy locally to avoid unverified or unfair numbers.

| Capability | **Edu v8** | **Basic Memory** | **Mem0 / OpenMemory** | **Letta** | **Graphiti / Zep** | **claude-mem** | **obsidian-sync-mcp** |
|---|---|---|---|---|---|---|---|
| **Source Repo / Docs** | [EduardoMoraga/edu](https://github.com/EduardoMoraga/edu) | [basicmachines-co/basic-memory](https://github.com/basicmachines-co/basic-memory) | [mem0ai/mem0](https://github.com/mem0ai/mem0) | [letta-ai/letta](https://github.com/letta-ai/letta) | [getzep/graphiti](https://github.com/getzep/graphiti) | [thedotmack/claude-mem](https://github.com/thedotmack/claude-mem) | [es617/obsidian-sync-mcp](https://github.com/es617/obsidian-sync-mcp) |
| **License** | MIT | AGPL-3.0 | Apache-2.0 | Apache-2.0 | Apache-2.0 | Open source (GitHub) | Open source (GitHub) |
| **Storage Model** | Plain Markdown (`.edu/brain/`) + YAML frontmatter + local ledger | Plain Markdown (`~/basic-memory`) + local SQLite semantic index | Vector DB (Qdrant / Postgres `pgvector`) + optional Neo4j graph | Core in-context blocks + Archival vector DB + MemFS git-tracked files | Temporal knowledge graph (FalkorDB / Neo4j / Neptune) + embeddings | SQLite (FTS5) + Chroma local vector DB (`~/.claude-mem/`) | Local Obsidian `.md` vault OR CouchDB (Self-hosted LiveSync E2E) |
| **Cross-Host Support** | **High:** Claude Code, Codex, Pi, OpenCode, Antigravity, Desktop (`.mcpb`), Hermes, CLI without MCP | **High:** Any MCP client (Claude Desktop/Code, Cursor, ChatGPT via Cloud) | **High:** OpenMemory MCP (Claude, Cursor) + Python/TS SDKs | **Medium-High:** Own CLI/App Server (`letta-code`) + MCP connectors + SDK | **Medium-High:** Reference MCP server (Claude, Cursor) + Python library | **Claude-first:** Built around Claude Code lifecycle hooks + MCP progressive tools | **High:** Any local or remote MCP client (Claude Desktop/Web, custom clients) |
| **Local-First & Privacy** | **Yes** — 100% local files, zero telemetry, secret redaction on write | **Yes** — local Markdown files by default (optional Cloud) | **Partial** — self-hostable via Docker/Ollama; cloud-first default | **Yes** — open-source local runtime or Letta Cloud | **Partial** — self-hosted graph DB, but requires LLM/embedding inference (cloud APIs by default) | **Yes** — SQLite + Chroma + Bun worker on `localhost:37777` | **Yes** — local FS mode or self-hosted E2E-encrypted CouchDB |
| **Markdown / Obsidian Native** | **Yes** — Obsidian-ready tiers, wikilinks, `edu vault` safe view | **Yes** — Markdown + `[[wikilinks]]`, opens directly as Obsidian vault | **No** — database/vector rows | **Partial** — MemFS file-backed agent state, not Obsidian vault native | **No** — graph database nodes/edges | **No** — SQLite + Chroma records | **Yes** — native Obsidian vault + LiveSync chunk/E2E support |
| **Personal vs Work Brain Isolation** | **Built-in hard guard** — separate `personal` / `cheil` profiles, symlink/junction path containment, refuses work HTTP by default | Manual separate vaults / workspaces | Manual via `user_id` / `agent_id` / project scoping | Separate stateful agents / workspaces | Multi-tenant `group_id` namespace isolation | Per-project metadata inside shared `~/.claude-mem/claude-mem.db` | Per-vault server instance / `VAULT_NAME` |
| **Remote HTTP + Auth / OAuth** | **Yes** — Streamable HTTP (`edu mcp --http`): loopback (`127.0.0.1`) default, Bearer token optional locally (required with `--allow-remote`, enforced on all `/mcp` calls when set), `--readonly`/`--write-folders`; RFC 9728 discovery disabled (404) until `EDU_OAUTH_ISSUER` is configured on this branch (full built-in OAuth 2.1 in W3-1) | **Cloud-hosted** — HTTP + OAuth/API keys via Basic Memory Cloud; local is stdio | **Yes** — FastAPI REST + OpenMemory MCP endpoints; SSO on Enterprise | **Yes** — App Server / WebSockets / API keys; SSO on Teams/Enterprise | **Partial** — Reference MCP server ships without built-in auth/rate limiting | **Local HTTP only** — Bun worker on `localhost:37777` | **Yes** — Built-in OAuth 2.1 provider (`MCP_AUTH_TOKEN`) + `/mcp` endpoint over HTTPS/Docker |
| **Offline Capability** | **100% offline** — deterministic BM25 + ES↔EN concept bridge, zero models or API keys | **100% offline** locally | Only with local Ollama + local Qdrant/Postgres | Offline with local LLM runtime | Requires local LLM/embedding server for ingestion | **Offline** when configured with local provider/embeddings | **100% offline** in filesystem mode |
| **Memory Governance & Epistemics** | **Strong:** 3 tiers (canonical/episodic/transitive), claim bands (`verified`/`inferred`/`hypothesis`), human approval for canonical notes, superseded filtering | User + AI co-editable Markdown notes; no built-in claim-band approval gate | Automated LLM fact extraction & consolidation | Agent self-editing core memory blocks | Automated temporal entity/edge extraction & fact invalidation | Passive hook capture + LLM compression into progressive disclosure layers | Direct vault CRUD + attachment handling; no memory governance model |
| **Monthly Cost** | **$0** (MIT, self-hosted / Git sync) | **$0** local; Cloud: **$19/mo** Solo/Duo, **$99/mo** Pro, **$249/mo** Business | **$0** self-hosted (+ infra/LLM tokens); Cloud free tier (BYOK up to 50k adds/mo) + custom Enterprise | **$0** self-hosted (+ LLM tokens); Cloud: **$0** Free (3 agents), **$20/mo** Pro/API | **$0** OSS (+ graph DB hosting & LLM/embedding API tokens) | **$0** OSS (+ LLM provider tokens used for compression) | **$0** OSS (+ optional VPS/Fly.io hosting ~$5–$10/mo if always-on) |

---

## Honest Weaknesses of Edu v8 (Where Competitors Win Today)

An honest benchmark must highlight where Edu v8 loses today and what to build next:

1. **No Dense Vector / Semantic Embeddings (`Mem0`, `Graphiti`, `Letta`, `claude-mem` win here):**
   Edu v8 intentionally uses zero-dependency lexical BM25 + stemming + a curated ES↔EN concept bridge so it works 100% offline (measured here across 5 independent runs at **1.95 ms [1.81..2.95 ms] median p50** over 30 MCP stdio recall queries, and **2.18 ms [1.94..4.20 ms]** stdio vs **2.78 ms [2.48..5.97 ms]** HTTP median p50 across 40 transport samples/run) with zero model downloads. The tradeoff showed up directly in our corpus: on `q11` (*"purging expired analytics rows"* vs *"declarative 90-day partition TTLs"*) and `q10` (Spanish query), Edu missed secondary relevant notes that shared meaning without overlapping stems. Adding an optional, local-only hybrid vector index would close this gap while keeping zero-dependency BM25 as the instant default.
2. **Lexical Floor Still Allows High-Overlap Out-of-Scope Queries (`q23`):**
   While commit `4af388f`'s 30% IDF answer-coverage floor achieved **90.0% (9/10)** on the out-of-sample held-out negative suite (`q21`–`q30`) and **100.0% (4/4)** on the in-sample development negatives (`q17`–`q20`), queries that combine absent proper nouns (`Terraform`, `DynamoDB`) with several common engineering terms present in the brain (`state`, `locking`, `tables`) can still cross the 30% lexical coverage floor (`q23`: 3 false-positive hits). Entity-aware weighting or an optional reranker would address this remaining tail.
3. **No Temporal Entity-Relationship Graph (`Graphiti / Zep` wins here):**
   Edu models note relationships via `[[wikilinks]]`, `supersedes`/`superseded_by`, and three tiers, which is easy for humans to inspect in Obsidian—but it cannot execute multi-hop temporal graph traversals (*"what was true about entity X between date A and date B?"*) the way Graphiti/Zep can over FalkorDB or Neo4j.
4. **No Passive Background Capture Daemon (`claude-mem` wins on zero-effort capture):**
   `claude-mem` hooks every Claude Code tool invocation passively through a background Bun worker and compresses transcripts automatically. Edu v8 relies on explicit `edu_remember` calls and `edu_session_close` summaries—producing cleaner, lower-noise curated memory, but risking missed insights if an agent forgets to record them.
5. **No Turnkey Managed Cloud or E2E CouchDB LiveSync (`Basic Memory Cloud` and `obsidian-sync-mcp` win on mobile/always-on sync):**
   Basic Memory Cloud offers $19/month cross-device mobile/web sync out of the box, and `obsidian-sync-mcp` reads E2E-encrypted Obsidian vaults from CouchDB 24/7 even when the user's laptop is asleep. Edu v8 currently relies on GitHub sync (`edu sync`) plus self-hosting `edu mcp --http` (e.g., over Tailscale or a reverse proxy).
6. **Built-in OAuth 2.1 Authorization Server Still in Progress (`obsidian-sync-mcp` ships it today):**
   On this branch (`feat/v8-benchmark` merged with `feat/v8-portable-mcp-http`), `edu mcp --http` defaults to loopback (`127.0.0.1`), makes Bearer auth optional locally (required with `--allow-remote`, enforced on all `/mcp` requests when configured), enforces Host/Origin and profile isolation, and keeps RFC 9728 Protected Resource Metadata discovery disabled (404) until `EDU_OAUTH_ISSUER` is configured. Full built-in OAuth 2.1 (PKCE S256, DCR, consent UI, refresh rotation) is being completed in Wave 3 Slice W3-1 (`feat/v8-oauth21`).
7. **Cold CLI Subprocess Latency (~124 ms median p50 across 5 runs):**
   While persistent MCP `edu_recall` calls have a 5-run median p50 of **1.95–2.78 ms**, non-MCP hosts calling `edu brain recall` as a fresh Node subprocess pay **123.99 ms (121.08..129.96 ms) p50** and **167.58 ms (157.49..180.19 ms) p95** in V8 startup + ESM loading.

---

## Sources Verified for Competitive Comparison

- **Basic Memory:** https://github.com/basicmachines-co/basic-memory · https://basicmemory.com
- **Mem0 / OpenMemory:** https://github.com/mem0ai/mem0 · https://mem0.ai
- **Letta:** https://github.com/letta-ai/letta · https://github.com/letta-ai/letta-code
- **Graphiti / Zep:** https://github.com/getzep/graphiti · https://www.getzep.com
- **claude-mem:** https://github.com/thedotmack/claude-mem · https://claude-mem.ai
- **obsidian-sync-mcp:** https://github.com/es617/obsidian-sync-mcp
