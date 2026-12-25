# Edu

**The portable brain for your coding agents.**

[Español](docs/README.es.md) · [Architecture](docs/ARCHITECTURE.md) · [Upgrade 7→8](docs/MIGRATION-7-to-8.md) · [Guides](docs/guides/) · [Changelog](CHANGELOG.md)

Well-designed AI elevates people rather than replacing them, and the last mile of data is a decision, not a dashboard. Edu is **both** a universal MCP server and thin host plugins: MCP gives every agent (local, mobile, or cloud) the same door to your Markdown brain, while thin plugins add native skills, session lifecycle hooks, and local packaging so you never hand-edit configs on every machine. Plain Markdown and Git stay the source of truth — zero databases, zero vendor lock-in.

## Three-Layer Architecture

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  LAYER 3 — THIN HOST PLUGINS & BUNDLES (native UX, zero manual config)  │
│  Claude Desktop (.mcpb) · Claude Code · Codex · agy · Gemini · Pi · OC  │
├─────────────────────────────────────────────────────────────────────────┤
│  LAYER 2 — UNIFIED MCP SERVER (`edu mcp`, one server, two transports)   │
│  Local stdio (`edu mcp`)  ·  Remote Streamable HTTP (`edu mcp --http`)  │
│  Bearer auth / OAuth 2.1 · --readonly default · --write-folders         │
│  Tool profiles: memory (12 tools) | full (21 tools, including crew)     │
├─────────────────────────────────────────────────────────────────────────┤
│  LAYER 1 — PORTABLE BRAIN (local-first Markdown vault + Git)            │
│  YAML frontmatter + [[wikilinks]] · Obsidian-native · keep-both Git sync│
│  Hard profile isolation: personal vs work — never mixed                 │
└─────────────────────────────────────────────────────────────────────────┘
```

Deep dive: [Architecture](docs/ARCHITECTURE.md).

## 60-Second Quickstart

Install the `edu` CLI first (Node.js ≥ 22; installer verifies `SHA256SUMS` and never uses `sudo`):

```bash
# macOS / Linux
curl -fsSL https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.sh | bash

# Windows (PowerShell)
irm https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.ps1 | iex
```

Then connect your host:

### 1. Claude Code

```text
/plugin marketplace add EduardoMoraga/edu
/plugin install edu@edu
```

Manual plugin installation is incomplete on its own: run `edu setup` afterward to initialize `~/.edu` and verify with `edu doctor`. Includes skills, session hooks, MCP, and the live [Edu Deck](docs/guides/claude-code-deck.md).

### 2. Claude Desktop (`.mcpb` local bundle)

Build the self-contained Desktop bundle from source with `npm run build:mcpb` (outputs `dist/edu.mcpb`) and open `dist/edu.mcpb` in Claude Desktop. Set your optional `edu_home` and `profile` once — works 100% offline over `stdio`.

### 3. Codex CLI, Antigravity (`agy`), and Gemini CLI

```bash
# Codex CLI
codex plugin marketplace add EduardoMoraga/edu
codex plugin add edu@edu
edu setup

# Antigravity (agy)
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```

- **Codex non-default home/profile:** pin `--home` and `--profile` on `edu mcp` in `${CODEX_HOME:-$HOME/.codex}/config.toml` while keeping `env_vars` (including `EDU_CREW_JOB`) and `env = { EDU_AGENT = "codex" }` (see the [Migration Guide](docs/MIGRATION-7-to-8.md#3-switch-codex-to-explicit---home-and---profile)).
- **Gemini CLI:** copy and adapt the starter extension manifest at [templates/gemini-extension.json](templates/gemini-extension.json) (`contextFileName: "EDU.md"`, `edu mcp` over `stdio`, and bundled `skills/`).
- Also supported out of the box: [Pi](docs/guides/pi.md), [OpenCode](docs/guides/opencode.md), [Hermes](docs/guides/hermes.md), and hosts without MCP via [CLI doors](docs/guides/without-mcp.md).

### 4. Remote Access over Streamable HTTP (Tailscale or HTTPS + OAuth 2.1)

Serve your personal vault to agents on your tailnet devices (MacBook, Omarchy, Mac mini, FFM, iPhone over Tailscale) — `--readonly` by default (8 read-only tools in `full`, 6 in `memory`, excluding `edu_crew_status`/`edu_crew_result`; `edu_project_use` is always locked on HTTP). Non-loopback binds require `--allow-remote` plus either a static Bearer token (`EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`, ≥ 32 chars) or built-in OAuth 2.1 (`--oauth --oauth-issuer <https-origin>`).

```bash
# Direct Tailscale IP with static Bearer token (read-only by default)
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host "$(tailscale ip -4)" --allow-remote

# Built-in OAuth 2.1 behind a TLS proxy (e.g. tailscale serve) for cloud/web connectors
edu mcp --http --oauth --oauth-issuer https://edu.example.ts.net
```

Open any connected agent and ask: **"what do you remember?"** — Edu answers from your brain with decision-ready context (`edu_brief`; over `--http`, Edu also auto-loads workspace `EDU.md` into MCP's `initialize` `instructions` response field, whereas `stdio` requires explicit `--instructions <path>`).

## Three Core Verbs

| Command | What it does |
|---|---|
| `edu join <repo-url>` | Attach an **empty or verified same-profile `EDU_HOME`** to its matching brain repo (never reuse another profile's home, or `join` can import its local notes into the wrong repo): `EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` or `EDU_HOME="/path/to/cheil-home" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO`. |
| `edu mcp` | Serve the brain over local `stdio` (default) or remote Streamable HTTP (`--http`), with `--home`, `--profile`, `--readonly`, `--readwrite`, `--write-folders` (`EDU_MCP_WRITE_FOLDERS`), and `--oauth`. |
| `edu sync` | Commit, rebase, and push your Markdown vault with Git. Regenerated indexes never block sync; real conflicts keep both sides. |

### Progressive Disclosure

Start with the three verbs above; unlock more only when you need it:

- **Multi-agent Crew & Orchestration:** delegate tasks or cross-vendor read-only reviews (`edu crew`, `edu run`, `edu route`) with spec approval before building. See [Architecture §5](docs/ARCHITECTURE.md#5-how-the-pieces-work-together).
- **Evidence & Claim Bands (H0–H3):** every transitive note (`D-` decision, `H-` hypothesis, `C-` commitment, `L-` lesson) carries a claim band (`verified`, `inferred`, `hypothesis`), while workspace checks (`edu checks`), episode metrics (`edu metrics`), and temporary-brain retrieval benchmarks (`edu bench`) measure results deterministically. See [Measurement](docs/guides/measurement-2.1.md) and [Learning](docs/guides/learning-2.0.md).
- **Live Edu Deck:** watch active agents, brain state, tokens, and approval gates inside [Claude Code](docs/guides/claude-code-deck.md), [Pi](docs/guides/pi.md), or [OpenCode](docs/guides/opencode.md), or in a terminal with `edu deck` and `edu watch`.
- **Obsidian as a Window:** run `edu vault` to link registered brains into `~/EduVault` without copying notes, or `edu create <files> --name <agent>` to turn documents into an Obsidian-ready workspace.
- **Host Guides:** [Claude Code](docs/guides/claude-code.md) · [Codex](docs/guides/codex.md) · [Pi](docs/guides/pi.md) · [OpenCode](docs/guides/opencode.md) · [Antigravity](docs/guides/antigravity.md) · [Without MCP](docs/guides/without-mcp.md) · [Agent Identity](docs/guides/agent-identity.md).

## Safety & Ownership

- **Hard profile isolation:** `personal` and `cheil` profiles bind separate homes, brains, schedulers, and Git remotes, and `--http` refuses `cheil` profiles unless `--allow-cheil-http` is passed explicitly. As a deployment requirement, always run separate processes, tokens, and remote endpoints per profile.
- **Fail-closed remote access:** `edu mcp --http` binds `127.0.0.1` and enforces a loopback guard with `403`: `Host` must be loopback (or the configured `--oauth-issuer` hostname behind a TLS proxy), and `--cors-origin <origin>` admits one exact browser `Origin` only (never `*`; `Host` still must be loopback or the issuer hostname). It runs `--readonly` by default. Non-loopback binds require `--allow-remote` plus a constant-time verified Bearer token (`EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`) or `--oauth --oauth-issuer`. Opt-in writes (`--readwrite`) can confine note files to brain-relative folders with `--write-folders` / `EDU_MCP_WRITE_FOLDERS` (e.g. `2-episodic,3-transitive`); brain bookkeeping still writes, while unconfineable tools (crew/orchestration) are refused.
- **Human approval on canonical memory:** `edu_propose_canonical` creates proposals; stable truth changes only when you approve it (`edu brain approve`). Autonomy has an explicit global ceiling (`~/.edu/config.json`).
- **Quality hooks OFF by default:** standard host plugins stay lightweight with zero surprise formatters or shell guards. Enable per trusted repo only when desired ([Quality Hooks](docs/guides/quality-hooks.md)).
- **Own your memory forever:** plain Markdown + YAML frontmatter + Git. No external database, no telemetry, reversible installs (`edu uninstall`), and by default uninstall keeps your brain (`~/.edu`, `.edu/`) intact unless you explicitly confirm `--purge-brain`.

## Upgrading, Uninstalling & Contributing

```bash
edu update                     # verify SHA256SUMS and install the latest GitHub release
edu uninstall --scope global   # reverse everything edu setup wrote; never deletes your brain
```

- **Upgrading from v7.1?** Zero vault format changes — read the [7.1 → 8.0 Migration Guide](docs/MIGRATION-7-to-8.md) (resolve your vault with `edu sync --status --json` and back up first).
- **Building from source?** See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License:** [MIT](LICENSE) © Eduardo Moraga
