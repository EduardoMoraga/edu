<div align="center">

<img src="docs/media/hero-banner.png" alt="Edu v8 — The Portable Brain for Your AI Agents" width="100%" />

# Edu v8

**The portable open-source second brain for your AI agents.**

Plain Obsidian Markdown + Git. Zero databases. Zero Docker. Zero vendor lock-in.

**English** · [Español](docs/README.es.md)

[![CI](https://github.com/EduardoMoraga/edu/actions/workflows/ci.yml/badge.svg)](https://github.com/EduardoMoraga/edu/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22-339933.svg)](package.json)
[![Tests](https://img.shields.io/badge/Tests-2%2C926%20passing-22c55e.svg)](#verified-benchmarks)
[![Recall p50](https://img.shields.io/badge/Recall%20p50-2.62%20ms-38bdf8.svg)](#verified-benchmarks)
[![Cold Start](https://img.shields.io/badge/Cold%20Start-668%20ms-f59e0b.svg)](#verified-benchmarks)

[Quickstart](#-60-second-quickstart) · [Portable MCP](#-portable-mcp-local-tailscale--oauth-21) · [Architecture](#-architecture--flows) · [Benchmarks](#-verified-benchmarks) · [Compare](#-how-edu-compares) · [Upgrade 7→8](docs/MIGRATION-7-to-8.md) · [FAQ](#-faq)

</div>

---

<div align="center">

<img src="docs/media/edu-v8-demo.gif" alt="Edu v8 Live Demo — Multi-Agent Brain, 2.62 ms Recall, Out-of-Scope Rejection, Portable MCP" width="88%" />

*Real Edu v8 CLI & MCP on a 50-note synthetic brain: `edu brief` (4.88× fewer tokens), ranked recall with `[verified]` claim bands, honest out-of-scope rejection, and fail-closed Streamable HTTP.*

</div>

### 🎬 Watch the 67-second tour

https://github.com/user-attachments/assets/0d2bbc99-38e3-47dd-ad64-d8ea443fdb79

<sub>Versión en español: [docs/README.es.md](docs/README.es.md#-mira-el-recorrido-de-67-segundos)</sub>


---

## Why Edu?

Every AI tool forgets you the moment you switch apps or machines.

Most memory systems trap your knowledge inside a vector database, a Docker stack, or a paid cloud API.

**Edu takes the opposite bet:**

- **Plain Markdown + Git.** Your brain is an Obsidian-native folder of Markdown files with YAML frontmatter and `[[wikilinks]]`. You can read, edit, and back it up forever.
- **One brain, every agent.** Connect Claude Code, Claude Desktop, Codex CLI, Gemini CLI, Antigravity (`agy`), Grok, OpenCode, Pi, Cursor, and mobile/web connectors to the exact same memory.
- **Fast without infrastructure.** Starts cold in **668 ms**. Answers recall in **2.62 ms p50**. Uses **0 databases**, **0 Docker containers**, and **0 API keys**.
- **Knows when it does not know.** Rejects **90.0%** of held-out off-topic queries instead of flooding your agent with noisy false hits.
- **Safe by default.** Remote HTTP is **read-only** and **fail-closed**. Personal and work profiles never mix.

---

## 🏗 Architecture & Flows

### 1. Three-Layer Architecture

Edu is **both** a universal MCP server and thin native host plugins. MCP gives every agent the same door to your brain. Thin plugins add native skills, session hooks, and one-click packaging so you never hand-edit configs on every machine.

```mermaid
flowchart TB
    subgraph L3["Layer 3 — Thin Host Plugins & Bundles (Native UX)"]
        CC["Claude Code"]
        CD["Claude Desktop (.mcpb)"]
        CX["Codex CLI"]
        GM["Gemini CLI / agy"]
        OT["Grok · OpenCode · Pi · Cursor"]
    end

    subgraph L2["Layer 2 — Unified MCP Server (edu mcp)"]
        STDIO["Local stdio<br/>edu mcp"]
        HTTP["Remote Streamable HTTP<br/>edu mcp --http"]
        GUARD["Fail-Closed Security<br/>--readonly default · Bearer / OAuth 2.1<br/>memory (12 tools) | full (21 tools)"]
    end

    subgraph L1["Layer 1 — Portable Brain (Local-First Markdown + Git)"]
        VAULT["Obsidian Markdown Vault<br/>YAML frontmatter + [[wikilinks]]<br/>Claim bands: verified · inferred · hypothesis"]
        GIT["Conflict-Safe Git Sync<br/>edu sync (keep-both)"]
        ISO["Hard Profile Isolation<br/>Personal vs Work — Never Mixed"]
    end

    L3 --> STDIO
    L3 --> HTTP
    STDIO --> GUARD
    HTTP --> GUARD
    GUARD --> VAULT
    VAULT <--> GIT
    VAULT --- ISO
```

Deep dive: [Architecture](docs/ARCHITECTURE.md).

### 2. How Memory Flows Across Agents & Devices

Start a decision on your MacBook with Claude Code. Continue on Linux with Codex or OpenCode. Check it from Claude on your phone over Tailscale. Every device reads the same Markdown truth.

```mermaid
flowchart LR
    MAC["MacBook<br/>Claude Code · Desktop · Cursor"] -->|stdio| BRAIN[("Markdown Brain<br/>Obsidian + Git")]
    LIN["Linux / Omarchy<br/>Codex · Grok · OpenCode"] -->|edu sync| BRAIN
    WIN["Windows / Work PC<br/>Isolated Work Profile"] -.->|Separate Repo & Home| WORK[("Work Brain<br/>Strict Isolation")]
    MOB["Phone / Web<br/>Claude Mobile & Cloud"] -->|"HTTPS + OAuth 2.1<br/>or Tailscale + Bearer"| MCP["edu mcp --http<br/>(--readonly default)"]
    MCP --> BRAIN
```

### 3. Conflict-Safe Git Sync (`edu sync`)

Regenerated index files never block a sync. Real note edits on two machines never destroy your work — Edu keeps both sides so you choose calmly.

```mermaid
sequenceDiagram
    participant Agent as Agent / Obsidian
    participant Local as Local Vault (.edu/brain)
    participant Sync as edu sync
    participant Remote as Private Git Remote

    Agent->>Local: Write Markdown note + YAML frontmatter
    Sync->>Local: Rebuild derived indexes (0-index/)
    Sync->>Local: Commit local changes
    Sync->>Remote: Fetch & rebase
    alt Derived index conflict
        Sync->>Local: Auto-regenerate cleanly
    else Real note conflict
        Sync->>Local: Keep both versions (zero data loss)
    end
    Sync->>Remote: Push synced vault
```

### 4. Fail-Closed Security & Profile Isolation

```mermaid
flowchart LR
    REQ["Incoming HTTP Request"] --> BIND{"Loopback or<br/>--allow-remote?"}
    BIND -->|No| DENY1["403 Forbidden"]
    BIND -->|Yes| AUTH{"Valid Bearer Token<br/>or OAuth 2.1?"}
    AUTH -->|No| DENY2["401 Unauthorized"]
    AUTH -->|Yes| PROF{"Profile == work/cheil<br/>without --allow-cheil-http?"}
    PROF -->|Yes| DENY3["Refused at Startup"]
    PROF -->|No| MODE{"--readonly (default)<br/>or --readwrite?"}
    MODE -->|--readonly| RO["Read-Only Recall & Brief<br/>(6 memory / 8 full tools)"]
    MODE -->|--readwrite| WF["Confined to --write-folders<br/>Canonical changes need<br/>human approval (edu brain approve)"]
```

---

## ⚡ 60-Second Quickstart

### Step 1 — Install the `edu` CLI

Requires **Node.js ≥ 22**. The installer verifies `SHA256SUMS` and never uses `sudo`.

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.sh | bash

# Windows (PowerShell)
irm https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.ps1 | iex
```

### Step 2 — Connect Your Host

#### Claude Code
```text
/plugin marketplace add EduardoMoraga/edu
/plugin install edu@edu
```
Run `edu setup` afterward to initialize `~/.edu` and verify with `edu doctor`. Includes skills, session hooks, MCP, and the live [Edu Deck](docs/guides/claude-code-deck.md).

#### Claude Desktop (`.mcpb` one-click bundle)
Build the self-contained Desktop bundle from source with `npm run build:mcpb` (outputs `dist/edu.mcpb`) and open `dist/edu.mcpb` in Claude Desktop. Set your optional `edu_home` and `profile` once — runs 100% offline over `stdio`.

#### Codex CLI & Antigravity (`agy`)
```bash
# Codex CLI
codex plugin marketplace add EduardoMoraga/edu
codex plugin add edu@edu
edu setup

# Antigravity (agy)
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```
- **Manual plugin installation** still requires you to run `edu setup` once so Edu initializes your brain and host configuration.
- **Codex custom home/profile:** pin `--home` and `--profile` on `edu mcp` in `${CODEX_HOME:-$HOME/.codex}/config.toml` while keeping `env_vars` (including `EDU_CREW_JOB`) and `env = { EDU_AGENT = "codex" }`. See the [Migration Guide](docs/MIGRATION-7-to-8.md#3-switch-codex-to-explicit---home-and---profile).

#### Gemini CLI, Grok, Cursor, Pi, OpenCode & Others
- **Gemini CLI:** adapt the starter extension manifest at [templates/gemini-extension.json](templates/gemini-extension.json) (`contextFileName: "EDU.md"`, `edu mcp` over `stdio`, and bundled `skills/`).
- **Other hosts:** [Pi](docs/guides/pi.md) · [OpenCode](docs/guides/opencode.md) · [Hermes](docs/guides/hermes.md) · [Without MCP (CLI doors)](docs/guides/without-mcp.md). Any MCP-capable host (Grok, Cursor, Windsurf, etc.) connects directly to `edu mcp`.

### Step 3 — Test It

Open any connected agent and ask:

> **"What do you remember?"**

Edu returns a compact, decision-ready briefing (`edu_brief`) straight from your Markdown vault.

---

## 🌐 Portable MCP: Local, Tailscale & OAuth 2.1

One command (`edu mcp`) serves your brain locally or across all your devices.

| Mode | Command | Best For |
|---|---|---|
| **Local stdio** | `edu mcp` | Local desktop & terminal agents (zero network exposure) |
| **Tailscale + Bearer** | `edu mcp --http --host "$(tailscale ip -4)" --allow-remote` | Private tailnet across MacBook, Linux, Windows & iPhone |
| **HTTPS + OAuth 2.1** | `edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net` | Claude mobile, Claude web, and cloud MCP connectors |

```bash
# 1. Private Tailscale endpoint with static Bearer token (read-only by default)
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host "$(tailscale ip -4)" --allow-remote

# 2. Built-in OAuth 2.1 behind a TLS proxy (e.g. tailscale serve) for mobile & web
edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net
```

**Key HTTP guarantees:**
- **`--readonly` by default:** exposes 8 read-only tools in `full` (6 in `memory`, excluding `edu_crew_status`/`edu_crew_result`). `edu_project_use` is always locked on HTTP.
- **Auto-loaded instructions:** over `--http`, Edu auto-loads workspace `EDU.md` into MCP's `initialize` `instructions` field (on `stdio`, pass `--instructions <path>` explicitly).
- **Strict loopback & CORS guard:** binds `127.0.0.1` by default and rejects invalid `Host` headers with `403`. `--cors-origin <origin>` admits one exact browser origin only (never `*`).
- **Confined writes when opted in:** passing `--readwrite` with `--write-folders` / `EDU_MCP_WRITE_FOLDERS` (e.g. `2-episodic,3-transitive`) confines note writes to those folders and refuses unconfineable crew/orchestration tools.

---

## 📊 Verified Benchmarks

Every number below comes from **5 independent runs** of `bench/run.ts` on an Apple M3 Pro (18 GB RAM, Node `v22.22.3`) against a fixed 50-note synthetic engineering brain (**Northwind Telemetry**, 10,461 approx. tokens, 30 labeled queries). Full methodology and raw per-run latency arrays live in `docs/BENCHMARK.md`.

| Metric | Edu v8 (MCP stdio `--readonly`) | Naive Grep Baseline | Why It Matters |
|---|---:|---:|---|
| **Cold start to first recall** | **668 ms** *(661.7–861.0 ms)* | — | Zero DB, zero Docker, zero API keys |
| **Mean Reciprocal Rank (MRR)** | **1.000** | 0.844 | Best answer ranks #1 on every positive query |
| **Recall@5** | **93.8%** | 90.6% | Finds conceptual & decision notes reliably |
| **Superseded-decision leaks** | **0** | 6 | Agents never act on old, replaced decisions |
| **Out-of-scope rejection (held-out)** | **90.0%** *(3 FP)* | 0.0% *(47 FP)* | Says "no matching notes" instead of noise |
| **Recall latency (p50 median)** | **2.62 ms** *(1.80–3.09 ms)* | 5.31 ms | Instant retrieval inside every agent turn |
| **Streamable HTTP overhead (p50)** | **+0.76 ms** *(3.57 vs 2.75 ms)* | — | Remote portable MCP feels local |
| **Context compression (`edu brief`)** | **4.88×** *(79.5% fewer tokens)* | 1.00× | 10,461 → 2,142 approx. tokens per brief |
| **Automated test suite** | **2,926 tests passing** | — | Verified on macOS, Linux, and Windows CI |

---

## 🧭 How Edu Compares

Honest architectural comparison based on official project documentation (no fabricated competitor latency numbers):

| Capability | **Edu v8** | Mem0 | Letta (MemGPT) | Basic Memory | Graphiti | claude-mem |
|---|---|---|---|---|---|---|
| **Storage source of truth** | Plain Markdown + Git | Vector / Graph DB | Postgres / SQLite | Markdown + SQLite | Graph DB (Neo4j / FalkorDB) | SQLite / Chroma |
| **Requires DB / Docker / API keys** | **No (0)** | Usually yes | Yes | Local SQLite | Yes | Local DB |
| **Obsidian-native (`[[wikilinks]]`)** | **Yes** | No | No | Yes | No | No |
| **Multi-agent MCP + native plugins** | **Yes (7+ hosts + `.mcpb`)** | SDK / MCP | Agent runtime | MCP | MCP / SDK | Claude-focused |
| **Portable HTTP + built-in OAuth 2.1** | **Yes (fail-closed)** | Cloud / Self-host | Server API | Cloud / Local | Server API | Local |
| **Hard Personal vs Work isolation** | **Yes (enforced)** | Manual | Manual | Manual | Manual | Manual |
| **Human approval on canonical memory** | **Yes (`edu brain approve`)** | No | No | Manual edit | No | No |
| **License** | **MIT** | Apache-2.0 | Apache-2.0 | AGPL-3.0 | Apache-2.0 | AGPL-3.0 |

---

## 🔑 Three Core Verbs

Start with three commands. Unlock advanced workflows only when you need them.

| Command | What It Does |
|---|---|
| `edu join <repo-url>` | Attach an **empty or verified same-profile `EDU_HOME`** to its matching brain repo (never reuse another profile's home, or `join` can import local notes into the wrong repo): `EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` or `EDU_HOME="/path/to/work-home" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO`. |
| `edu mcp` | Serve the brain over local `stdio` (default) or remote Streamable HTTP (`--http`), with `--home`, `--profile`, `--readonly`, `--readwrite`, `--write-folders` (`EDU_MCP_WRITE_FOLDERS`), and `--oauth`. |
| `edu sync` | Commit, rebase, and push your Markdown vault with Git. Regenerated indexes never block sync; real conflicts keep both sides. |

### Progressive Disclosure

- **Multi-Agent Crew & Orchestration:** delegate tasks or cross-vendor read-only reviews across Claude, Codex, Gemini, and OpenCode.
- **Evidence & Claim Bands (H0–H3):** every transitive note (`D-` decision, `H-` hypothesis, `C-` commitment, `L-` lesson) carries a claim band (`verified`, `inferred`, `hypothesis`). Measure deterministically with `edu checks`, `edu metrics`, and `edu bench`. See [Measurement](docs/guides/measurement-2.1.md) and [Learning](docs/guides/learning-2.0.md).
- **Live Edu Deck:** monitor active agents, brain state, tokens, and approval gates inside [Claude Code](docs/guides/claude-code-deck.md), [Pi](docs/guides/pi.md), or [OpenCode](docs/guides/opencode.md), or in a terminal with `edu deck` and `edu watch`.
- **Obsidian as a Window:** run `edu vault` to link registered brains into `~/EduVault` without copying notes, or `edu create <files> --name <agent>` to turn documents into an Obsidian-ready workspace.
- **Host Guides:** [Claude Code](docs/guides/claude-code.md) · [Codex](docs/guides/codex.md) · [Pi](docs/guides/pi.md) · [OpenCode](docs/guides/opencode.md) · [Antigravity](docs/guides/antigravity.md) · [Without MCP](docs/guides/without-mcp.md) · [Agent Identity](docs/guides/agent-identity.md).

---

## 🔒 Safety & Ownership

- **Hard profile isolation:** `personal` and `cheil` profiles bind separate homes, brains, schedulers, and Git remotes. `--http` refuses `cheil` profiles unless `--allow-cheil-http` is passed explicitly. Always run separate processes, tokens, and remote endpoints per profile.
- **Human approval on canonical memory:** `edu_propose_canonical` creates proposals. Stable truth changes only when you approve it (`edu brain approve`). Autonomy has an explicit global ceiling (`~/.edu/config.json`).
- **Quality hooks OFF by default:** standard host plugins stay lightweight with zero surprise formatters or shell guards. Enable per trusted repo only when desired ([Quality Hooks](docs/guides/quality-hooks.md)).
- **Own your memory forever:** plain Markdown + YAML frontmatter + Git. Zero external database, zero telemetry, reversible installs (`edu uninstall`). By default, uninstall keeps your brain (`~/.edu`, `.edu/`) intact unless you explicitly confirm `--purge-brain`.

---

## 💡 Philosophy

> *"Well-designed AI elevates people rather than replacing them.*
> *The last mile of data is a decision, not a dashboard."*

Edu was built by **Eduardo Moraga** — an economist who codes — out of a simple frustration: switching between frontier models shouldn't mean starting from scratch or surrendering your memory to a proprietary cloud. Powerful systems should stay simple, inspectable, and yours.

---

## ❓ FAQ

<details>
<summary><strong>Does Edu work with my existing Obsidian vault?</strong></summary>

Yes. Edu stores notes as standard Markdown with YAML frontmatter and `[[wikilinks]]`. Run `edu vault` to link your brains into `~/EduVault` without duplicating files.
</details>

<details>
<summary><strong>Why no vector database or embeddings API?</strong></summary>

Vector databases add Docker containers, sync drift, API keys, and silent stale hits. Edu's deterministic BM25 + structured frontmatter + answer-coverage floor achieves **1.000 MRR**, **93.8% Recall@5**, **90.0% out-of-scope rejection**, and **2.62 ms p50** latency with zero external dependencies.
</details>

<details>
<summary><strong>Can I use Edu from Claude on my phone or browser?</strong></summary>

Yes. Run `edu mcp --http --oauth --oauth-issuer https://<your-https-host>` behind a TLS proxy (such as `tailscale serve`), or bind directly to your Tailscale IP with `EDU_MCP_TOKEN`. It starts `--readonly` by default.
</details>

<details>
<summary><strong>How do I keep personal and work knowledge strictly separated?</strong></summary>

Use separate `EDU_HOME` directories, separate Git repos, and separate profiles (`personal` vs work). Edu enforces hard profile isolation and refuses to serve work/cheil profiles over HTTP without `--allow-cheil-http`.
</details>

<details>
<summary><strong>Does Edu collect any telemetry or delete my notes on uninstall?</strong></summary>

Never. Zero telemetry. Running `edu uninstall --scope global` reverses every host config Edu wrote while keeping your Markdown brain untouched unless you explicitly pass `--purge-brain`.
</details>

---

## 🚀 Upgrading, Uninstalling & Contributing

```bash
edu update                     # verify SHA256SUMS and install the latest GitHub release
edu uninstall --scope global   # reverse everything edu setup wrote; never deletes your brain
```

- **Upgrading from v7.1?** Zero vault format changes — read the [7.1 → 8.0 Migration Guide](docs/MIGRATION-7-to-8.md) (check `edu sync --status --json` and back up first).
- **Building from source or contributing?** See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License:** [MIT](LICENSE) © Eduardo Moraga
