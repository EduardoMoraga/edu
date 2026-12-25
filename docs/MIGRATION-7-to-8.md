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
  at a Cheil profile). Save any prior value, resolve the target `EDU_HOME` to its **absolute alias**
  (keeping any symlink spelling so v7.1.0's exact `profile.home` check keeps matching), verify the
  directory exists **before** exporting `EDU_HOME`, save that absolute alias in `edu-home.txt`, and
  use `fs.realpathSync.native` separately only for physical path comparisons and copying.
- **Works on v7.1.0 and v8.0.0 (including symlinks and Windows junctions):** resolve physical paths
  with Node's `fs.realpathSync.native` before comparing `$EDU_HOME/brain` against `profile.json.brain`
  or probing Git. Clear Git repository overrides (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`,
  `GIT_COMMON_DIR`) before every `git` and `edu sync` probe, validate that `edu sync --status --json`
  exits `0` and emits one plain JSON object whose `vault` is a nonempty string matching the physical
  Git root, and compare normalized `owner/repo` without ever printing raw URLs or query tokens on
  mismatch.
- **Parse TOML strictly when snapshotting and restoring Codex `config.toml`:** validate the full
  TOML document, extract only the `mcp_servers.edu` subtree (handling `[mcp_servers.edu]`,
  `[mcp_servers."edu"]`, dotted keys, and inline `mcp_servers = { edu = ... }`), preserve every byte
  outside Edu's source ranges verbatim (including blank lines in multiline strings such as
  `developer_instructions`), re-parse and verify the result before atomic `0600` replacement, and
  abort rollback before downgrading if parsing or restoration fails.
- **Keep backup permissions private:** create the backup directory owner-only (`0700` on POSIX;
  owner-only ACLs on Windows) and write Codex snapshots and replacement files exclusively with mode
  `0600`. Keep **personal** and **Cheil** backups in completely separate destinations.

**macOS / Linux (personal profile — set `TARGET_EDU_HOME`, `EXPECTED_PROFILE`, `EXPECTED_REMOTE`, and `BACKUP_ROOT` for other profiles):**

```bash
# Save any inherited EDU_HOME, validate the absolute alias BEFORE exporting, and pin it for Steps 1–3
HAD_PREV_EDU_HOME="${EDU_HOME+1}"
PREV_EDU_HOME="${EDU_HOME-}"
expected_profile="${EXPECTED_PROFILE:-personal}"
resolved_home="$(
  TARGET="${TARGET_EDU_HOME:-$HOME/.edu}" node -e '
    const fs = require("node:fs"), path = require("node:path");
    const alias = path.resolve(process.env.TARGET);
    if (!fs.existsSync(alias) || !fs.statSync(alias).isDirectory()) process.exit(1);
    process.stdout.write(alias);
  '
)"
[ -n "$resolved_home" ] && [ -d "$resolved_home" ] || { echo "Verified EDU_HOME directory not found" >&2; exit 1; }
export EDU_HOME="$resolved_home"
backup_target="${BACKUP_ROOT:-$HOME/edu-backups/$expected_profile}/$(date +%Y%m%d-%H%M%S)"
export EDU_BACKUP="$backup_target"

(
  set -euo pipefail
  umask 077
  expected_remote="${EXPECTED_REMOTE:-eduardomoraga/edu-vault}"
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # 1) Keep absolute alias for CLI calls; resolve physical paths via fs.realpathSync.native for comparison & copying
  resolved_pair="$(
    node - "$EDU_HOME" "$expected_profile" "$expected_remote" <<'EOF'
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
const [homeAliasRaw, expected, expectedRemote] = process.argv.slice(2);
const homeAlias = path.resolve(homeAliasRaw);
const physicalHome = real(homeAlias);
const homeBrain = path.join(homeAlias, "brain");
if (!fs.existsSync(homeBrain)) throw new Error("Home brain directory not found: " + homeBrain);
const physicalBrain = real(homeBrain);
const file = path.join(homeAlias, "profile.json");
if (fs.existsSync(file)) {
  const p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!p || typeof p !== "object" || Array.isArray(p) || p.id !== expected) throw new Error("Expected profile " + expected + ", got " + (p && p.id));
  if (typeof p.home !== "string" || !p.home.trim() || real(p.home) !== physicalHome) throw new Error("profile.json home mismatch");
  const gotRemote = normRemote(p.remote);
  if (gotRemote !== expectedRemote.toLowerCase()) throw new Error("profile.json remote mismatch: " + (gotRemote || "<unrecognized>"));
  if (typeof p.brain !== "string" || !p.brain.trim()) throw new Error("profile.json brain is missing");
  if (real(p.brain) !== physicalBrain) throw new Error("profile.json brain disagrees with live home brain (" + physicalBrain + ")");
} else if (expected !== "personal") {
  throw new Error("Missing " + file + " for non-personal profile " + expected);
}
process.stdout.write(physicalHome + "\n" + physicalBrain);
EOF
  )"
  physical_home="$(printf '%s\n' "$resolved_pair" | sed -n '1p')"
  brain="$(printf '%s\n' "$resolved_pair" | sed -n '2p')"

  # 2) Clear Git overrides, derive live Git root from physical brain, and verify origin + sync --status
  live_vault="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$brain" rev-parse --show-toplevel)"
  origin_url="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR git -C "$live_vault" remote get-url origin)"
  sync_json="$(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR EDU_HOME="$EDU_HOME" edu sync --status --json)"
  node - "$live_vault" "$sync_json" "$origin_url" "$expected_remote" <<'EOF'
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
const [liveRaw, syncRaw, originRaw, expectedRemote] = process.argv.slice(2);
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
EOF

  # 3) Create 0700 backup dir, copy physical home & live vault, save absolute alias, and snapshot parsed mcp_servers.edu (0600)
  mkdir -p -m 700 "$EDU_BACKUP"
  chmod 700 "$EDU_BACKUP"
  cp -R "$physical_home" "$EDU_BACKUP/edu-home"
  cp -R "$live_vault" "$EDU_BACKUP/vault"
  node - "$EDU_HOME" "$codex_config" "$EDU_BACKUP" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

function parseToml(src) {
  const s = src.replace(/\r\n/g, "\n");
  let i = 0, n = s.length;
  const fail = msg => { throw new Error("TOML parse error at offset " + i + ": " + msg); };
  const skipWs = () => { while (i < n && (s[i] === " " || s[i] === "\t")) i++; };
  const skipWsNl = () => { while (i < n) { if (s[i] === " " || s[i] === "\t" || s[i] === "\n") i++; else if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; } else break; } };
  const skipToNl = () => { skipWs(); if (i < n && s[i] === "#") while (i < n && s[i] !== "\n") i++; if (i < n) { if (s[i] !== "\n") fail("unexpected trailing token"); i++; } };
  const readHex = len => { const h = s.slice(i, i + len); if (!/^[0-9A-Fa-f]+$/.test(h) || h.length !== len) fail("bad unicode escape"); i += len; const cp = parseInt(h, 16); if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail("bad unicode scalar"); return String.fromCodePoint(cp); };
  const readEsc = () => { if (i >= n) fail("unterminated escape"); const c = s[i++]; return c === "b" ? "\b" : c === "t" ? "\t" : c === "n" ? "\n" : c === "f" ? "\f" : c === "r" ? "\r" : c === "\"" ? "\"" : c === "\\" ? "\\" : c === "u" ? readHex(4) : c === "U" ? readHex(8) : fail("invalid escape"); };
  const readBasic = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("\"\"\"", i)) { let q = 0; while (s[i + q] === "\"") q++; if (q > 5) fail("too many quotes"); out += "\"".repeat(q - 3); i += q; return out; }
        if (s[i] === "\\") { let j = i + 1; while (j < n && (s[j] === " " || s[j] === "\t")) j++; if (s[j] === "\n") { i = j + 1; while (i < n && (s[i] === " " || s[i] === "\t" || s[i] === "\n")) i++; continue; } i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "\"") { i++; return out; } if (c === "\n") fail("unterminated string"); if (c === "\\") { i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated string");
  };
  const readLit = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("'''", i)) { let q = 0; while (s[i + q] === "'") q++; if (q > 5) fail("too many quotes"); out += "'".repeat(q - 3); i += q; return out; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "'") { i++; return out; } if (c === "\n") fail("unterminated literal");
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated literal");
  };
  const readKeyPart = () => { skipWs(); if (s[i] === "\"") return readBasic(false); if (s[i] === "'") return readLit(false); const st = i; while (i < n && /[A-Za-z0-9_-]/.test(s[i])) i++; if (i === st) fail("expected key"); return s.slice(st, i); };
  const readKeyPath = () => { const p = [readKeyPart()]; while (true) { skipWs(); if (s[i] !== ".") break; i++; p.push(readKeyPart()); } return p; };
  const readScalar = () => {
    const st = i; while (i < n && !/[ \t\n#,\[\]{}]/.test(s[i])) i++; const tok = s.slice(st, i); if (!tok) fail("expected value");
    if (tok === "true") return true; if (tok === "false") return false;
    if (/^[+-]?(?:inf|nan)$/.test(tok) || /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(tok) || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(tok)) return { __tomlRaw: tok };
    if (/^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/.test(tok)) return parseInt(tok.replace(/_/g, ""), 16);
    if (/^0o[0-7](?:_?[0-7])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 8);
    if (/^0b[01](?:_?[01])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 2);
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(tok)) return Number(tok.replace(/_/g, ""));
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(tok) && (tok.includes(".") || /[eE]/.test(tok))) return Number(tok.replace(/_/g, ""));
    fail("invalid token " + tok);
  };
  const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
  const staticObjs = new WeakSet(), definedTables = new WeakSet();
  const assignKey = (target, kp, val, inInline) => {
    let cur = target;
    for (let k = 0; k < kp.length - 1; k++) {
      const part = kp[k];
      if (!(part in cur)) { cur[part] = {}; if (inInline) staticObjs.add(cur[part]); }
      else if (!isPlain(cur[part]) || (!inInline && staticObjs.has(cur[part]))) fail("cannot extend " + part);
      cur = cur[part];
    }
    const leaf = kp[kp.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, leaf)) fail("duplicate key " + leaf);
    cur[leaf] = val;
  };
  const readInline = () => {
    i++; const obj = {}; staticObjs.add(obj); definedTables.add(obj); skipWs();
    if (s[i] !== "}") {
      while (true) {
        skipWs(); const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
        assignKey(obj, kp, readVal(), true); skipWs();
        if (s[i] === ",") { i++; skipWs(); if (s[i] === "}") fail("trailing comma"); continue; }
        if (s[i] === "}") break; fail("expected , or }");
      }
    }
    i++; return obj;
  };
  const readArr = () => {
    i++; const arr = []; staticObjs.add(arr); skipWsNl();
    while (i < n && s[i] !== "]") { arr.push(readVal()); skipWsNl(); if (s[i] === ",") { i++; skipWsNl(); continue; } if (s[i] === "]") break; fail("expected , or ]"); }
    if (s[i] !== "]") fail("unterminated array"); i++; return arr;
  };
  const readVal = () => {
    skipWs();
    if (s.startsWith("\"\"\"", i)) return readBasic(true); if (s[i] === "\"") return readBasic(false);
    if (s.startsWith("'''", i)) return readLit(true); if (s[i] === "'") return readLit(false);
    if (s[i] === "[") return readArr(); if (s[i] === "{") return readInline();
    return readScalar();
  };
  const root = {}; let curTable = root;
  while (i < n) {
    skipWs(); if (i >= n) break;
    if (s[i] === "\n") { i++; continue; }
    if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; if (i < n) i++; continue; }
    if (s[i] === "[") {
      const isArr = s[i + 1] === "["; i += isArr ? 2 : 1; const kp = readKeyPath(); skipWs();
      if (isArr) { if (!s.startsWith("]]", i)) fail("expected ]]"); i += 2; } else { if (s[i] !== "]") fail("expected ]"); i++; }
      skipToNl();
      let cur = root;
      for (let k = 0; k < kp.length - 1; k++) {
        const part = kp[k]; if (!(part in cur)) cur[part] = {};
        let next = cur[part]; if (Array.isArray(next)) next = next[next.length - 1];
        if (!isPlain(next) || staticObjs.has(next)) fail("cannot reopen " + part); cur = next;
      }
      const leaf = kp[kp.length - 1];
      if (isArr) {
        if (!(leaf in cur)) cur[leaf] = []; if (!Array.isArray(cur[leaf]) || staticObjs.has(cur[leaf])) fail("expected table array");
        const el = {}; definedTables.add(el); cur[leaf].push(el); curTable = el;
      } else {
        if (!(leaf in cur)) cur[leaf] = {}; if (!isPlain(cur[leaf]) || definedTables.has(cur[leaf]) || staticObjs.has(cur[leaf])) fail("duplicate table");
        definedTables.add(cur[leaf]); curTable = cur[leaf];
      }
      continue;
    }
    const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
    assignKey(curTable, kp, readVal(), false); skipToNl();
  }
  return root;
}

const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
const fmtKey = k => /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
const fmtVal = v => {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (v && typeof v === "object" && "__tomlRaw" in v) return v.__tomlRaw;
  if (Array.isArray(v)) return "[" + v.map(fmtVal).join(", ") + "]";
  if (isPlain(v)) return "{ " + Object.entries(v).map(([k, x]) => fmtKey(k) + " = " + fmtVal(x)).join(", ") + " }";
  throw new Error("Unsupported TOML value");
};
const serializeSubtree = (prefix, obj) => {
  const lines = ["[" + prefix.map(fmtKey).join(".") + "]"];
  const subs = [], arrs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isPlain(v)) subs.push([k, v]);
    else if (Array.isArray(v) && v.length && v.every(isPlain)) arrs.push([k, v]);
    else lines.push(fmtKey(k) + " = " + fmtVal(v));
  }
  let out = lines.join("\n") + "\n";
  for (const [k, v] of subs) out += "\n" + serializeSubtree(prefix.concat(k), v);
  for (const [k, list] of arrs) {
    for (const item of list) {
      const body = serializeSubtree(prefix.concat(k), item).replace(/^\[/, "[[").replace(/\]\n/, "]]\n");
      out += "\n" + body;
    }
  }
  return out;
};
const writePrivate = (file, data) => {
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, data, "utf8"); } finally { fs.closeSync(fd); }
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
};

const [eduHomeAlias, cfg, outDir] = process.argv.slice(2);
writePrivate(path.join(outDir, "edu-home.txt"), eduHomeAlias + "\n");
let eduVal;
if (fs.existsSync(cfg)) {
  const parsed = parseToml(fs.readFileSync(cfg, "utf8"));
  eduVal = parsed && isPlain(parsed.mcp_servers) ? parsed.mcp_servers.edu : undefined;
}
if (eduVal !== undefined) {
  if (!isPlain(eduVal)) throw new Error("mcp_servers.edu must be a TOML table");
  const stanza = serializeSubtree(["mcp_servers", "edu"], eduVal);
  const check = parseToml(stanza);
  if (!isDeepStrictEqual(check.mcp_servers && check.mcp_servers.edu, eduVal)) throw new Error("Snapshot verification failed");
  writePrivate(path.join(outDir, "codex-edu-stanza.toml"), stanza);
} else {
  writePrivate(path.join(outDir, "codex-edu-stanza.absent"), "");
}
EOF
  echo "Backup written to: $EDU_BACKUP"
)
```

**Windows PowerShell (personal profile — set `$env:TARGET_EDU_HOME`, `$env:EXPECTED_PROFILE`, `$env:EXPECTED_REMOTE`, and `$env:BACKUP_ROOT` for other profiles):**

```powershell
$ErrorActionPreference = 'Stop'
# Save any inherited EDU_HOME, validate the absolute alias BEFORE setting EDU_HOME, and pin it for Steps 1–3
$prevEduHome = $env:EDU_HOME
$targetHome = if ($env:TARGET_EDU_HOME) { $env:TARGET_EDU_HOME } else { Join-Path $HOME '.edu' }
$homeAlias = [System.IO.Path]::GetFullPath($targetHome)
if (-not (Test-Path -LiteralPath $homeAlias -PathType Container)) { throw "Verified EDU_HOME directory not found: $homeAlias" }
$env:EDU_HOME = $homeAlias

$expectedProfile = if ($env:EXPECTED_PROFILE) { $env:EXPECTED_PROFILE } else { 'personal' }
$expectedRemote = if ($env:EXPECTED_REMOTE) { $env:EXPECTED_REMOTE } else { 'eduardomoraga/edu-vault' }
$backupRoot = if ($env:BACKUP_ROOT) { $env:BACKUP_ROOT } else { Join-Path $HOME "edu-backups\$expectedProfile" }
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'

# 1) Keep absolute alias for CLI calls; resolve physical paths via fs.realpathSync.native (handles symlinks & NTFS junctions)
$resolvedPair = (@'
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
const [homeAliasRaw, expected, expectedRemote] = process.argv.slice(2);
const homeAlias = path.resolve(homeAliasRaw);
const physicalHome = real(homeAlias);
const homeBrain = path.join(homeAlias, "brain");
if (!fs.existsSync(homeBrain)) throw new Error("Home brain directory not found: " + homeBrain);
const physicalBrain = real(homeBrain);
const file = path.join(homeAlias, "profile.json");
if (fs.existsSync(file)) {
  const p = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  if (!p || typeof p !== "object" || Array.isArray(p) || p.id !== expected) throw new Error("Expected profile " + expected + ", got " + (p && p.id));
  if (typeof p.home !== "string" || !p.home.trim() || real(p.home) !== physicalHome) throw new Error("profile.json home mismatch");
  const gotRemote = normRemote(p.remote);
  if (gotRemote !== expectedRemote.toLowerCase()) throw new Error("profile.json remote mismatch: " + (gotRemote || "<unrecognized>"));
  if (typeof p.brain !== "string" || !p.brain.trim()) throw new Error("profile.json brain is missing");
  if (real(p.brain) !== physicalBrain) throw new Error("profile.json brain disagrees with live home brain (" + physicalBrain + ")");
} else if (expected !== "personal") {
  throw new Error("Missing " + file + " for non-personal profile " + expected);
}
process.stdout.write(physicalHome + "\n" + physicalBrain);
'@ | node - $homeAlias $expectedProfile $expectedRemote)
if ($LASTEXITCODE -ne 0 -or $resolvedPair.Count -lt 2) { throw 'Profile and physical brain verification failed' }
$physicalHome = $resolvedPair[0].Trim()
$physicalBrain = $resolvedPair[1].Trim()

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
  @'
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
const [liveRaw, syncRaw, originRaw, expectedRemote] = process.argv.slice(2);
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
'@ | node - $liveVault $syncRaw $originUrl $expectedRemote
  if ($LASTEXITCODE -ne 0) { throw 'Live vault origin or sync --status validation failed' }
} finally {
  foreach ($v in $gitVars) {
    if ($null -eq $savedGit[$v]) { Remove-Item "Env:$v" -ErrorAction SilentlyContinue }
    else { [Environment]::SetEnvironmentVariable($v, $savedGit[$v], 'Process') }
  }
}

# 3) Copy physical home & live vault, save absolute alias, and snapshot parsed mcp_servers.edu
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $backupRoot $stamp
New-Item -ItemType Directory -Force -Path $backup | Out-Null
# On Windows, ensure the backup directory is accessible only to you, SYSTEM, and Administrators
if ($IsWindows -or $env:OS -eq 'Windows_NT') {
  & icacls $backup /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
}
Copy-Item -Recurse -Force $physicalHome (Join-Path $backup 'edu-home')
Copy-Item -Recurse -Force $liveVault (Join-Path $backup 'vault')
@'
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

function parseToml(src) {
  const s = src.replace(/\r\n/g, "\n");
  let i = 0, n = s.length;
  const fail = msg => { throw new Error("TOML parse error at offset " + i + ": " + msg); };
  const skipWs = () => { while (i < n && (s[i] === " " || s[i] === "\t")) i++; };
  const skipWsNl = () => { while (i < n) { if (s[i] === " " || s[i] === "\t" || s[i] === "\n") i++; else if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; } else break; } };
  const skipToNl = () => { skipWs(); if (i < n && s[i] === "#") while (i < n && s[i] !== "\n") i++; if (i < n) { if (s[i] !== "\n") fail("unexpected trailing token"); i++; } };
  const readHex = len => { const h = s.slice(i, i + len); if (!/^[0-9A-Fa-f]+$/.test(h) || h.length !== len) fail("bad unicode escape"); i += len; const cp = parseInt(h, 16); if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail("bad unicode scalar"); return String.fromCodePoint(cp); };
  const readEsc = () => { if (i >= n) fail("unterminated escape"); const c = s[i++]; return c === "b" ? "\b" : c === "t" ? "\t" : c === "n" ? "\n" : c === "f" ? "\f" : c === "r" ? "\r" : c === "\"" ? "\"" : c === "\\" ? "\\" : c === "u" ? readHex(4) : c === "U" ? readHex(8) : fail("invalid escape"); };
  const readBasic = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("\"\"\"", i)) { let q = 0; while (s[i + q] === "\"") q++; if (q > 5) fail("too many quotes"); out += "\"".repeat(q - 3); i += q; return out; }
        if (s[i] === "\\") { let j = i + 1; while (j < n && (s[j] === " " || s[j] === "\t")) j++; if (s[j] === "\n") { i = j + 1; while (i < n && (s[i] === " " || s[i] === "\t" || s[i] === "\n")) i++; continue; } i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "\"") { i++; return out; } if (c === "\n") fail("unterminated string"); if (c === "\\") { i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated string");
  };
  const readLit = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("'''", i)) { let q = 0; while (s[i + q] === "'") q++; if (q > 5) fail("too many quotes"); out += "'".repeat(q - 3); i += q; return out; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "'") { i++; return out; } if (c === "\n") fail("unterminated literal");
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated literal");
  };
  const readKeyPart = () => { skipWs(); if (s[i] === "\"") return readBasic(false); if (s[i] === "'") return readLit(false); const st = i; while (i < n && /[A-Za-z0-9_-]/.test(s[i])) i++; if (i === st) fail("expected key"); return s.slice(st, i); };
  const readKeyPath = () => { const p = [readKeyPart()]; while (true) { skipWs(); if (s[i] !== ".") break; i++; p.push(readKeyPart()); } return p; };
  const readScalar = () => {
    const st = i; while (i < n && !/[ \t\n#,\[\]{}]/.test(s[i])) i++; const tok = s.slice(st, i); if (!tok) fail("expected value");
    if (tok === "true") return true; if (tok === "false") return false;
    if (/^[+-]?(?:inf|nan)$/.test(tok) || /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(tok) || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(tok)) return { __tomlRaw: tok };
    if (/^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/.test(tok)) return parseInt(tok.replace(/_/g, ""), 16);
    if (/^0o[0-7](?:_?[0-7])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 8);
    if (/^0b[01](?:_?[01])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 2);
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(tok)) return Number(tok.replace(/_/g, ""));
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(tok) && (tok.includes(".") || /[eE]/.test(tok))) return Number(tok.replace(/_/g, ""));
    fail("invalid token " + tok);
  };
  const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
  const staticObjs = new WeakSet(), definedTables = new WeakSet();
  const assignKey = (target, kp, val, inInline) => {
    let cur = target;
    for (let k = 0; k < kp.length - 1; k++) {
      const part = kp[k];
      if (!(part in cur)) { cur[part] = {}; if (inInline) staticObjs.add(cur[part]); }
      else if (!isPlain(cur[part]) || (!inInline && staticObjs.has(cur[part]))) fail("cannot extend " + part);
      cur = cur[part];
    }
    const leaf = kp[kp.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, leaf)) fail("duplicate key " + leaf);
    cur[leaf] = val;
  };
  const readInline = () => {
    i++; const obj = {}; staticObjs.add(obj); definedTables.add(obj); skipWs();
    if (s[i] !== "}") {
      while (true) {
        skipWs(); const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
        assignKey(obj, kp, readVal(), true); skipWs();
        if (s[i] === ",") { i++; skipWs(); if (s[i] === "}") fail("trailing comma"); continue; }
        if (s[i] === "}") break; fail("expected , or }");
      }
    }
    i++; return obj;
  };
  const readArr = () => {
    i++; const arr = []; staticObjs.add(arr); skipWsNl();
    while (i < n && s[i] !== "]") { arr.push(readVal()); skipWsNl(); if (s[i] === ",") { i++; skipWsNl(); continue; } if (s[i] === "]") break; fail("expected , or ]"); }
    if (s[i] !== "]") fail("unterminated array"); i++; return arr;
  };
  const readVal = () => {
    skipWs();
    if (s.startsWith("\"\"\"", i)) return readBasic(true); if (s[i] === "\"") return readBasic(false);
    if (s.startsWith("'''", i)) return readLit(true); if (s[i] === "'") return readLit(false);
    if (s[i] === "[") return readArr(); if (s[i] === "{") return readInline();
    return readScalar();
  };
  const root = {}; let curTable = root;
  while (i < n) {
    skipWs(); if (i >= n) break;
    if (s[i] === "\n") { i++; continue; }
    if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; if (i < n) i++; continue; }
    if (s[i] === "[") {
      const isArr = s[i + 1] === "["; i += isArr ? 2 : 1; const kp = readKeyPath(); skipWs();
      if (isArr) { if (!s.startsWith("]]", i)) fail("expected ]]"); i += 2; } else { if (s[i] !== "]") fail("expected ]"); i++; }
      skipToNl();
      let cur = root;
      for (let k = 0; k < kp.length - 1; k++) {
        const part = kp[k]; if (!(part in cur)) cur[part] = {};
        let next = cur[part]; if (Array.isArray(next)) next = next[next.length - 1];
        if (!isPlain(next) || staticObjs.has(next)) fail("cannot reopen " + part); cur = next;
      }
      const leaf = kp[kp.length - 1];
      if (isArr) {
        if (!(leaf in cur)) cur[leaf] = []; if (!Array.isArray(cur[leaf]) || staticObjs.has(cur[leaf])) fail("expected table array");
        const el = {}; definedTables.add(el); cur[leaf].push(el); curTable = el;
      } else {
        if (!(leaf in cur)) cur[leaf] = {}; if (!isPlain(cur[leaf]) || definedTables.has(cur[leaf]) || staticObjs.has(cur[leaf])) fail("duplicate table");
        definedTables.add(cur[leaf]); curTable = cur[leaf];
      }
      continue;
    }
    const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
    assignKey(curTable, kp, readVal(), false); skipToNl();
  }
  return root;
}

const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
const fmtKey = k => /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
const fmtVal = v => {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (v && typeof v === "object" && "__tomlRaw" in v) return v.__tomlRaw;
  if (Array.isArray(v)) return "[" + v.map(fmtVal).join(", ") + "]";
  if (isPlain(v)) return "{ " + Object.entries(v).map(([k, x]) => fmtKey(k) + " = " + fmtVal(x)).join(", ") + " }";
  throw new Error("Unsupported TOML value");
};
const serializeSubtree = (prefix, obj) => {
  const lines = ["[" + prefix.map(fmtKey).join(".") + "]"];
  const subs = [], arrs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isPlain(v)) subs.push([k, v]);
    else if (Array.isArray(v) && v.length && v.every(isPlain)) arrs.push([k, v]);
    else lines.push(fmtKey(k) + " = " + fmtVal(v));
  }
  let out = lines.join("\n") + "\n";
  for (const [k, v] of subs) out += "\n" + serializeSubtree(prefix.concat(k), v);
  for (const [k, list] of arrs) {
    for (const item of list) {
      const body = serializeSubtree(prefix.concat(k), item).replace(/^\[/, "[[").replace(/\]\n/, "]]\n");
      out += "\n" + body;
    }
  }
  return out;
};
const writePrivate = (file, data) => {
  const fd = fs.openSync(file, "wx", 0o600);
  try { fs.writeFileSync(fd, data, "utf8"); } finally { fs.closeSync(fd); }
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
};

const [eduHomeAlias, cfg, outDir] = process.argv.slice(2);
writePrivate(path.join(outDir, "edu-home.txt"), eduHomeAlias + "\n");
let eduVal;
if (fs.existsSync(cfg)) {
  const parsed = parseToml(fs.readFileSync(cfg, "utf8"));
  eduVal = parsed && isPlain(parsed.mcp_servers) ? parsed.mcp_servers.edu : undefined;
}
if (eduVal !== undefined) {
  if (!isPlain(eduVal)) throw new Error("mcp_servers.edu must be a TOML table");
  const stanza = serializeSubtree(["mcp_servers", "edu"], eduVal);
  const check = parseToml(stanza);
  if (!isDeepStrictEqual(check.mcp_servers && check.mcp_servers.edu, eduVal)) throw new Error("Snapshot verification failed");
  writePrivate(path.join(outDir, "codex-edu-stanza.toml"), stanza);
} else {
  writePrivate(path.join(outDir, "codex-edu-stanza.absent"), "");
}
'@ | node - $homeAlias $codexConfig $backup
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

**macOS / Linux:**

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

**Windows PowerShell:**

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
$eduHome = (Get-Content -Raw -LiteralPath (Join-Path $env:EDU_BACKUP 'edu-home.txt')).Trim()
if (-not $eduHome -or -not [System.IO.Path]::IsPathFullyQualified($eduHome) -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) {
  throw "Verified absolute EDU_HOME directory not found: $eduHome"
}
$prev = $env:EDU_HOME
try {
  $env:EDU_HOME = $eduHome
  edu update --check; if ($LASTEXITCODE -ne 0) { throw 'edu update --check failed' }
  edu update v8.0.0; if ($LASTEXITCODE -ne 0) { throw 'edu update v8.0.0 failed' }
  edu --version; if ($LASTEXITCODE -ne 0) { throw 'edu --version failed' }
  edu doctor; if ($LASTEXITCODE -ne 0) { throw 'edu doctor failed' }
} finally {
  if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev }
}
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

- **Antigravity (`agy`) — refresh via `edu setup`:** verify `edu-home.txt` is a nonempty absolute
  directory before invoking `edu setup`:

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
  if (-not $eduHome -or -not [System.IO.Path]::IsPathFullyQualified($eduHome) -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) {
    throw "Verified absolute EDU_HOME directory not found: $eduHome"
  }
  $prev = $env:EDU_HOME
  try { $env:EDU_HOME = $eduHome; edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' } }
  finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
  ```

  Or install the packaged Antigravity plugin directly (standalone, independent of `edu-home.txt`):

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

   ```powershell
   $ErrorActionPreference = 'Stop'
   if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
   $eduHome = (Get-Content -Raw -LiteralPath (Join-Path $env:EDU_BACKUP 'edu-home.txt')).Trim()
   if (-not $eduHome -or -not [System.IO.Path]::IsPathFullyQualified($eduHome) -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) {
     throw "Verified absolute EDU_HOME directory not found: $eduHome"
   }
   $prev = $env:EDU_HOME
   try { $env:EDU_HOME = $eduHome; edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' } }
   finally { if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev } }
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
absolute `EDU_HOME` saved in `$EDU_BACKUP/edu-home.txt`**, parses Codex's `config.toml` strictly
with source ranges to replace or remove **only the `mcp_servers.edu` subtree** (preserving every
unrelated byte, comment, and blank line verbatim), re-parses and deep-verifies the resulting TOML
before atomic `0600` replacement (aborting the downgrade if parsing or restoration fails), and
restarts Codex and all other MCP hosts:

**macOS / Linux:**

```bash
(
  set -euo pipefail
  umask 077
  backup="${EDU_BACKUP:?Set EDU_BACKUP to the Step 1 backup directory}"
  edu_home="$(cat "$backup/edu-home.txt")"
  case "$edu_home" in /*) ;; *) echo "EDU_HOME must be an absolute path: $edu_home" >&2; exit 1 ;; esac
  [ -d "$edu_home" ] || { echo "Verified EDU_HOME directory missing: $edu_home" >&2; exit 1; }
  codex_config="${CODEX_HOME:-$HOME/.codex}/config.toml"

  # Parse TOML with exact source spans, replace/remove ONLY mcp_servers.edu, re-parse & verify, atomic 0600 replace
  node - "$codex_config" "$backup" <<'EOF'
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

function parseToml(src) {
  const s = src.replace(/\r\n/g, "\n");
  let i = 0, n = s.length;
  const fail = msg => { throw new Error("TOML parse error at offset " + i + ": " + msg); };
  const skipWs = () => { while (i < n && (s[i] === " " || s[i] === "\t")) i++; };
  const skipWsNl = () => { while (i < n) { if (s[i] === " " || s[i] === "\t" || s[i] === "\n") i++; else if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; } else break; } };
  const skipToNl = () => { skipWs(); if (i < n && s[i] === "#") while (i < n && s[i] !== "\n") i++; if (i < n) { if (s[i] !== "\n") fail("unexpected trailing token"); i++; } };
  const readHex = len => { const h = s.slice(i, i + len); if (!/^[0-9A-Fa-f]+$/.test(h) || h.length !== len) fail("bad unicode escape"); i += len; const cp = parseInt(h, 16); if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail("bad unicode scalar"); return String.fromCodePoint(cp); };
  const readEsc = () => { if (i >= n) fail("unterminated escape"); const c = s[i++]; return c === "b" ? "\b" : c === "t" ? "\t" : c === "n" ? "\n" : c === "f" ? "\f" : c === "r" ? "\r" : c === "\"" ? "\"" : c === "\\" ? "\\" : c === "u" ? readHex(4) : c === "U" ? readHex(8) : fail("invalid escape"); };
  const readBasic = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("\"\"\"", i)) { let q = 0; while (s[i + q] === "\"") q++; if (q > 5) fail("too many quotes"); out += "\"".repeat(q - 3); i += q; return out; }
        if (s[i] === "\\") { let j = i + 1; while (j < n && (s[j] === " " || s[j] === "\t")) j++; if (s[j] === "\n") { i = j + 1; while (i < n && (s[i] === " " || s[i] === "\t" || s[i] === "\n")) i++; continue; } i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "\"") { i++; return out; } if (c === "\n") fail("unterminated string"); if (c === "\\") { i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated string");
  };
  const readLit = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("'''", i)) { let q = 0; while (s[i + q] === "'") q++; if (q > 5) fail("too many quotes"); out += "'".repeat(q - 3); i += q; return out; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "'") { i++; return out; } if (c === "\n") fail("unterminated literal");
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated literal");
  };
  const readKeyPart = () => { skipWs(); if (s[i] === "\"") return readBasic(false); if (s[i] === "'") return readLit(false); const st = i; while (i < n && /[A-Za-z0-9_-]/.test(s[i])) i++; if (i === st) fail("expected key"); return s.slice(st, i); };
  const readKeyPath = () => { const p = [readKeyPart()]; while (true) { skipWs(); if (s[i] !== ".") break; i++; p.push(readKeyPart()); } return p; };
  const readScalar = () => {
    const st = i; while (i < n && !/[ \t\n#,\[\]{}]/.test(s[i])) i++; const tok = s.slice(st, i); if (!tok) fail("expected value");
    if (tok === "true") return true; if (tok === "false") return false;
    if (/^[+-]?(?:inf|nan)$/.test(tok) || /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(tok) || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(tok)) return { __tomlRaw: tok };
    if (/^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/.test(tok)) return parseInt(tok.replace(/_/g, ""), 16);
    if (/^0o[0-7](?:_?[0-7])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 8);
    if (/^0b[01](?:_?[01])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 2);
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(tok)) return Number(tok.replace(/_/g, ""));
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(tok) && (tok.includes(".") || /[eE]/.test(tok))) return Number(tok.replace(/_/g, ""));
    fail("invalid token " + tok);
  };
  const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
  const inlineMeta = new WeakMap(), staticObjs = new WeakSet(), definedTables = new WeakSet();
  const assignKey = (target, kp, val, inInline) => {
    let cur = target;
    for (let k = 0; k < kp.length - 1; k++) {
      const part = kp[k];
      if (!(part in cur)) { cur[part] = {}; if (inInline) staticObjs.add(cur[part]); }
      else if (!isPlain(cur[part]) || (!inInline && staticObjs.has(cur[part]))) fail("cannot extend " + part);
      cur = cur[part];
    }
    const leaf = kp[kp.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, leaf)) fail("duplicate key " + leaf);
    cur[leaf] = val;
  };
  const readInline = () => {
    const openPos = i; i++; const obj = {}; staticObjs.add(obj); definedTables.add(obj); const entries = []; skipWs();
    if (s[i] !== "}") {
      while (true) {
        skipWs(); const entryStart = i; const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
        const val = readVal(); const entryEnd = i; assignKey(obj, kp, val, true); entries.push({ path: kp, start: entryStart, end: entryEnd }); skipWs();
        if (s[i] === ",") { i++; skipWs(); if (s[i] === "}") fail("trailing comma"); continue; }
        if (s[i] === "}") break; fail("expected , or }");
      }
    }
    const closePos = i; i++; inlineMeta.set(obj, { openPos, closePos, entries }); return obj;
  };
  const readArr = () => {
    i++; const arr = []; staticObjs.add(arr); skipWsNl();
    while (i < n && s[i] !== "]") { arr.push(readVal()); skipWsNl(); if (s[i] === ",") { i++; skipWsNl(); continue; } if (s[i] === "]") break; fail("expected , or ]"); }
    if (s[i] !== "]") fail("unterminated array"); i++; return arr;
  };
  const readVal = () => {
    skipWs();
    if (s.startsWith("\"\"\"", i)) return readBasic(true); if (s[i] === "\"") return readBasic(false);
    if (s.startsWith("'''", i)) return readLit(true); if (s[i] === "'") return readLit(false);
    if (s[i] === "[") return readArr(); if (s[i] === "{") return readInline();
    return readScalar();
  };
  const root = {}, eduSpans = []; let curTable = root, curPath = [], activeEduStart = null, inlineMcp = null;
  const isEdu = p => p.length >= 2 && p[0] === "mcp_servers" && p[1] === "edu";
  while (i < n) {
    const lineStart = i; skipWs(); if (i >= n) break;
    if (s[i] === "\n") { i++; continue; }
    if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; if (i < n) i++; continue; }
    if (s[i] === "[") {
      if (activeEduStart !== null) { eduSpans.push({ start: activeEduStart, end: lineStart }); activeEduStart = null; }
      const isArr = s[i + 1] === "["; i += isArr ? 2 : 1; const kp = readKeyPath(); skipWs();
      if (isArr) { if (!s.startsWith("]]", i)) fail("expected ]]"); i += 2; } else { if (s[i] !== "]") fail("expected ]"); i++; }
      skipToNl();
      let cur = root;
      for (let k = 0; k < kp.length - 1; k++) {
        const part = kp[k]; if (!(part in cur)) cur[part] = {};
        let next = cur[part]; if (Array.isArray(next)) next = next[next.length - 1];
        if (!isPlain(next) || staticObjs.has(next)) fail("cannot reopen " + part); cur = next;
      }
      const leaf = kp[kp.length - 1];
      if (isArr) {
        if (!(leaf in cur)) cur[leaf] = []; if (!Array.isArray(cur[leaf]) || staticObjs.has(cur[leaf])) fail("expected table array");
        const el = {}; definedTables.add(el); cur[leaf].push(el); curTable = el;
      } else {
        if (!(leaf in cur)) cur[leaf] = {}; if (!isPlain(cur[leaf]) || definedTables.has(cur[leaf]) || staticObjs.has(cur[leaf])) fail("duplicate table");
        definedTables.add(cur[leaf]); curTable = cur[leaf];
      }
      curPath = kp; if (isEdu(kp)) activeEduStart = lineStart; continue;
    }
    const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
    const val = readVal(); skipToNl(); const stmtEnd = i;
    assignKey(curTable, kp, val, false);
    const full = curPath.concat(kp);
    if (activeEduStart === null && isEdu(full)) eduSpans.push({ start: lineStart, end: stmtEnd });
    if (full.length === 1 && full[0] === "mcp_servers" && inlineMeta.has(val)) inlineMcp = { start: lineStart, end: stmtEnd, meta: inlineMeta.get(val) };
  }
  if (activeEduStart !== null) eduSpans.push({ start: activeEduStart, end: n });
  return { root, eduSpans, inlineMcp, text: s };
}

const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
const fmtKey = k => /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
const fmtVal = v => {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (v && typeof v === "object" && "__tomlRaw" in v) return v.__tomlRaw;
  if (Array.isArray(v)) return "[" + v.map(fmtVal).join(", ") + "]";
  if (isPlain(v)) return "{ " + Object.entries(v).map(([k, x]) => fmtKey(k) + " = " + fmtVal(x)).join(", ") + " }";
  throw new Error("Unsupported TOML value");
};
const serializeSubtree = (prefix, obj) => {
  const lines = ["[" + prefix.map(fmtKey).join(".") + "]"];
  const subs = [], arrs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isPlain(v)) subs.push([k, v]);
    else if (Array.isArray(v) && v.length && v.every(isPlain)) arrs.push([k, v]);
    else lines.push(fmtKey(k) + " = " + fmtVal(v));
  }
  let out = lines.join("\n") + "\n";
  for (const [k, v] of subs) out += "\n" + serializeSubtree(prefix.concat(k), v);
  for (const [k, list] of arrs) {
    for (const item of list) {
      const body = serializeSubtree(prefix.concat(k), item).replace(/^\[/, "[[").replace(/\]\n/, "]]\n");
      out += "\n" + body;
    }
  }
  return out;
};
const withoutEdu = obj => {
  const clone = structuredClone(obj);
  if (clone && isPlain(clone.mcp_servers)) {
    delete clone.mcp_servers.edu;
    if (!Object.keys(clone.mcp_servers).length) delete clone.mcp_servers;
  }
  return clone;
};

const [cfg, backup] = process.argv.slice(2);
const stanzaFile = path.join(backup, "codex-edu-stanza.toml");
const absentFile = path.join(backup, "codex-edu-stanza.absent");
const hasStanza = fs.existsSync(stanzaFile);
const hasAbsent = fs.existsSync(absentFile);
if (hasStanza === hasAbsent) throw new Error("Backup must contain exactly one of codex-edu-stanza.toml or codex-edu-stanza.absent");

let savedEdu;
if (hasStanza) {
  const stanzaText = fs.readFileSync(stanzaFile, "utf8");
  const parsedStanza = parseToml(stanzaText);
  savedEdu = parsedStanza.root && isPlain(parsedStanza.root.mcp_servers) ? parsedStanza.root.mcp_servers.edu : undefined;
  if (!isPlain(savedEdu)) throw new Error("Saved codex-edu-stanza.toml does not define a valid mcp_servers.edu table");
}

const existingExists = fs.existsSync(cfg);
if (!existingExists && !hasStanza) process.exit(0);
const origText = existingExists ? fs.readFileSync(cfg, "utf8") : "";
const parsed = parseToml(origText);
let nextText;
if (parsed.inlineMcp) {
  const { start, end, meta } = parsed.inlineMcp;
  const kept = meta.entries.filter(e => e.path[0] !== "edu").map(e => parsed.text.slice(e.start, e.end));
  if (savedEdu !== undefined) {
    kept.push("edu = " + fmtVal(savedEdu));
    nextText = parsed.text.slice(0, meta.openPos) + "{ " + kept.join(", ") + " }" + parsed.text.slice(meta.closePos + 1);
  } else if (kept.length) {
    nextText = parsed.text.slice(0, meta.openPos) + "{ " + kept.join(", ") + " }" + parsed.text.slice(meta.closePos + 1);
  } else {
    nextText = parsed.text.slice(0, start) + parsed.text.slice(end);
  }
} else {
  let spliced = parsed.text;
  for (const span of parsed.eduSpans.slice().sort((a, b) => b.start - a.start)) {
    spliced = spliced.slice(0, span.start) + spliced.slice(span.end);
  }
  if (savedEdu !== undefined) {
    const sep = spliced.length === 0 ? "" : spliced.endsWith("\n\n") ? "" : spliced.endsWith("\n") ? "\n" : "\n\n";
    nextText = spliced + sep + serializeSubtree(["mcp_servers", "edu"], savedEdu);
  } else {
    nextText = spliced;
  }
}

// Re-parse and verify full TOML before atomic 0600 replacement
const reparsed = parseToml(nextText);
if (!isDeepStrictEqual(withoutEdu(reparsed.root), withoutEdu(parsed.root))) {
  throw new Error("Rollback verification failed: unrelated TOML keys changed");
}
const gotEdu = reparsed.root && isPlain(reparsed.root.mcp_servers) ? reparsed.root.mcp_servers.edu : undefined;
if (savedEdu !== undefined ? !isDeepStrictEqual(gotEdu, savedEdu) : gotEdu !== undefined) {
  throw new Error("Rollback verification failed: mcp_servers.edu mismatch");
}
fs.mkdirSync(path.dirname(cfg), { recursive: true, mode: 0o700 });
const tmp = cfg + "." + crypto.randomBytes(8).toString("hex") + ".tmp";
const fd = fs.openSync(tmp, "wx", 0o600);
try {
  fs.writeFileSync(fd, nextText, "utf8");
  fs.closeSync(fd);
  if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, cfg);
} catch (err) {
  try { fs.unlinkSync(tmp); } catch {}
  throw err;
}
EOF

  EDU_HOME="$edu_home" edu update v7.1.0 \
    && EDU_HOME="$edu_home" edu setup \
    && EDU_HOME="$edu_home" edu doctor
)
```

**Windows PowerShell:**

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:EDU_BACKUP) { throw 'Set EDU_BACKUP to the Step 1 backup directory' }
$backup = $env:EDU_BACKUP
$eduHome = (Get-Content -Raw -LiteralPath (Join-Path $backup 'edu-home.txt')).Trim()
if (-not $eduHome -or -not [System.IO.Path]::IsPathFullyQualified($eduHome) -or -not (Test-Path -LiteralPath $eduHome -PathType Container)) {
  throw "Verified absolute EDU_HOME directory not found: $eduHome"
}
$codexHome = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$codexConfig = Join-Path $codexHome 'config.toml'

# Parse TOML with exact source spans, replace/remove ONLY mcp_servers.edu, re-parse & verify, atomic replace
@'
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

function parseToml(src) {
  const s = src.replace(/\r\n/g, "\n");
  let i = 0, n = s.length;
  const fail = msg => { throw new Error("TOML parse error at offset " + i + ": " + msg); };
  const skipWs = () => { while (i < n && (s[i] === " " || s[i] === "\t")) i++; };
  const skipWsNl = () => { while (i < n) { if (s[i] === " " || s[i] === "\t" || s[i] === "\n") i++; else if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; } else break; } };
  const skipToNl = () => { skipWs(); if (i < n && s[i] === "#") while (i < n && s[i] !== "\n") i++; if (i < n) { if (s[i] !== "\n") fail("unexpected trailing token"); i++; } };
  const readHex = len => { const h = s.slice(i, i + len); if (!/^[0-9A-Fa-f]+$/.test(h) || h.length !== len) fail("bad unicode escape"); i += len; const cp = parseInt(h, 16); if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) fail("bad unicode scalar"); return String.fromCodePoint(cp); };
  const readEsc = () => { if (i >= n) fail("unterminated escape"); const c = s[i++]; return c === "b" ? "\b" : c === "t" ? "\t" : c === "n" ? "\n" : c === "f" ? "\f" : c === "r" ? "\r" : c === "\"" ? "\"" : c === "\\" ? "\\" : c === "u" ? readHex(4) : c === "U" ? readHex(8) : fail("invalid escape"); };
  const readBasic = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("\"\"\"", i)) { let q = 0; while (s[i + q] === "\"") q++; if (q > 5) fail("too many quotes"); out += "\"".repeat(q - 3); i += q; return out; }
        if (s[i] === "\\") { let j = i + 1; while (j < n && (s[j] === " " || s[j] === "\t")) j++; if (s[j] === "\n") { i = j + 1; while (i < n && (s[i] === " " || s[i] === "\t" || s[i] === "\n")) i++; continue; } i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "\"") { i++; return out; } if (c === "\n") fail("unterminated string"); if (c === "\\") { i++; out += readEsc(); continue; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated string");
  };
  const readLit = multi => {
    i += multi ? 3 : 1; if (multi && s[i] === "\n") i++; let out = "";
    while (i < n) {
      if (multi) {
        if (s.startsWith("'''", i)) { let q = 0; while (s[i + q] === "'") q++; if (q > 5) fail("too many quotes"); out += "'".repeat(q - 3); i += q; return out; }
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09 && code !== 0x0a) || code === 0x7f) fail("control char"); out += s[i++];
      } else {
        const c = s[i]; if (c === "'") { i++; return out; } if (c === "\n") fail("unterminated literal");
        const code = s.charCodeAt(i); if ((code < 0x20 && code !== 0x09) || code === 0x7f) fail("control char"); out += s[i++];
      }
    }
    fail("unterminated literal");
  };
  const readKeyPart = () => { skipWs(); if (s[i] === "\"") return readBasic(false); if (s[i] === "'") return readLit(false); const st = i; while (i < n && /[A-Za-z0-9_-]/.test(s[i])) i++; if (i === st) fail("expected key"); return s.slice(st, i); };
  const readKeyPath = () => { const p = [readKeyPart()]; while (true) { skipWs(); if (s[i] !== ".") break; i++; p.push(readKeyPart()); } return p; };
  const readScalar = () => {
    const st = i; while (i < n && !/[ \t\n#,\[\]{}]/.test(s[i])) i++; const tok = s.slice(st, i); if (!tok) fail("expected value");
    if (tok === "true") return true; if (tok === "false") return false;
    if (/^[+-]?(?:inf|nan)$/.test(tok) || /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/.test(tok) || /^\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(tok)) return { __tomlRaw: tok };
    if (/^0x[0-9a-fA-F](?:_?[0-9a-fA-F])*$/.test(tok)) return parseInt(tok.replace(/_/g, ""), 16);
    if (/^0o[0-7](?:_?[0-7])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 8);
    if (/^0b[01](?:_?[01])*$/.test(tok)) return parseInt(tok.slice(2).replace(/_/g, ""), 2);
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)$/.test(tok)) return Number(tok.replace(/_/g, ""));
    if (/^[+-]?(?:0|[1-9](?:_?\d)*)(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(tok) && (tok.includes(".") || /[eE]/.test(tok))) return Number(tok.replace(/_/g, ""));
    fail("invalid token " + tok);
  };
  const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
  const inlineMeta = new WeakMap(), staticObjs = new WeakSet(), definedTables = new WeakSet();
  const assignKey = (target, kp, val, inInline) => {
    let cur = target;
    for (let k = 0; k < kp.length - 1; k++) {
      const part = kp[k];
      if (!(part in cur)) { cur[part] = {}; if (inInline) staticObjs.add(cur[part]); }
      else if (!isPlain(cur[part]) || (!inInline && staticObjs.has(cur[part]))) fail("cannot extend " + part);
      cur = cur[part];
    }
    const leaf = kp[kp.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, leaf)) fail("duplicate key " + leaf);
    cur[leaf] = val;
  };
  const readInline = () => {
    const openPos = i; i++; const obj = {}; staticObjs.add(obj); definedTables.add(obj); const entries = []; skipWs();
    if (s[i] !== "}") {
      while (true) {
        skipWs(); const entryStart = i; const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
        const val = readVal(); const entryEnd = i; assignKey(obj, kp, val, true); entries.push({ path: kp, start: entryStart, end: entryEnd }); skipWs();
        if (s[i] === ",") { i++; skipWs(); if (s[i] === "}") fail("trailing comma"); continue; }
        if (s[i] === "}") break; fail("expected , or }");
      }
    }
    const closePos = i; i++; inlineMeta.set(obj, { openPos, closePos, entries }); return obj;
  };
  const readArr = () => {
    i++; const arr = []; staticObjs.add(arr); skipWsNl();
    while (i < n && s[i] !== "]") { arr.push(readVal()); skipWsNl(); if (s[i] === ",") { i++; skipWsNl(); continue; } if (s[i] === "]") break; fail("expected , or ]"); }
    if (s[i] !== "]") fail("unterminated array"); i++; return arr;
  };
  const readVal = () => {
    skipWs();
    if (s.startsWith("\"\"\"", i)) return readBasic(true); if (s[i] === "\"") return readBasic(false);
    if (s.startsWith("'''", i)) return readLit(true); if (s[i] === "'") return readLit(false);
    if (s[i] === "[") return readArr(); if (s[i] === "{") return readInline();
    return readScalar();
  };
  const root = {}, eduSpans = []; let curTable = root, curPath = [], activeEduStart = null, inlineMcp = null;
  const isEdu = p => p.length >= 2 && p[0] === "mcp_servers" && p[1] === "edu";
  while (i < n) {
    const lineStart = i; skipWs(); if (i >= n) break;
    if (s[i] === "\n") { i++; continue; }
    if (s[i] === "#") { while (i < n && s[i] !== "\n") i++; if (i < n) i++; continue; }
    if (s[i] === "[") {
      if (activeEduStart !== null) { eduSpans.push({ start: activeEduStart, end: lineStart }); activeEduStart = null; }
      const isArr = s[i + 1] === "["; i += isArr ? 2 : 1; const kp = readKeyPath(); skipWs();
      if (isArr) { if (!s.startsWith("]]", i)) fail("expected ]]"); i += 2; } else { if (s[i] !== "]") fail("expected ]"); i++; }
      skipToNl();
      let cur = root;
      for (let k = 0; k < kp.length - 1; k++) {
        const part = kp[k]; if (!(part in cur)) cur[part] = {};
        let next = cur[part]; if (Array.isArray(next)) next = next[next.length - 1];
        if (!isPlain(next) || staticObjs.has(next)) fail("cannot reopen " + part); cur = next;
      }
      const leaf = kp[kp.length - 1];
      if (isArr) {
        if (!(leaf in cur)) cur[leaf] = []; if (!Array.isArray(cur[leaf]) || staticObjs.has(cur[leaf])) fail("expected table array");
        const el = {}; definedTables.add(el); cur[leaf].push(el); curTable = el;
      } else {
        if (!(leaf in cur)) cur[leaf] = {}; if (!isPlain(cur[leaf]) || definedTables.has(cur[leaf]) || staticObjs.has(cur[leaf])) fail("duplicate table");
        definedTables.add(cur[leaf]); curTable = cur[leaf];
      }
      curPath = kp; if (isEdu(kp)) activeEduStart = lineStart; continue;
    }
    const kp = readKeyPath(); skipWs(); if (s[i] !== "=") fail("expected ="); i++; skipWs();
    const val = readVal(); skipToNl(); const stmtEnd = i;
    assignKey(curTable, kp, val, false);
    const full = curPath.concat(kp);
    if (activeEduStart === null && isEdu(full)) eduSpans.push({ start: lineStart, end: stmtEnd });
    if (full.length === 1 && full[0] === "mcp_servers" && inlineMeta.has(val)) inlineMcp = { start: lineStart, end: stmtEnd, meta: inlineMeta.get(val) };
  }
  if (activeEduStart !== null) eduSpans.push({ start: activeEduStart, end: n });
  return { root, eduSpans, inlineMcp, text: s };
}

const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && !("__tomlRaw" in v);
const fmtKey = k => /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
const fmtVal = v => {
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (v && typeof v === "object" && "__tomlRaw" in v) return v.__tomlRaw;
  if (Array.isArray(v)) return "[" + v.map(fmtVal).join(", ") + "]";
  if (isPlain(v)) return "{ " + Object.entries(v).map(([k, x]) => fmtKey(k) + " = " + fmtVal(x)).join(", ") + " }";
  throw new Error("Unsupported TOML value");
};
const serializeSubtree = (prefix, obj) => {
  const lines = ["[" + prefix.map(fmtKey).join(".") + "]"];
  const subs = [], arrs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isPlain(v)) subs.push([k, v]);
    else if (Array.isArray(v) && v.length && v.every(isPlain)) arrs.push([k, v]);
    else lines.push(fmtKey(k) + " = " + fmtVal(v));
  }
  let out = lines.join("\n") + "\n";
  for (const [k, v] of subs) out += "\n" + serializeSubtree(prefix.concat(k), v);
  for (const [k, list] of arrs) {
    for (const item of list) {
      const body = serializeSubtree(prefix.concat(k), item).replace(/^\[/, "[[").replace(/\]\n/, "]]\n");
      out += "\n" + body;
    }
  }
  return out;
};
const withoutEdu = obj => {
  const clone = structuredClone(obj);
  if (clone && isPlain(clone.mcp_servers)) {
    delete clone.mcp_servers.edu;
    if (!Object.keys(clone.mcp_servers).length) delete clone.mcp_servers;
  }
  return clone;
};

const [cfg, backup] = process.argv.slice(2);
const stanzaFile = path.join(backup, "codex-edu-stanza.toml");
const absentFile = path.join(backup, "codex-edu-stanza.absent");
const hasStanza = fs.existsSync(stanzaFile);
const hasAbsent = fs.existsSync(absentFile);
if (hasStanza === hasAbsent) throw new Error("Backup must contain exactly one of codex-edu-stanza.toml or codex-edu-stanza.absent");

let savedEdu;
if (hasStanza) {
  const stanzaText = fs.readFileSync(stanzaFile, "utf8");
  const parsedStanza = parseToml(stanzaText);
  savedEdu = parsedStanza.root && isPlain(parsedStanza.root.mcp_servers) ? parsedStanza.root.mcp_servers.edu : undefined;
  if (!isPlain(savedEdu)) throw new Error("Saved codex-edu-stanza.toml does not define a valid mcp_servers.edu table");
}

const existingExists = fs.existsSync(cfg);
if (!existingExists && !hasStanza) process.exit(0);
const origText = existingExists ? fs.readFileSync(cfg, "utf8") : "";
const parsed = parseToml(origText);
let nextText;
if (parsed.inlineMcp) {
  const { start, end, meta } = parsed.inlineMcp;
  const kept = meta.entries.filter(e => e.path[0] !== "edu").map(e => parsed.text.slice(e.start, e.end));
  if (savedEdu !== undefined) {
    kept.push("edu = " + fmtVal(savedEdu));
    nextText = parsed.text.slice(0, meta.openPos) + "{ " + kept.join(", ") + " }" + parsed.text.slice(meta.closePos + 1);
  } else if (kept.length) {
    nextText = parsed.text.slice(0, meta.openPos) + "{ " + kept.join(", ") + " }" + parsed.text.slice(meta.closePos + 1);
  } else {
    nextText = parsed.text.slice(0, start) + parsed.text.slice(end);
  }
} else {
  let spliced = parsed.text;
  for (const span of parsed.eduSpans.slice().sort((a, b) => b.start - a.start)) {
    spliced = spliced.slice(0, span.start) + spliced.slice(span.end);
  }
  if (savedEdu !== undefined) {
    const sep = spliced.length === 0 ? "" : spliced.endsWith("\n\n") ? "" : spliced.endsWith("\n") ? "\n" : "\n\n";
    nextText = spliced + sep + serializeSubtree(["mcp_servers", "edu"], savedEdu);
  } else {
    nextText = spliced;
  }
}

const reparsed = parseToml(nextText);
if (!isDeepStrictEqual(withoutEdu(reparsed.root), withoutEdu(parsed.root))) {
  throw new Error("Rollback verification failed: unrelated TOML keys changed");
}
const gotEdu = reparsed.root && isPlain(reparsed.root.mcp_servers) ? reparsed.root.mcp_servers.edu : undefined;
if (savedEdu !== undefined ? !isDeepStrictEqual(gotEdu, savedEdu) : gotEdu !== undefined) {
  throw new Error("Rollback verification failed: mcp_servers.edu mismatch");
}
fs.mkdirSync(path.dirname(cfg), { recursive: true, mode: 0o700 });
const tmp = cfg + "." + crypto.randomBytes(8).toString("hex") + ".tmp";
const fd = fs.openSync(tmp, "wx", 0o600);
try {
  fs.writeFileSync(fd, nextText, "utf8");
  fs.closeSync(fd);
  if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, cfg);
} catch (err) {
  try { fs.unlinkSync(tmp); } catch {}
  throw err;
}
'@ | node - $codexConfig $backup
if ($LASTEXITCODE -ne 0) { throw 'Codex TOML restoration failed; aborting downgrade' }

$prev = $env:EDU_HOME
try {
  $env:EDU_HOME = $eduHome
  edu update v7.1.0; if ($LASTEXITCODE -ne 0) { throw 'edu update v7.1.0 failed' }
  edu setup; if ($LASTEXITCODE -ne 0) { throw 'edu setup failed' }
  edu doctor; if ($LASTEXITCODE -ne 0) { throw 'edu doctor failed' }
} finally {
  if ($null -eq $prev) { Remove-Item Env:EDU_HOME -ErrorAction SilentlyContinue } else { $env:EDU_HOME = $prev }
}
```

Restart Codex and all running MCP hosts afterward so they reload the v7.1.0 binary and restored
`[mcp_servers.edu]` registration (if you also edited `EDU_HOME` or vault files, restore them from
`"$EDU_BACKUP/edu-home"` and `"$EDU_BACKUP/vault"`). Your notes in `EDU_HOME` and your vault remain
intact either way.
