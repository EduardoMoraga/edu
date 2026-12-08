---
name: edu-security-scan
description: "Audit agent configuration files for exposed secrets, risky permissions, hook injection, and prompt-injection surfaces across Claude Code, Codex, Pi, OpenCode, Antigravity, and Edu. Triggers: 'security scan', 'audit agent config', 'check for secrets in config', 'agentshield', 'scan .claude'; 'escaneo de seguridad', 'auditar configuración de agentes', 'revisar secretos'."
---

# Edu security scan

Audit agent configs for leaked credentials, overly broad permissions, hook injection, and unsafe MCP/prompt rules. Adapted from ECC's `security-scan` (AgentShield) for Edu's multi-host setup.

## When

- Onboarding to a repo with agent configs, after editing config/hook/MCP/instruction files, before committing them, or during periodic security hygiene.

## Scope

Inspect only existing files in the target project (and user home config if asked):

- **Instructions & agents:** `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.edu/EDU.md`, `.claude/agents/*.md`, `.codex/agents/*.md`, `.gemini/agents/*.md`, `agents/*.md`
- **Settings & MCP & hooks:** `.claude/settings*.json`, `.codex/config.toml`, `.gemini/settings.json`, `opencode.json(c)`, `.opencode/`, `.pi/agent/settings.json`, `.pi/agent/mcp.json`, `.edu/config.json`, `.mcp.json`, `mcp_config.json`, `.claude/hooks/**`, `.codex/hooks.json`, `.codex/hooks/**`, `.agents/hooks.json`, `.gemini/hooks*`

## Checks by severity

- **Critical:** Hardcoded API keys/tokens/private keys or credentials in URLs/env; unrestricted shell allow rules (`Bash(*)`, bypass flags); unquoted hook interpolation (`${file}`); shell-running MCP servers.
- **High:** Auto-run or approval-bypass directives in `CLAUDE.md`/`AGENTS.md`; missing deny lists on permissive settings; agents with unnecessary write/shell access.
- **Medium:** Unpinned `npx -y` auto-install in MCP configs; silent hook error suppression (`2>/dev/null`, `|| true`); plaintext secrets under `.edu/`.
- **Info:** Missing MCP descriptions or overly broad path globs.

## Steps

1. Read in-scope files read-only; never edit files during the scan.
2. Optional external scan (only if the user explicitly asks and approves running a package): `npx ecc-agentshield scan --path <dir>` (supports `--min-severity medium`, `--format json|markdown`). Never pass `--fix` without explicit approval.
3. Verify each finding in the file; separate `verified` issues from `inferred` risks.
4. Report Critical → High → Medium → Info with `file:line`, impact, and minimal fix. **Always redact secret values** (prefix/length only).
5. Apply fixes only after approval. Save durable security lessons redacted via `edu_remember` — never store secrets.
