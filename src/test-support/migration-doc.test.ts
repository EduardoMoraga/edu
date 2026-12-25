import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..');
const MIGRATION = join(ROOT, 'docs', 'MIGRATION-7-to-8.md');
const README = join(ROOT, 'README.md');
const README_ES = join(ROOT, 'docs', 'README.es.md');
const ARCHITECTURE = join(ROOT, 'docs', 'ARCHITECTURE.md');

const temps: string[] = [];
afterEach(async () => { await Promise.all(temps.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

function sectionBody(markdown: string, heading: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex(line => /^#{1,6}\s/.test(line) && line.includes(heading));
  if (start < 0) throw new Error(`Section not found: ${heading}`);
  const level = /^(#+)/.exec(lines[start]!)![1]!.length;
  const out: string[] = [];
  let inFence = false;
  for (let idx = start + 1; idx < lines.length; idx++) {
    const line = lines[idx]!;
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (!inFence) {
      const m = /^(#+)\s/.exec(line);
      if (m !== null && m[1]!.length <= level) break;
    }
    out.push(line);
  }
  return out.join('\n');
}

function fences(text: string, lang: 'bash' | 'powershell'): string[] {
  return [...text.matchAll(new RegExp(`^[ \\t]*\`\`\`${lang}\\n([\\s\\S]*?)^[ \\t]*\`\`\``, 'gm'))].map(match => {
    const body = match[1]!;
    const indent = /^[ \t]+/.exec(body)?.[0] ?? '';
    return indent ? body.split('\n').map(l => (l.startsWith(indent) ? l.slice(indent.length) : l)).join('\n') : body;
  });
}

/** Clean child env with Git repository overrides, CODEX_HOME, and EDU_HOME stripped before any git/bash/pwsh call. */
function sanitizedEnv(extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'CODEX_HOME', 'EDU_HOME', 'EDU_BACKUP']) {
    delete env[key];
  }
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function hasPwsh(): boolean {
  try { execFileSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { stdio: 'pipe' }); return true; }
  catch { return false; }
}

describe('v8 migration and security documentation', () => {
  it('documents realpathSync.native, strict TOML rollback, symlinked home alias, PowerShell parity, and private permissions', async () => {
    const [mig, readme, readmeEs, arch] = await Promise.all([
      readFile(MIGRATION, 'utf8'), readFile(README, 'utf8'), readFile(README_ES, 'utf8'), readFile(ARCHITECTURE, 'utf8'),
    ]);
    const psBlocks = fences(mig, 'powershell');
    expect(psBlocks.length).toBeGreaterThanOrEqual(5);
    // BLOCKER 1: PowerShell blocks never use Bash '\'' escapes or Resolve-Path
    for (const ps of psBlocks) {
      expect(ps).not.toContain("'\\''");
      expect(ps).not.toContain('Resolve-Path');
    }
    expect(psBlocks[0]).toContain('fs.realpathSync.native');
    // BLOCKER 2 & MEDIUM 7: full TOML parser + re-parse verification, NO global blank-line cleanup
    expect(mig).toContain('function parseToml');
    expect(mig).toContain('isDeepStrictEqual');
    expect(mig).not.toContain('\\n{3,}');
    // MEDIUM 4: Bash never masks home resolution with `export EDU_HOME="$(`
    expect(mig).not.toContain('export EDU_HOME="$(');
    // MEDIUM 5: PowerShell update, setup, and rollback use IsPathFullyQualified
    expect(psBlocks.filter(block => block.includes('IsPathFullyQualified')).length).toBeGreaterThanOrEqual(4);
    // MEDIUM 6: Antigravity `edu setup` guard and `agy plugin install` are in separate fences
    const agySection = sectionBody(mig, 'Optional: Antigravity');
    const agyBash = fences(agySection, 'bash');
    expect(agyBash).toHaveLength(2);
    expect(agyBash[0]).toContain('edu setup');
    expect(agyBash[0]).not.toContain('agy plugin install');
    expect(agyBash[1]).toContain('agy plugin install');
    // MEDIUM 8: 0700 backup dir and 0600 private files
    expect(mig).toContain('mkdir -p -m 700');
    expect(mig).toContain('0o600');
    // Join isolation, CORS Origin-only scope, and negative OAuth preconditions
    for (const doc of [readme, readmeEs, arch]) {
      expect(doc).toContain('EduardoMoraga/edu-vault.git');
      expect(doc).toContain('EduardoMCheil/cheil-vault.git');
      expect(doc).toContain('EDU_HOME=');
    }
    for (const doc of [readme, readmeEs, mig, arch]) expect(doc).toContain('--cors-origin');
    for (const doc of [mig, arch]) {
      expect(doc).toContain('--oauth-approval-secret');
      expect(doc).toContain('EDU_OAUTH_ISSUER');
    }
  });

  it.skipIf(!hasPwsh())('parses every PowerShell fence cleanly with pwsh and executes PowerShell backup & rollback end-to-end', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const psBlocks = fences(mig, 'powershell');
    // 1) Syntax-check EVERY PowerShell fence in MIGRATION-7-to-8.md using PowerShell's own Language.Parser
    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-pwsh-'));
    temps.push(tmp);
    const realTmp = await realpath(tmp);
    const cleanEnv = sanitizedEnv({ HOME: join(realTmp, 'user') });
    for (let idx = 0; idx < psBlocks.length; idx++) {
      const psFile = join(realTmp, `block-${idx}.ps1`);
      await writeFile(psFile, psBlocks[idx]!, 'utf8');
      const parseCmd = `$errors = $null; $tokens = $null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:PS_FILE, [ref]$tokens, [ref]$errors); if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
      execFileSync('pwsh', ['-NoProfile', '-Command', parseCmd], { env: { ...cleanEnv, PS_FILE: psFile }, stdio: 'pipe' });
    }

    // 2) Execute Step 1 PowerShell backup + Step 5 PowerShell rollback against a symlinked home & symlinked brain
    const bin = join(realTmp, 'bin');
    const userHome = join(realTmp, 'user');
    const realEduHome = join(realTmp, 'real-home');
    const linkEduHome = join(realTmp, 'link-home');
    const backupRoot = join(realTmp, 'ps-backups');
    const vault = join(realTmp, 'edu-vault');
    const codexDir = join(realTmp, 'codex');
    const codexConfig = join(codexDir, 'config.toml');
    const stubLog = join(realTmp, 'stub.log');
    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(userHome, { recursive: true }),
      mkdir(realEduHome, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(codexDir, { recursive: true }),
    ]);
    execFileSync('git', ['init', '-q'], { cwd: vault, env: cleanEnv });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });
    await symlink(realEduHome, linkEduHome);
    const physicalBrain = join(vault, '01-CONOCIMIENTO');
    await symlink(physicalBrain, join(realEduHome, 'brain'));
    // profile.json stores symlink alias for home (matching v7.1.0 exact check) and physical target for brain
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalBrain, remote: 'EduardoMoraga/edu-vault',
    }));
    await writeFile(codexConfig, [
      'developer_instructions = """',
      'keep',
      '',
      '',
      '',
      '[mcp_servers.edu]',
      '"""',
      '',
      'mcp_servers = { other = { command = "other" }, edu = { command = "edu", args = ["mcp"] } }',
      '',
    ].join('\n'));
    const stub = join(bin, 'edu');
    await writeFile(stub, [
      '#!/usr/bin/env node',
      'const fs = require("node:fs");',
      'const args = process.argv.slice(2);',
      'fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, eduHome: process.env.EDU_HOME }) + "\\n");',
      'if (args[0] === "sync" && args.includes("--status")) { console.log(JSON.stringify({ last: null, vault: process.env.STUB_SYNC_VAULT, remote: null })); }',
    ].join('\n'));
    await chmod(stub, 0o755);

    const psEnv = sanitizedEnv({
      HOME: userHome,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      CODEX_HOME: codexDir,
      TARGET_EDU_HOME: linkEduHome,
      BACKUP_ROOT: backupRoot,
      STUB_LOG: stubLog,
      STUB_SYNC_VAULT: vault,
    });
    const backupPs = join(realTmp, 'step1.ps1');
    await writeFile(backupPs, fences(sectionBody(mig, '1. Pin'), 'powershell')[0]!, 'utf8');
    const psOut = execFileSync('pwsh', ['-NoProfile', '-File', backupPs], { env: psEnv, encoding: 'utf8' });
    const backupDir = /Backup written to: (.+)/.exec(psOut)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    // Symlinked home alias is preserved in edu-home.txt and passed to edu sync!
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(linkEduHome);

    // Mutate inline mcp_servers.edu and roll back via Step 5 PowerShell fence
    await writeFile(codexConfig, [
      'developer_instructions = """',
      'keep',
      '',
      '',
      '',
      '[mcp_servers.edu]',
      '"""',
      '',
      'mcp_servers = { other = { command = "other" }, edu = { command = "edu", args = ["mcp", "--home", "/v8"] } }',
      '',
    ].join('\n'));
    const rollbackPs = join(realTmp, 'step5.ps1');
    await writeFile(rollbackPs, fences(sectionBody(mig, '5. Rollback'), 'powershell')[0]!, 'utf8');
    await writeFile(stubLog, '');
    execFileSync('pwsh', ['-NoProfile', '-File', rollbackPs], { env: { ...psEnv, EDU_BACKUP: backupDir! }, stdio: 'pipe' });
    const restored = await readFile(codexConfig, 'utf8');
    // Unrelated 4-newline multiline string stays byte-for-byte intact; inline other preserved; edu restored
    expect(restored).toContain('keep\n\n\n\n[mcp_servers.edu]\n"""');
    expect(restored).toContain('other = { command = "other" }');
    expect(restored).toContain('args = ["mcp"]');
    expect(restored).not.toContain('--home');
    const calls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(calls.map(c => c.args[0])).toEqual(['update', 'setup', 'doctor']);
    expect(calls.every(c => c.eduHome === linkEduHome)).toBe(true);
  });

  it.skipIf(process.platform === 'win32')('executes Bash backup, section-selected setup guards, and TOML-preserving rollback across all TOML forms and failure modes', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const backupSnippet = fences(sectionBody(mig, '1. Pin'), 'bash')[0]!;
    const agySetupSnippet = fences(sectionBody(mig, 'Optional: Antigravity'), 'bash')[0]!;
    const codexSetupSnippet = fences(sectionBody(mig, '3. Switch Codex'), 'bash')[0]!;
    const rollbackSnippet = fences(sectionBody(mig, '5. Rollback'), 'bash')[0]!;

    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-doc-'));
    temps.push(tmp);
    const realTmp = await realpath(tmp);
    const bin = join(realTmp, 'bin');
    const userHome = join(realTmp, 'user');
    const realEduHome = join(realTmp, 'real-profile-home');
    const linkEduHome = join(realTmp, 'link-profile-home');
    const backupRoot = join(realTmp, 'backups');
    const vault = join(realTmp, 'edu-vault');
    const oldVault = join(realTmp, 'old-edu-vault');
    const decoyVault = join(realTmp, 'decoy-vault');
    const codexDir = join(realTmp, 'codex-home');
    const codexConfig = join(codexDir, 'config.toml');
    const otherCwd = join(realTmp, 'other-cwd');

    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(userHome, { recursive: true }),
      mkdir(realEduHome, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(oldVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(decoyVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(codexDir, { recursive: true }),
      mkdir(otherCwd, { recursive: true }),
      // Local decoy brain/ in otherCwd to verify MEDIUM 4 (failed TARGET_EDU_HOME never falls back to empty EDU_HOME)
      mkdir(join(otherCwd, 'brain'), { recursive: true }),
    ]);

    const cleanEnv = sanitizedEnv({ HOME: userHome, PATH: `${bin}:${process.env.PATH ?? ''}` });
    const gitInit = (cwd: string, remote: string) => {
      execFileSync('git', ['init', '-q'], { cwd, env: cleanEnv });
      execFileSync('git', ['remote', 'add', 'origin', remote], { cwd, env: cleanEnv });
    };
    gitInit(vault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(oldVault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(decoyVault, 'https://github.com/EduardoMoraga/edu-vault.git');

    const stubLog = join(realTmp, 'stub.log');
    const stub = join(bin, 'edu');
    await writeFile(stub, [
      '#!/usr/bin/env node',
      'const fs = require("node:fs");',
      'const args = process.argv.slice(2);',
      'fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, eduHome: process.env.EDU_HOME, gitDir: process.env.GIT_DIR ?? null }) + "\\n");',
      'if (args[0] === "sync" && args.includes("--status")) {',
      '  if (process.env.STUB_SYNC_FAIL === "1") process.exit(1);',
      '  if (process.env.STUB_SYNC_RAW !== undefined) { process.stdout.write(process.env.STUB_SYNC_RAW); process.exit(0); }',
      '  console.log(JSON.stringify({ last: null, vault: process.env.STUB_SYNC_VAULT || null, remote: null }));',
      '  process.exit(0);',
      '}',
      'process.exit(0);',
    ].join('\n'));
    await chmod(stub, 0o755);

    // Symlinked EDU_HOME + symlinked brain (profile.json keeps home alias and physical brain target)
    await symlink(realEduHome, linkEduHome);
    const physicalTarget = join(vault, '01-CONOCIMIENTO');
    await symlink(physicalTarget, join(realEduHome, 'brain'));
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));

    const runEnv = (extra: Record<string, string | undefined> = {}) => sanitizedEnv({
      HOME: userHome,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      CODEX_HOME: codexDir,
      EDU_HOME: '/inherited/wrong-home',
      TARGET_EDU_HOME: linkEduHome,
      BACKUP_ROOT: backupRoot,
      STUB_LOG: stubLog,
      STUB_SYNC_VAULT: vault,
      ...extra,
    });

    // 1) MEDIUM 4: Missing TARGET_EDU_HOME aborts BEFORE exporting EDU_HOME or invoking edu sync (even with local ./brain/)
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', backupSnippet], { cwd: otherCwd, env: runEnv({ TARGET_EDU_HOME: join(realTmp, 'does-not-exist') }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 2) Happy path under umask 022: symlinked relative home, polluted GIT_*, multiline developer_instructions with 4 blank lines, root dotted edu + [features]
    await writeFile(codexConfig, [
      'developer_instructions = """',
      'line 1',
      '',
      '',
      '',
      '[mcp_servers.edu]',
      '"""',
      '',
      'mcp_servers.edu.command = "edu"',
      'mcp_servers.edu.args = ["mcp"]',
      '',
      '[features]',
      'keep = true',
      '',
    ].join('\n'), { mode: 0o600 });
    await chmod(codexConfig, 0o600);

    const out = execFileSync('bash', ['-c', `umask 022\n${backupSnippet}\necho "PINNED=$EDU_HOME"`], {
      cwd: realTmp,
      env: runEnv({
        GIT_DIR: join(decoyVault, '.git'),
        GIT_WORK_TREE: decoyVault,
        GIT_INDEX_FILE: join(decoyVault, '.git', 'index'),
        GIT_COMMON_DIR: join(decoyVault, '.git'),
        TARGET_EDU_HOME: './link-profile-home',
      }),
      encoding: 'utf8',
    });
    // MEDIUM 3: symlink alias preserved (not dereferenced to realEduHome)
    expect(out).toContain(`PINNED=${linkEduHome}`);
    const backupDir = /Backup written to: (.+)/.exec(out)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(linkEduHome);
    // MEDIUM 8: backup dir is 0700 and snapshot files are 0600 even under umask 022
    expect((await stat(backupDir!)).mode & 0o777).toBe(0o700);
    expect((await stat(join(backupDir!, 'codex-edu-stanza.toml'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(backupDir!, 'edu-home.txt'))).mode & 0o777).toBe(0o600);

    // 3) Rollback from root dotted key + [features]: restores explicit [mcp_servers.edu] (NOT under [features]), preserves 4 blank lines verbatim, mode 0600
    await writeFile(codexConfig, [
      'developer_instructions = """',
      'line 1',
      '',
      '',
      '',
      '[mcp_servers.edu]',
      '"""',
      '',
      'mcp_servers.edu.command = "edu"',
      'mcp_servers.edu.args = ["mcp", "--home", "/v8"]',
      '',
      '[features]',
      'keep = true',
      '',
    ].join('\n'));
    await writeFile(stubLog, '');
    execFileSync('bash', ['-c', `umask 022\n${rollbackSnippet}`], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    const restored1 = await readFile(codexConfig, 'utf8');
    expect(restored1).toContain('line 1\n\n\n\n[mcp_servers.edu]\n"""');
    expect(restored1).toContain('[features]\nkeep = true');
    expect(restored1).toContain('[mcp_servers.edu]\ncommand = "edu"\nargs = ["mcp"]');
    expect(restored1).not.toContain('--home');
    expect((await stat(codexConfig)).mode & 0o777).toBe(0o600);
    const rbCalls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(rbCalls.every(c => c.eduHome === linkEduHome)).toBe(true);

    // 4) [mcp_servers] + dotted edu.command: does NOT duplicate [mcp_servers] on rollback!
    await writeFile(codexConfig, [
      '[mcp_servers]',
      'other = { command = "other" }',
      'edu.command = "edu"',
      'edu.args = ["mcp", "--home", "/v8"]',
      '',
    ].join('\n'));
    execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    const restored2 = await readFile(codexConfig, 'utf8');
    expect(restored2.match(/^\[mcp_servers\]$/gm)?.length).toBe(1);
    expect(restored2).toContain('other = { command = "other" }');
    expect(restored2).toContain('[mcp_servers.edu]\ncommand = "edu"\nargs = ["mcp"]');
    expect(restored2).not.toContain('--home');

    // 5) Inline `mcp_servers = { other = ..., edu = ... }`: strips/restores ONLY edu inside inline table without TOML error
    await writeFile(codexConfig, 'mcp_servers = { other = { command = "other" }, edu = { command = "edu", args = ["mcp", "--home", "/v8"] } }\n');
    execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    const restored3 = await readFile(codexConfig, 'utf8');
    expect(restored3).toContain('other = { command = "other" }');
    expect(restored3).toContain('edu = { command = "edu", args = ["mcp"] }');
    expect(restored3).not.toContain('--home');

    // 6) Invalid TOML aborts rollback BEFORE touching config.toml or running edu update
    for (const invalidToml of ['bad = [1, 2\n', 'a = 1\na = 2\n', 'unclosed = """\n[mcp_servers.edu]\n']) {
      await writeFile(codexConfig, invalidToml);
      await writeFile(stubLog, '');
      expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' }), invalidToml).toThrow();
      expect(await readFile(codexConfig, 'utf8')).toBe(invalidToml);
      expect(await readFile(stubLog, 'utf8')).toBe('');
    }

    // 7) MEDIUM 6: Both Antigravity AND Codex section-selected setup fences abort on missing/empty/relative edu-home.txt
    const missingBackup = join(realTmp, 'backup-missing-home');
    await mkdir(missingBackup, { recursive: true });
    for (const snippet of [agySetupSnippet, codexSetupSnippet]) {
      await writeFile(stubLog, '');
      expect(() => execFileSync('bash', ['-c', snippet], { env: runEnv({ EDU_BACKUP: missingBackup }), stdio: 'pipe' })).toThrow();
      await writeFile(join(missingBackup, 'edu-home.txt'), 'relative/path\n');
      expect(() => execFileSync('bash', ['-c', snippet], { env: runEnv({ EDU_BACKUP: missingBackup }), stdio: 'pipe' })).toThrow();
      expect(await readFile(stubLog, 'utf8')).toBe('');
      await unlink(join(missingBackup, 'edu-home.txt'));
    }

    // 8) Stale profile.json.brain, bad sync --status JSON, and ?token= secret redaction all abort safely
    await writeFile(codexConfig, 'model = "gpt-5.4"\n');
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: join(oldVault, '01-CONOCIMIENTO'), remote: 'EduardoMoraga/edu-vault',
    }));
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ STUB_SYNC_VAULT: oldVault }), stdio: 'pipe' })).toThrow();
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));
    for (const bad of ['{}', '{"vault":false}', '{"vault":null}', '{"vault":""}', JSON.stringify([{ vault }])]) {
      expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ STUB_SYNC_RAW: bad }), stdio: 'pipe' }), bad).toThrow();
    }
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMCheil/cheil-vault?token=querysecret123'], { cwd: vault, env: cleanEnv });
    let stderr = '';
    try { execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), stdio: 'pipe' }); }
    catch (error) { stderr = String((error as { stderr?: Buffer }).stderr ?? ''); }
    expect(stderr).toContain('Live vault origin mismatch:');
    expect(stderr).not.toContain('querysecret123');
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });

    // 9) Implicit personal (no profile.json) + absent Codex stanza writes codex-edu-stanza.absent
    await unlink(join(realEduHome, 'profile.json'));
    const outImplicit = execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), encoding: 'utf8' });
    const backupImplicit = /Backup written to: (.+)/.exec(outImplicit)?.[1]?.trim();
    expect(await readFile(join(backupImplicit!, 'codex-edu-stanza.absent'), 'utf8')).toBe('');
  });
});
