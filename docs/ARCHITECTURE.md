# Edu — Architecture (8.0)

Edu is a portable Markdown second brain and LLM-agnostic agent harness. One install gives every
supported host (Claude Code, Claude Desktop, Codex, Gemini CLI, Antigravity, Pi, OpenCode, and
remote mobile/web MCP clients) **an identity**, **a Markdown second brain that learns**, **a
unified MCP server (stdio + Streamable HTTP)**, **a context budget that respects the model**, **an
orchestrator** that works with one LLM and scales to a crew, and **live views** of agents, tokens,
cost and approvals.

This document describes the architecture and the code. The tables marked *checked* are compared
with the code by tests (`src/test-support/architecture.test.ts`,
`src/test-support/architecture-doc.test.ts`): when the code changes, the test names what to update
here.

## Overview: the three-layer portable brain

Edu is **both** an MCP server and a set of thin host plugins, structured in three layers where each
layer has one job:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│  LAYER 3 — THIN HOST PLUGINS & BUNDLES (native UX, zero manual config)  │
│  • Claude Desktop: .mcpb local bundle (`npm run build:mcpb` → dist/)    │
│  • Claude Code:    .claude-plugin/marketplace.json (skills, hooks, MCP) │
│  • Codex CLI:      .agents/plugins/marketplace.json (config + skills)   │
│  • Antigravity:    plugins/agy/ (MCP, rules, hooks, skills)             │
│  • Gemini CLI:     templates/gemini-extension.json (starter) + SKILL.md │
│  • Cursor / Pi / OpenCode / any CLI: AGENTS.md + SKILL.md + CLI doors   │
├─────────────────────────────────────────────────────────────────────────┤
│  LAYER 2 — UNIVERSAL MCP DOOR (`edu mcp`, one server, two transports)   │
│  • Local:  stdio (`edu mcp`, default)                                   │
│  • Remote: Streamable HTTP (`edu mcp --http`) over Tailscale / HTTPS    │
│    with Bearer tokens + built-in OAuth 2.1 / RFC 9728 discovery,        │
│    --readonly default, --write-folders / EDU_MCP_WRITE_FOLDERS,         │
│    `instructions` response field on `initialize`                        │
│  • Tool profiles: `memory` (12 tools) | `full` (21 tools, incl. crew)   │
├─────────────────────────────────────────────────────────────────────────┤
│  LAYER 1 — PORTABLE BRAIN (local-first Markdown vault + Git)            │
│  • Plain Markdown + YAML frontmatter (Obsidian-native, zero DB lock-in) │
│  • Git sync (`edu sync`, keep-both conflict safety, offline-first)      │
│  • Hard profile isolation: `personal` (`EduardoMoraga/edu-vault`) vs    │
│    `cheil` (`EduardoMCheil/cheil-vault`) — never mixed                  │
└─────────────────────────────────────────────────────────────────────────┘
```

### Why MCP + thin plugins + Markdown/Git

- **MCP is the universal door.** Speaking both `stdio` (local) and `Streamable HTTP` (remote) lets
  the same brain serve desktop terminals, Claude Desktop, and remote agents without copying or
  forking the vault: Tailscale connects agents on your tailnet devices (MacBook, Omarchy, Mac mini,
  FFM, iPhone over Tailscale), while cloud-hosted web/mobile connectors (like Claude.ai web) need a
  public HTTPS URL + OAuth 2.1.
- **Thin host plugins deliver native habits.** Raw MCP provides tools, not workflows. Plugins
  package `SKILL.md` bundles, lightweight lifecycle hooks (`SessionStart`/`SessionEnd`), output
  styles, and one-click installers (`.mcpb`, marketplaces, `gemini-extension.json`). Quality hooks
  remain **OFF by default** on every host.
- **Plain Markdown + Git stays the source of truth.** Unlike database- or CRDT-backed sync layers
  (CouchDB/LiveSync, Neo4j, Postgres/pgvector), Markdown + Git is human-editable in Obsidian,
  diffable, offline-first, and carries zero SaaS or database lock-in.

### Folding `edu-cloud` into `edu mcp --http`

Previously, `edu-cloud` provided Streamable HTTP transport and Bearer token auth, but kept its own
separate store under `~/.edu-cloud` instead of reading the Obsidian/Git vault — causing split-brain.
In v8, the Streamable HTTP transport (`StreamableHTTPServerTransport` from
`@modelcontextprotocol/sdk/server/streamableHttp.js`), constant-time Bearer token verification,
RFC 9728 OAuth 2.1 discovery routes, and fail-closed safety policy fold directly into `edu mcp` so
both transports read and guard the exact same Markdown vault.

## 1. Principles

1. **Files are the product.** The brain is plain Markdown with YAML frontmatter and `[[wikilinks]]`.
   Any LLM can read it, Obsidian can graph it, Git can version and sync it. There is no database; the
   parsed-note cache under `.edu-local/` is rebuildable at any time, whereas machine-local crash-recovery
   records (`.edu-local/moves/*.json`, settled on the next `move` or `maintain`) and sibling `*.md.claim`
   files on filesystems without hard links (abandoned claims are cleared by a later writer) protect
   in-flight writes until settled.
2. **One contract, many hosts.** `EDU.md` is the host-independent contract. Each host gets a thin plugin
   or managed block that points to it, and instructions stay small: bloated instructions make every
   model worse.
3. **Progressive disclosure.** A session starts with a compact brief (identity, active commitments, top
   lessons, index pointer). Everything else is pulled on demand through MCP (`edu_recall`, `edu_read`).
4. **Learning needs a loop, not a pile.** Notes carry usage and feedback; lessons rise, decay, get
   promoted or retired. Canonical truth changes only when a person accepts it.
5. **Never assert beyond the evidence.** Every new transitive note has a claim band (`verified`, `inferred`,
   `hypothesis`); recall shows it, and a hypothesis is never presented as a fact.
6. **Single LLM first.** Every feature works with one CLI. A crew of vendors (for example a cross-vendor
   review) is a bonus, never a requirement.
7. **Safe by default.** A person approves writes and raises autonomy; a crew worker can never approve;
   agent CLIs get an allowlisted environment; release downloads are verified.
8. **Reversible installs.** Every write to a host config is recorded; `edu uninstall` restores what Edu
   changed and keeps what the user changed after.
9. **Dependencies point down.** Contracts know nothing, the domain knows no delivery, and only the CLI
   imports the CLI. A test enforces it (section 3).

## 2. On-disk layout

```
~/.edu/                         global brain (personal preferences, cross-project lessons) and machine records
├── config.json                 EduConfig; crew.maxAutonomy, crew.env.passthrough and the approvals floor of detached runs are read only from here
├── .edu-local/approvals/<key>/ open crew gates (<jobId>.gate.json) and decisions, per job brain, outside every workspace
├── .edu-local/checks/<key>.json the check set a person accepted for a workspace (`edu checks accept`)
├── projects.json               registered workspaces (src/brain/registry.ts)
├── state/presence/<agent>.json which agents are live in this profile (see Presence, turns and journals)
├── manifest.json               install manifest of `edu install` (global scope)
├── plugin-setup.json           what `edu setup` registered natively in each host
└── …                           everything a project brain has (below)

<project>/.edu/                 project brain; overlays the global brain on recall
├── EDU.md                      the contract: identity, memory rules, protocol
├── config.json                 EduConfig (src/core/contracts.ts, validated in src/workspace/config.ts)
├── brain/                      the notes (`brainDir` in config.json can move them, e.g. into an Obsidian vault)
│   ├── 0-index/                generated: INDEX.md, catalog.md, localized Obsidian Bases; journal/<host>-<agent>.md is append-only, one writer each (a legacy log.md is still read)
│   ├── 1-canonical/<kind>/     stable truth; proposed → accepted only by a person
│   ├── 2-episodic/             one note per session, immutable once closed
│   └── 3-transitive/           decisions, hypotheses, commitments and lessons (D-, H-, C-, L-) with lifecycles
├── skills/<name>/SKILL.md      reusable procedures
├── agents/<role>.md            role definitions
├── playbooks/<name>.md         orchestration methods (project first, then global, then bundled)
├── proposals/                  self-improvement proposals awaiting a person
├── specs/                      run specs a person approves before building
├── runs/                       <runId>.jsonl event streams, <runId>.status.json, <runId>/ episode packages
├── crew/                       <jobId>.json record (a display copy of its open gate), .jsonl events, .log
├── harness/                    tools.json and checks.json: registered checks once a person accepted the set on this machine
├── reflect-queue/              structured evidence waiting for consolidation
├── state/                      maintain.json, consolidation.json, sync.json
├── backups/                    copies taken before Edu rewrites a file
└── .edu-local/                 machine-local, never synced: rebuildable note cache, usage ledger, locks, and in-flight move intents (`moves/*.json`, settled on next `move`/`maintain`)
```

### One profile per session

A session has one profile, `personal` or `cheil`. The profile binds the Edu home (`EDU_HOME`), the brain root, and the git remote. Those three stay together.

`personal` uses `EduardoMoraga/edu-vault`. Its home and its brain stay outside `C:\Cheil`. `cheil` uses `EduardoMCheil/cheil-vault`. On the FFM Windows machine the Cheil brain is `C:\Cheil\_CONOCIMIENTO`.

A parsed profile cannot swap those bindings. `profile.json` in the home declares the profile. No `profile.json` means the implicit `personal` profile. The home is `EDU_HOME` when set, and otherwise `~/.edu` (`HOME`, then `USERPROFILE`). The brain is `<home>/brain`.

Always target an **empty or verified same-profile `EDU_HOME`** before calling `edu join` (with no existing `profile.json`, `join` uses the current home and can import existing local notes into the chosen repository): `EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` attaches the personal home to `EduardoMoraga/edu-vault`, while `EDU_HOME="/path/to/cheil-home" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO` attaches a separate `EDU_HOME` to `EduardoMCheil/cheil-vault`. On Windows the cheil vault defaults to `C:\Cheil`, and a cheil brain outside that root is refused. Join never deletes a note; an existing home brain is kept. `--install` schedules that profile's own sync task with that home's `EDU_HOME`.

`edu sync` refuses to push when `origin` is the other profile's vault, or when a dirty path resolves into the other profile's territory (`C:\Cheil` for personal; any other Windows path outside the cheil home, brain, and vault). Each profile has its own scheduler name: `EduSync-personal` and `EduSync-cheil` on Windows, `edu-sync-<id>` on systemd, and `dev.edu.sync.<id>` on launchd.

### Presence, turns and journals

Several agents (Claude, Codex, Pi, OpenCode, Antigravity, Cursor, Grok, Grok Bot, or a person at a terminal) can work in one profile. `identifyAgent` in `src/core/agent.ts` names the one that writes, from `EDU_AGENT` (an unknown value is an error that lists the allowed ids), else the MCP client's `clientInfo.name`, else the one host whose own variables are set (two matches mean nesting and name no one), else `cli`. The MCP server resolves it once the client has initialized, so its presence registers then and each write names the agent as of that write. The table of hosts, what each was observed to set, and how to set `EDU_AGENT` for Cursor and Grok Bot is `docs/guides/agent-identity.md`. Each agent keeps its own presence record, `<home>/state/presence/<agent>.json`, refreshed every 60 s by its MCP server, by `edu presence touch` (for hooks and copy-paste doors) and by brain-writing commands; a record is live for 120 s. `edu presence [--json]` lists them. Before a brain mutation runs, the agent takes the turn of the brain folder (`<brain>/.edu-local/locks/turn.lock`, a `mkdir` lock like the usage and log locks, and the outermost of the three). A waiter that times out is told which agent holds the turn, and a turn is reclaimed only when it is old and its process is gone. The turn is re-entrant within one process, so a write that calls another write does not wait on itself. Brain operations are appended to the agent's own journal, `0-index/journal/<host>-<agent>.md`, so machines never conflict in a journal (a conflict still merges as the union of both sides). `readJournal` merges the journals with a legacy `0-index/log.md`, oldest first.

A host without the MCP server copies one door, not both. Personal and Grok Bot copy `templates/doors/personal/AGENTS.md`. The `cheil-vault-edu` environment copies `templates/doors/cheil/AGENTS.md`. Each door names `edu brief`, `edu recall` (`edu brain recall`) and `edu join --cloud` with that profile, and it keeps `EDU_HOME`. `npm run build:plugins` writes the same files under `plugins/doors/`. The guide is `docs/guides/without-mcp.md`.

The upward search for a project `.edu/` stops at a `.edu` that sits directly in a user home (`HOME`, `USERPROFILE`, or the OS account home) when that folder is not this session's `EDU_HOME`. A temp or cheil session never writes into the personal `~/.edu`. To remove notes that leaked before this rule, see `docs/guides/purge-leaked-notes.md`.

## 3. Layers

Every top-level folder of `src/` is one module, and every module sits in one layer. A module may import
only the modules its row of the dependency table lists, all in its own or a lower layer, and the module
graph has no cycle.

| Layer | Holds |
|---|---|
| core | Contracts: the shared types and constants. Depends on nothing. |
| platform | Infrastructure helpers: processes, files, locks, the child environment, the package root. |
| domain | The model: notes and recall, context budgets, engines, evidence, skills, identity. |
| service | Use cases built on the domain: orchestration, crew, reflection, sync, workspaces, host setup. |
| delivery | How people and hosts reach Edu: the MCP server, the TUI and the CLI. |

`src/test-support/architecture.test.ts` builds the import graph of every non-test file under `src/`
(static, type-only, re-exported and dynamic imports) and fails when:

- an import is not allowed by the table below;
- two modules depend on each other, directly or through others;
- a module other than the CLI (and the package entry, which re-exports `createProgram`) imports `src/cli`;
- production code imports `src/test-support`;
- the table allows an import the code no longer has (so this document stays exact);
- a `src/` file that `scripts/build-plugins.ts` loads through Node's type stripping imports another `src/`
  file at run time (type stripping cannot resolve `.js` to `.ts`).

When a lower layer needs something only a higher one has, move the shared piece down or pass it in.

### Allowed dependencies (*checked*)

<!-- generated:dependencies -->
| Module | Layer | May import |
|---|---|---|
| core | core | — |
| platform | platform | core |
| identity | domain | core |
| skills | domain | core |
| engine | domain | core, platform |
| brain | domain | core, platform |
| profile | domain | — |
| presence | domain | brain, core, profile |
| context | domain | brain, core |
| evidence | domain | brain, core, platform |
| adapters | service | brain, context, core, platform, skills |
| detach | service | adapters, platform |
| doctor | service | adapters, brain, core, detach, platform, profile |
| release | service | platform |
| vault | service | brain, core, platform, profile |
| update | service | brain, platform, release |
| reflect | service | adapters, brain, context, core, engine, platform, skills |
| workspace | service | adapters, brain, core, engine, platform |
| setup | service | adapters, brain, core, detach, platform, reflect, update, vault, workspace |
| route | service | brain |
| orchestrator | service | brain, context, core, engine, evidence, platform, reflect, route, workspace |
| crew | service | brain, context, core, engine, orchestrator, platform, workspace |
| chat | service | brain, context, core, engine |
| eval | service | brain, context |
| bench | service | brain, core |
| experiment | service | platform, skills |
| connect | service | platform |
| mcp | delivery | brain, context, core, crew, platform, presence, reflect, release, route |
| tui | delivery | core, crew, identity |
| cli | delivery | adapters, bench, brain, chat, connect, context, core, crew, detach, doctor, engine, eval, evidence, experiment, identity, mcp, orchestrator, platform, presence, profile, reflect, release, route, setup, tui, update, vault, workspace |
| index | delivery | cli, core |
<!-- /generated:dependencies -->

## 4. Module map (*checked*)

<!-- generated:modules -->
| Module | Layer | Purpose |
|---|---|---|
| `src/core/` | core | Contracts: notes, events, config, engines, approvals, crew settings |
| `src/platform/` | platform | Process launch and tree kill, child env, file locks, fs retries, package root, PATH lookup |
| `src/identity/` | domain | Banner, theme, glyphs, statusline text and display-width formatting |
| `src/skills/` | domain | Skill bundles: validation, limits and portable paths |
| `src/engine/` | domain | One adapter per agent CLI: argv, autonomy flags, JSONL to EduEvent |
| `src/brain/` | domain | The Markdown second brain: notes, recall, learning, lint, views, project registry |
| `src/profile/` | domain | Session profile: personal or cheil, binding home, brain root, and git remote |
| `src/presence/` | domain | Agent presence per profile: one live record per agent, with a heartbeat |
| `src/context/` | domain | Token estimates, context packs and the session brief |
| `src/evidence/` | domain | Episode packages, check registry, attribution and metrics |
| `src/adapters/` | service | Per-host install plans: managed blocks, JSON/TOML merges, manifests, host files |
| `src/detach/` | service | Removes other tools from host configs, with backups and undo |
| `src/doctor/` | service | Health checks: CLI integration, native plugins, context weight, profile copies |
| `src/release/` | service | Release capabilities of the running version |
| `src/vault/` | service | Obsidian vault link and Git sync with conflict copies |
| `src/update/` | service | Verified self-update and workspace migrations |
| `src/reflect/` | service | Self-improvement: reflection, consolidation, dreams, skill proposals, auto-maintain |
| `src/workspace/` | service | Workspaces: init, config, create, scaffold, ingest and readers |
| `src/setup/` | service | Native plugin setup, upgrade and uninstall for every host |
| `src/route/` | service | Routes a task to the best playbook or skill from its triggers and description, with no model call |
| `src/orchestrator/` | service | Plan, approve, build, verify, review and learn for one goal |
| `src/crew/` | service | Crew jobs: headless and pane workers, status, approvals, cancel |
| `src/chat/` | service | One chat turn with brain context |
| `src/eval/` | service | Evaluation suites across harness levels |
| `src/bench/` | service | Retrieval and activation benchmarks |
| `src/experiment/` | service | Isolated skill experiments in throwaway workspaces |
| `src/connect/` | service | Connects Edu to other agents (Hermes) |
| `src/mcp/` | delivery | The MCP server and its tools |
| `src/tui/` | delivery | Ink views: live run, watch and mission deck |
| `src/cli/` | delivery | The `edu` command and host hooks |
| `src/index.ts` | delivery | Package entry: the contracts and createProgram |
<!-- /generated:modules -->

`src/test-support/` holds test helpers (a captured CLI context, TUI event fixtures, a DOCX builder,
wall-clock budgets) and the architecture checks. Production code never imports it.

Single sources worth knowing:

| Concern | The one place |
|---|---|
| Frontmatter | `src/brain/frontmatter.ts` (`splitFrontmatter`, `parseFrontmatter`, `parseMarkdown`: BOM and CRLF safe). `src/skills/bundle.ts` keeps its own fence because type stripping loads it. |
| TOML in host configs | `src/adapters/toml.ts` (`scanTomlLines`): install, detach and doctor |
| Package root, version, templates | `src/platform/package.ts` |
| Child environment | `src/platform/child-env.ts` (`childEnv`) |
| Process tree kill | `src/platform/process-tree.ts` (`killTree`) |
| Crew job statuses | `src/crew/status.ts` |
| CLI ids | `CLI_IDS` in `src/core/contracts.ts` |

## 5. How the pieces work together

- **Session start.** A host hook (`edu hook session-start`, or Pi's extension) runs
  `context.brief()` on the nearest project brain over the global one and injects it. The same brief is
  `edu brief` and the `edu_brief` tool.
- **The brief budget.** `resolveBriefBudget` (`src/context/budget.ts`) sizes the brief for all three: the
  caller's request (`edu brief --budget`, `maxTokens`), then `EDU_BRIEF_TOKENS`, then `brief.budgetTokens`
  in the config, then 2400. Without a query, `assembleContext` fills the budget with decisions and lessons,
  alternating the two ranked lists; each list ranks proven lessons before candidates, then claim band
  (verified, inferred, hypothesis or none), then `source: user`, then newest `created`, then id. Each note
  shows its title and a 60-token gist (a query keeps a 120-token window of the matching text). The first note
  that does not fit ends the walk and the rest are `deferred`. The room for the index pointer is held until the
  pointer itself is added, so neither episodes nor canonical hits can crowd it out (open work in a query
  brief outranks it). The rank reads only note content, never the clock or exposure, so the same brain
  gives byte-identical output; `edu brief --json` reports `budgetTokens`, `tokens` and `deferred`.
- **Memory.** Hosts call the MCP tools. Writes go through `brain` (exclusive create, note locks, redaction,
  claim bands); invalid notes are quarantined, reported by lint, doctor and the brief, never overwritten.
- **A run.** `edu run` and detached orchestrations go through `orchestrator/session.ts`: brief → plan
  (lead, read-only) → spec approval → build → deterministic checks → review (read-only, another vendor
  when available) → learn. Every step emits `EduEvent`s to `runs/<runId>.jsonl` and an episode package.
- **Routing.** `src/route/` scores a task against every playbook and skill with no model call. A quoted
  phrase after `Triggers:` in a description adds 3 when the task contains it, and each task term the
  description also uses adds 1 (case, accents and light inflection ignored; words that share a lexicon
  concept, like `decidimos` and `decision`, are one term). A route needs 2 to count, ties go to the longer
  trigger phrase, and the best playbook and the best skill are the picks. A term the picked playbook already
  matched does not count toward a skill, so `read only` picks `research` and no skill. A project entry
  shadows a global one, which shadows a bundled one. `edu route "<task>"` and `edu_route` show the picks
  and the terms that matched. A run with no playbook named (`--playbook`, or a `playbook` in `config.json`
  other than `default`) takes the top playbook pick, else `default`, and the spec's `Playbook:` line
  records why.
- **The crew.** `edu crew dispatch` and `edu_crew_dispatch` create a job under `crew/`. A headless job
  runs as a detached `edu crew worker`; a pane job runs visibly in a herdr pane. Jobs end as `done`,
  `failed` or `cancelled`; `awaiting-approval` waits for a decision.
- **Learning.** Session close and run end queue structured evidence; `reflect/auto-maintain.ts`
  consolidates it into candidate lessons and runs throttled maintenance. `edu reflect` and `edu dream`
  propose more, and a person accepts or rejects proposals.
- **Unified MCP transports (`stdio` and Streamable HTTP).** `edu mcp` defaults to local `stdio`
  with full backward compatibility. Passing `--http` starts a `StreamableHTTPServerTransport`
  endpoint (default `127.0.0.1:8787`, single `/mcp` endpoint) reading the real Markdown vault —
  replacing the separate `edu-cloud` store. Both transports accept `--home <path>` and
  `--profile <personal|cheil>` so hosts that strip environment variables (such as Codex stripping
  `EDU_HOME`) can pin the exact home and profile via CLI arguments. On MCP `initialize`, `--http`
  automatically injects concise workspace/brain rules from `--instructions <path>` or `.edu/EDU.md`
  in the MCP `instructions` response field so remote clients immediately receive working rules;
  `stdio` sends no `instructions` unless `--instructions <path>` is passed explicitly.
- **Hosts and packaging.** `edu setup` installs the generated plugins (`scripts/build-plugins.ts`
  builds `plugins/` from `templates/`, including `plugins/agy/` for Antigravity) through each
  host's own installer, and falls back to managed files. Separately,
  `templates/gemini-extension.json` ships as a starter extension template for Gemini CLI. For
  Claude Desktop, `npm run build:mcpb` packages a self-contained `dist/edu.mcpb` desktop bundle
  running `edu mcp` locally over `stdio`. Quality hooks stay off by default in every generated
  plugin.

## 6. MCP tools (*checked*)

`edu mcp` serves these 21 tools (`full`, including crew & orchestration) or 12 tools (`memory`)
over `stdio` (default) or Streamable HTTP (`--http`), in this order. **Access** follows each tool's
annotations: a crew worker can call only `read-only` tools. Over `--http` in its default
`--readonly` mode, Edu permits **8 tools in `full`** (`edu_brief`, `edu_recall`, `edu_read`,
`edu_commitments`, `edu_capabilities`, `edu_projects`, `edu_crew_artifact`, `edu_route`) or **6
tools in `memory`** — explicitly excluding `edu_crew_status` and `edu_crew_result` because they
refresh crew jobs while reading. `edu_project_use` is always locked on HTTP (`workspaceLocked`).
Mutating tools over HTTP require `--readwrite` (and can be confined with `--write-folders <csv>`
or `EDU_MCP_WRITE_FOLDERS`).

| Tool | Profiles | Access | What it does |
|---|---|---|---|
| `edu_brief` | full, memory | read-only | Session-start brief |
| `edu_recall` | full, memory | read-only | Search notes; shows only whole hits that fit the budget |
| `edu_read` | full, memory | read-only | Read a note by id, alias, prefix, filename or title, paged |
| `edu_remember` | full, memory | writes | Write an episodic or transitive note (transitive needs a claim band) |
| `edu_feedback` | full, memory | writes | Record whether a note helped (advisory) |
| `edu_propose_canonical` | full, memory | writes | Propose a canonical note; a person accepts it |
| `edu_commitments` | full, memory | read-only | List commitments |
| `edu_session_open` | full, memory | writes | Open a work session |
| `edu_session_close` | full, memory | writes | Close a session by its exact id with a summary |
| `edu_capabilities` | full, memory | read-only | Running version and features |
| `edu_projects` | full, memory | read-only | List registered workspaces and agent names |
| `edu_project_use` | full, memory | destructive | Switch this session's workspace; only registered workspaces or existing brains |
| `edu_crew_dispatch` | full | destructive | Run a crew job on a coding CLI, headless or in a herdr pane |
| `edu_crew_status` | full | read-only | List crew jobs or show one |
| `edu_crew_result` | full | read-only | Wait for and read a job result (`waitSeconds` up to 600) |
| `edu_crew_artifact` | full | read-only | Page a job's sanitized output or summary |
| `edu_crew_cancel` | full | destructive | Stop a job's process tree or pane and mark it cancelled |
| `edu_route` | full | read-only | Which playbook and skill fit a task, and why; no model runs |
| `edu_orchestrate` | full | destructive | Start a detached orchestration with a visible spec |
| `edu_crew_approve` | full | destructive | Decide the gate a job waits on; needs its `requestId`, recorded as `host-llm` |
| `edu_crew_review` | full | destructive | Read-only review of a diff or plan by a panel of independent CLIs; one merged findings list with who raised each |

## 7. CLI commands (*checked*)

Top-level commands, grouped as `edu --help` shows them. `edu help <command>` shows each one's options.

| Command | What it does |
|---|---|
| **Get started** | |
| `edu setup` | Install Edu's plugins into your coding CLIs |
| `edu create` | Turn documents into an Obsidian-ready workspace with a named agent |
| `edu init` | Create a brain (`./.edu`, or `~/.edu` with `--global`) |
| `edu vault` | Create or check a safe Obsidian window onto registered brains |
| `edu sync` | Sync the shared brain with GitHub; conflicting notes keep both versions |
| `edu join` | Attach an empty or verified same-profile `EDU_HOME` to its matching `<repo-url>` (`EDU_HOME="$HOME/.edu" edu join https://github.com/EduardoMoraga/edu-vault.git --profile personal --subdir 01-CONOCIMIENTO` or `EDU_HOME="/path/to/cheil-home" edu join https://github.com/EduardoMCheil/cheil-vault.git --profile cheil --subdir _CONOCIMIENTO`) |
| `edu install` | Connect Edu to coding CLIs through managed files (reversible) |
| `edu uninstall` | Remove what `edu setup` and `edu install` added; the brain is kept |
| `edu update` | Update to the latest verified GitHub release |
| `edu doctor` | Check Node, coding CLIs, integrations, brains, profiles and the Obsidian link |
| `edu detach` | Reversibly remove competing instructions, hooks, MCP servers and plugins |
| `edu capabilities` | Describe this version, its limits and restart needs (alias `whats-new`) |
| **Work** | |
| `edu run` | Run a goal: plan, approve, build, verify, review, learn |
| `edu route` | Show which playbook and skill fit a task, and why (no model runs) |
| `edu ui` | Open the live view, or replay a recorded run |
| `edu demo` | Watch a scripted crew in the live view (no LLM) |
| `edu deck` | Show the brain, the latest spec and crew jobs (`--json` feeds the Edu Deck) |
| `edu crew` | Dispatch, inspect, cancel, approve or reject crew jobs; `edu crew review` runs a read-only review panel |
| `edu watch` | Watch crew jobs live |
| `edu presence` | List the agents live in this profile; `edu presence touch` registers one |
| `edu experiment` | Run approved commands in disposable workspace copies |
| **Brain** | |
| `edu brief` | Print the session brief |
| `edu brain` | Inspect and grow the brain: status, recall, read, remember, lint, approve… |
| `edu context` | Show the context pack Edu would inject, with a token table |
| `edu reflect` | Learn from recent episodes: lessons, hypotheses, skill proposals |
| `edu dream` | Consolidate recent sessions into a reviewable plan; nothing changes until `--apply` |
| `edu proposals` | Review self-improvement proposals |
| `edu metrics` | Summarize evidence from recent episode packages |
| `edu checks` | Manage the deterministic checks in `.edu/harness/checks.json` |
| `edu eval` | Evaluate memory without model calls |
| `edu bench` | Measure retrieval quality, context cost and activation |
| **Integrations** | |
| `edu mcp` | Serve the brain over MCP (stdio or Streamable HTTP) |
| `edu connect` | Connect Edu to an agent gateway (Hermes) |
| `edu statusline` | One status line for Claude Code |
| `edu hook` | Lifecycle hooks the coding CLIs call; they never fail the host |

## 8. Safety model

**Approvals.** Every crew approval gate (including a detached run's spec) gets a fresh random `requestId`. A
decision applies only when it names the open gate's `requestId` and was written after the gate opened;
stale, forged, early and pre-6.0 decision files are discarded. The open gate and its decision live in the
global home (`.edu-local/approvals/<key>/`), never in the workspace: a sandboxed agent can write its
workspace (and the job record, which only shows a copy of the gate) but not there. `by` is attribution
reported by the deciding process; an unsandboxed process of the same user can still act as the user.
`edu crew approve|reject` take
`--request <id>` and `--via cli|deck`; `edu_crew_approve` requires `requestId`. Every decision records
who made it (`cli`, `deck` or `host-llm`); a `host-llm` approval never counts as a person's
intervention. Canonical notes change only through `edu brain approve`, which needs a TTY or `--yes`.

**Autonomy ceiling.** Roles and crew jobs run at `readonly`, `ask`, `auto` or `full`, mapped to each
CLI's own permission flags (`src/engine/autonomy.ts`). `crew.maxAutonomy` (default `auto`) is read only
from the global `~/.edu/config.json`: a project config sits where agents and cloned repositories can
write, so it can never raise it. Roles above the ceiling run at the ceiling (and the run says so);
dispatch above it, from MCP or the CLI, is refused. The planner, the reviewer and every read-only step
run on a CLI that enforces read-only, or the run stops before approval. Checks the planner invents, and a
repository's `.edu/harness/checks.json` until a person accepted that exact set (`edu checks accept`),
run only after a person approves a spec that lists the exact commands, or with
`--allow-unregistered-checks`.

**Correction checks.** `edu checks add --correction <note-id> --cmd "<command>"` turns a recorded correction
(usually a `lesson`) into an ordinary check that also names its note: the check's `correction` field, an id
of `correction-<note-id>` and the note id as its requirement unless given. `edu doctor` runs each one and
reports it with the note's id and title; a failing one makes the doctor exit non-zero. Doctor runs them only
from a set a person accepted on this machine, so the rule above holds: a new or edited `checks.json` runs
nothing, and doctor says how many correction checks wait for `edu checks accept`. `correction` is part of the
set's hash.

**Detached runs.** The dispatcher resolves the safety policy (ceiling, passthrough, approvals floor) from
the global config and hands it to the `edu crew worker` in `EDU_CREW_POLICY`, with a digest of the job;
the job's brain travels in `EDU_CREW_BRAIN` and `EDU_HOME` stays the global home. The worker never reads
the policy from the workspace and refuses a job record edited after dispatch. A detached run always
stops at the spec gate unless the global `approvals` is `auto`, and its working time and each gate's
wait are limited by `crew.timeoutMinutes`.

**Child environment.** Agent CLIs start with `childEnv(cli)`: PATH, HOME/USERPROFILE, locale, TERM,
proxy and temp variables, plus that CLI's own auth variables. Anything else (for example `GITHUB_TOKEN`
or `SSH_AUTH_SOCK`) must be listed in `crew.env.passthrough` in the global config. On Windows, npm
shims are resolved and started without `cmd.exe` where possible (`src/platform/index.ts`). A cancelled
or timed-out job's whole process tree is killed (`killTree`).

**Worker mode.** A crew worker runs with `EDU_CREW_JOB` set (Codex forwards it to Edu's MCP server).
In worker mode the MCP server serves only the `read-only` tools of section 6, and the crew store and the
CLI refuse any approval, dispatch, cancel or detached run: a worker can read and recall, but never write
notes, approve, dispatch, cancel or switch workspaces. This is a guard for cooperative agents; the
global-home location of gates and decisions is what keeps a sandboxed agent out.

**Remote HTTP transport (`edu mcp --http`, fail-closed).**
- **Loopback by default, DNS-rebinding guard & reverse proxies:** binds to `127.0.0.1` (default
  port `8787`) and enforces a loopback guard with `403`: `Host` must be loopback (or the configured
  `--oauth-issuer` hostname so a loopback server can sit behind a TLS reverse proxy such as
  `tailscale serve`), and `--cors-origin <origin>` admits **one exact browser `Origin` only** (never
  `*`; `Host` still must be loopback or the issuer hostname). Without `--oauth --oauth-issuer`, bind
  directly to your Tailscale IP with `--host <tailscale-ip> --allow-remote`. Any non-loopback bind is
  refused unless `--allow-remote` is passed **and** either a static Bearer token (`EDU_MCP_TOKEN` or
  `EDU_MCP_TOKEN_FILE`, ≥ 32 characters, no whitespace) **or** built-in OAuth
  (`--oauth --oauth-issuer <https-origin>`) is configured. Tokens are compared in constant time
  (`crypto.timingSafeEqual`) and never logged.
- **Read-only by default, `--write-folders` allowlist & OAuth scope narrowing:** `--http` enables
  `--readonly` automatically, permitting only **8 tools in `full`** or **6 tools in `memory`**
  (excluding `edu_crew_status` and `edu_crew_result`, which refresh crew jobs while reading, and
  blocking all mutating/destructive tools; `edu_project_use` is always locked on HTTP). Opt-in writes
  require `--readwrite`; `--write-folders <csv>` (or `EDU_MCP_WRITE_FOLDERS`, which never loosens
  `--readonly`) confines **note file** writes to brain-relative folders (such as
  `2-episodic,3-transitive` for `edu_remember`/`edu_session_open`, or all three tiers
  `1-canonical,2-episodic,3-transitive` if clients also call `edu_session_close`, which runs
  maintenance across all three tiers; never vault-root paths), rejects path traversal (`..`), and
  refuses tools whose writes cannot be confined (crew, orchestration, and refreshing reads), while
  Edu's own brain bookkeeping (catalog, index, log, usage ledger) continues normally. When OAuth 2.1
  is active, granted write scopes (`edu:write`, `edu:write:<folder>`) can only further constrain the
  server's policy (never widen it): invalidated streams are ended on revalidation, and a narrowed
  refresh that changes the effective policy requires the client to reinitialize after a session `404`.
- **Hard Cheil profile guard & deployment isolation:** `--http` refuses to start when the resolved
  profile is `cheil` unless `--allow-cheil-http` is explicitly set, and verifies every resolved
  brain path belongs to the served profile. `src/profile/profile.ts` invariants remain untouched;
  running separate processes, tokens, and remote endpoints per profile is an explicit deployment
  requirement.
- **OAuth 2.1 & RFC 9728 endpoints:** `GET /.well-known/oauth-protected-resource` and
  `GET /.well-known/oauth-protected-resource/mcp` fail closed with `404` only when all built-in OAuth
  flags (`--oauth`, `--oauth-issuer`, `--oauth-approval-secret`) are absent **and** `EDU_OAUTH_ISSUER`
  is unset. Passing any of `--oauth`, `--oauth-issuer`, or `--oauth-approval-secret` on `--http`
  enables Edu's built-in OAuth 2.1 authorization server routes —
  `GET /.well-known/oauth-authorization-server`, `GET`/`POST /oauth/authorize`, `POST /oauth/token`,
  `POST /oauth/register`, and `POST /oauth/revoke` — which all answer `404` when all three flags are
  omitted.

**Installs and updates.** Host configs are merged only in Edu's own keys, blocks and TOML sections;
user values are never overwritten, and uninstall keeps edits made after install. Quality hooks stay
off by default across every host plugin. `edu update` and the installers accept only
`https://github.com/EduardoMoraga/edu/releases/download/<tag>/` and verify the package against the
release's `SHA256SUMS` before installing it.
