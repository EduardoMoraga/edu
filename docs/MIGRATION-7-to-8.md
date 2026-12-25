# Migration Guide: Edu 7.1.0 → 8.0.0

Edu 8.0.0 ("The Portable Brain") adds a unified Streamable HTTP transport (with optional built-in
OAuth 2.1) to `edu mcp`, a local Claude Desktop bundle builder (`npm ci && npm run build:mcpb` →
`dist/edu.mcpb`), a Gemini CLI extension starter template, and explicit `--home` / `--profile` CLI
flags for hosts that strip environment variables.

**Zero breaking changes to your vault format.** Your Markdown notes, YAML frontmatter,
`1-canonical/`, `2-episodic/`, `3-transitive/` folders, `personal`/`cheil` profile isolation, and
Git sync all keep working unchanged. Quality hooks remain **OFF by default**.

---

## 1. Pin `EDU_HOME` and back up your brain + Codex config first

By default, Edu keeps your brain intact across upgrades and `edu uninstall` (only confirmed
`edu uninstall --purge-brain` deletes the global brain), but always back up your `EDU_HOME`, active
vault repository, and Codex `config.toml` first. Keep **personal** and **Cheil** backups in
completely separate destinations.

- **Never trust an inherited `EDU_HOME`:** resolve the target home to its **absolute alias**
  (retaining symlink spelling for v7.1.0's exact `profile.home` check), verify it exists **before**
  exporting `EDU_HOME`, and use `fs.realpathSync.native` separately for physical comparisons and
  copying (covers POSIX symlinks and Windows NTFS junctions).
- **Verify live Git + `edu sync`:** clear `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, and
  `GIT_COMMON_DIR` on every probe; confirm `edu sync --status --json` returns one plain JSON object
  whose nonempty string `vault` matches the physical Git root and normalized `owner/repo` (never
  echoing raw URLs or query tokens on mismatch).
- **Private & atomic publication:** create each backup directory exclusively with a unique suffix
  and restrictive permissions (`0700` on POSIX; verified `icacls` on Windows) **before** copying
  any files, read `config.toml` directly to copy verbatim to `0600` `codex-config.toml.bak`
  (writing `codex-config.absent` only on `ENOENT` and aborting on access or link errors), and write
  `edu-home.txt` **last** so a failed backup is never published or exported as `EDU_BACKUP`.

**macOS / Linux (set `TARGET_EDU_HOME`, `EXPECTED_PROFILE`, `EXPECTED_REMOTE`, `BACKUP_ROOT` for other profiles):**

```bash
HAD_PREV_EDU_HOME="${EDU_HOME+1}"; PREV_EDU_HOME="${EDU_HOME-}"
expected_profile="${EXPECTED_PROFILE:-personal}"
resolved_home="$(TARGET="${TARGET_EDU_HOME:-$HOME/.edu}" node -e 'const fs=require("node:fs"),p=require("node:path"),a=p.resolve(process.env.TARGET);if(!fs.existsSync(a)||!fs.statSync(a).isDirectory())process.exit(1);process.stdout.write(a);')" || exit 1
[ -n "$resolved_home" ] && [ -d "$resolved_home" ] || { echo "Verified EDU_HOME directory not found" >&2; exit 1; }
export EDU_HOME="$resolved_home"
backup_suffix="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(6).toString("hex"))')" || exit 1
[ -n "$backup_suffix" ] || exit 1
backup_target="${BACKUP_ROOT:-$HOME/edu-backups/$expected_profile}/$(date +%Y%m%d-%H%M%S)-$backup_suffix"

(
  set -euo pipefail
  umask 077
  expected_remote="${EXPECTED_REMOTE:-eduardomoraga/edu-vault}"
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # 1) Validate profile.json against physical home & brain via fs.realpathSync.native
  resolved_pair="$(node - "$EDU_HOME" "$expected_profile" "$expected_remote" <<'EOF'
const fs=require("node:fs"),path=require("node:path"),real=p=>fs.realpathSync.native(path.resolve(p)),OR=/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const norm=r=>{const s=String(r||"").trim().replace(/^(https?:\/\/)[^/\s@]+@/i,"$1").replace(/\.git$/i,"");const m=/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)?([^\s:?#]+\/[^\s:?#]+)$/i.exec(s);return m&&OR.test(m[1])?m[1].toLowerCase():"";};
const [aliasRaw,exp,expRem]=process.argv.slice(2),alias=path.resolve(aliasRaw),pHome=real(alias),hBrain=path.join(alias,"brain");
if(!fs.existsSync(hBrain))throw new Error("Home brain not found: "+hBrain);
const pBrain=real(hBrain),pf=path.join(alias,"profile.json");
if(fs.existsSync(pf)){
  const p=JSON.parse(fs.readFileSync(pf,"utf8").replace(/^\uFEFF/,""));
  if(!p||typeof p!=="object"||Array.isArray(p)||p.id!==exp)throw new Error("Expected profile "+exp);
  if(typeof p.home!=="string"||!p.home.trim()||real(p.home)!==pHome)throw new Error("profile.json home mismatch");
  const gr=norm(p.remote); if(gr!==expRem.toLowerCase())throw new Error("profile.json remote mismatch: "+(gr||"<unrecognized>"));
  if(typeof p.brain!=="string"||!p.brain.trim()||real(p.brain)!==pBrain)throw new Error("profile.json brain disagrees with live home brain");
} else if(exp!=="personal") throw new Error("Missing profile.json for "+exp);
process.stdout.write(pHome+"\n"+pBrain);
EOF
  )"
  physical_home="$(printf '%s\n' "$resolved_pair" | sed -n '1p')"
  brain="$(printf '%s\n' "$resolved_pair" | sed -n '2p')"

  # 2) Clear Git overrides, probe live Git root + origin + edu sync --status --json
  live_vault="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$brain" rev-parse --show-toplevel)"
  origin_url="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$live_vault" remote get-url origin)"
  sync_json="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR EDU_HOME="$EDU_HOME" edu sync --status --json)"
  EDU_STATUS_JSON="$sync_json" node - "$live_vault" "$origin_url" "$expected_remote" <<'EOF'
const fs=require("node:fs"),path=require("node:path"),real=p=>fs.realpathSync.native(path.resolve(p)),OR=/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const norm=r=>{const s=String(r||"").trim().replace(/^(https?:\/\/)[^/\s@]+@/i,"$1").replace(/\.git$/i,"");const m=/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)?([^\s:?#]+\/[^\s:?#]+)$/i.exec(s);return m&&OR.test(m[1])?m[1].toLowerCase():"";};
const [liveRaw,originRaw,expRem]=process.argv.slice(2),st=JSON.parse(process.env.EDU_STATUS_JSON||"");
if(!st||typeof st!=="object"||Array.isArray(st))throw new Error("Invalid JSON status object from edu sync --status --json");
if(typeof st.vault!=="string"||!st.vault.trim())throw new Error("edu sync --status --json did not return a nonempty string vault path");
if(real(st.vault)!==real(liveRaw))throw new Error("Cached sync vault disagrees with live brain Git root");
const gr=norm(originRaw); if(gr!==expRem.toLowerCase())throw new Error("Live vault origin mismatch: "+(gr||"<unrecognized>"));
EOF

  # 3) Create backup dir exclusively with 0700 BEFORE copying, copy home + vault + verbatim Codex config (0600), publish edu-home.txt LAST
  node - "$backup_target" <<'EOF' || exit 1
const fs=require("node:fs"),path=require("node:path"),dir=process.argv[2];
fs.mkdirSync(path.dirname(dir),{recursive:true});
fs.mkdirSync(dir,{mode:0o700});
fs.chmodSync(dir,0o700);
if((fs.statSync(dir).mode&0o777)!==0o700)throw new Error("Backup dir is not 0700");
EOF
  cp -R "$physical_home" "$backup_target/edu-home" || exit 1
  cp -R "$live_vault" "$backup_target/vault" || exit 1
  [ -d "$backup_target/edu-home" ] || { echo "Home backup directory missing" >&2; exit 1; }
  [ -d "$backup_target/vault" ] || { echo "Vault backup directory missing" >&2; exit 1; }
  node - "$EDU_HOME" "$codex_config" "$backup_target" <<'EOF' || exit 1
const fs=require("node:fs"),path=require("node:path");
const wp=(f,d)=>{const fd=fs.openSync(f,"wx",0o600);try{fs.writeFileSync(fd,d);}finally{fs.closeSync(fd);}fs.chmodSync(f,0o600);};
const [alias,cfg,out]=process.argv.slice(2);
let fd=null;
try{fd=fs.openSync(cfg,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));}catch(e){if(!e||e.code!=="ENOENT")throw e;}
if(fd!==null){
  try{
    if(fs.lstatSync(cfg).isSymbolicLink()||!fs.fstatSync(fd).isFile())throw new Error("Refusing symlink or non-regular Codex config");
    wp(path.join(out,"codex-config.toml.bak"),fs.readFileSync(fd));
  }finally{fs.closeSync(fd);}
}else{
  let cur=path.resolve(cfg),cfgRes=cur;
  for(;;){
    let st=null;try{st=fs.lstatSync(cur);}catch(e){if(!e||e.code!=="ENOENT")throw e;}
    if(st){
      if(cur===cfgRes)throw new Error("Refusing symlink or non-regular Codex config");
      if(!fs.statSync(cur).isDirectory())throw new Error("Codex config ancestor is not an accessible directory");
      fs.readdirSync(cur);
      break;
    }
    const parent=path.dirname(cur);
    if(parent===cur)throw new Error("Codex config ancestor not found");
    cur=parent;
  }
  wp(path.join(out,"codex-config.absent"),"");
}
wp(path.join(out,"edu-home.txt"),alias+"\n");
EOF
)
backup_status=$?; [ "$backup_status" -eq 0 ] || exit "$backup_status"
export EDU_BACKUP="$backup_target"
echo "Backup written to: $EDU_BACKUP"
```

**Windows PowerShell (set `$env:TARGET_EDU_HOME`, `$env:EXPECTED_PROFILE`, `$env:EXPECTED_REMOTE`, `$env:BACKUP_ROOT` for other profiles):**

```powershell
$ErrorActionPreference = 'Stop'
$prevEduHome = $env:EDU_HOME
$targetHome = if ($env:TARGET_EDU_HOME) { $env:TARGET_EDU_HOME } else { Join-Path $HOME '.edu' }
$homeAlias = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($targetHome)
if (-not (Test-Path -LiteralPath $homeAlias -PathType Container)) { throw "Verified EDU_HOME directory not found: $homeAlias" }
$env:EDU_HOME = $homeAlias

$expectedProfile = if ($env:EXPECTED_PROFILE) { $env:EXPECTED_PROFILE } else { 'personal' }
$expectedRemote = if ($env:EXPECTED_REMOTE) { $env:EXPECTED_REMOTE } else { 'eduardomoraga/edu-vault' }
$backupRoot = if ($env:BACKUP_ROOT) { $env:BACKUP_ROOT } else { Join-Path $HOME "edu-backups\$expectedProfile" }
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'

# 1) Validate profile.json against physical home & brain via fs.realpathSync.native (handles symlinks & junctions)
$resolvedPair = (@'
const fs=require("node:fs"),path=require("node:path"),real=p=>fs.realpathSync.native(path.resolve(p)),OR=/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const norm=r=>{const s=String(r||"").trim().replace(/^(https?:\/\/)[^/\s@]+@/i,"$1").replace(/\.git$/i,"");const m=/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)?([^\s:?#]+\/[^\s:?#]+)$/i.exec(s);return m&&OR.test(m[1])?m[1].toLowerCase():"";};
const [aliasRaw,exp,expRem]=process.argv.slice(2),alias=path.resolve(aliasRaw),pHome=real(alias),hBrain=path.join(alias,"brain");
if(!fs.existsSync(hBrain))throw new Error("Home brain not found: "+hBrain);
const pBrain=real(hBrain),pf=path.join(alias,"profile.json");
if(fs.existsSync(pf)){
  const p=JSON.parse(fs.readFileSync(pf,"utf8").replace(/^\uFEFF/,""));
  if(!p||typeof p!=="object"||Array.isArray(p)||p.id!==exp)throw new Error("Expected profile "+exp);
  if(typeof p.home!=="string"||!p.home.trim()||real(p.home)!==pHome)throw new Error("profile.json home mismatch");
  const gr=norm(p.remote); if(gr!==expRem.toLowerCase())throw new Error("profile.json remote mismatch: "+(gr||"<unrecognized>"));
  if(typeof p.brain!=="string"||!p.brain.trim()||real(p.brain)!==pBrain)throw new Error("profile.json brain disagrees with live home brain");
} else if(exp!=="personal") throw new Error("Missing profile.json for "+exp);
process.stdout.write(pHome+"\n"+pBrain);
'@ | node - $homeAlias $expectedProfile $expectedRemote)
if ($LASTEXITCODE -ne 0 -or $resolvedPair.Count -lt 2) { throw 'Profile and physical brain verification failed' }
$physicalHome = $resolvedPair[0].Trim(); $physicalBrain = $resolvedPair[1].Trim()

# 2) Clear Git overrides, probe live Git root + origin + edu sync --status --json (pass JSON via env var)
$gitVars = @('GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR'); $savedGit = @{}
foreach ($v in $gitVars) { $savedGit[$v] = [Environment]::GetEnvironmentVariable($v, 'Process'); Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
try {
  $liveVault = (& git -C $physicalBrain rev-parse --show-toplevel).Trim(); if ($LASTEXITCODE -ne 0 -or -not $liveVault) { throw 'Live Git root probe failed' }
  $originUrl = (& git -C $liveVault remote get-url origin).Trim(); if ($LASTEXITCODE -ne 0) { throw 'Git origin probe failed' }
  $syncRaw = (& edu sync --status --json | Out-String); if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($syncRaw)) { throw "edu sync --status --json failed (exit $LASTEXITCODE)" }
  $env:EDU_STATUS_JSON = $syncRaw
  try {
    @'
const fs=require("node:fs"),path=require("node:path"),real=p=>fs.realpathSync.native(path.resolve(p)),OR=/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const norm=r=>{const s=String(r||"").trim().replace(/^(https?:\/\/)[^/\s@]+@/i,"$1").replace(/\.git$/i,"");const m=/^(?:git@github\.com:|ssh:\/\/git@github\.com\/|https:\/\/github\.com\/)?([^\s:?#]+\/[^\s:?#]+)$/i.exec(s);return m&&OR.test(m[1])?m[1].toLowerCase():"";};
const [liveRaw,originRaw,expRem]=process.argv.slice(2),st=JSON.parse(process.env.EDU_STATUS_JSON||"");
if(!st||typeof st!=="object"||Array.isArray(st))throw new Error("Invalid JSON status object from edu sync --status --json");
if(typeof st.vault!=="string"||!st.vault.trim())throw new Error("edu sync --status --json did not return a nonempty string vault path");
if(real(st.vault)!==real(liveRaw))throw new Error("Cached sync vault disagrees with live brain Git root");
const gr=norm(originRaw); if(gr!==expRem.toLowerCase())throw new Error("Live vault origin mismatch: "+(gr||"<unrecognized>"));
'@ | node - $liveVault $originUrl $expectedRemote
    if ($LASTEXITCODE -ne 0) { throw 'Live vault origin or sync --status validation failed' }
  } finally { Remove-Item Env:EDU_STATUS_JSON -ErrorAction SilentlyContinue }
} finally {
  foreach ($v in $gitVars) { if ($null -eq $savedGit[$v]) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue } else { [Environment]::SetEnvironmentVariable($v, $savedGit[$v], 'Process') } }
}

# 3) Create backup dir exclusively with restrictive permissions BEFORE copying, copy with -LiteralPath, read Codex config directly, publish edu-home.txt LAST
$backupSuffix = [Guid]::NewGuid().ToString('N')
$backup = Join-Path $backupRoot ("{0}-{1}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $backupSuffix)
@'
const fs=require("node:fs"),path=require("node:path"),dir=process.argv[2];
fs.mkdirSync(path.dirname(dir),{recursive:true});
fs.mkdirSync(dir,{mode:0o700});
if(process.platform!=="win32"){fs.chmodSync(dir,0o700);if((fs.statSync(dir).mode&0o777)!==0o700)throw new Error("Backup dir is not 0700");}
'@ | node - $backup
if ($LASTEXITCODE -ne 0) { throw 'Failed to create exclusive backup directory with restrictive permissions' }
if ($IsWindows -or $env:OS -eq 'Windows_NT') {
  & icacls $backup /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "icacls failed (exit $LASTEXITCODE); refusing to copy private data" }
  $sid = [System.Security.Principal.SecurityIdentifier]
  $ok = @(([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value), 'S-1-5-18', 'S-1-5-32-544', 'S-1-3-0')
  if ((Get-Acl -LiteralPath $backup).GetAccessRules($true, $true, $sid) | Where-Object { $_.AccessControlType -eq 'Allow' -and $ok -notcontains $_.IdentityReference.Value }) { throw 'Backup dir ACL grants foreign access' }
}
$homeDest = Join-Path $backup 'edu-home'; $vaultDest = Join-Path $backup 'vault'
Copy-Item -LiteralPath $physicalHome -Destination $homeDest -Recurse -Force
Copy-Item -LiteralPath $liveVault -Destination $vaultDest -Recurse -Force
if (-not (Test-Path -LiteralPath $homeDest -PathType Container) -or -not (Test-Path -LiteralPath $vaultDest -PathType Container)) { throw 'Backup copy verification failed' }
@'
const fs=require("node:fs"),path=require("node:path");
const wp=(f,d)=>{const fd=fs.openSync(f,"wx",0o600);try{fs.writeFileSync(fd,d);}finally{fs.closeSync(fd);}if(process.platform!=="win32")fs.chmodSync(f,0o600);};
const [alias,cfg,out]=process.argv.slice(2);
let fd=null;
try{fd=fs.openSync(cfg,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));}catch(e){if(!e||e.code!=="ENOENT")throw e;}
if(fd!==null){
  try{
    if(fs.lstatSync(cfg).isSymbolicLink()||!fs.fstatSync(fd).isFile())throw new Error("Refusing symlink or non-regular Codex config");
    wp(path.join(out,"codex-config.toml.bak"),fs.readFileSync(fd));
  }finally{fs.closeSync(fd);}
}else{
  let cur=path.resolve(cfg),cfgRes=cur;
  for(;;){
    let st=null;try{st=fs.lstatSync(cur);}catch(e){if(!e||e.code!=="ENOENT")throw e;}
    if(st){
      if(cur===cfgRes)throw new Error("Refusing symlink or non-regular Codex config");
      if(!fs.statSync(cur).isDirectory())throw new Error("Codex config ancestor is not an accessible directory");
      fs.readdirSync(cur);
      break;
    }
    const parent=path.dirname(cur);
    if(parent===cur)throw new Error("Codex config ancestor not found");
    cur=parent;
  }
  wp(path.join(out,"codex-config.absent"),"");
}
wp(path.join(out,"edu-home.txt"),alias+"\n");
'@ | node - $homeAlias $codexConfig $backup
if ($LASTEXITCODE -ne 0) { throw 'Failed to finalize backup markers' }
$env:EDU_BACKUP = $backup
Write-Host "Backup written to: $backup"
```

---

## 2. Upgrade Edu

Read the verified **absolute** `EDU_HOME` from `$EDU_BACKUP/edu-home.txt` (aborting if missing,
empty, relative, or not a directory). Restart all running coding CLIs and MCP hosts after upgrading.

### Standard update (recommended — verified against `SHA256SUMS`)

**macOS / Linux:**

```bash
(
  set -euo pipefail
  edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
  EDU_HOME="$edu_home" edu update --check || exit 1
  EDU_HOME="$edu_home" edu update v8.0.0 || exit 1
  edu --version || exit 1
  EDU_HOME="$edu_home" edu doctor || exit 1
)
```

**Windows PowerShell:**

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
$eduHome = (Get-Content -Raw -LiteralPath (Join-Path $env:EDU_BACKUP 'edu-home.txt')).Trim()
$isAbs = if ([System.IO.Path].GetMethod('IsPathFullyQualified', [type[]]@([string]))) { [System.IO.Path]::IsPathFullyQualified($eduHome) } else { $eduHome -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|/)' }
if (-not $eduHome -or -not $isAbs -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) { throw "Verified absolute EDU_HOME directory not found: $eduHome" }
$prev = $env:EDU_HOME
try {
  $env:EDU_HOME = $eduHome
  edu update --check; if ($LASTEXITCODE -ne 0) { throw 'edu update --check failed' }
  edu update v8.0.0; if ($LASTEXITCODE -ne 0) { throw 'edu update v8.0.0 failed' }
  edu --version; if ($LASTEXITCODE -ne 0) { throw 'edu --version failed' }
  edu doctor; if ($LASTEXITCODE -ne 0) { throw 'edu doctor failed' }
} finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
```

Or download, verify `SHA256SUMS`, and install the tarball directly in one chained command:

```bash
(
  set -euo pipefail
  edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
  curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/edu-agent.tgz || exit 1
  curl -fsSLO https://github.com/EduardoMoraga/edu/releases/download/v8.0.0/SHA256SUMS || exit 1
  (sha256sum --check --ignore-missing SHA256SUMS || shasum -a 256 --check --ignore-missing SHA256SUMS) || exit 1
  npm install -g ./edu-agent.tgz || exit 1
  EDU_HOME="$edu_home" edu setup || exit 1
  EDU_HOME="$edu_home" edu doctor || exit 1
)
```

### Optional: Claude Desktop bundle (`.mcpb`)

Build `dist/edu.mcpb` from a source checkout (not yet published as a GitHub Release asset) and open
it in Claude Desktop (optionally setting `edu_home` and `profile`; runs locally over `stdio`):

```bash
npm ci && npm run build:mcpb
```

### Optional: Antigravity (`agy`) vs Gemini CLI

- **Antigravity (`agy`) — refresh via `edu setup`** (verifies `edu-home.txt` first):

  ```bash
  (
    set -euo pipefail
    edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
    case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
    [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
    EDU_HOME="$edu_home" edu setup
  )
  ```

  ```powershell
  $ErrorActionPreference = 'Stop'
  if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
  $eduHome = (Get-Content -Raw -LiteralPath (Join-Path $env:EDU_BACKUP 'edu-home.txt')).Trim()
  $isAbs = if ([System.IO.Path].GetMethod('IsPathFullyQualified', [type[]]@([string]))) { [System.IO.Path]::IsPathFullyQualified($eduHome) } else { $eduHome -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|/)' }
  if (-not $eduHome -or -not $isAbs -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) { throw "Verified absolute EDU_HOME directory not found: $eduHome" }
  $prev = $env:EDU_HOME
  try { $env:EDU_HOME = $eduHome; edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' } }
  finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
  ```

  Or install the packaged Antigravity plugin directly (standalone, independent of `edu-home.txt`):

  ```bash
  agy plugin install "$(npm root -g)/edu-agent/plugins/agy"
  ```

- **Gemini CLI:** copy and adapt `templates/gemini-extension.json` (`EDU.md`, `edu mcp` over
  `stdio` without forcing `EDU_AGENT=agy`, and `skills/`).

---

## 3. Switch Codex to explicit `--home` and `--profile`

1. Refresh Codex using the verified absolute `EDU_HOME` (and confirm Step 1 saved either
   `codex-config.toml.bak` or `codex-config.absent` before editing `${CODEX_HOME:-$HOME/.codex}/config.toml`):

   ```bash
   (
     set -euo pipefail
     edu_home="$(cat "${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}/edu-home.txt")"
     case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
     [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory not found: $edu_home" >&2; exit 1; }
     EDU_HOME="$edu_home" edu setup
   )
   ```

   ```powershell
   $ErrorActionPreference = 'Stop'
   if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
   $eduHome = (Get-Content -Raw -LiteralPath (Join-Path $env:EDU_BACKUP 'edu-home.txt')).Trim()
   $isAbs = if ([System.IO.Path].GetMethod('IsPathFullyQualified', [type[]]@([string]))) { [System.IO.Path]::IsPathFullyQualified($eduHome) } else { $eduHome -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|/)' }
   if (-not $eduHome -or -not $isAbs -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) { throw "Verified absolute EDU_HOME directory not found: $eduHome" }
   $prev = $env:EDU_HOME
   try { $env:EDU_HOME = $eduHome; edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' } }
   finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
   ```

2. Pin `--home` and `--profile` in `[mcp_servers.edu]` while **preserving `env_vars` (including
   `EDU_CREW_JOB`) and `env = { EDU_AGENT = "codex" }`**:

```toml
[mcp_servers.edu]
command = "edu"
args = ["mcp", "--profile", "personal", "--home", "/Users/<you>/.edu"]
env_vars = ["EDU_CREW_JOB", "EDU_HOME", "EDU_PROJECT", "EDU_LOCK_WORKSPACE", "EDU_MCP_PROFILE", "EDU_CEILING_DIRECTORIES"]
env = { EDU_AGENT = "codex" }
```

For an isolated Cheil profile, point `--profile cheil` and `--home` to your separate Cheil home and
check with `EDU_HOME="/absolute/cheil-home" edu doctor` (its readiness probe checks `edu mcp --help`).
Restore any previous shell `EDU_HOME` once Steps 1–3 finish:

```bash
if [ -n "${HAD_PREV_EDU_HOME:-}" ]; then export EDU_HOME="$PREV_EDU_HOME"; else unset EDU_HOME; fi
```

```powershell
if ($null -eq $prevEduHome) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prevEduHome }
```

---

## 4. Test read-only remote MCP over Streamable HTTP

v8 folds `edu-cloud` into `edu mcp --http`, reading your real Markdown vault. Tailscale IP binds
serve tailnet devices; cloud web/mobile connectors require a public HTTPS URL + OAuth 2.1
(`--oauth --oauth-issuer <https-origin>`).

### Step A — Local loopback smoke test

Start on localhost with `EDU_OAUTH_ISSUER` unset **and** all built-in OAuth flags (`--oauth`,
`--oauth-issuer`, `--oauth-approval-secret`) omitted, then verify discovery routes return `404`:

```bash
env -u EDU_OAUTH_ISSUER edu mcp --http --port 8787
# In a second terminal (all three expected: HTTP/1.1 404 Not Found):
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource
curl -i http://127.0.0.1:8787/.well-known/oauth-protected-resource/mcp
curl -i http://127.0.0.1:8787/.well-known/oauth-authorization-server
```

### Step B — Expose read-only over Tailscale (or HTTPS + OAuth 2.1)

Set `EDU_MCP_TOKEN` (≥ 32 chars, no whitespace) or an owner-only `EDU_MCP_TOKEN_FILE` (POSIX
`chmod 600`; on Windows, `#46` skips POSIX mode-bit checks while `#50` enforces fail-closed
`Get-Acl` on `EDU_MCP_TOKEN_FILE`, the OAuth home, and `oauth-store.json` allowing only the current
user, `SYSTEM`, and `Administrators`, plus `CREATOR OWNER` on directories):

```bash
export EDU_MCP_TOKEN="$(openssl rand -hex 32)"
edu mcp --http --host "$(tailscale ip -4)" --allow-remote
```

- **OAuth 2.1:** pass `--oauth --oauth-issuer https://<public-host>` (exposes
  `/.well-known/oauth-protected-resource{,/mcp}`, `/.well-known/oauth-authorization-server`, and
  `/oauth/{authorize,token,register,revoke}`; consent requires `EDU_OAUTH_APPROVAL_SECRET` or the
  secret printed to stderr).
- **Tool policy:** read-only by default (**8 tools in `full`**, **6 in `memory`**, excluding
  `edu_crew_status`/`edu_crew_result`; `edu_project_use` is always locked on HTTP). Opt-in writes
  require `--readwrite`; `--write-folders` / `EDU_MCP_WRITE_FOLDERS` confines note files to
  brain-relative folders (`2-episodic,3-transitive`, or all three tiers
  `1-canonical,2-episodic,3-transitive` if calling `edu_session_close`; `..` and unconfineable
  crew/orchestration tools are refused; bookkeeping still writes).
- **Guards:** `--http` refuses `cheil` without `--allow-cheil-http` (run separate processes, tokens,
  and endpoints per profile). On loopback, `Host` must be loopback (or the configured
  `--oauth-issuer` hostname behind a TLS proxy), and `--cors-origin <origin>` admits **one exact
  browser `Origin` only** (never `*`; `Host` remains loopback or the issuer hostname). Never log
  `EDU_MCP_TOKEN`.

---

## 5. Rollback

Rollback requires a verified `$EDU_BACKUP/edu-home.txt` **and** exactly one of
`codex-config.toml.bak` (verified readable) or `codex-config.absent` **before** downgrading to
v7.1.0. It never blindly overwrites your shared Codex `config.toml`; compare against the backup
afterward and manually update only the `mcp_servers.edu` entry: if `codex-config.absent` exists
**or** the original `codex-config.toml.bak` had no `mcp_servers.edu` entry, remove the v8
registration (since v7.1.0 rejects v8's `--home` and `--profile personal|cheil`); otherwise restore
only its previous `mcp_servers.edu` definition (including table, dotted-key, or inline forms), then
restart Codex and all MCP hosts.

**macOS / Linux:**

```bash
(
  set -euo pipefail
  backup="${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}"
  edu_home="$(cat "$backup/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory missing: $edu_home" >&2; exit 1; }
  has_bak=0; if [ -f "$backup/codex-config.toml.bak" ]; then has_bak=1; fi
  has_abs=0; if [ -f "$backup/codex-config.absent" ]; then has_abs=1; fi
  [ $((has_bak + has_abs)) -eq 1 ] || { echo "Backup must contain exactly one of codex-config.toml.bak or codex-config.absent" >&2; exit 1; }
  if [ "$has_bak" -eq 1 ]; then
    cat "$backup/codex-config.toml.bak" >/dev/null || { echo "Cannot read $backup/codex-config.toml.bak" >&2; exit 1; }
  fi
  EDU_HOME="$edu_home" edu update v7.1.0 || exit 1
  EDU_HOME="$edu_home" edu setup || exit 1
  EDU_HOME="$edu_home" edu doctor || exit 1
)
```

```bash
(
  set -euo pipefail
  backup="${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}"
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"
  if [ -f "$backup/codex-config.toml.bak" ]; then
    rc=0
    diff -u "$backup/codex-config.toml.bak" "$codex_config" || rc=$?
    [ "$rc" -le 1 ] || { echo "Diff failed (exit $rc)" >&2; exit "$rc"; }
  elif [ ! -f "$backup/codex-config.absent" ]; then
    echo "Backup is missing Codex config markers in $backup" >&2
    exit 1
  fi
)
```

**Windows PowerShell:**

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
$backup = $env:EDU_BACKUP
$eduHome = (Get-Content -Raw -LiteralPath (Join-Path $backup 'edu-home.txt')).Trim()
$isAbs = if ([System.IO.Path].GetMethod('IsPathFullyQualified', [type[]]@([string]))) { [System.IO.Path]::IsPathFullyQualified($eduHome) } else { $eduHome -match '^(?:[A-Za-z]:[\\/]|\\\\[^\\/]|/)' }
if (-not $eduHome -or -not $isAbs -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) { throw "Verified absolute EDU_HOME directory not found: $eduHome" }
$codexBak = Join-Path $backup 'codex-config.toml.bak'
$codexAbs = Join-Path $backup 'codex-config.absent'
$hasBak = Test-Path -LiteralPath $codexBak -PathType Leaf
$hasAbs = Test-Path -LiteralPath $codexAbs -PathType Leaf
if ($hasBak -eq $hasAbs) { throw 'Backup must contain exactly one of codex-config.toml.bak or codex-config.absent' }
if ($hasBak) { [void](Get-Content -Raw -LiteralPath $codexBak) }
$prev = $env:EDU_HOME
try {
  $env:EDU_HOME = $eduHome
  edu update v7.1.0; if ($LASTEXITCODE -ne 0) { throw 'edu update v7.1.0 failed' }
  edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' }
  edu doctor; if ($LASTEXITCODE -ne 0) { throw 'edu doctor failed' }
} finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
```

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'
$codexBak = Join-Path $env:EDU_BACKUP 'codex-config.toml.bak'
$codexAbs = Join-Path $env:EDU_BACKUP 'codex-config.absent'
$hasBak = Test-Path -LiteralPath $codexBak -PathType Leaf
$hasAbs = Test-Path -LiteralPath $codexAbs -PathType Leaf
if ($hasBak -eq $hasAbs) { throw "Backup must contain exactly one Codex marker in $env:EDU_BACKUP" }
if ($hasBak) {
  @'
const fs=require("node:fs");
for(const p of process.argv.slice(2)){
  const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{if(fs.lstatSync(p).isSymbolicLink()||!fs.fstatSync(fd).isFile())throw new Error("Not a regular file: "+p);fs.readFileSync(fd);}
  finally{fs.closeSync(fd);}
}
'@ | node - $codexBak $codexConfig
  if ($LASTEXITCODE -ne 0) { throw 'Both codex-config.toml.bak and live config.toml must be readable regular files' }
  $hadNativePref = Test-Path Variable:PSNativeCommandUseErrorActionPreference
  $prevNativePref = if ($hadNativePref) { $PSNativeCommandUseErrorActionPreference } else { $null }
  try {
    $PSNativeCommandUseErrorActionPreference = $false
    $diffErr = [System.IO.Path]::GetTempFileName()
    try {
      & git --no-pager -c core.autocrlf=false diff --no-index -- $codexBak $codexConfig 2> $diffErr
      $rc = $LASTEXITCODE
      $errText = Get-Content -Raw -LiteralPath $diffErr
      if ($rc -gt 1 -or -not [string]::IsNullOrWhiteSpace($errText)) { throw "Diff failed (exit $rc): $errText" }
      $global:LASTEXITCODE = 0
    } finally { Remove-Item -LiteralPath $diffErr -ErrorAction SilentlyContinue }
  } finally {
    if ($hadNativePref) { $PSNativeCommandUseErrorActionPreference = $prevNativePref } else { Remove-Variable PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue }
  }
}
```

Restart Codex and all running MCP hosts after restoring `[mcp_servers.edu]` (if you also edited
`EDU_HOME` or vault files, restore them from `"$EDU_BACKUP/edu-home"` and `"$EDU_BACKUP/vault"`).
