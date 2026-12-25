# Edu v8 Reproducible Benchmark & Competitive Comparison

> **Strict Honesty Policy:** All latency, recall, byte, character, and word measurements in this document come directly from a real local execution of [`bench/run.ts`](../bench/run.ts) recorded with full raw sample arrays in [`bench/results.json`](../bench/results.json). Token counts are derived via the deterministic `Math.ceil(chars / 4)` formula (matching Edu's internal token estimator). Zero numbers are fabricated or extrapolated. Competitors not installed locally are compared strictly in the **Architecture & Capability Matrix** below using facts verified from their official repositories and documentation.

---

## Executive Summary

On a fixed, synthetic 50-note engineering brain (**Northwind Telemetry**, 41,843 chars / 10,461 `chars / 4` tokens across canonical specs, decisions, postmortems, hypotheses, commitments, and episodic sessions) evaluated over 20 labeled queries on an Apple M3 Pro (18 GB RAM, macOS 26.6.2, Node `v22.22.3`, commit `e9d57b7`, evaluation clock pinned to `2026-12-25T00:00:00.000Z`):

- **Time-to-first-use (cold throwaway brain):** **805.4 ms** end-to-end (`edu init` → copy 50 notes → `edu brain maintain` → first `edu brief` → first `edu brain recall`), with **0** databases, **0** Docker containers, and **0** API keys.
- **Recall quality (16 positive queries):** **1.000 MRR**, **93.8% Recall@5**, **23.8% Precision@5** (against a 26.3% corpus ceiling), and **0 superseded/reverted decision leaks** — outperforming a naive grep-style substring baseline (**0.844 MRR**, **90.6% Recall@5**, **22.5% P@5**, **5 queries leaking superseded/reverted decisions**).
- **Honest recall gap (4 out-of-scope negative queries):** Edu v8 rejected only **25.0%** (1/4) of out-of-scope queries (14 false-positive hits vs 50.0% / 10 hits for the naive baseline) because BM25 + stemming has no minimum confidence floor when generic tokens (`policy`, `quota`, `cache`) appear in unrelated notes.
- **Recall latency:** **2.59 ms p50 / 3.77 ms p95** over persistent MCP stdio (`--readonly`), compared to **4.86 ms p50 / 8.17 ms p95** for naive disk scans and **134.43 ms p50 / 177.68 ms p95** for cold CLI subprocess invocations.
- **Context compression (`edu brief`):** Reduces a 10,461-token corpus to **2,142 tokens** (**4.88x compression**, **79.5% token savings**) at the default budget, or **2,291 tokens** (**4.57x**, **78.1% savings**) with a goal query.
- **Streamable HTTP overhead (`edu mcp --http` vs stdio):** **+1.14 ms p50 (+1.85 ms p95)** on `edu_recall` (3.57 ms vs 2.43 ms p50) and **+6.84 ms p50 (+9.06 ms p95)** on `edu_brief` (15.45 ms vs 8.61 ms p50).

---

## Environment & Reproduction

| Field | Value |
|---|---|
| **Command** | `npm run build && node --experimental-strip-types bench/run.ts` |
| **Edu version / Git SHA** | `7.1.0` (v8 branch `feat/v8-benchmark` at `e9d57b7`) |
| **Pinned evaluation clock** | `2026-12-25T00:00:00.000Z` (via [`bench/freeze-clock.mjs`](../bench/freeze-clock.mjs)) |
| **Machine** | Apple M3 Pro, 18 GB RAM |
| **OS** | macOS 26.6.2 (`arm64`) |
| **Node.js** | `v22.22.3` |
| **Recorded run timestamp** | `2026-12-25T03:08:14.190Z` |
| **Raw machine output** | [`bench/results.json`](../bench/results.json) (includes raw CLI & transport sample arrays) |

### How to Reproduce

```bash
npm run build
node --experimental-strip-types bench/run.ts
```

The harness runs in a completely isolated temporary directory (`fs.mkdtempSync`, canonicalized via `realpathSync.native`) with an **allowlist-only** subprocess environment isolating `HOME`, `USERPROFILE`, `EDU_HOME`, `EDU_CEILING_DIRECTORIES`, host CLI config dirs (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `GEMINI_CLI_HOME`, `PI_CODING_AGENT_DIR`), `XDG_*`, `APPDATA`/`LOCALAPPDATA`, and Git config (`GIT_CONFIG_GLOBAL=/dev/null` or an empty temp file on Windows, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_COUNT=0`, `GIT_CEILING_DIRECTORIES`). It asserts at runtime that every brain location reported by `edu brain status --json` stays inside the temp root, pins subprocess `Date` to `2026-12-25T00:00:00.000Z` via `bench/freeze-clock.mjs` so `edu brain maintain` never drifts over time, asserts `!res.isError` on every MCP tool call, and deletes its temp workspace on exit.

### Corpus & Query Design

- **Corpus (`bench/corpus/`):** 50 synthetic Markdown notes for a fictional SaaS observability company (**Northwind Telemetry** — zero real personal or employer data):
  - **18 canonical notes** (`1-canonical/`): 2 identity/charter, 6 service domains, 4 engineering standards, 3 people, 2 team preferences, 1 glossary.
  - **24 transitive notes** (`3-transitive/`): 10 decisions (**7 active**, **2 superseded**, **1 reverted**), 8 lessons/postmortems (6 proven, 2 candidate), 3 open hypotheses, 3 pending commitments.
  - **8 episodic notes** (`2-episodic/`): closed session logs, load tests, and game-day drills.
  - Total raw size: **41,867 bytes** / **41,843 chars** / **4,894 words** / **10,461 estimated tokens** (`Math.ceil(chars / 4)`).
- **Queries (`bench/queries.json`):** 20 labeled queries across 4 categories:
  - `exact_keyword` (5): direct service/technology keywords.
  - `conceptual_synonym` (6): paraphrases, symptom descriptions, and 1 cross-language Spanish query targeting English notes.
  - `decision_history` (5): active vs superseded/reverted decisions, lessons, and pending commitments.
  - `negative_out_of_scope` (4): topics absent from the corpus (`relevantIds: []`).
- **Naive Baseline:** Case-insensitive substring/grep-style scan reading the same 50 raw `.md` files per query, stripping common English/Spanish stopwords, ranking by distinct matched terms then total occurrences, returning top 5. No BM25 IDF weighting, no stemming, no ES↔EN concept bridge, and no lifecycle filtering.
- **Order Independence:** Recall quality is measured against `edu mcp --readonly` (which records zero usage exposure in `.edu-local/usage.json`), and cold CLI latency resets `.edu-local/usage.json` before each query so earlier queries never bias later rankings. CLI and MCP top-5 outputs are asserted identical for all 20 queries.

---

## Measured Results (Local Run)

### 1. Time-to-First-Use (50-Note Corpus, Cold Throwaway Brain)

| Step | Measured Time (ms) |
|---|---:|
| Cold `edu init --name Northwind` | 219.2 |
| Copy 50 synthetic Markdown notes into `.edu/brain/` | 26.6 |
| Index & catalog build (`edu brain maintain`) | 262.3 |
| First `edu brief` | 160.9 |
| First `edu brain recall` (limit 5, JSON) | 136.4 |
| **Total Time-to-First-Use** | **805.4** |

All 50 notes passed schema validation (`edu brain status --json` reported `total: 50`, 0 quarantined files), and all resolved brain roots were verified to stay inside the throwaway temp directory.

### 2. Recall Quality & Latency (Edu v8 vs Naive Substring Baseline)

> **Precision@5 ceiling note:** Because each of the 16 positive queries has 1 or 2 relevant ground-truth notes out of 50, the maximum theoretically achievable standard `P@5 = |top5 ∩ R| / 5` on this query set is **26.3%** (`0.2625`).

| System | P@5 (max 26.3%) | R@5 | MRR | Neg. Rejection (4 queries) | Superseded/Reverted Leaks | p50 (ms) | p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Edu v8 (`edu_recall`, MCP stdio `--readonly`)** | **23.8%** | **93.8%** | **1.000** | 25.0% (14 FP hits) | **0** | **2.59** | **3.77** |
| Naive substring baseline (grep-style disk scan) | 22.5% | 90.6% | 0.844 | **50.0%** (10 FP hits) | 5 | 4.86 | 8.17 |
| *Edu v8 cold CLI subprocess (`dist/cli.js brain recall`)* | *23.8%* | *93.8%* | *1.000* | *25.0% (14 FP hits)* | *0* | *134.43* | *177.68* |

#### Per-Category Breakdown

| Category | Queries | Edu v8 R@5 | Edu v8 MRR | Edu v8 Leaks | Naive R@5 | Naive MRR | Naive Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|
| `exact_keyword` | 5 | 100.0% | 1.000 | 0 | 100.0% | 1.000 | 1 |
| `conceptual_synonym` | 6 | 83.3% | 1.000 | 0 | 75.0% | 0.750 | 1 |
| `decision_history` | 5 | 100.0% | 1.000 | 0 | 100.0% | 0.800 | 3 |
| `negative_out_of_scope` | 4 | — (25.0% rej.) | — | 0 | — (50.0% rej.) | — | 0 |

#### Key Observed Behaviors (From Per-Query Trace)

1. **Lifecycle filtering prevents stale-decision hallucinations:** On `q13` (*"what JWT signing algorithm did we choose for Kestrel service tokens"*), naive substring search ranked the **superseded** `D-hs256-shared-secret-tokens` at **#1** ahead of the active `D-ed25519-jwt-signing-in-kestrel`. Across all 20 queries, naive search leaked retired/superseded notes in 5 queries (`q04`, `q07`, `q12`, `q13`, `q14`); Edu v8 leaked **0** because `isOperationalNote()` excludes `superseded` and `reverted` decisions from default operational recall.
2. **Bilingual concept bridge beats literal grep:** On `q10` (*"que decidimos sobre almacenamiento columnar para consultas rapidas"*), Edu v8 ranked `D-use-clickhouse-for-harbor-rollups` at **#1** via its ES↔EN concept bridge; naive substring scored **0.000** (missed both relevant notes).
3. **Episodic down-weighting prioritizes distilled lessons:** On `q09` (*"stopping noisy pages when network packets briefly drop"*), Edu v8 ranked the proven postmortem `L-postmortem-2026-09-cinder-alert-fatigue` at #1, whereas naive search put the monthly retro session ahead of the lesson.
4. **Honest misses on lexical-only recall:** Edu v8 missed the second relevant note on `q10` (`K-harbor-query-engine`) and `q11` (`2026-11-25-harbor-partition-ttl-migration-a7b8c9d0`, where the note says *"declarative 90-day partition TTLs"* instead of *"purging expired rows"*).
5. **Honest weakness on negative queries:** Edu v8 only returned empty results on `q19` (*SwiftUI visionOS RealityKit spatial anchoring*). On `q17`, `q18`, and `q20`, single generic/stemmed words (`policy`, `quota`, `caching -> cach -> cache`) matched unrelated notes because `edu_recall` currently applies no minimum BM25/coverage cutoff.

### 3. Session Brief Token Cost & Compression Ratio

| Context Payload | Characters | Words | Est. Tokens (`chars / 4`) | Compression Ratio | Token Reduction |
|---|---:|---:|---:|---:|---:|
| Full 50-note corpus dump | 41,843 | 4,894 | 10,461 | 1.00x | 0.0% |
| `edu brief` (default 2,400-token budget) | 8,565 | 1,093 | 2,142 | **4.88x** | **79.5%** |
| `edu brief "ClickHouse Keeper split-brain"` | 9,164 | 1,148 | 2,291 | **4.57x** | **78.1%** |

### 4. MCP Transport Latency: Stdio vs Streamable HTTP (`edu mcp --http`)

Both transports ran against the exact same 50-note brain (`--readonly`, 5 warmup calls each, alternating tool invocations on `127.0.0.1`):

| MCP Tool | Samples | Stdio p50 (ms) | Stdio p95 (ms) | HTTP p50 (ms) | HTTP p95 (ms) | HTTP Overhead p50 | HTTP Overhead p95 |
|---|---:|---:|---:|---:|---:|---:|---:|
| `edu_recall` | 40 | 2.43 | 4.11 | 3.57 | 5.96 | **+1.14 ms** | **+1.85 ms** |
| `edu_brief` | 20 | 8.61 | 10.18 | 15.45 | 19.24 | **+6.84 ms** | **+9.06 ms** |

Streamable HTTP adds ~1.1 ms median overhead on `edu_recall` and ~6.8 ms median overhead on `edu_brief` (reflecting HTTP framing and the larger ~8.5 KB brief payload), keeping both tools under 20 ms at p95 on loopback. Every sample was asserted error-free (`!res.isError`) and raw sample arrays are preserved in [`bench/results.json`](../bench/results.json).

---

## Install Steps Comparison (Verified from Official Docs)

> The counts below reflect documented install paths to reach a working local MCP connection as of December 2026 (no fabricated setup timings).

| System | Primary Local Setup Path | Documented Steps | External Services Required Locally |
|---|---|---:|---|
| **Edu v8 (Desktop)** | Double-click `edu.mcpb` bundle (`npm run build:mcpb`) | **1** | None (Node 22+) |
| **Edu v8 (Multi-CLI)** | `curl -fsSL .../install.sh \| bash` (installs + runs `edu setup`) | **1** | None (Node 22+) |
| **Edu v8 (Workspace)** | `edu init` | **1** | None (Node 22+) |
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
| **Remote HTTP + Auth / OAuth** | **Yes** — Streamable HTTP (`edu mcp --http`), fail-closed loopback, Bearer token, `--readonly`/`--write-folders`, RFC 9728 metadata (full OAuth 2.1 in W3-1) | **Cloud-hosted** — HTTP + OAuth/API keys via Basic Memory Cloud; local is stdio | **Yes** — FastAPI REST + OpenMemory MCP endpoints; SSO on Enterprise | **Yes** — App Server / WebSockets / API keys; SSO on Teams/Enterprise | **Partial** — Reference MCP server ships without built-in auth/rate limiting | **Local HTTP only** — Bun worker on `localhost:37777` | **Yes** — Built-in OAuth 2.1 provider (`MCP_AUTH_TOKEN`) + `/mcp` endpoint over HTTPS/Docker |
| **Offline Capability** | **100% offline** — deterministic BM25 + ES↔EN concept bridge, zero models or API keys | **100% offline** locally | Only with local Ollama + local Qdrant/Postgres | Offline with local LLM runtime | Requires local LLM/embedding server for ingestion | **Offline** when configured with local provider/embeddings | **100% offline** in filesystem mode |
| **Memory Governance & Epistemics** | **Strong:** 3 tiers (canonical/episodic/transitive), claim bands (`verified`/`inferred`/`hypothesis`), human approval for canonical notes, superseded filtering | User + AI co-editable Markdown notes; no built-in claim-band approval gate | Automated LLM fact extraction & consolidation | Agent self-editing core memory blocks | Automated temporal entity/edge extraction & fact invalidation | Passive hook capture + LLM compression into progressive disclosure layers | Direct vault CRUD + attachment handling; no memory governance model |
| **Monthly Cost** | **$0** (MIT, self-hosted / Git sync) | **$0** local; Cloud: **$19/mo** Solo/Duo, **$99/mo** Pro, **$249/mo** Business | **$0** self-hosted (+ infra/LLM tokens); Cloud free tier (BYOK up to 50k adds/mo) + custom Enterprise | **$0** self-hosted (+ LLM tokens); Cloud: **$0** Free (3 agents), **$20/mo** Pro/API | **$0** OSS (+ graph DB hosting & LLM/embedding API tokens) | **$0** OSS (+ LLM provider tokens used for compression) | **$0** OSS (+ optional VPS/Fly.io hosting ~$5–$10/mo if always-on) |

---

## Honest Weaknesses of Edu v8 (Where Competitors Win Today)

An honest benchmark must highlight where Edu v8 loses today and what to build next:

1. **No Dense Vector / Semantic Embeddings (`Mem0`, `Graphiti`, `Letta`, `claude-mem` win here):**
   Edu v8 intentionally uses zero-dependency lexical BM25 + stemming + a curated ES↔EN concept bridge so it works 100% offline in <2 ms with zero model downloads. The tradeoff showed up directly in our corpus: on `q11` (*"purging expired analytics rows"* vs *"declarative 90-day partition TTLs"*) and `q10` (Spanish query), Edu missed secondary relevant notes that shared meaning without overlapping stems. Adding an optional, local-only hybrid vector index (e.g., opt-in SQLite + small local embedding model) would close this gap while keeping zero-dependency BM25 as the instant default.
2. **No Minimum Confidence Floor on Out-of-Scope Queries (Measured Weakness):**
   In our run, Edu v8 returned 14 false-positive hits across 3 of 4 negative queries (25.0% rejection vs 50.0% for naive substring search) because matching a single common stem (`cache`, `policy`, `quota`) still emits up to `limit` hits. Adding a minimum normalized BM25 / query-coverage floor (or tagging low-coverage hits explicitly as weak matches) is a low-risk, high-impact improvement.
3. **No Temporal Entity-Relationship Graph (`Graphiti / Zep` wins here):**
   Edu models note relationships via `[[wikilinks]]`, `supersedes`/`superseded_by`, and three tiers, which is easy for humans to inspect in Obsidian—but it cannot execute multi-hop temporal graph traversals (*"what was true about entity X between date A and date B?"*) the way Graphiti/Zep can over FalkorDB or Neo4j.
4. **No Passive Background Capture Daemon (`claude-mem` wins on zero-effort capture):**
   `claude-mem` hooks every Claude Code tool invocation passively through a background Bun worker and compresses transcripts automatically. Edu v8 relies on explicit `edu_remember` calls and `edu_session_close` summaries—producing cleaner, lower-noise curated memory, but risking missed insights if an agent forgets to record them.
5. **No Turnkey Managed Cloud or E2E CouchDB LiveSync (`Basic Memory Cloud` and `obsidian-sync-mcp` win on mobile/always-on sync):**
   Basic Memory Cloud offers $19/month cross-device mobile/web sync out of the box, and `obsidian-sync-mcp` reads E2E-encrypted Obsidian vaults from CouchDB 24/7 even when the user's laptop is asleep. Edu v8 currently relies on GitHub sync (`edu sync`) plus self-hosting `edu mcp --http` (e.g., over Tailscale or a reverse proxy).
6. **Built-in OAuth 2.1 Authorization Server Still in Progress (`obsidian-sync-mcp` ships it today):**
   On this base branch (`feat/v8-packaging-mcpb`), `edu mcp --http` enforces loopback binding, Host/Origin checks, profile isolation, Bearer tokens, and RFC 9728 Protected Resource Metadata discovery, while full built-in OAuth 2.1 (PKCE S256, DCR, consent UI, refresh rotation) is being completed in Wave 3 Slice W3-1 (`feat/v8-oauth21`).
7. **Cold CLI Subprocess Latency (~134 ms p50):**
   While persistent MCP calls take **2.43–3.57 ms p50**, non-MCP hosts calling `edu brain recall` as a fresh Node subprocess pay ~134 ms per call in V8 startup + ESM loading.

---

## Sources Verified for Competitive Comparison

- **Basic Memory:** https://github.com/basicmachines-co/basic-memory · https://basicmemory.com
- **Mem0 / OpenMemory:** https://github.com/mem0ai/mem0 · https://mem0.ai
- **Letta:** https://github.com/letta-ai/letta · https://github.com/letta-ai/letta-code
- **Graphiti / Zep:** https://github.com/getzep/graphiti · https://www.getzep.com
- **claude-mem:** https://github.com/thedotmack/claude-mem · https://claude-mem.ai
- **obsidian-sync-mcp:** https://github.com/es617/obsidian-sync-mcp
