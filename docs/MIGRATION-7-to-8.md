# Migration Guide: Edu 7.1.0 → 8.0.0

Edu 8.0.0 ("The Portable Brain") adds a unified Streamable HTTP transport (with optional built-in
OAuth 2.1) to `edu mcp`, a local Claude Desktop bundle builder (`npm ci && npm run build:mcpb` →
`dist/edu.mcpb`), a Gemini CLI extension starter template, and explicit `--home` / `--profile` CLI
flags for hosts that strip environment variables.

**There are zero breaking changes to your vault format.** Your Markdown notes, YAML frontmatter,
`1-canonical/`, `2-episodic/`, `3-transitive/` folders, `personal`/`cheil` profile isolation, and
Git sync all keep working unchanged. Quality hooks remain **OFF by default**.

---

## 1. Pin `EDU_HOME` and back up your brain + Codex stanza first

By default, Edu keeps your brain intact across upgrades and `edu uninstall` (only an explicit,
confirmed `edu uninstall --purge-brain` deletes the global brain), but always back up your
`EDU_HOME`, active vault repository, and Codex `mcp_servers.edu` configuration before upgrading.

- **Do not trust an inherited `EDU_HOME` environment variable** (for example, a shell still pointing
  at a Cheil profile). Save any prior value, resolve and export the explicit **absolute** `EDU_HOME`
  for the profile you are migrating, save that verified absolute path inside the backup
  (`edu-home.txt`), and require a verified absolute directory across Steps 1–3 and Step 5 (rollback)
  — restore the prior `EDU_HOME` only after the whole sequence finishes.
- **Works on v7.1.0 and v8.0.0 (including symlinks and Windows junctions):** resolve both
  `$EDU_HOME/brain` and any `profile.json.brain` with Node's `fs.realpathSync.native` before
  comparing or probing Git (PowerShell's `Resolve-Path.ProviderPath` retains link/junction spelling).
  Clear Git repository overrides (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`)
  before every `git` and `edu sync` probe, derive the live Git root from that physical brain path via
  `git -C <brain> rev-parse --show-toplevel`, validate that `edu sync --status --json` exits `0` and
  emits one plain JSON object whose `vault` is a nonempty string matching the physical Git root, and
  compare normalized `owner/repo` without ever printing raw URLs or query tokens on mismatch.
- **Parse TOML properly when snapshotting and restoring Codex `config.toml`:** extract and restore
  only the `mcp_servers.edu` subtree (respecting multiline strings, arrays, inline tables, and quoted
  keys like `[mcp_servers."edu"]`), validate the resulting TOML before atomic rename, and abort if
  restoration fails.
- Keep **personal** and **Cheil** backups in completely separate destinations.

**macOS / Linux (personal profile — set `TARGET_EDU_HOME`, `EXPECTED_PROFILE`, `EXPECTED_REMOTE`, and `BACKUP_ROOT` for other profiles):**

```bash
# Save any inherited EDU_HOME and pin the verified absolute home for the migration sequence
HAD_PREV_EDU_HOME="${EDU_HOME+1}"
PREV_EDU_HOME="${EDU_HOME-}"
expected_profile="${EXPECTED_PROFILE:-personal}"
export EDU_HOME="$(TARGET="${TARGET_EDU_HOME:-$HOME/.edu}" node -e 'const fs = require("node:fs"), path = require("node:path"); process.stdout.write(fs.realpathSync.native(path.resolve(process.env.TARGET)));')"
export EDU_BACKUP="${BACKUP_ROOT:-$HOME/edu-backups/$expected_profile}/$(date +%Y%m%d-%H%M%S)"

(
  set -euo pipefail
  expected_remote="${EXPECTED_REMOTE:-eduardomoraga/edu-vault}"
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # 1) Resolve physical $EDU_HOME/brain via fs.realpathSync.native and validate profile.json (v7.1.0 & v8.0.0)
  brain="$(
    EDU_HOME="$EDU_HOME" EXPECTED_PROFILE="$expected_profile" EXPECTED_REMOTE="$expected_remote" node -e '
      const fs = require("node:fs");
      const path = require("node:path");
      const real = p => fs.realpathSync.native(path.resolve(p));
      const OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
      const normRemote = raw => {
        const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
        const m = /^git@github\.com:([^\s?#]+)$/i.exec(s)
          || /^ssh:\/\/git@github\.com\/([^\s?#]+)$/i.exec(s)
          || /^https:\/\/github\.com\/([^\s?#]+)$/i.exec(s)
          || /^([^\s:?#]+\/[^\s:?#]+)$/.exec(s);
        return m && OWNER_REPO.test(m[1]) ? m[1].toLowerCase() : "";
      };
      const home = real(process.env.EDU_HOME);
      const expected = process.env.EXPECTED_PROFILE;
      const expectedRemote = process.env.EXPECTED_REMOTE.toLowerCase();
      const homeBrain = path.join(home, "brain");
      if (!fs.existsSync(homeBrain)) throw new Error("Home brain directory not found: " + homeBrain);
      const physicalBrain = real(homeBrain);
      const file = path.join(home, "profile.json");
      if (fs.existsSync(file)) {
        const p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        if (!p || typeof p !== "object" || Array.isArray(p) || p.id !== expected) throw new Error("Expected profile " + expected + ", got " + (p && p.id));
        if (typeof p.home !== "string" || !p.home.trim() || real(p.home) !== home) throw new Error("profile.json home mismatch");
        const gotRemote = normRemote(p.remote);
        if (gotRemote !== expectedRemote) throw new Error("profile.json remote mismatch: " + (gotRemote || "<unrecognized>"));
        if (typeof p.brain !== "string" || !p.brain.trim()) throw new Error("profile.json brain is missing");
        if (real(p.brain) !== physicalBrain) throw new Error("profile.json brain disagrees with live home brain (" + physicalBrain + ")");
      } else if (expected !== "personal") {
        throw new Error("Missing " + file + " for non-personal profile " + expected);
      }
      process.stdout.write(physicalBrain);
    '
  )"

  # 2) Clear Git overrides, derive live Git root from physical brain, and verify origin + sync --status
  live_vault="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$brain" rev-parse --show-toplevel)"
  origin_url="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$live_vault" remote get-url origin)"
  sync_json="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR EDU_HOME="$EDU_HOME" edu sync --status --json)"
  LIVE_VAULT="$live_vault" SYNC_JSON="$sync_json" ORIGIN_URL="$origin_url" EXPECTED_REMOTE="$expected_remote" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const real = p => fs.realpathSync.native(path.resolve(p));
    const OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
    const normRemote = raw => {
      const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
      const m = /^git@github\.com:([^\s?#]+)$/i.exec(s)
        || /^ssh:\/\/git@github\.com\/([^\s?#]+)$/i.exec(s)
        || /^https:\/\/github\.com\/([^\s?#]+)$/i.exec(s)
        || /^([^\s:?#]+\/[^\s:?#]+)$/.exec(s);
      return m && OWNER_REPO.test(m[1]) ? m[1].toLowerCase() : "";
    };
    const status = JSON.parse(process.env.SYNC_JSON || "");
    if (!status || typeof status !== "object" || Array.isArray(status)) {
      throw new Error("Invalid JSON status object from edu sync --status --json");
    }
    if (typeof status.vault !== "string" || !status.vault.trim()) {
      throw new Error("edu sync --status --json did not return a nonempty string vault path");
    }
    const live = real(process.env.LIVE_VAULT);
    const synced = real(status.vault);
    if (synced !== live) throw new Error("Cached sync vault (" + synced + ") disagrees with live brain Git root (" + live + ")");
    const gotRemote = normRemote(process.env.ORIGIN_URL);
    if (gotRemote !== process.env.EXPECTED_REMOTE.toLowerCase()) throw new Error("Live vault origin mismatch: " + (gotRemote || "<unrecognized>"));
  '

  # 3) Copy EDU_HOME, live vault, verified absolute home path, and parsed Codex mcp_servers.edu subtree
  mkdir -p "$EDU_BACKUP"
  cp -R "$EDU_HOME" "$EDU_BACKUP/edu-home"
  cp -R "$live_vault" "$EDU_BACKUP/vault"
  printf '%s\n' "$EDU_HOME" > "$EDU_BACKUP/edu-home.txt"
  CODEX_CONFIG="$codex_config" BACKUP_DIR="$EDU_BACKUP" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const keyParts = key => {
      const parts = [];
      let rest = key.trim();
      while (rest) {
        const m = /^"((?:[^"\\]|\\.)*)"/.exec(rest) || /^'\''([^'\'']*)'\''/.exec(rest) || /^([A-Za-z0-9_-]+)/.exec(rest);
        if (!m) return null;
        parts.push(m[0].startsWith("\"") ? m[1].replace(/\\(.)/g, "$1") : m[1]);
        rest = rest.slice(m[0].length).trimStart();
        if (!rest) break;
        if (!rest.startsWith(".")) return null;
        rest = rest.slice(1).trimStart();
      }
      return parts.length ? parts : null;
    };
    const keyEnd = line => {
      let q = "";
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
        if (c === "\"" || c === "'\''") q = c;
        else if (c === "=") return i;
        else if (c === "#" || c === "[" || c === "{") return -1;
      }
      return -1;
    };
    const openDepth = value => {
      let d = 0, q = "";
      for (let i = 0; i < value.length; i++) {
        const c = value[i];
        if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
        if (c === "#") break;
        if (c === "\"" || c === "'\''") q = c;
        else if (c === "[" || c === "{") d++;
        else if (c === "]" || c === "}") d--;
      }
      return d;
    };
    const scanToml = text => {
      const lines = text.replace(/\r\n/g, "\n").split("\n");
      const out = [];
      let table = [], ml = "", depth = 0;
      for (const raw of lines) {
        const t = raw.trim();
        if (ml) {
          if (t.includes(ml)) ml = "";
          out.push({ raw, table, cont: true });
          continue;
        }
        if (depth > 0) {
          depth = Math.max(0, depth + openDepth(t));
          out.push({ raw, table, cont: true });
          continue;
        }
        const hm = !t || t.startsWith("#") ? null : /^\[(\[?)\s*(.+?)\s*\]\]?\s*(?:#.*)?$/.exec(t);
        if (hm) {
          const p = keyParts(hm[2]);
          if (!p) throw new Error("Invalid TOML table header: " + raw);
          table = p;
          out.push({ raw, table, header: p, cont: false });
          continue;
        }
        const eq = !t || t.startsWith("#") ? -1 : keyEnd(t);
        if (eq > 0) {
          const kp = keyParts(t.slice(0, eq));
          const val = t.slice(eq + 1).trim();
          out.push({ raw, table, key: kp, cont: false });
          for (const q of ["\"\"\"", "'\'''\'''\''"]) {
            if (val.startsWith(q) && val.split(q).length === 2) ml = q;
          }
          if (!ml) depth = Math.max(0, openDepth(val));
          continue;
        }
        out.push({ raw, table, cont: false });
      }
      if (ml || depth !== 0) throw new Error("Unclosed multiline string or bracket in TOML");
      return out;
    };
    const isEduPath = p => Array.isArray(p) && p.length >= 2 && p[0] === "mcp_servers" && p[1] === "edu";
    const cfg = process.env.CODEX_CONFIG;
    const outDir = process.env.BACKUP_DIR;
    const kept = [];
    if (fs.existsSync(cfg)) {
      const scanned = scanToml(fs.readFileSync(cfg, "utf8"));
      let inEduKey = false;
      for (const item of scanned) {
        if (item.header) { inEduKey = false; if (isEduPath(item.header)) kept.push(item.raw); continue; }
        if (item.cont) { if (inEduKey || isEduPath(item.table)) kept.push(item.raw); continue; }
        if (item.key) {
          const full = item.table.concat(item.key);
          inEduKey = isEduPath(full);
          if (inEduKey) {
            if (!isEduPath(item.table) && item.table.length && !kept.includes("[" + item.table.join(".") + "]")) {
              kept.push("[" + item.table.join(".") + "]");
            }
            kept.push(item.raw);
          }
          continue;
        }
        inEduKey = false;
        if (isEduPath(item.table)) kept.push(item.raw);
      }
    }
    if (kept.length) {
      fs.writeFileSync(path.join(outDir, "codex-edu-stanza.toml"), kept.join("\n").trimEnd() + "\n", "utf8");
    } else {
      fs.writeFileSync(path.join(outDir, "codex-edu-stanza.absent"), "", "utf8");
    }
  '
  echo "Backup written to: $EDU_BACKUP"
)
```

**Windows PowerShell (personal profile — set `$env:TARGET_EDU_HOME`, `$env:EXPECTED_PROFILE`, `$env:EXPECTED_REMOTE`, and `$env:BACKUP_ROOT` for other profiles):**

```powershell
$ErrorActionPreference = 'Stop'
# Save any inherited EDU_HOME and pin the verified absolute home for the migration sequence
$prevEduHome = $env:EDU_HOME
$targetHome = if ($env:TARGET_EDU_HOME) { $env:TARGET_EDU_HOME } else { Join-Path $HOME '.edu' }
$env:EDU_HOME = (& node -e 'const fs = require("node:fs"), path = require("node:path"); process.stdout.write(fs.realpathSync.native(path.resolve(process.argv[1])));' -- $targetHome).Trim()
if ($LASTEXITCODE -ne 0 -or -not $env:EDU_HOME) { throw "Could not resolve physical EDU_HOME: $targetHome" }

$expectedProfile = if ($env:EXPECTED_PROFILE) { $env:EXPECTED_PROFILE } else { 'personal' }
$expectedRemote = if ($env:EXPECTED_REMOTE) { $env:EXPECTED_REMOTE } else { 'eduardomoraga/edu-vault' }
$backupRoot = if ($env:BACKUP_ROOT) { $env:BACKUP_ROOT } else { Join-Path $HOME "edu-backups\$expectedProfile" }
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'

# 1) Resolve physical $EDU_HOME\brain via fs.realpathSync.native (handles symlinks & NTFS junctions) and validate profile.json
$physicalBrain = (& node -e '
  const fs = require("node:fs"), path = require("node:path");
  const real = p => fs.realpathSync.native(path.resolve(p));
  const OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
  const normRemote = raw => {
    const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
    const m = /^git@github\.com:([^\s?#]+)$/i.exec(s)
      || /^ssh:\/\/git@github\.com\/([^\s?#]+)$/i.exec(s)
      || /^https:\/\/github\.com\/([^\s?#]+)$/i.exec(s)
      || /^([^\s:?#]+\/[^\s:?#]+)$/.exec(s);
    return m && OWNER_REPO.test(m[1]) ? m[1].toLowerCase() : "";
  };
  const [homeRaw, expected, expectedRemote] = process.argv.slice(1);
  const home = real(homeRaw);
  const homeBrain = path.join(home, "brain");
  if (!fs.existsSync(homeBrain)) throw new Error("Home brain directory not found: " + homeBrain);
  const brain = real(homeBrain);
  const file = path.join(home, "profile.json");
  if (fs.existsSync(file)) {
    const p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    if (!p || typeof p !== "object" || Array.isArray(p) || p.id !== expected) throw new Error("Expected profile " + expected + ", got " + (p && p.id));
    if (typeof p.home !== "string" || !p.home.trim() || real(p.home) !== home) throw new Error("profile.json home mismatch");
    const gotRemote = normRemote(p.remote);
    if (gotRemote !== expectedRemote.toLowerCase()) throw new Error("profile.json remote mismatch: " + (gotRemote || "<unrecognized>"));
    if (typeof p.brain !== "string" || !p.brain.trim()) throw new Error("profile.json brain is missing");
    if (real(p.brain) !== brain) throw new Error("profile.json brain disagrees with live home brain (" + brain + ")");
  } else if (expected !== "personal") {
    throw new Error("Missing " + file + " for non-personal profile " + expected);
  }
  process.stdout.write(brain);
' -- $env:EDU_HOME $expectedProfile $expectedRemote).Trim()
if ($LASTEXITCODE -ne 0 -or -not $physicalBrain) { throw 'Profile and physical brain verification failed' }

# 2) Clear Git overrides, derive live Git root from physical brain, and verify origin + sync --status
$gitVars = @('GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR')
$savedGit = @{}
foreach ($v in $gitVars) {
  $savedGit[$v] = [Environment]::GetEnvironmentVariable($v, 'Process')
  Remove-Item "Env:$v" -ErrorAction SilentlyContinue
}
try {
  $liveVault = (& git -C $physicalBrain rev-parse --show-toplevel).Trim()
  if ($LASTEXITCODE -ne 0 -or -not $liveVault) { throw "Could not resolve live Git root for brain: $physicalBrain" }
  $originUrl = (& git -C $liveVault remote get-url origin).Trim()
  if ($LASTEXITCODE -ne 0) { throw "Could not read Git origin for vault: $liveVault" }
  $syncRaw = (& edu sync --status --json | Out-String)
  if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($syncRaw)) { throw "edu sync --status --json failed (exit $LASTEXITCODE)" }
  & node -e '
    const fs = require("node:fs"), path = require("node:path");
    const real = p => fs.realpathSync.native(path.resolve(p));
    const OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
    const normRemote = raw => {
      const s = String(raw || "").trim().replace(/^(https?:\/\/)[^/\s@]+@/i, "$1").replace(/\.git$/i, "");
      const m = /^git@github\.com:([^\s?#]+)$/i.exec(s)
        || /^ssh:\/\/git@github\.com\/([^\s?#]+)$/i.exec(s)
        || /^https:\/\/github\.com\/([^\s?#]+)$/i.exec(s)
        || /^([^\s:?#]+\/[^\s:?#]+)$/.exec(s);
      return m && OWNER_REPO.test(m[1]) ? m[1].toLowerCase() : "";
    };
    const [liveRaw, syncRaw, originRaw, expectedRemote] = process.argv.slice(1);
    const status = JSON.parse(syncRaw);
    if (!status || typeof status !== "object" || Array.isArray(status)) {
      throw new Error("Invalid JSON status object from edu sync --status --json");
    }
    if (typeof status.vault !== "string" || !status.vault.trim()) {
      throw new Error("edu sync --status --json did not return a nonempty string vault path");
    }
    const live = real(liveRaw);
    const synced = real(status.vault);
    if (synced !== live) throw new Error("Cached sync vault (" + synced + ") disagrees with live brain Git root (" + live + ")");
    const gotRemote = normRemote(originRaw);
    if (gotRemote !== expectedRemote.toLowerCase()) throw new Error("Live vault origin mismatch: " + (gotRemote || "<unrecognized>"));
  ' -- $liveVault $syncRaw $originUrl $expectedRemote
  if ($LASTEXITCODE -ne 0) { throw 'Live vault origin or sync --status validation failed' }
} finally {
  foreach ($v in $gitVars) {
    if ($null -eq $savedGit[$v]) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($v, $savedGit[$v], 'Process') }
  }
}

# 3) Copy EDU_HOME, live vault, verified absolute home path, and parsed Codex mcp_servers.edu subtree
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $backupRoot $stamp
New-Item -ItemType Directory -Force -Path $backup | Out-Null
Copy-Item -Recurse -Force $env:EDU_HOME (Join-Path $backup 'edu-home')
Copy-Item -Recurse -Force $liveVault (Join-Path $backup 'vault')
Set-Content -LiteralPath (Join-Path $backup 'edu-home.txt') -Value $env:EDU_HOME -Encoding utf8
& node -e '
  const fs = require("node:fs"), path = require("node:path");
  const [cfg, outDir] = process.argv.slice(1);
  const keyParts = key => {
    const parts = []; let rest = key.trim();
    while (rest) {
      const m = /^"((?:[^"\\]|\\.)*)"/.exec(rest) || /^'\''([^'\'']*)'\''/.exec(rest) || /^([A-Za-z0-9_-]+)/.exec(rest);
      if (!m) return null;
      parts.push(m[0].startsWith("\"") ? m[1].replace(/\\(.)/g, "$1") : m[1]);
      rest = rest.slice(m[0].length).trimStart();
      if (!rest) break;
      if (!rest.startsWith(".")) return null;
      rest = rest.slice(1).trimStart();
    }
    return parts.length ? parts : null;
  };
  const keyEnd = line => {
    let q = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
      if (c === "\"" || c === "'\''") q = c; else if (c === "=") return i; else if (c === "#" || c === "[" || c === "{") return -1;
    }
    return -1;
  };
  const openDepth = value => {
    let d = 0, q = "";
    for (let i = 0; i < value.length; i++) {
      const c = value[i];
      if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
      if (c === "#") break;
      if (c === "\"" || c === "'\''") q = c; else if (c === "[" || c === "{") d++; else if (c === "]" || c === "}") d--;
    }
    return d;
  };
  const scanToml = text => {
    const out = []; let table = [], ml = "", depth = 0;
    for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
      const t = raw.trim();
      if (ml) { if (t.includes(ml)) ml = ""; out.push({ raw, table, cont: true }); continue; }
      if (depth > 0) { depth = Math.max(0, depth + openDepth(t)); out.push({ raw, table, cont: true }); continue; }
      const hm = !t || t.startsWith("#") ? null : /^\[(\[?)\s*(.+?)\s*\]\]?\s*(?:#.*)?$/.exec(t);
      if (hm) { const p = keyParts(hm[2]); if (!p) throw new Error("Invalid TOML header"); table = p; out.push({ raw, table, header: p, cont: false }); continue; }
      const eq = !t || t.startsWith("#") ? -1 : keyEnd(t);
      if (eq > 0) {
        const kp = keyParts(t.slice(0, eq)), val = t.slice(eq + 1).trim();
        out.push({ raw, table, key: kp, cont: false });
        for (const q of ["\"\"\"", "'\'''\'''\''"]) if (val.startsWith(q) && val.split(q).length === 2) ml = q;
        if (!ml) depth = Math.max(0, openDepth(val));
        continue;
      }
      out.push({ raw, table, cont: false });
    }
    if (ml || depth !== 0) throw new Error("Unclosed multiline string or bracket in TOML");
    return out;
  };
  const isEduPath = p => Array.isArray(p) && p.length >= 2 && p[0] === "mcp_servers" && p[1] === "edu";
  const kept = [];
  if (fs.existsSync(cfg)) {
    let inEduKey = false;
    for (const item of scanToml(fs.readFileSync(cfg, "utf8"))) {
      if (item.header) { inEduKey = false; if (isEduPath(item.header)) kept.push(item.raw); continue; }
      if (item.cont) { if (inEduKey || isEduPath(item.table)) kept.push(item.raw); continue; }
      if (item.key) {
        inEduKey = isEduPath(item.table.concat(item.key));
        if (inEduKey) {
          if (!isEduPath(item.table) && item.table.length && !kept.includes("[" + item.table.join(".") + "]")) kept.push("[" + item.table.join(".") + "]");
          kept.push(item.raw);
        }
        continue;
      }
      inEduKey = false;
      if (isEduPath(item.table)) kept.push(item.raw);
    }
  }
  if (kept.length) fs.writeFileSync(path.join(outDir, "codex-edu-stanza.toml"), kept.join("\n").trimEnd() + "\n", "utf8");
  else fs.writeFileSync(path.join(outDir, "codex-edu-stanza.absent"), "", "utf8");
' -- $codexConfig $backup
if ($LASTEXITCODE -ne 0) { throw 'Failed to snapshot Codex mcp_servers.edu configuration' }
$env:EDU_BACKUP = $backup
Write-Host "Backup written to: $backup"
```

If you maintain an isolated `cheil` profile, run the same backup with its explicit `TARGET_EDU_HOME`
(`/absolute/cheil-home`), `EXPECTED_PROFILE=cheil`, `EXPECTED_REMOTE=eduardomcheil/cheil-vault`,
and a separate `BACKUP_ROOT` (for example `C:\Cheil-backups` on Windows) — never mixing personal
and Cheil paths.

---

## 2. Upgrade Edu

Read the verified **absolute** `EDU_HOME` saved in `$EDU_BACKUP/edu-home.txt` (aborting if missing,
empty, relative, or not an existing directory) so automatic workspace migration, `edu setup`, and
`edu doctor` always operate on the exact profile you backed up.

### Standard update (recommended — verified against `SHA256SUMS`)

```bash
(
  set -euo pipefail
  edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
  EDU_HOME="$edu_home" edu update --check \
    && EDU_HOME="$edu_home" edu update v8.0.0 \
    && edu --version \
    && EDU_HOME="$edu_home" edu doctor
)
```

Or download, verify `SHA256SUMS`, and install the release tarball directly in one chained command so
a failed checksum stops before install:

```bash
(
  set -euo pipefail
  edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
  curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/edu-agent.tgz \
    && curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/SHA256SUMS \
    && (sha256sum --check --ignore-missing SHA256SUMS || shasum -a 256 --check --ignore-missing SHA256SUMS) \
    && npm install -g ./edu-agent.tgz \
    && EDU_HOME="$edu_home" edu setup \
    && EDU_HOME="$edu_home" edu doctor
)
```

Restart all running coding CLIs and MCP hosts after upgrading so they load the new binary and
plugin files.

### Optional: Claude Desktop bundle (`.mcpb`)

Build the self-contained Desktop bundle from a source checkout (it is not yet published as a GitHub
Release asset):

```bash
npm ci && npm run build:mcpb
# Produces dist/edu.mcpb
```

Open `dist/edu.mcpb` in Claude Desktop and optionally fill in `edu_home` and `profile` during
install. It runs `edu mcp` over local `stdio` with no OAuth or network setup required.

### Optional: Antigravity (`agy`) vs Gemini CLI

- **Antigravity (`agy`):** refresh the native plugin using the verified absolute `EDU_HOME` (aborting if `edu-home.txt` is missing, empty, or relative):
  ```bash
  (
    set -euo pipefail
    edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
    case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
    [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
    EDU_HOME="$edu_home" edu setup
  )
  # Or install the packaged plugin directly:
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

1. Refresh the Codex integration using the verified absolute `EDU_HOME` (never run `edu setup` with an empty or unverified `EDU_HOME`), then confirm Step 1 saved either `$EDU_BACKUP/codex-edu-stanza.toml` or `$EDU_BACKUP/codex-edu-stanza.absent` before editing `${CODEX_HOME:-$HOME/.codex}/config.toml`:
   ```bash
   (
     set -euo pipefail
     edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
     case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
     [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
     EDU_HOME="$edu_home" edu setup
   )
   ```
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

Because v8 does not alter the vault format, rolling back reinstalls v7.1.0 against the **verified
absolute `EDU_HOME` saved in `$EDU_BACKUP/edu-home.txt`**, parses Codex's `config.toml` with a
TOML state machine to restore or remove **only the `mcp_servers.edu` subtree** (respecting
multiline strings, arrays, inline tables, and quoted keys like `[mcp_servers."edu"]`), validates
the resulting TOML before atomic replacement (aborting the downgrade if restoration fails or no
verified marker exists), and restarts Codex and all other MCP hosts:

```bash
(
  set -euo pipefail
  backup="${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}"
  edu_home="$(cat "$backup/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory missing: $edu_home" >&2; exit 1; }
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # Parse TOML, replace or remove ONLY the mcp_servers.edu subtree, validate, and replace atomically
  CODEX_CONFIG="$codex_config" BACKUP_DIR="$backup" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const crypto = require("node:crypto");
    const cfg = process.env.CODEX_CONFIG;
    const backup = process.env.BACKUP_DIR;
    const stanzaFile = path.join(backup, "codex-edu-stanza.toml");
    const absentFile = path.join(backup, "codex-edu-stanza.absent");
    const hasStanza = fs.existsSync(stanzaFile);
    const hasAbsent = fs.existsSync(absentFile);
    if (hasStanza === hasAbsent) {
      throw new Error("Backup must contain exactly one of codex-edu-stanza.toml or codex-edu-stanza.absent");
    }
    const keyParts = key => {
      const parts = [];
      let rest = key.trim();
      while (rest) {
        const m = /^"((?:[^"\\]|\\.)*)"/.exec(rest) || /^'\''([^'\'']*)'\''/.exec(rest) || /^([A-Za-z0-9_-]+)/.exec(rest);
        if (!m) return null;
        parts.push(m[0].startsWith("\"") ? m[1].replace(/\\(.)/g, "$1") : m[1]);
        rest = rest.slice(m[0].length).trimStart();
        if (!rest) break;
        if (!rest.startsWith(".")) return null;
        rest = rest.slice(1).trimStart();
      }
      return parts.length ? parts : null;
    };
    const keyEnd = line => {
      let q = "";
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
        if (c === "\"" || c === "'\''") q = c;
        else if (c === "=") return i;
        else if (c === "#" || c === "[" || c === "{") return -1;
      }
      return -1;
    };
    const openDepth = value => {
      let d = 0, q = "";
      for (let i = 0; i < value.length; i++) {
        const c = value[i];
        if (q) { if (c === "\\" && q === "\"") i++; else if (c === q) q = ""; continue; }
        if (c === "#") break;
        if (c === "\"" || c === "'\''") q = c;
        else if (c === "[" || c === "{") d++;
        else if (c === "]" || c === "}") d--;
      }
      return d;
    };
    const scanToml = text => {
      const out = [];
      let table = [], ml = "", depth = 0;
      for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
        const t = raw.trim();
        if (ml) { if (t.includes(ml)) ml = ""; out.push({ raw, table, cont: true }); continue; }
        if (depth > 0) { depth = Math.max(0, depth + openDepth(t)); out.push({ raw, table, cont: true }); continue; }
        const hm = !t || t.startsWith("#") ? null : /^\[(\[?)\s*(.+?)\s*\]\]?\s*(?:#.*)?$/.exec(t);
        if (hm) {
          const p = keyParts(hm[2]);
          if (!p) throw new Error("Invalid TOML table header: " + raw);
          table = p;
          out.push({ raw, table, header: p, cont: false });
          continue;
        }
        const eq = !t || t.startsWith("#") ? -1 : keyEnd(t);
        if (eq > 0) {
          const kp = keyParts(t.slice(0, eq));
          const val = t.slice(eq + 1).trim();
          out.push({ raw, table, key: kp, cont: false });
          for (const q of ["\"\"\"", "'\'''\'''\''"]) {
            if (val.startsWith(q) && val.split(q).length === 2) ml = q;
          }
          if (!ml) depth = Math.max(0, openDepth(val));
          continue;
        }
        out.push({ raw, table, cont: false });
      }
      if (ml || depth !== 0) throw new Error("Unclosed multiline string or bracket in TOML");
      return out;
    };
    const isEduPath = p => Array.isArray(p) && p.length >= 2 && p[0] === "mcp_servers" && p[1] === "edu";
    const stripEdu = text => {
      const out = [];
      let inEduKey = false;
      for (const item of scanToml(text)) {
        if (item.header) { inEduKey = false; if (!isEduPath(item.header)) out.push(item.raw); continue; }
        if (item.cont) { if (!inEduKey && !isEduPath(item.table)) out.push(item.raw); continue; }
        if (item.key) { inEduKey = isEduPath(item.table.concat(item.key)); if (!inEduKey) out.push(item.raw); continue; }
        inEduKey = false;
        if (!isEduPath(item.table)) out.push(item.raw);
      }
      return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
    };
    const atomicReplace = (target, content) => {
      scanToml(content);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = target + "." + crypto.randomBytes(8).toString("hex") + ".tmp";
      try {
        fs.writeFileSync(tmp, content, "utf8");
        fs.renameSync(tmp, target);
      } catch (err) {
        try { fs.unlinkSync(tmp); } catch {}
        throw err;
      }
    };
    const existing = fs.existsSync(cfg) ? fs.readFileSync(cfg, "utf8") : "";
    const cleaned = existing ? stripEdu(existing) : "";
    if (hasStanza) {
      const stanza = fs.readFileSync(stanzaFile, "utf8").replace(/\r\n/g, "\n").trim();
      if (!stanza) throw new Error("Saved codex-edu-stanza.toml is empty");
      scanToml(stanza);
      const next = cleaned ? cleaned + "\n\n" + stanza + "\n" : stanza + "\n";
      atomicReplace(cfg, next);
    } else if (fs.existsSync(cfg)) {
      atomicReplace(cfg, cleaned ? cleaned + "\n" : "");
    }
  '

  EDU_HOME="$edu_home" edu update v7.1.0 \
    && EDU_HOME="$edu_home" edu setup \
    && EDU_HOME="$edu_home" edu doctor
)
```

Restart Codex and all running MCP hosts afterward so they reload the v7.1.0 binary and restored
`[mcp_servers.edu]` registration (if you also edited `EDU_HOME` or vault files, restore them from
`"$EDU_BACKUP/edu-home"` and `"$EDU_BACKUP/vault"`). Your notes in `EDU_HOME` and your vault remain
intact either way.
