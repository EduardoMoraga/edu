# Migration Guide: Edu 7.1.0 → 8.0.0

Edu 8.0.0 ("The Portable Brain") adds a unified Streamable HTTP transport (with optional built-in
OAuth 2.1) to `edu mcp`, a local Claude Desktop bundle builder (`npm run build:mcpb` →
`dist/edu.mcpb`), a Gemini CLI extension starter template, and explicit `--home` / `--profile` CLI
flags for hosts that strip environment variables.

**There are zero breaking changes to your vault format.** Your Markdown notes, YAML frontmatter,
`1-canonical/`, `2-episodic/`, `3-transitive/` folders, `personal`/`cheil` profile isolation, and
Git sync all keep working unchanged. Quality hooks remain **OFF by default**.

---

## 1. Back up your brain first

Edu never deletes user memory, but always back up your `EDU_HOME` and active vault directory before
upgrading. **Do not trust an inherited `EDU_HOME` environment variable** (for example, a shell still
pointing at a Cheil profile): explicitly set `EDU_HOME` for the profile you are backing up, verify
the resolved profile and vault path before copying, abort if either mismatches or is missing, and
keep **personal** and **Cheil** backups in completely separate destinations.

**macOS / Linux (personal profile):**

```bash
(
  set -euo pipefail
  unset EDU_HOME
  edu_home="$HOME/.edu"
  profile="$(EDU_HOME="$edu_home" edu doctor --json | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(String(d.portable?.profile ?? ""));')"
  [ "$profile" = "personal" ] || { echo "Expected personal profile, got: ${profile:-<empty>}" >&2; exit 1; }
  vault="$(EDU_HOME="$edu_home" edu sync --status --json | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(String(d.vault ?? ""));')"
  [ -n "$vault" ] && [ -d "$vault" ] || { echo "Active personal vault not found: ${vault:-<null>}" >&2; exit 1; }
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup="$HOME/edu-backups/personal/$stamp"
  mkdir -p "$backup"
  cp -R "$edu_home" "$backup/edu-home"
  cp -R "$vault" "$backup/vault"
)
```

**Windows PowerShell (personal profile):**

```powershell
$ErrorActionPreference = 'Stop'
$prevEduHome = $env:EDU_HOME
try {
  $eduHome = Join-Path $HOME '.edu'
  $env:EDU_HOME = $eduHome
  $profile = (edu doctor --json | ConvertFrom-Json).portable.profile
  if ($profile -ne 'personal') { throw "Expected personal profile, got: $profile" }
  $vault = (edu sync --status --json | ConvertFrom-Json).vault
  if (-not $vault -or -not (Test-Path -Path $vault -PathType Container)) {
    throw "Active personal vault not found: $vault"
  }
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $backup = Join-Path $HOME "edu-backups\personal\$stamp"
  New-Item -ItemType Directory -Force -Path $backup | Out-Null
  Copy-Item -Recurse -Force $eduHome (Join-Path $backup 'edu-home')
  Copy-Item -Recurse -Force $vault (Join-Path $backup 'vault')
} finally {
  if ($null -eq $prevEduHome) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue }
  else { $env:EDU_HOME = $prevEduHome }
}
```

If you maintain an isolated `cheil` profile, run the same check with its explicit `EDU_HOME`
(`EDU_HOME="/absolute/cheil-home"`), verify `portable.profile === "cheil"` and that `vault` is
non-null and exists, and copy into a separate Cheil backup destination (for example
`C:\Cheil-backups\$stamp` on Windows) — aborting on any profile mismatch or missing vault path, and
never mixing personal and Cheil paths.

---

## 2. Upgrade Edu

### Standard update (recommended — verified against `SHA256SUMS`)

```bash
edu update --check && edu update v8.0.0 && edu --version && edu doctor
```

Or download, verify `SHA256SUMS`, and install the release tarball directly in one chained command so a failed checksum stops before install:

```bash
curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/edu-agent.tgz \
  && curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/SHA256SUMS \
  && (sha256sum --check --ignore-missing SHA256SUMS || shasum -a 256 --check --ignore-missing SHA256SUMS) \
  && npm install -g ./edu-agent.tgz \
  && edu setup \
  && edu doctor
```

Restart all running coding CLIs and MCP hosts after upgrading so they load the new binary and
plugin files.

### Optional: Claude Desktop bundle (`.mcpb`)

Build the self-contained Desktop bundle from a source checkout (it is not yet published as a GitHub
Release asset):

```bash
npm run build:mcpb
# Produces dist/edu.mcpb
```

Open `dist/edu.mcpb` in Claude Desktop and optionally fill in `edu_home` and `profile` during
install. It runs `edu mcp` over local `stdio` with no OAuth or network setup required.

### Optional: Antigravity (`agy`) vs Gemini CLI

- **Antigravity (`agy`):** refresh the native plugin with `edu setup`, or install directly:
  ```bash
  agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
  ```
- **Gemini CLI:** copy and adapt the starter extension manifest at
  `templates/gemini-extension.json` (which references `EDU.md`, `edu mcp` over `stdio` without
  forcing `EDU_AGENT=agy`, and the bundled `skills/` directory).

---

## 3. Switch Codex to explicit `--home` and `--profile`

Codex filters environment variables when spawning MCP servers, which previously caused `EDU_HOME`
to be dropped in non-default setups. v8 adds `--home <path>` and `--profile <personal|cheil>`
directly to `edu mcp`.

1. Refresh the Codex integration with `edu setup`, then update `[mcp_servers.edu]` in
   `${CODEX_HOME:-$HOME/.codex}/config.toml` if you use a non-default home or profile.
2. Pin your home and profile via `args`, while **preserving `env_vars` (including `EDU_CREW_JOB`)
   and `env = { EDU_AGENT = "codex" }`** so crew worker mode and Codex agent attribution keep working:

```toml
# Before (v7.1 — relied on EDU_HOME surviving host env filtering)
[mcp_servers.edu]
command = "edu"
args = ["mcp"]
env_vars = ["EDU_CREW_JOB", "EDU_HOME", "EDU_PROJECT", "EDU_LOCK_WORKSPACE", "EDU_MCP_PROFILE", "EDU_CEILING_DIRECTORIES"]
env = { EDU_AGENT = "codex" }

# After (v8.0 — explicit CLI arguments survive env stripping; env_vars and EDU_AGENT preserved)
[mcp_servers.edu]
command = "edu"
args = ["mcp", "--profile", "personal", "--home", "/Users/<you>/.edu"]
env_vars = ["EDU_CREW_JOB", "EDU_HOME", "EDU_PROJECT", "EDU_LOCK_WORKSPACE", "EDU_MCP_PROFILE", "EDU_CEILING_DIRECTORIES"]
env = { EDU_AGENT = "codex" }
```

For an isolated Cheil profile, point `--profile cheil` and `--home` to your separate Cheil
`EDU_HOME` (never the personal `~/.edu`), and check it with:

```bash
EDU_HOME="/absolute/cheil-home" edu doctor
```

`edu doctor` verifies the active profile, `EDU_HOME` source, observed vault Git remote match, and
local MCP readiness (its readiness probe checks `edu mcp --help` without starting a server in your
brain).

---

## 4. Test read-only remote MCP over Streamable HTTP

v8 folds `edu-cloud`'s Streamable HTTP capability directly into `edu mcp --http`, reading your real
Markdown vault instead of a separate `~/.edu-cloud` store. You can retire any standalone
`edu-cloud` process once verified.

Binding to your Tailscale IP connects agents running on your tailnet devices (MacBook, Omarchy,
Mac mini, FFM, iPhone over Tailscale). Cloud-hosted web/mobile connectors (such as Claude.ai web)
require a public HTTPS URL + OAuth 2.1 (`--oauth --oauth-issuer <https-origin>`).

### Step A — Local loopback smoke test

Start the server on localhost first (read-only by default, no token needed for loopback):

```bash
edu mcp --http --port 8787
```

In a second terminal, confirm RFC 9728 and OAuth 2.1 discovery routes fail closed (`404`) when
neither `EDU_OAUTH_ISSUER` nor `--oauth` is set:

```bash
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp
curl -i http://127.0.0.1:8787/.well-known/oauth-authorization-server
# Expected: HTTP/1.1 404 Not Found
```

Stop the local server with `Ctrl+C`.

### Step B — Expose read-only over your Tailscale IP (or behind HTTPS with OAuth 2.1)

1. Generate a strong Bearer token (at least 32 characters, no whitespace) and store it in an
   environment variable or owner-only token file (`EDU_MCP_TOKEN_FILE` with `chmod 600`):

   ```bash
   export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
   ```

2. Find your machine's Tailscale IPv4 address (`tailscale ip -4`) and start Edu bound directly to
   that Tailscale IP (read-only by default):

   ```bash
   edu mcp --http --host "$(tailscale ip -4)" --allow-remote
   ```

   (Default port is `8787`; pass `--port <n>` if you want another port. For OAuth 2.1 instead of or
   alongside a static Bearer token, pass `--oauth --oauth-issuer https://<public-host>`, which
   exposes `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`,
   `/.well-known/oauth-authorization-server`, and `/oauth/{authorize,token,register,revoke}`.)

3. Verify fail-closed protection from another device on your tailnet:
   - Requests without a valid `Authorization: Bearer <token>` must be rejected (`401`).
   - Read-only HTTP permits **8 tools in `full` profile** (`edu_brief`, `edu_recall`, `edu_read`,
     `edu_commitments`, `edu_capabilities`, `edu_projects`, `edu_crew_artifact`, `edu_route`) or
     **6 tools in `memory` profile** (dropping `edu_crew_artifact` and `edu_route`).
     `edu_crew_status` and `edu_crew_result` are excluded in read-only mode because they refresh
     crew jobs as they read. `edu_project_use` is always locked on HTTP (`workspaceLocked`).
   - Mutating tools (`edu_remember`, `edu_propose_canonical`, `edu_crew_dispatch`, etc.) are
     blocked in default `--readonly` mode.

### Safety reminders for `--http`

- **Personal profile only by default:** `--http` refuses to start on a `cheil` profile unless
  `--allow-cheil-http` is passed explicitly. Keep Cheil data local; if you ever expose separate
  profiles, run them as separate processes with separate tokens and endpoints (a deployment
  requirement).
- **Opt-in writes (`--write-folders` / `EDU_MCP_WRITE_FOLDERS`):** if you later want a remote
  client to write notes, pass both `--readwrite` and a `--write-folders` allowlist (or set
  `EDU_MCP_WRITE_FOLDERS`) using paths **relative to the brain folder** (for example
  `--write-folders "2-episodic,3-transitive"` for `edu_remember` / `edu_session_open`, or all three
  tiers `--write-folders "1-canonical,2-episodic,3-transitive"` if clients also call
  `edu_session_close`, which runs maintenance across all three tiers). The allowlist governs **note
  files** (Edu's own brain bookkeeping — catalog, index, log, usage ledger — is still written,
  while tools whose writes cannot be confined, such as crew/orchestration, are refused). Do **not**
  pass vault-root paths like `01-CONOCIMIENTO/inbox`. Path traversal (`..`) is blocked.
- **Loopback host/origin guard & reverse proxies:** loopback mode (`127.0.0.1`) enforces a
  DNS-rebinding guard that rejects non-loopback `Host` and `Origin` headers with `403`, **except**
  when `--oauth --oauth-issuer <https-origin>` is configured (admitting the configured issuer
  host/origin so a loopback server can sit behind a TLS reverse proxy such as `tailscale serve`)
  and/or an explicit opt-in `--cors-origin <origin>` is configured for allowed browser origins.
  Without `--oauth --oauth-issuer`, bind directly to your Tailscale IP with
  `edu mcp --http --host <tailscale-ip> --allow-remote` and `EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`.
  Never log `EDU_MCP_TOKEN`.

---

## 5. Rollback

Because v8 does not alter the vault format, rolling back only requires reinstalling v7.1.0 and
(if needed) restoring config from your Step 1 backup:

```bash
edu update v7.1.0 && edu setup && edu doctor
```

Your notes in `~/.edu` and your vault remain intact either way.
