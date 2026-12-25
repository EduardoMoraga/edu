# Edu v8 Simplicity Audit ("Powerful but Simple")

**Date:** 2026-12-24 (updated 2026-12-25)  
**Branch:** `feat/v8-simplicity-pass` (merged with `feat/v8-packaging-mcpb` @ `f3433f0`)  
**Scope:** Independent cross-vendor audit across Edu v8 draft PRs `#44`–`#51`  
**Philosophy lens:** *Powerful but simple; AI elevates people; the last mile of data is a decision.*

---

## Executive Summary

Edu v8's core architectural choice is strong: **one Markdown brain, one MCP server (`stdio` + Streamable HTTP), and thin host plugins** with fail-closed security defaults. PRs `#44`–`#51` deliver real hardening (Streamable HTTP, `.mcpb` Desktop bundle, OAuth 2.1, Vitest home isolation, symlink/bidi security fixes, cross-platform E2E, and an honest benchmark).

Where v8 feels heavier than it needs to is **surface ceremony and repo sprawl**, not missing features:

1. **`edu mcp` grew to 13 flags in `#46` and 16 flags in `#50`**, rendered as an ungrouped wall in `--help`, requiring 3 flags (`--http --host <ip> --allow-remote`) for the primary Tailscale use case, overloading `--profile` for two unrelated concepts, and introducing a CLI secret flag (`--oauth-approval-secret`) that contradicts `#46`'s env-only token rule.
2. **The install journey is not yet one-command across hosts**: Claude Desktop users currently build `dist/edu.mcpb` from a source checkout (`npm run build:mcpb`, as `#44` documents) because `scripts/release.ts` and `.github/workflows/release.yml` do not build or publish `edu.mcpb` as a GitHub Release asset yet; Codex non-default pinning requires hand-editing TOML unless you have a git checkout; `templates/gemini-extension.json` is hand-maintained outside `scripts/build-plugins.ts`; and `edu install` (legacy) still sits above `edu setup` in `edu --help`.
3. **Tracked `dist/` code-split chunks dominate PR diffs**: 630 `dist/` file touches across `#45`, `#46`, `#50`, and `#51` (up to 94% of a PR's changed files), guaranteeing merge conflicts across stacked PRs and truncating GitHub PR file listings.
4. **Small internal redundancies accumulated**: a dead duplicate `mcp` command registration in `src/cli/commands/integrations.ts` and three separate copies of CLI-name validation across `src/cli/commands/{setup,plugins,crew}.ts`.

This PR implements the safe, zero-risk **Cut now** items directly (`--remote <host>` fail-closed preset, grouped `edu mcp --help` with examples, removing the dead duplicate `mcp` command, and deduplicating CLI argument parsing) and ranks the remaining cuts for pre-`v8.0.0` integration.

---

## Wave 1–3 Snapshot (PRs `#44`–`#51`)

| PR | Branch → Base | Non-`dist/` Files | `dist/` Churn | Summary | Simplicity Assessment |
|---|---|---:|---:|---|---|
| `#44` | `feat/v8-readme-extensions` → `main` | 6 | 0 | Concise v8 READMEs (`-938` lines), `ARCHITECTURE.md`, `MIGRATION-7-to-8.md`, `templates/gemini-extension.json` | Big simplification win on docs; `templates/gemini-extension.json` (currently `"8.0.0"`) is still hand-maintained outside `scripts/build-plugins.ts` |
| `#45` | `feat/v8-packaging-mcpb` → `main` | 9 | 151 | `scripts/build-mcpb.ts`, portable plugin `--home`/`--profile`, `edu doctor` portable readiness | Clean, zero-dep ZIP builder; `.mcpb` not yet wired into `release.ts`/`release.yml`; `--home` plugin build requires source checkout |
| `#46` | `feat/v8-portable-mcp-http` → `main` | 29 | 187 | `edu mcp --http` Streamable HTTP, Bearer auth, `--readonly`/`--write-folders`, `--cors-origin`, profile guards, `MCP_INSTRUCTIONS` | Solid fail-closed core; 13 flat flags, `--profile` overload, 3-flag remote ceremony |
| `#47` | `feat/v8-e2e-swarm` → `#45` | 11 | 0 | Cross-OS `test/e2e/` + `.github/workflows/e2e.yml` (`.mcpb`, tarball, stdio/HTTP, concurrent writes, Git sync, opt-in CLIs) | Lean (559 LOC); now overlaps with older manual smoke scripts in `scripts/` |
| `#48` | `feat/v8-test-isolation` → `#45` | 13 | 0 | Global Vitest setup isolating `HOME`/`CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`GEMINI_CLI_HOME`/`EDU_HOME` + teardown guard | Essential safety net (133 LOC); keep as-is |
| `#49` | `feat/v8-benchmark` → `#45` | 54 | 0 | Synthetic corpus, 30 queries (`3ecbf63`), `bench/run.ts`, `bench/results.json` (3,712 LOC at `3ecbf63`), `docs/BENCHMARK.md` | Honest methodology; overlaps conceptually with `edu bench` (`src/bench/`) and commits a 3,712-line machine-specific JSON snapshot |
| `#50` | `feat/v8-oauth21` → `#46` | 12 | 140 | Built-in OAuth 2.1 AS (PKCE S256, RFC 8414/9728/7591/8707/9207/7009, CIMD SSRF guard, Windows ACLs, owner consent) | Strong security posture; adds 3 more flags to `edu mcp`, including CLI-argv `--oauth-approval-secret` |
| `#51` | `feat/v8-security-hardening` → `#46` | 9 | 152 | `O_NOFOLLOW` + `fstat` guidance reads, symlink tier-scan fixes, hidden-char stripping, adversarial test suite, `SECURITY-AUDIT-V8.md` | High-value, surgical hardening; 152 of 161 changed files (three-dot diff vs `#46`) are `dist/` chunk churn |

---

## 1. Audit of `edu mcp` CLI Flags

Across `#46` (13 options) and `#50` (+3 options), `edu mcp` exposes **16 options**:

| Flag | Source | Env Var Equivalent | Role | Simplicity Finding |
|---|---|---|---|---|
| `--project <name\|path>` | pre-v8 | `EDU_PROJECT` | Pin workspace or `"global"` | Keep. Clear and necessary for non-workspace hosts (Hermes, launchd). |
| `--home <path>` | `#46` | `EDU_HOME` | Pin Edu home when host strips env | Keep. Essential for Codex env filtering. |
| `--profile <value>` | pre-v8 + `#46` | `EDU_MCP_PROFILE` (surface only) | Repeatable: `full\|memory` **and/or** `personal\|cheil` | **Overloaded.** Forces `--profile personal --profile memory` and diverges from `EDU_MCP_PROFILE` (tool surface) and `EDU_BUNDLE_PROFILE` (vault profile). |
| `--instructions <path>` | `#46` | — | Override `initialize` instructions | Keep. Advanced override; good default (workspace `EDU.md` on HTTP). |
| `--http` | `#46` | — | Switch transport to Streamable HTTP | Keep for local HTTP (`edu mcp --http`). |
| `--host <ip>` | `#46` | — | HTTP bind address (`127.0.0.1`) | Keep for explicit bind; redundant with `--allow-remote` when using `--remote <host>`. |
| `--port <n>` | `#46` | — | HTTP port (`8787`) | Keep. Sensible default. |
| `--allow-remote` | `#46` | — | Opt-in to non-loopback bind | Keep as explicit low-level flag; **collapse behind `--remote <host>`** for daily Tailscale usage. |
| `--cors-origin <origin>` | `#46` / `#50` | — | With `--http`: admit one exact browser `Origin` (never `*`) | Keep. Explicit single-origin opt-in for browser MCP clients; on loopback binds, `Host` remains restricted to loopback (plus the `--oauth-issuer` hostname in `#50`), whereas remote binds do not apply that `Host` allowlist. |
| `--readonly` | `#46` | — | Block mutating tools (HTTP default) | Keep. Useful for read-only stdio (e.g., benchmarks, untrusted readers). |
| `--readwrite` | `#46` | — | Opt-in to writes over HTTP | Keep. Explicit safety opt-in over fail-closed `--readonly` default. |
| `--write-folders <csv>` | `#46` | `EDU_MCP_WRITE_FOLDERS` | Confine writes to brain-relative folders | Keep. Over `--http`, must remain paired with explicit `--readwrite` (env var must never weaken HTTP read-only); stdio is writable by default and accepts `--write-folders` alone. |
| `--allow-cheil-http` | `#46` | — | Opt-in to serving `cheil` over HTTP | Keep. Deliberate friction protecting work/personal isolation. |
| `--oauth` | `#50` | — | Enable built-in OAuth 2.1 AS | Can be implied by `--oauth-issuer` (already true in `#50`), and both should imply `--http` rather than failing with `--oauth needs --http`. |
| `--oauth-issuer <url>` | `#50` | — | Public HTTPS origin for OAuth AS | Keep; already implies `--oauth`. Should also imply `--http`. |
| `--oauth-approval-secret <secret>` | `#50` | `EDU_OAUTH_APPROVAL_SECRET` | Owner consent secret | **Cut before v8.0.** Passing secrets on CLI argv leaks into `ps aux` and shell history—contradicting `#46`'s deliberate omission of `--token`. Keep env var (`EDU_OAUTH_APPROVAL_SECRET`, plus a proposed `EDU_OAUTH_APPROVAL_SECRET_FILE`) and generated stderr default. |

### Key UX Cuts for `edu mcp`

1. **Smart preset `--remote <host>` (implemented in this PR):**
   - **Before:** `edu mcp --http --host 100.64.0.10 --allow-remote` (3 flags to remember for the #1 remote path).
   - **After:** `edu mcp --remote 100.64.0.10` (1 flag, **identically fail-closed**: still requires `EDU_MCP_TOKEN`/`EDU_MCP_TOKEN_FILE` off loopback — built-in `--oauth --oauth-issuer` is pending `#50` integration — still defaults `--readonly`, still refuses `cheil` without `--allow-cheil-http`, refuses wildcard addresses `0.0.0.0`/`::`, normalized IPv4/IPv6 equivalents, and scoped IPv6 wildcards like `::%0`, requires balanced IPv6 brackets and a single valid zone with no `:` or extra `%`, refuses authority-invalid strings (`user@`, `/path`, `?`, `#`) and embedded `host:port`, and refuses `--remote` combined with `--host`).
2. **Grouped `--help` with examples (implemented in this PR):**
   - Replaces the flat option dump on this branch with 3 Commander `.helpGroup(...)` sections (`Workspace & profile:`, `HTTP server:`, `Access policy:`) plus 3 copy-pasteable examples (`edu mcp`, `edu mcp --http`, `edu mcp --remote <tailscale-ip>`). When `#46`/`#50` integrate, `--cors-origin` fits under `HTTP server:` and OAuth flags slot cleanly into a 4th `OAuth 2.1:` group.
3. **Separate `--tools full|memory` from `--profile personal|cheil` (cut before v8.0):**
   - Keep `--profile full|memory` accepted as a deprecated alias for backward compatibility, while documenting `--profile personal|cheil` for the vault boundary and `--tools full|memory` for the MCP tool surface. Eliminates `--profile personal --profile memory`.
4. **Drop `--oauth-approval-secret` CLI flag in `#50` (cut before v8.0):**
   - Keep `EDU_OAUTH_APPROVAL_SECRET` (and a proposed `EDU_OAUTH_APPROVAL_SECRET_FILE` matching `EDU_MCP_TOKEN_FILE`) plus the auto-generated secret printed to stderr. Fewer flags *and* stronger hygiene.

---

## 2. Audit of the Install & Onboarding Journey

Today, a new or upgrading user encounters **six different setup paths** across docs and scripts:

| Host / Surface | Current User Steps | Friction / Gaps Found |
|---|---|---|
| **CLI base (`install.sh` / `install.ps1`)** | `curl ... install.sh \| sh` or `irm ... install.ps1 \| iex` | `install.sh` supports `--hosts` and `--join`; `install.ps1` does not. Both duplicate the exact 43-line `VERIFY_JS` block verbatim. |
| **Claude Code** | `install.sh` → `/plugin marketplace add` → `/plugin install edu@edu` → `edu setup` → `edu doctor` | `README.md` (`#44`) explicitly warns *"Manual plugin installation is incomplete on its own: run `edu setup` afterward"*. Five commands for one host. |
| **Claude Desktop (`.mcpb`)** | Clone repo → `npm ci && npm run build:mcpb` → open `dist/edu.mcpb` | **Requires a source checkout today:** `#44` accurately documents building `dist/edu.mcpb` from source (`npm ci` installs `esbuild` before `npm run build:mcpb`) because `scripts/release.ts` (`assetNames`) and `.github/workflows/release.yml` only build/upload `edu-agent-<version>.tgz`, `edu-agent.tgz`, and `SHA256SUMS`. Publishing `edu.mcpb` on GitHub Releases is a high-leverage UX improvement. |
| **Codex CLI** | `codex plugin marketplace add` → `codex plugin add edu@edu` → `edu setup` → **hand-edit `~/.codex/config.toml`** | `npm run build:plugins -- --home <path> --profile personal` (`#45`) only works from a source repo checkout, not from a global `npm install -g edu-agent`. Global users still edit TOML by hand. |
| **Gemini CLI / Antigravity** | `agy plugin install "$(npm root -g)/edu-agent/plugins/agy"` or copy `templates/gemini-extension.json` | `templates/gemini-extension.json` (`#44`, `"version": "8.0.0"`, hand-listed 14 skills) is static and disconnected from `scripts/build-plugins.ts` and `edu setup`. |
| **CLI onboarding verbs (`edu --help`)** | `Get started:` lists **13 commands**, including `init`, `install`, `setup`, `join`, `create`, `vault`, `sync` | `edu install` (legacy managed-file adapter installer) is no longer mentioned in v8 `README.md` (`#44`), yet appears *above* `edu setup` in `edu --help`. Users cannot tell whether to run `edu init`, `edu install`, or `edu setup`. |

### Target One-Command Journey (Pre-v8.0 Goal)

1. **CLI + all detected coding CLIs (1 command):**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/EduardoMoraga/edu/main/scripts/install.sh | sh
   ```
   Already installs Node ≥ 22 (if needed), verifies `SHA256SUMS`, installs `edu-agent`, and runs `edu setup --yes`.
   - Extend `edu setup` with `--home <path>` and `--profile personal|cheil` so Codex users on global installs get pinned `args` in `~/.codex/config.toml` without cloning the repo or hand-editing TOML.
   - Hide `edu install` from `edu --help` (keep it working as a deprecated compatibility command) so `edu setup` is the single obvious verb.
2. **Claude Desktop (proposed 1-click improvement):**
   - Wire `npm run build:mcpb` into `.github/workflows/release.yml` and `scripts/release.ts` so every GitHub Release publishes `edu.mcpb` (hashed in `SHA256SUMS`), removing the need for a source checkout and allowing `#44`'s Desktop docs to switch from `npm run build:mcpb` to a direct release download.
3. **Gemini CLI / Antigravity (0 manual JSON edits):**
   - Generate `gemini-extension.json` inside `scripts/build-plugins.ts` from `package.json` version + `templates/skills/`, instead of hand-maintaining `templates/gemini-extension.json`.

---

## 3. Audit of Redundant Files, Scripts, Templates & Diff Noise

### 3.1 Tracked `dist/` Hashed-Chunk Churn (Highest Repo Friction)
`tsup.config.ts` uses ESM default `splitting: true`, emitting ~50 content-hashed chunks (`dist/chunk-XXXXXXXX.js` + `.js.map`) that are tracked in git and enforced by `scripts/check-dist.mjs`.
- **Measured impact in v8 PRs (fetched three-dot diffs against each PR's base):** `#45` (151/160 = 94%), `#46` (187/216 = 87%), `#50` (140/152 = 92%), `#51` (152/161 = 94%) — 630 `dist/` files total.
- **Why it hurts:** Every 10-line fix rotates chunk hashes, causes guaranteed merge conflicts across stacked branches, and triggers GitHub's 100-file truncation in PR review and `gh pr view`.
- **Recommendation (Cut before v8.0):** Keep `dist/` buildable in `prepack` / CI / release, and either (a) stop tracking `dist/` in git if direct git-branch installs are no longer supported (note: `install.sh`, `install.ps1`, and `edu update` all install verified release tarballs, not git URLs), **or** (b) disable chunk splitting (`splitting: false`) so only `dist/cli.js` and `dist/index.js` change per PR instead of 140 files.

### 3.2 Dead Code & Duplicated Helpers in `src/cli/` (Cut Now)
1. **Dead `mcp` command in `src/cli/commands/integrations.ts` (lines 36–44):** Registered `edu mcp` with a stdio-only action that `registerMcpProject` (`src/cli/commands/mcp.ts`) immediately overwrote one line later in `src/cli/program.ts`. Removing it makes `src/cli/commands/mcp.ts` the single owner of `edu mcp`.
2. **Three copies of CLI-name validation:** `src/core/contracts.ts` already defines `CLI_IDS`. Yet `src/cli/commands/setup.ts` re-declared `CLI_CHOICES`, `src/cli/commands/plugins.ts` re-declared `CLIS` + `parseClis`, and `src/cli/commands/crew.ts` re-declared its own strict `parseCli`. Consolidating on `CLI_IDS` + `setup.ts`'s `parseCli` (with `{ strict: true }` for `crew`) and `parseCliList` removes 2 duplicate copies with stricter list validation: `install` now also rejects empty comma-separated segments (`codex,,pi`), both `install` and `setup` reject an explicit empty `--cli ""`, and `crew` retains strict exact-case/no-whitespace matching.

### 3.3 Templates, Scripts & Docs Overlap Across PRs `#44`–`#51`
- **`templates/gemini-extension.json` (`#44`):** Static manifest (`"version": "8.0.0"` and a hand-listed 14-skill array) maintained outside `scripts/build-plugins.ts`; also ships inside `npm pack` via `"files": ["templates"]` alongside `plugins/agy/`. Generate it in `build-plugins.ts` before `v8.0.0`.
- **24 scripts in `scripts/` overlapping PR `#47`'s `test/e2e/`:** `scripts/mcp-smoke.mjs`, `scripts/mcp-call.mjs`, `scripts/smoke-source.mjs`, `scripts/agent-matrix.sh`, `scripts/install-matrix.sh`, and `scripts/install-matrix-case.sh` predate the cross-OS `test/e2e/` Vitest suite (`#47`). Audit and retire scripts superseded by `npm run test:e2e`.
- **Two benchmark surfaces (`src/bench/` vs `bench/` in `#49`):** `edu bench` already exists as a CLI command, while PR `#49` (`3ecbf63`) adds a standalone `bench/run.ts` + corpus + a 3,712-line `bench/results.json` (30 queries) committed to git. Keep the reproducible corpus and `bench/run.ts`, add an npm script (`bench:v8` or link from `docs/BENCHMARK.md`), and consider trimming or gitignoring raw `bench/results.json` snapshots if `docs/BENCHMARK.md` already holds the measured tables (or keeping only compact summary JSON).
- **Historical docs clutter (`docs/`):** 7 micro-docs `docs/edu-3.0-*.md` (344–3,457 bytes each), `docs/EDU-2.0-PLAN.md`, `docs/EDU-2.1-PLAN.md`, `docs/EDU-5.0-PLAN.md`, and `docs/guides/upgrade-2.0.md`, `upgrade-2.1.md`, `install-5.0.md` sit alongside v8's clean `docs/MIGRATION-7-to-8.md`. Moving superseded pre-v7 plans/micro-docs into `docs/archive/` keeps `docs/` scannable for v8 readers without deleting history.

---

## 4. Ranked Table of Concrete Cuts

### A. Cut Now (Implemented in This PR — `feat/v8-simplicity-pass`)

| Rank | Cut | Files | User / Maintainer Win | Security / Compatibility Check |
|---:|---|---|---|---|
| 1 | Add `--remote <host>` fail-closed preset on `edu mcp` | `src/mcp/launch.ts`, `src/mcp/http.ts`, `src/cli/commands/mcp.ts`, `src/mcp/launch.test.ts` | Collapses `--http --host <ip> --allow-remote` (3 flags) into `edu mcp --remote <tailscale-ip>` (1 flag) | Zero weakening: still requires Bearer token (`EDU_MCP_TOKEN`/`EDU_MCP_TOKEN_FILE`) off loopback (built-in `--oauth --oauth-issuer` pending `#50` integration), defaults `--readonly`, refuses `cheil` without `--allow-cheil-http`, refuses wildcard `0.0.0.0`/`::` (including normalized equivalents and scoped IPv6 wildcards like `::%0`), requires balanced IPv6 brackets and a single valid zone with no `:` or extra `%`, refuses authority-invalid strings (`user@`, `/path`, `?`, `#`) and `host:port`, and rejects `--remote` + `--host`. Existing flags & tests 100% preserved. |
| 2 | Group `edu mcp --help` into 3 scannable sections + examples | `src/cli/commands/mcp.ts`, `src/cli/commands/mcp.test.ts` | Replaces flat option dump with `Workspace & profile:`, `HTTP server:`, `Access policy:`, and 3 copy-paste examples | `edu doctor`'s `edu mcp --help` probe still matches `/edu mcp\b/`; all option names unchanged. |
| 3 | Remove dead duplicate `mcp` command registration | `src/cli/commands/integrations.ts`, `src/cli/commands/mcp.ts` | Single owner for `edu mcp`; removes 10 lines of unreachable stdio-only action | `scripts/build-mcpb.ts` (`program.command('mcp'); registerMcpProject(...)`) remains 100% compatible. |
| 4 | Deduplicate CLI list constants & parsers (`CLI_IDS`) | `src/cli/commands/setup.ts`, `src/cli/commands/plugins.ts`, `src/cli/commands/crew.ts` | One source of truth (`CLI_IDS`) and shared parser across `init`, `install`, `setup`, `crew`, `live`, `create` | Stricter list validation: `parseCliList` rejects empty comma-separated segments (`codex,,pi`) for both `install` and `setup` and rejects an explicit empty `--cli ""`; `crew` retains strict exact-case/no-whitespace matching via `parseCli(..., { strict: true })`. |

### B. Cut Before `v8.0.0` Tag

| Rank | Cut | Target PR / Files | Why Before Tag |
|---:|---|---|---|
| 1 | Proposed: wire `edu.mcpb` into `scripts/release.ts` + `.github/workflows/release.yml` (and `SHA256SUMS`) | Release pipeline (`#45` / `#44` UX improvement) | Eliminates the source-checkout requirement for Claude Desktop users (`npm run build:mcpb` → `dist/edu.mcpb`) so Desktop install becomes a verified 1-click download. |
| 2 | Remove `--oauth-approval-secret` CLI argv flag in `#50` (keep `EDU_OAUTH_APPROVAL_SECRET` + proposed `EDU_OAUTH_APPROVAL_SECRET_FILE` + stderr default) | `#50` (`src/cli/commands/mcp.ts`, `src/mcp/oauth.ts`) | Eliminates 1 flag and aligns OAuth with `#46`'s rule against passing secrets on CLI argv (`ps aux` / shell history). |
| 3 | Have `--oauth` / `--oauth-issuer` imply `--http` in `#50` (and add `OAuth 2.1:` help group) | `#50` (`src/cli/commands/mcp.ts`) | Cuts redundant `--http` when starting OAuth HTTP mode; fits the new grouped `--help`. |
| 4 | Eliminate tracked `dist/` chunk-hash churn (`splitting: false` in `tsup.config.ts`, or stop tracking `dist/`) | `tsup.config.ts`, `scripts/check-dist.mjs` | Cuts ~90% of PR diff noise and removes stacked-PR merge conflicts across `#45`/`#46`/`#50`/`#51`. |
| 5 | Generate `gemini-extension.json` in `scripts/build-plugins.ts` (delete static `templates/gemini-extension.json`) | `#44` + `scripts/build-plugins.ts` | Prevents the version (`8.0.0`) and 14-skill list from drifting on future releases and skill additions. |
| 6 | Add `--home` / `--profile` to `edu setup` for Codex MCP pinning | `src/cli/commands/plugins.ts`, `src/setup/` | Lets global `npm install -g` Codex users pin `--home`/`--profile` in one command instead of hand-editing `~/.codex/config.toml` or cloning the repo. |
| 7 | Hide legacy `edu install` from `edu --help` (keep as deprecated alias) | `src/cli/commands/setup.ts` | Removes ambiguity between `edu install` and `edu setup` in `Get started:`; matches v8 `README.md`. |
| 8 | Add `--tools full\|memory` (keeping `--profile full\|memory` as deprecated alias) | `src/mcp/launch.ts`, `src/cli/commands/mcp.ts` | Ends the `--profile personal --profile memory` overload. |
| 9 | Align `scripts/install.ps1` flags (`--hosts`, `--join`) with `scripts/install.sh` + archive superseded pre-v7 docs/smoke scripts | `scripts/`, `docs/` | Windows parity and cleaner repo navigation alongside PR `#47` `test/e2e/`. |

### C. Keep (Justified Complexity — Do Not Cut)

| Mechanism | Source | Why It Earns Its Complexity |
|---|---|---|
| **Fail-closed `--readonly` default on `--http`** (plus suspending note-cache saves, usage ledger, brain init, and refreshing crew reads) | `#46` | Prevents remote/untrusted clients from silently mutating the vault or leaving disk side effects. |
| **`--write-folders` requiring explicit `--readwrite` over `--http`** (and `EDU_MCP_WRITE_FOLDERS` never loosening HTTP `--readonly`; stdio is writable by default and accepts `--write-folders` alone) | `#46` | A stray environment variable must never turn a read-only HTTP server writable. |
| **Hard `personal` vs `cheil` isolation** (`--allow-cheil-http`, `assertBrainsBelongToProfile`, ancestor `profile.json` walk, explicit Cheil consent checkbox in `#50`) | `#46`, `#50` | Non-negotiable legal/work boundary; crossing profiles is a data-leak incident, not a UX annoyance. |
| **Bearer token guard** (≥32 chars, no whitespace, POSIX `chmod 600` / `mode & 0o077` check — `#46` skips mode-bit checks on Windows, while `#50` adds fail-closed Windows `Get-Acl` checks allowing only current user, `SYSTEM`, and `Administrators` — SHA-256 + `timingSafeEqual`, env-only, loopback DNS-rebinding `Host`/`Origin` check + exact `--cors-origin` opt-in) | `#46`, `#50` | Small footprint, zero external deps, eliminates entire classes of remote/local-browser attacks. |
| **Symlink & guidance hardening** (`lstat` symlink refusal on all platforms + `O_NOFOLLOW` on POSIX + post-open `fstat` `dev`/`ino` pinning on Windows, 64 KiB cap, symlink tier-scan skip, hidden/bidi character stripping while keeping LRM, RLM, and isolated ZWNJ/ZWJ) | `#51` | Fixes confirmed real leaks found by adversarial testing while preserving symlinked brain roots (`~/.edu/brain` → vault). |
| **OAuth 2.1 security controls** (PKCE S256-only, CIMD public-IP SSRF + connect-time DNS-rebinding guard + wall-clock deadline, refresh rotation + reuse family revocation, single-use CSRF + `SameSite=Strict` cookie, hashed owner-only store checked with POSIX `0600` or Windows `Get-Acl` allowing user, `SYSTEM`, `Administrators` plus `CREATOR OWNER` on directories, OAuth write scopes that only further constrain server policy, invalidated stream termination on revalidation, and session `404` re-init when effective policy changes) | `#50` | Required by the MCP remote authorization specification for Claude web/mobile custom connectors; cutting corners here breaks security or spec compliance. |
| **Global Vitest home isolation & teardown guard** (worker-level Node fs interception for direct reads/writes, plus isolated env vars and teardown Edu-managed entry digest checks on watched files for subprocesses) | `#48` | Prevents tests from accidentally touching `~/.codex`, `~/.claude`, `~/.gemini`, `~/.edu`, or `~/Edu` (already caught a real `CODEX_HOME` leak); explicitly documents the worker-vs-subprocess boundary. |
| **Self-contained zero-dep ZIP32 `.mcpb` builder** | `#45` | Works identically on macOS, Linux, and Windows with no external `zip` binary and deterministic timestamps. |
