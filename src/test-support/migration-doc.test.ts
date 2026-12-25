import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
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

/** Cross-platform directory link: NTFS junction on Windows, directory symlink on POSIX. */
async function linkDir(target: string, path: string): Promise<void> {
  await symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');
}

/** Cross-platform stub `edu` binary (`edu.cmd` on Windows, executable `edu` on POSIX). */
async function writeEduStub(binDir: string): Promise<string> {
  const script = join(binDir, 'edu-stub.cjs');
  await writeFile(script, [
    'const fs = require("node:fs");',
    'const args = process.argv.slice(2);',
    'if (process.env.STUB_LOG) fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ args, eduHome: process.env.EDU_HOME, gitDir: process.env.GIT_DIR ?? null }) + "\\n");',
    'if (args[0] === "sync" && args.includes("--status")) {',
    '  if (process.env.STUB_SYNC_FAIL === "1") process.exit(1);',
    '  if (process.env.STUB_SYNC_RAW !== undefined) { process.stdout.write(process.env.STUB_SYNC_RAW); process.exit(0); }',
    '  console.log(JSON.stringify({ last: null, vault: process.env.STUB_SYNC_VAULT || null, remote: null }));',
    '  process.exit(0);',
    '}',
    'process.exit(0);',
  ].join('\n'));
  if (process.platform === 'win32') {
    const cmd = join(binDir, 'edu.cmd');
    await writeFile(cmd, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    return cmd;
  }
  const bin = join(binDir, 'edu');
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  await chmod(bin, 0o755);
  return bin;
}

describe('v8 migration and security documentation', () => {
  it('stays concise without embedded TOML parsers and documents verbatim Codex backups, LiteralPath copies, and strict guards', async () => {
    const [mig, readme, readmeEs, arch] = await Promise.all([
      readFile(MIGRATION, 'utf8'), readFile(README, 'utf8'), readFile(README_ES, 'utf8'), readFile(ARCHITECTURE, 'utf8'),
    ]);
    // Concise doc: no hand-rolled TOML parser embedded in Markdown
    expect(mig).not.toContain('function parseToml');
    expect(mig.split('\n').length).toBeLessThanOrEqual(580);
    const psBlocks = fences(mig, 'powershell');
    expect(psBlocks.length).toBeGreaterThanOrEqual(6);
    for (const ps of psBlocks) {
      expect(ps).not.toContain("'\\''");
      expect(ps).not.toContain('Resolve-Path');
    }
    // Round 7-9 PowerShell & Bash requirements
    expect(psBlocks[0]).toContain('GetUnresolvedProviderPathFromPSPath');
    expect(psBlocks[0]).toContain('Copy-Item -LiteralPath');
    expect(psBlocks[0]).toContain('$env:EDU_STATUS_JSON');
    expect(psBlocks[0]).toContain('icacls failed');
    expect(psBlocks[0]).toContain("[Guid]::NewGuid().ToString('N')");
    expect(psBlocks[0]).not.toContain('node -e');
    expect(mig).toContain('codex-config.toml.bak');
    expect(mig).toContain('codex-config.absent');
    expect(mig).toContain('diff -u');
    expect(mig).toContain('git --no-pager -c core.autocrlf=false diff --no-index --');
    expect(mig).not.toContain('Compare-Object');
    expect(mig).toContain('had no `mcp_servers.edu` entry');
    expect(mig).toContain('dotted-key, or inline forms');
    expect(mig).not.toContain('export EDU_HOME="$(');
    // Antigravity `edu setup` guard and `agy plugin install` are separate fences
    const agyBash = fences(sectionBody(mig, 'Optional: Antigravity'), 'bash');
    expect(agyBash).toHaveLength(2);
    expect(agyBash[0]).toContain('edu setup');
    expect(agyBash[0]).not.toContain('agy plugin install');
    expect(agyBash[1]).toContain('agy plugin install');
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

  it.skipIf(!hasPwsh())('parses every PowerShell fence cleanly and runs PowerShell backup/rollback with [dev]/[test] paths, Set-Location, and Windows-compatible fixtures', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const psBlocks = fences(mig, 'powershell');
    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-pwsh-'));
    temps.push(tmp);
    const realTmp = await realpath(tmp);
    const cleanEnv = sanitizedEnv({ HOME: join(realTmp, 'user') });

    // 1) Syntax-check EVERY PowerShell fence in MIGRATION-7-to-8.md in a single pwsh process
    const fenceDir = join(realTmp, 'ps-fences');
    await mkdir(fenceDir, { recursive: true });
    await Promise.all(psBlocks.map((block, idx) => writeFile(join(fenceDir, `block-${idx}.ps1`), block, 'utf8')));
    const parseAllCmd = [
      'foreach ($f in Get-ChildItem -LiteralPath $env:PS_FENCE_DIR -Filter *.ps1) {',
      '  $errors = $null; $tokens = $null',
      '  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$errors)',
      '  if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Error "$($f.Name): $($_.Message)" }; exit 1 }',
      '}',
    ].join('\n');
    execFileSync('pwsh', ['-NoProfile', '-Command', parseAllCmd], { env: { ...cleanEnv, PS_FENCE_DIR: fenceDir }, stdio: 'pipe' });

    // 2) Create Windows-compatible fixtures with literal [dev] and [test] bracket characters in physical paths!
    const bin = join(realTmp, 'bin');
    const userHome = join(realTmp, 'user');
    const dirA = join(realTmp, 'dir-a');
    const dirB = join(realTmp, 'dir-b');
    const realEduHome = join(realTmp, 'home-[dev]');
    const decoyHome = join(dirA, 'rel-home');
    const linkEduHome = join(dirB, 'rel-home');
    const backupRoot = join(realTmp, 'ps-backups');
    const vault = join(realTmp, 'vault-[test]');
    const codexDir = join(realTmp, 'codex');
    const codexConfig = join(codexDir, 'config.toml');
    const stubLog = join(realTmp, 'stub.log');

    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(userHome, { recursive: true }),
      mkdir(dirA, { recursive: true }),
      mkdir(dirB, { recursive: true }),
      mkdir(realEduHome, { recursive: true }),
      mkdir(decoyHome, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(codexDir, { recursive: true }),
    ]);

    const eduBin = await writeEduStub(bin);
    execFileSync('git', ['init', '-q'], { cwd: vault, env: cleanEnv });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });
    await linkDir(realEduHome, linkEduHome);
    const physicalBrain = join(vault, '01-CONOCIMIENTO');
    await linkDir(physicalBrain, join(realEduHome, 'brain'));
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalBrain, remote: 'EduardoMoraga/edu-vault',
    }));
    const rawCodex = '# keep comment\r\ndeveloper_instructions = """\r\n\r\n\r\n[mcp_servers.edu]\r\n"""\r\n[mcp_servers.edu]\r\ncommand = "edu"\r\nargs = ["mcp"]\r\n';
    await writeFile(codexConfig, rawCodex, 'utf8');

    const psEnv = sanitizedEnv({
      HOME: userHome,
      USERPROFILE: userHome,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      CODEX_HOME: codexDir,
      TARGET_EDU_HOME: './rel-home',
      BACKUP_ROOT: backupRoot,
      STUB_LOG: stubLog,
      STUB_SYNC_VAULT: vault,
    });

    // Verify Get-Command edu resolves to our fixture before running any PowerShell script
    const resolvedEdu = execFileSync('pwsh', ['-NoProfile', '-Command', '(Get-Command edu).Source'], { env: psEnv, encoding: 'utf8' }).trim();
    expect(await realpath(resolvedEdu)).toBe(await realpath(eduBin));

    // Run Step 1 PowerShell backup AFTER Set-Location from dirA to dirB (also works in Legacy argument mode!)
    const backupBody = fences(sectionBody(mig, '1. Pin'), 'powershell')[0]!;
    const backupPs = join(realTmp, 'step1.ps1');
    await writeFile(backupPs, `$PSNativeCommandArgumentPassing = 'Legacy'\nSet-Location -LiteralPath $env:PS_DIR_B\n${backupBody}\n`, 'utf8');
    const psOut = execFileSync('pwsh', ['-NoProfile', '-File', backupPs], { cwd: dirA, env: { ...psEnv, PS_DIR_B: dirB }, encoding: 'utf8' });
    const backupDir = /Backup written to: (.+)/.exec(psOut)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    // Selected dirB/rel-home (not dirA/rel-home), preserved alias, copied both [dev] and [test] dirs, verbatim 0600 Codex backup
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(linkEduHome);
    expect((await readFile(join(backupDir!, 'codex-config.toml.bak'), 'utf8'))).toBe(rawCodex);
    expect((await stat(join(backupDir!, 'edu-home'))).isDirectory()).toBe(true);
    expect((await stat(join(backupDir!, 'vault'))).isDirectory()).toBe(true);
    if (process.platform !== 'win32') {
      expect((await stat(backupDir!)).mode & 0o777).toBe(0o700);
      expect((await stat(join(backupDir!, 'codex-config.toml.bak'))).mode & 0o777).toBe(0o600);
    }

    // Run Step 5 PowerShell rollback: pins linkEduHome, runs update/setup/doctor, leaves config.toml untouched byte-for-byte
    const rollbackPsBlocks = fences(sectionBody(mig, '5. Rollback'), 'powershell');
    const rollbackPs = join(realTmp, 'step5.ps1');
    const diffPs = join(realTmp, 'step5-diff.ps1');
    await writeFile(rollbackPs, rollbackPsBlocks[0]!, 'utf8');
    await writeFile(diffPs, rollbackPsBlocks[1]!, 'utf8');

    // Same-second retry creates a distinct backup directory and never collides with the first backup
    const psOut2 = execFileSync('pwsh', ['-NoProfile', '-File', backupPs], { cwd: dirA, env: { ...psEnv, PS_DIR_B: dirB }, encoding: 'utf8' });
    const backupDir2 = /Backup written to: (.+)/.exec(psOut2)?.[1]?.trim();
    expect(backupDir2).toBeTruthy();
    expect(backupDir2).not.toBe(backupDir);

    // Order-sensitive git diff detects swapped lines even with $PSNativeCommandUseErrorActionPreference = $true and core.autocrlf = true
    const gitConfigAutoCrlf = join(realTmp, 'autocrlf.gitconfig');
    await writeFile(gitConfigAutoCrlf, '[core]\n\tautocrlf = true\n', 'utf8');
    const autoCrlfEnv = { ...psEnv, EDU_BACKUP: backupDir!, GIT_CONFIG_GLOBAL: gitConfigAutoCrlf, GIT_CONFIG_NOSYSTEM: '1' };
    const strictDiffPs = join(realTmp, 'step5-diff-strict.ps1');
    await writeFile(strictDiffPs, `$PSNativeCommandUseErrorActionPreference = $true\n${rollbackPsBlocks[1]!}\n`, 'utf8');
    const baseSwap = '[mcp_servers.edu]\nargs = ["mcp"]\n[mcp_servers.other]\nargs = ["other"]\n';
    const swapped = '[mcp_servers.edu]\nargs = ["other"]\n[mcp_servers.other]\nargs = ["mcp"]\n';
    await writeFile(join(backupDir!, 'codex-config.toml.bak'), baseSwap, 'utf8');
    await writeFile(codexConfig, swapped, 'utf8');
    const diffOut = execFileSync('pwsh', ['-NoProfile', '-File', strictDiffPs], { cwd: dirA, env: autoCrlfEnv, encoding: 'utf8' });
    expect(diffOut).toContain('-args = ["mcp"]');
    expect(diffOut).toContain('+[mcp_servers.other]');
    expect(diffOut).toContain('+args = ["mcp"]');

    // Identical LF-only files also exit 0 with empty diff even under core.autocrlf = true
    await writeFile(codexConfig, baseSwap, 'utf8');
    const sameOut = execFileSync('pwsh', ['-NoProfile', '-File', strictDiffPs], { cwd: dirA, env: autoCrlfEnv, encoding: 'utf8' });
    expect(sameOut.trim()).toBe('');

    // Missing live config.toml must abort PowerShell diff (not be misclassified as an ordinary exit-1 diff)
    await unlink(codexConfig);
    expect(() => execFileSync('pwsh', ['-NoProfile', '-File', diffPs], { env: { ...psEnv, EDU_BACKUP: backupDir! }, stdio: 'pipe' })).toThrow();
    await writeFile(codexConfig, baseSwap, 'utf8');

    // Nested dangling symlink ancestor (<temp>/broken/private) aborts PowerShell Step 1 without writing codex-config.absent
    if (process.platform !== 'win32') {
      const brokenRoot = join(realTmp, 'ps-broken-backups');
      const brokenLink = join(realTmp, 'ps-broken-link');
      await symlink(join(realTmp, 'does-not-exist'), brokenLink);
      expect(() => execFileSync('pwsh', ['-NoProfile', '-File', backupPs], {
        cwd: dirA,
        env: { ...psEnv, PS_DIR_B: dirB, CODEX_HOME: join(brokenLink, 'private'), BACKUP_ROOT: brokenRoot },
        stdio: 'pipe',
      })).toThrow();
      for (const d of await readdir(brokenRoot)) {
        const entries = await readdir(join(brokenRoot, d));
        expect(entries).not.toContain('codex-config.absent');
        expect(entries).not.toContain('edu-home.txt');
      }
    }

    // Unreadable .bak aborts PowerShell rollback BEFORE any CLI call and aborts the PowerShell diff block
    if (process.platform !== 'win32') {
      const bakFile = join(backupDir!, 'codex-config.toml.bak');
      await chmod(bakFile, 0o000);
      try {
        await writeFile(stubLog, '');
        expect(() => execFileSync('pwsh', ['-NoProfile', '-File', rollbackPs], { env: { ...psEnv, EDU_BACKUP: backupDir! }, stdio: 'pipe' })).toThrow();
        expect(await readFile(stubLog, 'utf8')).toBe('');
        expect(() => execFileSync('pwsh', ['-NoProfile', '-File', diffPs], { env: { ...psEnv, EDU_BACKUP: backupDir! }, stdio: 'pipe' })).toThrow();
      } finally {
        await chmod(bakFile, 0o600);
      }

      // Inaccessible CODEX_HOME aborts PowerShell Step 1 without writing codex-config.absent
      const inaccessibleRoot = join(realTmp, 'ps-inaccessible-backups');
      await chmod(codexDir, 0o000);
      try {
        expect(() => execFileSync('pwsh', ['-NoProfile', '-File', backupPs], { cwd: dirA, env: { ...psEnv, PS_DIR_B: dirB, BACKUP_ROOT: inaccessibleRoot }, stdio: 'pipe' })).toThrow();
      } finally {
        await chmod(codexDir, 0o700);
      }
      const createdDirs = await readdir(inaccessibleRoot);
      for (const d of createdDirs) {
        const entries = await readdir(join(inaccessibleRoot, d));
        expect(entries).not.toContain('codex-config.absent');
        expect(entries).not.toContain('edu-home.txt');
      }
    }

    const mutatedCodex = rawCodex + '\n# added after upgrade\n';
    await writeFile(join(backupDir!, 'codex-config.toml.bak'), rawCodex, 'utf8');
    await writeFile(codexConfig, mutatedCodex, 'utf8');
    await writeFile(stubLog, '');
    execFileSync('pwsh', ['-NoProfile', '-File', rollbackPs], { env: { ...psEnv, EDU_BACKUP: backupDir! }, stdio: 'pipe' });
    expect(await readFile(codexConfig, 'utf8')).toBe(mutatedCodex);
    const calls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(calls.map(c => c.args[0])).toEqual(['update', 'setup', 'doctor']);
    expect(calls.every(c => c.eduHome === linkEduHome)).toBe(true);
  }, 45_000);

  it.skipIf(process.platform === 'win32')('executes Bash backup, section-selected setup guards (including zero-byte marker), and rollback safely', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const backupSnippet = fences(sectionBody(mig, '1. Pin'), 'bash')[0]!;
    const agySetupSnippet = fences(sectionBody(mig, 'Optional: Antigravity'), 'bash')[0]!;
    const codexSetupSnippet = fences(sectionBody(mig, '3. Switch Codex'), 'bash')[0]!;
    const rollbackFences = fences(sectionBody(mig, '5. Rollback'), 'bash');
    const rollbackSnippet = rollbackFences[0]!;
    const rollbackDiffSnippet = rollbackFences[1]!;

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
      mkdir(join(otherCwd, 'brain'), { recursive: true }),
    ]);

    const cleanEnv = sanitizedEnv({ HOME: userHome, PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` });
    const gitInit = (cwd: string, remote: string) => {
      execFileSync('git', ['init', '-q'], { cwd, env: cleanEnv });
      execFileSync('git', ['remote', 'add', 'origin', remote], { cwd, env: cleanEnv });
    };
    gitInit(vault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(oldVault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(decoyVault, 'https://github.com/EduardoMoraga/edu-vault.git');

    const stubLog = join(realTmp, 'stub.log');
    await writeEduStub(bin);

    await linkDir(realEduHome, linkEduHome);
    const physicalTarget = join(vault, '01-CONOCIMIENTO');
    await linkDir(physicalTarget, join(realEduHome, 'brain'));
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));

    const runEnv = (extra: Record<string, string | undefined> = {}) => sanitizedEnv({
      HOME: userHome,
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      CODEX_HOME: codexDir,
      EDU_HOME: '/inherited/wrong-home',
      TARGET_EDU_HOME: linkEduHome,
      BACKUP_ROOT: backupRoot,
      STUB_LOG: stubLog,
      STUB_SYNC_VAULT: vault,
      ...extra,
    });

    // 1) Missing TARGET_EDU_HOME aborts BEFORE exporting EDU_HOME or invoking edu sync
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', backupSnippet], { cwd: otherCwd, env: runEnv({ TARGET_EDU_HOME: join(realTmp, 'missing') }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 2) Happy path under umask 022: preserves symlink alias, 0700 backup dir, 0600 verbatim Codex backup, edu-home.txt published last
    const rawCodex = '# user comment\n[mcp_servers.edu]\ncommand = "edu"\nargs = ["mcp"]\n';
    await writeFile(codexConfig, rawCodex, { mode: 0o600 });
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
    expect(out).toContain(`PINNED=${linkEduHome}`);
    const backupDir = /Backup written to: (.+)/.exec(out)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(linkEduHome);
    expect(await readFile(join(backupDir!, 'codex-config.toml.bak'), 'utf8')).toBe(rawCodex);
    expect((await stat(backupDir!)).mode & 0o777).toBe(0o700);
    expect((await stat(join(backupDir!, 'codex-config.toml.bak'))).mode & 0o777).toBe(0o600);
    expect((await stat(join(backupDir!, 'edu-home.txt'))).mode & 0o777).toBe(0o600);

    // 3) Step 5 rollback pins linkEduHome, runs update/setup/doctor, preserves config.toml untouched, and aborts on missing/ambiguous/unreadable markers
    const editedCodex = rawCodex + '\n[features]\nnew_setting = true\n';
    await writeFile(codexConfig, editedCodex, 'utf8');
    await writeFile(stubLog, '');
    execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    expect(await readFile(codexConfig, 'utf8')).toBe(editedCodex);
    const rbCalls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(rbCalls.map(c => c.args[0])).toEqual(['update', 'setup', 'doctor']);
    expect(rbCalls.every(c => c.eduHome === linkEduHome)).toBe(true);

    // Bash diff allows exit 0 (identical) and exit 1 (diff) while propagating exit >= 2 (unreadable .bak)
    const diffWithChange = execFileSync('bash', ['-c', rollbackDiffSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), encoding: 'utf8' });
    expect(diffWithChange).toContain('+[features]');
    await writeFile(codexConfig, rawCodex, 'utf8');
    const diffIdentical = execFileSync('bash', ['-c', rollbackDiffSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), encoding: 'utf8' });
    expect(diffIdentical).toBe('');
    await writeFile(codexConfig, editedCodex, 'utf8');

    const bakPath = join(backupDir!, 'codex-config.toml.bak');
    await chmod(bakPath, 0o000);
    try {
      await writeFile(stubLog, '');
      expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' })).toThrow();
      expect(await readFile(stubLog, 'utf8')).toBe('');
      expect(() => execFileSync('bash', ['-c', rollbackDiffSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' })).toThrow();
    } finally {
      await chmod(bakPath, 0o600);
    }

    // Missing marker aborts before any CLI call
    const brokenBackup = join(realTmp, 'backup-no-marker');
    await mkdir(brokenBackup, { recursive: true });
    await writeFile(join(brokenBackup, 'edu-home.txt'), `${linkEduHome}\n`);
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: brokenBackup }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // Ambiguous markers (BOTH .bak and .absent present) abort before any CLI call
    const ambiguousBackup = join(realTmp, 'backup-both-markers');
    await mkdir(ambiguousBackup, { recursive: true });
    await writeFile(join(ambiguousBackup, 'edu-home.txt'), `${linkEduHome}\n`);
    await writeFile(join(ambiguousBackup, 'codex-config.toml.bak'), rawCodex);
    await writeFile(join(ambiguousBackup, 'codex-config.absent'), '');
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: ambiguousBackup }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 3b) First-copy failure aborts Step 1 without publishing edu-home.txt or EDU_BACKUP
    const failCpBin = join(realTmp, 'fail-cp-bin');
    const failCpRoot = join(realTmp, 'fail-cp-backups');
    await mkdir(failCpBin, { recursive: true });
    await writeFile(join(failCpBin, 'cp'), '#!/bin/sh\nexit 1\n');
    await chmod(join(failCpBin, 'cp'), 0o755);
    let failCpOut = '';
    let failCpThrew = false;
    try {
      failCpOut = execFileSync('bash', ['-c', backupSnippet], {
        cwd: realTmp,
        env: runEnv({ PATH: `${failCpBin}${delimiter}${bin}${delimiter}${process.env.PATH ?? ''}`, BACKUP_ROOT: failCpRoot }),
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch { failCpThrew = true; }
    expect(failCpThrew).toBe(true);
    expect(failCpOut).not.toContain('Backup written to:');
    for (const d of await readdir(failCpRoot)) {
      const entries = await readdir(join(failCpRoot, d));
      expect(entries).not.toContain('edu-home.txt');
      expect(entries).not.toContain('codex-config.toml.bak');
    }

    // 3c) Inaccessible CODEX_HOME and symlinked config.toml abort Step 1 without writing codex-config.absent
    const accessFailRoot = join(realTmp, 'access-fail-backups');
    await chmod(codexDir, 0o000);
    try {
      expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: accessFailRoot }), stdio: 'pipe' })).toThrow();
    } finally {
      await chmod(codexDir, 0o700);
    }
    for (const d of await readdir(accessFailRoot)) {
      const entries = await readdir(join(accessFailRoot, d));
      expect(entries).not.toContain('codex-config.absent');
      expect(entries).not.toContain('edu-home.txt');
    }
    const symCodexDir = join(realTmp, 'sym-codex');
    await mkdir(symCodexDir, { recursive: true });
    await symlink(codexConfig, join(symCodexDir, 'config.toml'));
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ CODEX_HOME: symCodexDir, BACKUP_ROOT: accessFailRoot }), stdio: 'pipe' })).toThrow();

    // Nested dangling symlink ancestor (<temp>/broken/private) aborts Bash Step 1 without writing codex-config.absent
    const nestedBrokenRoot = join(realTmp, 'nested-broken-backups');
    const nestedBrokenLink = join(realTmp, 'bash-broken-link');
    await symlink(join(realTmp, 'missing-target'), nestedBrokenLink);
    expect(() => execFileSync('bash', ['-c', backupSnippet], {
      env: runEnv({ CODEX_HOME: join(nestedBrokenLink, 'private'), BACKUP_ROOT: nestedBrokenRoot }),
      stdio: 'pipe',
    })).toThrow();
    for (const d of await readdir(nestedBrokenRoot)) {
      const entries = await readdir(join(nestedBrokenRoot, d));
      expect(entries).not.toContain('codex-config.absent');
      expect(entries).not.toContain('edu-home.txt');
    }

    // 3d) Same-second retry after removing config.toml produces a distinct directory and never leaves both markers
    const retryRoot = join(realTmp, 'retry-backups');
    const retryOut1 = execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: retryRoot }), encoding: 'utf8' });
    const retryDir1 = /Backup written to: (.+)/.exec(retryOut1)?.[1]?.trim();
    await unlink(codexConfig);
    const retryOut2 = execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: retryRoot }), encoding: 'utf8' });
    const retryDir2 = /Backup written to: (.+)/.exec(retryOut2)?.[1]?.trim();
    expect(retryDir1).toBeTruthy();
    expect(retryDir2).toBeTruthy();
    expect(retryDir2).not.toBe(retryDir1);
    expect(await readdir(retryDir1!)).not.toContain('codex-config.absent');
    expect(await readdir(retryDir2!)).not.toContain('codex-config.toml.bak');
    await writeFile(codexConfig, rawCodex, { mode: 0o600 });

    // 4) Both Antigravity AND Codex setup fences abort with ZERO CLI calls on missing, zero-byte, and relative edu-home.txt
    const guardBackup = join(realTmp, 'backup-guard-cases');
    await mkdir(guardBackup, { recursive: true });
    for (const snippet of [agySetupSnippet, codexSetupSnippet]) {
      await writeFile(stubLog, '');
      // missing
      expect(() => execFileSync('bash', ['-c', snippet], { env: runEnv({ EDU_BACKUP: guardBackup }), stdio: 'pipe' })).toThrow();
      // zero-byte
      await writeFile(join(guardBackup, 'edu-home.txt'), '');
      expect(() => execFileSync('bash', ['-c', snippet], { env: runEnv({ EDU_BACKUP: guardBackup }), stdio: 'pipe' })).toThrow();
      // relative
      await writeFile(join(guardBackup, 'edu-home.txt'), 'relative/path\n');
      expect(() => execFileSync('bash', ['-c', snippet], { env: runEnv({ EDU_BACKUP: guardBackup }), stdio: 'pipe' })).toThrow();
      expect(await readFile(stubLog, 'utf8')).toBe('');
      await unlink(join(guardBackup, 'edu-home.txt'));
    }

    // 5) Failed sync/origin/brain checks abort without creating edu-home.txt or leaking ?token= secrets
    const failRoot = join(realTmp, 'fail-backups');
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: join(oldVault, '01-CONOCIMIENTO'), remote: 'EduardoMoraga/edu-vault',
    }));
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: failRoot, STUB_SYNC_VAULT: oldVault }), stdio: 'pipe' })).toThrow();
    await writeFile(join(realEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: linkEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));
    for (const bad of ['{}', '{"vault":false}', '{"vault":null}', '{"vault":""}', JSON.stringify([{ vault }])]) {
      expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: failRoot, STUB_SYNC_RAW: bad }), stdio: 'pipe' }), bad).toThrow();
    }
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMCheil/cheil-vault?token=querysecret123'], { cwd: vault, env: cleanEnv });
    let stderr = '';
    try { execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ BACKUP_ROOT: failRoot }), stdio: 'pipe' }); }
    catch (error) { stderr = String((error as { stderr?: Buffer }).stderr ?? ''); }
    expect(stderr).toContain('Live vault origin mismatch:');
    expect(stderr).not.toContain('querysecret123');
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });

    // 6) Absent Codex config writes codex-config.absent (mode 0600)
    await unlink(codexConfig);
    await unlink(join(realEduHome, 'profile.json'));
    const outAbsent = execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), encoding: 'utf8' });
    const backupAbsent = /Backup written to: (.+)/.exec(outAbsent)?.[1]?.trim();
    expect(await readFile(join(backupAbsent!, 'codex-config.absent'), 'utf8')).toBe('');
    expect((await stat(join(backupAbsent!, 'codex-config.absent'))).mode & 0o777).toBe(0o600);
  });
});
