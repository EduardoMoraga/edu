# Migration Guide: Edu 7.1.0 → 8.0.0

Edu 8.0.0 ("The Portable Brain") adds a unified Streamable HTTP transport (with optional built-in
OAuth 2.1) to `edu mcp`, a local Claude Desktop bundle builder (`npm run build:mcpb` →
`dist/edu.mcpb`), a Gemini CLI extension starter template, and explicit `--home` / `--profile` CLI
flags for hosts that strip environment variables.

**There are zero breaking changes to your vault format.** Your Markdown notes, YAML frontmatter,
`1-canonical/`, `2-episodic/`, `3-transitive/` folders, `personal`/`cheil` profile isolation, and
Git sync all keep working unchanged. Quality hooks remain **OFF by default**.

---

## 1. Pin `EDU_HOME` and back up your brain + Codex config first

By default, Edu keeps your brain intact across upgrades and `edu uninstall` (only an explicit,
confirmed `edu uninstall --purge-brain` deletes the global brain), but always back up your
`EDU_HOME`, active vault repository, and Codex registration before upgrading.

- **Do not trust an inherited `EDU_HOME` environment variable** (for example, a shell still pointing
  at a Cheil profile). Save any prior value, export the explicit `EDU_HOME` for the profile you are
  migrating, and **keep it exported through Steps 1–3 (and Step 5 if you roll back)** — restore the
  prior `EDU_HOME` only after the whole sequence finishes.
- **Works on v7.1.0 and v8.0.0:** validate the profile directly from `"$EDU_HOME/profile.json"`
  (missing file = implicit `personal`; existing file must parse and match the expected `id`,
  canonical `home`, and canonical `remote`), resolve the brain's **live Git root** with
  `git -C <brain> rev-parse --show-toplevel` (instead of trusting a potentially cached `last.vault`
  from `edu sync --status --json`), verify both canonical paths and `origin` agree with the expected
  profile binding, and abort on any mismatch before copying.
- **Back up your Codex `[mcp_servers.edu]` config** (or record its absence) before editing it in
  Step 3, because v7.1.0 `edu mcp` rejects v8's `--home` and `--profile personal|cheil` arguments if
  you roll back.
- Keep **personal** and **Cheil** backups in completely separate destinations.

**macOS / Linux (personal profile — keeps `EDU_HOME` pinned for Steps 1–3):**

```bash
# Save any inherited EDU_HOME and pin the personal home for the entire migration sequence
HAD_PREV_EDU_HOME="${EDU_HOME+1}"
PREV_EDU_HOME="${EDU_HOME-}"
export EDU_HOME="$HOME/.edu"

(
  set -euo pipefail
  expected_profile="personal"
  expected_remote="eduardomoraga/edu-vault"
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # 1) Validate profile.json (works on both v7.1.0 and v8.0.0; missing = implicit personal)
  brain="$(
    EDU_HOME="$EDU_HOME" EXPECTED_PROFILE="$expected_profile" EXPECTED_REMOTE="$expected_remote" node -e '
      const fs = require("node:fs");
      const path = require("node:path");
      const canon = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
      const normRemote = raw => {
        const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
        const m = /^git@github\.com:([^/\s]+\/[^/\s]+)$/i.exec(s)
          || /^ssh:\/\/git@github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(s)
          || /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(s)
          || /^([^:\s/]+\/[^/\s]+)$/.exec(s);
        return m ? m[1].toLowerCase() : "";
      };
      const home = path.resolve(process.env.EDU_HOME);
      const expected = process.env.EXPECTED_PROFILE;
      const expectedRemote = process.env.EXPECTED_REMOTE.toLowerCase();
      const file = path.join(home, "profile.json");
      let brain = path.join(home, "brain");
      if (fs.existsSync(file)) {
        const p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        if (!p || typeof p !== "object" || p.id !== expected) throw new Error(`Expected profile ${expected}, got ${p?.id}`);
        if (canon(p.home) !== canon(home)) throw new Error(`profile.json home mismatch: ${p.home} != ${home}`);
        if (normRemote(p.remote) !== expectedRemote) throw new Error(`profile.json remote mismatch: ${p.remote}`);
        if (typeof p.brain !== "string" || !p.brain.trim()) throw new Error("profile.json brain is missing");
        brain = path.resolve(p.brain);
      } else if (expected !== "personal") {
        throw new Error(`Missing ${file} for non-personal profile ${expected}`);
      }
      if (!fs.existsSync(brain)) throw new Error(`Brain directory not found: ${brain}`);
      process.stdout.write(canon(brain));
    '
  )"

  # 2) Resolve the verified brain live Git root and verify origin + agreement with sync --status
  live_vault="$(git -C "$brain" rev-parse --show-toplevel)"
  origin_url="$(git -C "$live_vault" remote get-url origin)"
  sync_vault="$(EDU_HOME="$EDU_HOME" edu sync --status --json | node -e 'const d = JSON.parse(require("node:fs").readFileSync(0, "utf8")); process.stdout.write(String(d.vault ?? ""));')"
  LIVE_VAULT="$live_vault" SYNC_VAULT="$sync_vault" ORIGIN_URL="$origin_url" EXPECTED_REMOTE="$expected_remote" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const canon = p => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
    const normRemote = raw => {
      const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
      const m = /^git@github\.com:([^/\s]+\/[^/\s]+)$/i.exec(s)
        || /^ssh:\/\/git@github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(s)
        || /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)$/i.exec(s)
        || /^([^:\s/]+\/[^/\s]+)$/.exec(s);
      return m ? m[1].toLowerCase() : "";
    };
    const live = canon(process.env.LIVE_VAULT);
    const synced = process.env.SYNC_VAULT ? canon(process.env.SYNC_VAULT) : "";
    if (synced && synced !== live) throw new Error(`Cached sync vault (${synced}) disagrees with live brain Git root (${live})`);
    const gotRemote = normRemote(process.env.ORIGIN_URL);
    if (gotRemote !== process.env.EXPECTED_REMOTE.toLowerCase()) throw new Error(`Live vault origin mismatch: ${gotRemote || "<unknown>"}`);
  '

  # 3) Copy EDU_HOME, live vault, and Codex registration (or record its absence)
  stamp="$(date +%Y%m%d-%H%M%S)"
  backup="$HOME/edu-backups/personal/$stamp"
  mkdir -p "$backup"
  cp -R "$EDU_HOME" "$backup/edu-home"
  cp -R "$live_vault" "$backup/vault"
  if [ -f "$codex_config" ]; then
    cp "$codex_config" "$backup/codex-config.toml"
  else
    : > "$backup/codex-config.absent"
  fi
  echo "Backup written to: $backup"
)
```

**Windows PowerShell (personal profile — keeps `EDU_HOME` pinned for Steps 1–3):**

```powershell
$ErrorActionPreference = 'Stop'
# Save any inherited EDU_HOME and pin the personal home for the entire migration sequence
$prevEduHome = $env:EDU_HOME
$env:EDU_HOME = Join-Path $HOME '.edu'

$expectedProfile = 'personal'
$expectedRemote = 'eduardomoraga/edu-vault'
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'

function ConvertTo-CanonicalRemote([string]$raw) {
  $s = ($raw.Trim() -replace '^(https?://)[^/\s@]+@', '$1') -replace '\.git$', ''
  if ($s -match '^git@github\.com:([^/\s]+/[^/\s]+)$') { return $Matches[1].ToLowerInvariant() }
  if ($s -match '^ssh://git@github\.com/([^/\s]+/[^/\s]+)$') { return $Matches[1].ToLowerInvariant() }
  if ($s -match '^https://github\.com/([^/\s]+/[^/\s]+)$') { return $Matches[1].ToLowerInvariant() }
  if ($s -match '^([^:\s/]+/[^/\s]+)$') { return $Matches[1].ToLowerInvariant() }
  return ''
}

function Resolve-CanonicalPath([string]$p) {
  try { return (Resolve-Path -LiteralPath $p).ProviderPath.TrimEnd('\').ToLowerInvariant() }
  catch { return [System.IO.Path]::GetFullPath($p).TrimEnd('\').ToLowerInvariant() }
}

# 1) Validate profile.json (works on both v7.1.0 and v8.0.0; missing = implicit personal)
$profileFile = Join-Path $env:EDU_HOME 'profile.json'
$brain = Join-Path $env:EDU_HOME 'brain'
if (Test-Path -LiteralPath $profileFile -PathType Leaf) {
  $p = Get-Content -Raw -LiteralPath $profileFile | ConvertFrom-Json
  if ($p.id -ne $expectedProfile) { throw "Expected profile $expectedProfile, got: $($p.id)" }
  if ((Resolve-CanonicalPath $p.home) -ne (Resolve-CanonicalPath $env:EDU_HOME)) { throw "profile.json home mismatch: $($p.home)" }
  if ((ConvertTo-CanonicalRemote $p.remote) -ne $expectedRemote) { throw "profile.json remote mismatch: $($p.remote)" }
  if (-not $p.brain) { throw 'profile.json brain is missing' }
  $brain = $p.brain
} elseif ($expectedProfile -ne 'personal') {
  throw "Missing $profileFile for non-personal profile $expectedProfile"
}
if (-not (Test-Path -LiteralPath $brain -PathType Container)) { throw "Brain directory not found: $brain" }

# 2) Resolve the verified brain live Git root and verify origin + agreement with sync --status
$liveVault = (& git -C $brain rev-parse --show-toplevel).Trim()
if ($LASTEXITCODE -ne 0 -or -not $liveVault) { throw "Could not resolve live Git root for brain: $brain" }
$originUrl = (& git -C $liveVault remote get-url origin).Trim()
if ($LASTEXITCODE -ne 0) { throw "Could not read Git origin for vault: $liveVault" }
if ((ConvertTo-CanonicalRemote $originUrl) -ne $expectedRemote) { throw "Live vault origin mismatch: $originUrl" }
$syncVault = (edu sync --status --json | ConvertFrom-Json).vault
if ($syncVault -and (Resolve-CanonicalPath $syncVault) -ne (Resolve-CanonicalPath $liveVault)) {
  throw "Cached sync vault ($syncVault) disagrees with live brain Git root ($liveVault)"
}

# 3) Copy EDU_HOME, live vault, and Codex registration (or record its absence)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $HOME "edu-backups\personal\$stamp"
New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item -Recurse -Force $env:EDU_HOME (Join-Path $backup 'edu-home')
Copy-Item -Recurse -Force $liveVault (Join-Path $backup 'vault')
if (Test-Path -LiteralPath $codexConfig -PathType Leaf) {
  Copy-Item -Force $codexConfig (Join-Path $backup 'codex-config.toml')
} else {
  New-Item -ItemType File -Force -Path (Join-Path $backup 'codex-config.absent') | Out-Null
}
Write-Host "Backup written to: $backup"
```

If you maintain an isolated `cheil` profile, run the same backup with its explicit `EDU_HOME`
(`EDU_HOME="/absolute/cheil-home"`), set `expected_profile="cheil"` and
`expected_remote="eduardomcheil/cheil-vault"`, verify the live Git root and origin match before
copying, and write to a separate Cheil backup destination (for example `C:\Cheil-backups\$stamp` on
Windows) — never mixing personal and Cheil paths.

---

## 2. Upgrade Edu

Keep the verified `EDU_HOME` from Step 1 exported (or pin `EDU_HOME="$HOME/.edu"` explicitly if
running this block standalone) so automatic workspace migration and `edu setup` operate only on the
profile you backed up.

### Standard update (recommended — verified against `SHA256SUMS`)

```bash
EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu update --check \
  && EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu update v8.0.0 \
  && edu --version \
  && EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu doctor
```

Or download, verify `SHA256SUMS`, and install the release tarball directly in one chained command so
a failed checksum stops before install:

```bash
curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/edu-agent.tgz \
  && curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/SHA256SUMS \
  && (sha256sum --check --ignore-missing SHA256SUMS || shasum -a 256 --check --ignore-missing SHA256SUMS) \
  && npm install -g ./edu-agent.tgz \
  && EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu setup \
  && EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu doctor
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

- **Antigravity (`agy`):** refresh the native plugin with `EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu setup`, or install directly:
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

1. Refresh the Codex integration with `EDU_HOME="${EDU_HOME:-$HOME/.edu}" edu setup`, then confirm
   you saved the original `[mcp_servers.edu]` stanza (or recorded its absence) in Step 1 before
   editing `${CODEX_HOME:-$HOME/.codex}/config.toml`.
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

Once Steps 1–3 succeed, restore any previous `EDU_HOME` in your shell if needed:

```bash
# macOS / Linux
if [ -n "${HAD_PREV_EDU_HOME:-}" ]; then export EDU_HOME="$PREV_EDU_HOME"; else unset EDU_HOME; fi
```

```powershell
# Windows PowerShell
if ($null -eq $prevEduHome) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prevEduHome }
```

---

## 4. Test read-only remote MCP over Streamable HTTP

v8 folds `edu-cloud`'s Streamable HTTP capability directly into `edu mcp --http`, reading your real
Markdown vault instead of a separate `~/.edu-cloud` store. You can retire any standalone
`edu-cloud` process once verified.

Binding to your Tailscale IP connects agents running on your tailnet devices (MacBook, Omarchy,
Mac mini, FFM, iPhone over Tailscale). Cloud-hosted web/mobile connectors (such as Claude.ai web)
require a public HTTPS URL + OAuth 2.1 (`--oauth --oauth-issuer <https-origin>`).

### Step A — Local loopback smoke test

Start the server on localhost first (read-only by default, no token needed for loopback). To verify
that OAuth discovery and authorization routes fail closed (`404`), ensure `EDU_OAUTH_ISSUER` is
unset **and** omit all built-in OAuth flags (`--oauth`, `--oauth-issuer`, `--oauth-approval-secret`):

```bash
env -u EDU_OAUTH_ISSUER edu mcp --http --port 8787
```

In a second terminal, confirm RFC 9728 and OAuth 2.1 routes return `404`:

```bash
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp
curl -i http://127.0.0.1:8787/.well-known/oauth-authorization-server
# Expected: HTTP/1.1 404 Not Found
```

Stop the local server with `Ctrl+C`.

### Step B — Expose read-only over your Tailscale IP (or behind HTTPS with OAuth 2.1)

1. Generate a strong Bearer token (at least 32 characters, no whitespace) and store it in
   `EDU_MCP_TOKEN` or an owner-only file in `EDU_MCP_TOKEN_FILE`:
   - **POSIX (macOS / Linux):** `chmod 600` on `EDU_MCP_TOKEN_FILE` (checked for owner-only permissions;
     group/other bits are refused).
   - **Windows:** static-token HTTP (`#46`) skips POSIX mode-bit checks, while the OAuth 2.1 build
     (`#50`) enforces fail-closed Windows ACL checks (`Get-Acl`) on `EDU_MCP_TOKEN_FILE`, the OAuth
     `EDU_HOME` folder, and `oauth-store.json` — allowing only the current user, `SYSTEM`, and
     `Administrators` (plus `CREATOR OWNER` on directory rules).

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
   `/.well-known/oauth-authorization-server`, and `/oauth/{authorize,token,register,revoke}`, and
   requires the owner approval secret from `EDU_OAUTH_APPROVAL_SECRET` or the generated value printed
   to stderr on startup to approve consent on `/oauth/authorize`.)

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
  DNS-rebinding guard with `403`: `Host` must be loopback (or the configured `--oauth-issuer`
  hostname when sitting behind a TLS reverse proxy such as `tailscale serve`), and `--cors-origin
  <origin>` admits **one exact browser `Origin` only** (never `*`; `Host` still must be loopback or
  the issuer hostname). Without `--oauth --oauth-issuer`, bind directly to your Tailscale IP with
  `edu mcp --http --host <tailscale-ip> --allow-remote` and `EDU_MCP_TOKEN` / `EDU_MCP_TOKEN_FILE`.
  Never log `EDU_MCP_TOKEN`.

---

## 5. Rollback

Because v8 does not alter the vault format, rolling back only requires reinstalling v7.1.0,
restoring your pre-v8 Codex `[mcp_servers.edu]` stanza (since v7.1.0 `edu mcp` rejects v8's
`--home` and `--profile personal|cheil` flags), and restarting Codex and your other MCP hosts. Keep
`EDU_HOME` explicitly pinned to the profile you are rolling back:

```bash
# Replace "$backup" with the backup directory printed in Step 1
codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"
if [ -f "$backup/codex-config.toml" ]; then
  cp "$backup/codex-config.toml" "$codex_config"
elif [ -f "$backup/codex-config.absent" ]; then
  # If you added other Codex settings after Step 1, remove only the [mcp_servers.edu] block instead of deleting the file
  rm -f "$codex_config"
fi

EDU_HOME="$HOME/.edu" edu update v7.1.0 \
  && EDU_HOME="$HOME/.edu" edu setup \
  && EDU_HOME="$HOME/.edu" edu doctor
```

Restart Codex and all running MCP hosts afterward so they reload the v7.1.0 binary and restored
`[mcp_servers.edu]` registration (if you also edited `EDU_HOME` or vault files, restore them from
`"$backup/edu-home"` and `"$backup/vault"`). Your notes in `~/.edu` and your vault remain intact
either way.
