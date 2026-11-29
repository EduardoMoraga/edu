# Who is writing: how Edu names the agent

Presence, the per-agent journal (`0-index/journal/<host>-<agent>.md`), the turn lock, note provenance and the
crew's choice of a reviewer all need to know which agent is writing. Edu names it from evidence. It never
guesses from a variable prefix, and it names nobody when two hosts both look plausible.

The agent ids are `cli` (a person at a terminal), `claude`, `codex`, `pi`, `opencode`, `agy` (Antigravity),
`cursor`, `grok` (the Grok Build CLI) and `grok-bot` (the Grok Bot app).

## Trust order

One function decides, `identifyAgent` in `src/core/agent.ts`. First match wins.

1. **`EDU_AGENT`.** An id from the list above. Blank means unset. An unknown value is an error that lists the ids.
   Anything that knows its host should set it.
2. **The MCP client's `clientInfo.name`**, from `initialize`. An exact, case-insensitive match against the table
   below, never a substring. Grok is the one prefix match: it appends the server's registered name. The MCP server resolves the agent when the client has initialized, so presence
   registers then, and each write names the agent as of that write.
3. **The host's own variables**, only when exactly one host matches. Two or more matches mean one host started
   another and the inner one inherited the outer one's variables, so the environment says nothing about who is
   writing.
4. **`cli`.**

An unknown client name (Copilot, say) falls through to the environment and then to `cli`. In note provenance an
unknown client is recorded under its own name, slugged.

## What each host gives Edu

Observed on 2026-11-29 on Linux, each host run with a clean environment. "Observed" means the host was run and
the result read. "Source" means read from the installed bundle, not run.

| Host | CLI version | Variable Edu reads | `clientInfo.name` | In the MCP child? | Evidence |
|---|---|---|---|---|---|
| Claude Code | 2.1.332 | `CLAUDECODE` set | `claude-code` | yes | observed |
| Codex | 0.172.0 | `CODEX_THREAD_ID` set, or `CODEX_CI=1` | `codex-mcp-client` | **no** | observed |
| Pi | 1.7.0 | `PI_CODING_AGENT=true` | `pi` | yes | observed (shell through Pi's RPC `bash`) |
| OpenCode | 2.4.2 | `OPENCODE=1` with `OPENCODE_SESSION_ID` set | `opencode` | **no** | observed |
| Antigravity (`agy`) | 1.5.20 | `ANTIGRAVITY_AGENT=1` | `antigravity-client` | **no** | observed (name through `agy acp`) |
| Cursor (`cursor-agent`) | 2026.11.22-e9042b2 | `CURSOR_AGENT=1`, and `SAND_AGENT` unset | `Cursor` | **no** | name observed; variable **source only** (not logged in) |
| Grok CLI | 1.0.92 | `GROK_AGENT=1`, or `GROK_SESSION_ID` set | `grok-shell-<server name>`, for example `grok-shell-edu` | `GROK_SESSION_ID` only | observed (name through `grok agent stdio`, with servers named `probe` and `edu`) |
| Grok Bot | desktop app | none | none (it is not an MCP client of Edu) | n/a | source only |

Codex, Cursor, OpenCode and Antigravity start the MCP server with none of their variables, so for them
`clientInfo.name` (or an `EDU_AGENT` in the server's config) is the only evidence there.

## Variables Edu does not use

- **A prefix** such as `CODEX_*`, `PI_*`, `OPENCODE_*`, `CLAUDE_CODE_*` or `CURSOR_*`. Users set variables with
  those prefixes (`CODEX_HOME`, `PI_OFFLINE`, `CLAUDE_CODE_USE_BEDROCK`), and they name no host.
- **`AI_AGENT`.** Claude Code, OpenCode and Pi set it; Codex and Antigravity do not, and a host that does not set
  it leaves the outer host's value in place.
- **`ANTIGRAVITY` and `GEMINI_CLI`.** Antigravity sets neither. It sets `ANTIGRAVITY_AGENT`.
- **`AGENT`, `CURSOR_CLI`, `CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS`.** Too generic, display-only, or present in a
  child of a different host.
- **`CLAUDE_CODE_MESSAGING_TOKEN`, `ANTIGRAVITY_CSRF_TOKEN`.** Secrets. Never read, never logged.

## Nesting

A host started by another host inherits the outer host's variables. With the outer host's variables exported
(a simulation, not a real launch), Codex's shell saw `CLAUDECODE` and the `CODEX_*` set together, and Pi's saw
`CLAUDECODE`, `CODEX_THREAD_ID` and `PI_CODING_AGENT`. An order of checks cannot fix that, because every host's
variables can be present, so Edu does not pick one:

- Over MCP, `clientInfo.name` settles it, and Codex under Claude Code is recorded as `codex`.
- In a shell with both hosts' variables and no `EDU_AGENT`, the agent is `cli`. Set `EDU_AGENT`.
- The crew sets `EDU_AGENT=<cli>` on every worker it starts, so a worker is never recorded as its caller.

## Where Edu sets `EDU_AGENT` for you

| Where | What it sets | Why |
|---|---|---|
| Codex MCP entry (`~/.codex/config.toml` and `plugins/codex/.mcp.json`) | `env = { EDU_AGENT = "codex" }` | Codex gives its MCP server no variable |
| OpenCode MCP entry (`opencode.json`) | `environment: { EDU_AGENT: "opencode" }` | same |
| Antigravity plugin (`plugins/agy/mcp_config.json`) | `env: { EDU_AGENT: "agy" }` | same |
| Crew workers (`edu crew dispatch`, `edu_crew_dispatch`, `edu_orchestrate`) | `EDU_AGENT=<the worker's CLI>` in the CLI's environment | a worker started from Claude Code would otherwise look like Claude Code, and the dispatcher's `EDU_AGENT` is never passed on |

Not set: the Claude Code and Pi MCP entries (their MCP child carries `CLAUDECODE` and `PI_CODING_AGENT`, and both
send a client name), and the hook commands. A hook entry in Claude, Codex or Antigravity is a command line, and
a prefix such as `EDU_AGENT=codex edu hook ...` does not run under `cmd.exe`. Claude's hooks carry `CLAUDECODE`
(observed); Codex, Pi and Antigravity hooks were not observed.

## Setting it yourself

**Cursor.** Edu has no installer for Cursor. A Cursor agent that runs the `edu` CLI in a shell is recognised by
`CURSOR_AGENT=1` (source only), and one that reaches Edu over MCP is recognised by its client name, `Cursor`. To
be explicit, put `EDU_AGENT` in the server entry of Cursor's `mcp.json`, or export it where the agent runs:

```json
{ "mcpServers": { "edu": { "command": "edu", "args": ["mcp"], "env": { "EDU_AGENT": "cursor" } } } }
```

**Grok Bot.** Grok Bot has no MCP client for Edu. It runs commands with `CURSOR_AGENT=1` and `SAND_AGENT=1`
(source only, not observed). `SAND_AGENT` rules `cursor` out, so a Grok Bot shell is `cli` unless it says what it
is. Set `EDU_AGENT=grok-bot` in the Bot's shell. The personal door
([`templates/doors/personal/AGENTS.md`](../../templates/doors/personal/AGENTS.md)) already tells the Bot to do so.
Edu does not claim `grok-bot` from `SAND_AGENT` alone: it was read from one bundle and never seen running, and a
wrong name in the journal is worse than `cli`.

**Anything else.** `EDU_AGENT=<id>` in the process's environment, or in the `env` of the MCP server entry.

## Checking it

```bash
edu presence touch    # registers this process and prints the agent Edu named
edu presence          # every agent live in this profile
```

If an agent shows as `cli`, either no host variable reached the process or two did. Set `EDU_AGENT`.

## Not observed

Cursor's shell environment (the CLI was not logged in), Pi's model-driven shell (its OAuth had expired), Codex,
Pi and Antigravity hooks, the client name of `agy -p` and `grok -p` (no per-run MCP config without a trust prompt
or a global edit), interactive-mode values such as `CLAUDE_CODE_ENTRYPOINT`, and any real Grok Bot command.
Rows marked source can be wrong until the host is run.
