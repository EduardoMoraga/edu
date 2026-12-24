# Migration Guide: Edu 7.1.0 → 8.0.0

Edu 8.0.0 ("The Portable Brain") adds a unified Streamable HTTP transport to `edu mcp`, one-click
Claude Desktop packaging (`.mcpb`), a Gemini CLI / Antigravity extension manifest, and explicit
`--home` / `--profile` CLI flags for hosts that strip environment variables.

**There are zero breaking changes to your vault format.** Your Markdown notes, YAML frontmatter,
`1-canonical/`, `2-episodic/`, `3-transitive/` folders, `personal`/`cheil` profile isolation, and
Git sync all keep working unchanged. Quality hooks remain **OFF by default**.

---

## 1. Back up your brain first

Edu never deletes user memory, but always back up `EDU_HOME` (default `~/.edu`) and your vault
folder (`~/Edu` or your custom vault path) before upgrading.

**macOS / Linux:**

```bash
stamp="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$HOME/edu-backups/$stamp"
cp -R "${EDU_HOME:-$HOME/.edu}" "$HOME/edu-backups/$stamp/edu-home"
[ -d "$HOME/Edu" ] && cp -R "$HOME/Edu" "$HOME/edu-backups/$stamp/Edu"
```

**Windows (PowerShell):**

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $HOME "edu-backups\$stamp"
New-Item -ItemType Directory -Force -Path $backup | Out-Null
$eduHome = if ($env:EDU_HOME) { $env:EDU_HOME } else { Join-Path $HOME '.edu' }
Copy-Item -Recurse -Force $eduHome (Join-Path $backup 'edu-home')
if (Test-Path (Join-Path $HOME 'Edu')) {
  Copy-Item -Recurse -Force (Join-Path $HOME 'Edu') (Join-Path $backup 'Edu')
}
```

If you maintain an isolated `cheil` profile on Windows, back up its separate `EDU_HOME` and vault
root (`C:\Cheil`) in a separate Cheil backup folder — never mix personal and Cheil paths.

---

## 2. Upgrade Edu

### Standard update (verified against `SHA256SUMS`)

```bash
edu update --check
edu update
edu --version
edu doctor
```

Or verify and install the release tarball directly:

```bash
curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/edu-agent.tgz
curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS   # macOS: shasum -a 256 --check --ignore-missing SHA256SUMS
npm install -g ./edu-agent.tgz
edu setup
edu doctor
```

Restart all running coding CLIs and MCP hosts after upgrading so they load the new binary and
plugin files.

### Optional: one-click install for Claude Desktop (`.mcpb`)

Download `edu.mcpb` from the v8.0.0 GitHub Release (or build it from source with
`npm run build:mcpb`) and open it in Claude Desktop. Optionally fill in `edu_home` and `profile`
during install. It runs `edu mcp` over local `stdio` with no OAuth or network setup required.

### Optional: Gemini CLI / Antigravity extension

v8 adds `templates/gemini-extension.json` referencing `edu mcp` over stdio, `GEMINI.md` /
`AGENTS.md` context, and Edu's skills. Refresh your Antigravity plugin with `edu setup` or:

```bash
agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
```

---

## 3. Switch Codex to explicit `--home` and `--profile`

Codex filters environment variables when spawning MCP servers, which previously caused `EDU_HOME`
to be dropped in non-default setups. v8 adds `--home <path>` and `--profile <personal|cheil>`
directly to `edu mcp`.

1. Refresh the Codex plugin with `edu setup` (or update `[mcp_servers.edu]` in
   `~/.codex/config.toml`).
2. Pin your home and profile explicitly via `args` instead of relying only on `EDU_HOME`:

```toml
# Before (v7.1 — relied on EDU_HOME surviving host env filtering)
[mcp_servers.edu]
command = "edu"
args = ["mcp"]

# After (v8.0 — explicit CLI arguments survive env stripping)
[mcp_servers.edu]
command = "edu"
args = ["mcp", "--profile", "personal", "--home", "/Users/<you>/.edu"]
```

For an isolated Cheil profile, point `--profile cheil` and `--home` to your separate Cheil
`EDU_HOME` (never the personal `~/.edu`). Run `edu doctor` to verify active profile, `EDU_HOME`
source, vault Git remote match, and local MCP readiness.

---

## 4. Test read-only remote MCP over Tailscale

v8 folds `edu-cloud`'s Streamable HTTP capability directly into `edu mcp --http`, reading your real
Markdown vault instead of a separate `~/.edu-cloud` store. You can retire any standalone
`edu-cloud` process once verified.

### Step A — Local loopback smoke test

Start the server on localhost first (read-only by default, no token needed for loopback):

```bash
edu mcp --http --port 8787
```

In a second terminal, confirm RFC 9728 OAuth discovery fails closed (`404`) when `EDU_OAUTH_ISSUER`
is not set:

```bash
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource
# Expected: HTTP/1.1 404 Not Found
```

Stop the local server with `Ctrl+C`.

### Step B — Expose read-only over your Tailscale IP

1. Generate a strong Bearer token (at least 32 characters, no whitespace) and store it in an
   environment variable or token file (`EDU_MCP_TOKEN_FILE` with `chmod 600`):

   ```bash
   export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
   ```

2. Find your machine's Tailscale IPv4 address (`tailscale ip -4`) and start Edu in explicit remote
   read-only mode:

   ```bash
   edu mcp --http \
     --host "$(tailscale ip -4)" \
     --port 8787 \
     --allow-remote \
     --readonly
   ```

3. Verify fail-closed protection from another device on your tailnet:
   - Requests without `Authorization: Bearer <token>` must be rejected (`401`).
   - Read tools (`edu_brief`, `edu_recall`, `edu_read`, `edu_commitments`, `edu_projects`,
     `edu_capabilities`) succeed and return context from your real Markdown vault.
   - Mutating tools (`edu_remember`, `edu_propose_canonical`, `edu_crew_dispatch`) are blocked in
     `--readonly` mode.

### Safety reminders for `--http`

- **Personal profile only by default:** `--http` refuses to start on a `cheil` profile unless
  `--allow-cheil-http` is passed explicitly. Keep Cheil data local.
- **Opt-in writes:** if you later want a remote client to capture inbox notes, pass both
  `--readwrite` and a strict `--write-folders` allowlist (for example
  `--write-folders "01-CONOCIMIENTO/inbox,01-KNOWLEDGE/inbox"`). Path traversal (`..`) is blocked.
- **No public exposure without TLS:** bind to your private Tailscale IP or put a TLS reverse proxy
  (such as `tailscale serve`) in front of loopback `127.0.0.1:8787`. Never log `EDU_MCP_TOKEN`.

---

## 5. Rollback

Because v8 does not alter the vault format, rolling back only requires reinstalling v7.1.0 and
(if needed) restoring config from your Step 1 backup:

```bash
edu update v7.1.0
edu setup
edu doctor
```

Your notes in `~/.edu` and `~/Edu` remain intact either way.
