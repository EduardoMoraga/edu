import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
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

function bashBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```bash\n([\s\S]*?)```/g)].map(match => match[1]!);
}

/** Clean child env with Git repository overrides, CODEX_HOME, and EDU_HOME stripped before any git/bash call. */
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

describe('v8 migration and security documentation', () => {
  it('documents realpathSync.native physical resolution, TOML-aware Codex rollback, absolute EDU_HOME guards, and safe errors', async () => {
    const [mig, readme, readmeEs, arch] = await Promise.all([
      readFile(MIGRATION, 'utf8'), readFile(README, 'utf8'), readFile(README_ES, 'utf8'), readFile(ARCHITECTURE, 'utf8'),
    ]);
    const psBlock = /```powershell\n([\s\S]*?)```/.exec(mig)?.[1] ?? '';
    // BLOCKER 1: never rely on v8-only doctor portable.profile or Resolve-Path.ProviderPath in code; use fs.realpathSync.native
    expect(mig).not.toContain('portable?.profile');
    expect(mig).not.toContain('portable.profile');
    expect(psBlock).not.toContain('Resolve-Path');
    expect(psBlock).toContain('fs.realpathSync.native');
    expect(mig).toContain('fs.realpathSync.native');
    expect(mig).toContain('rev-parse --show-toplevel');
    expect(mig).toContain('remote get-url origin');
    // BLOCKER 2: TOML scanner + validation + atomic rename for Codex mcp_servers.edu
    expect(mig).toContain('scanToml');
    expect(mig).toContain('atomicReplace');
    expect(mig).toContain('codex-edu-stanza.toml');
    expect(mig).toContain('codex-edu-stanza.absent');
    // BLOCKER 3: never invoke inline `EDU_HOME="$(cat ...)" edu setup`
    expect(mig).not.toContain('EDU_HOME="$(cat');
    // MEDIUM 4: save absolute EDU_HOME and reject relative paths in update/setup/rollback
    expect(mig).toContain('EDU_HOME must be an absolute path');
    // MEDIUM 5: strict owner/repo validation (no raw URL or ?token= leaked)
    expect(mig).toContain('OWNER_REPO');
    // MEDIUM 6: require nonempty string vault on a plain JSON object
    expect(mig).toContain('did not return a nonempty string vault path');
    // Git overrides cleared in both Bash and PowerShell
    for (const v of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) {
      expect(mig).toContain(`-u ${v}`);
      expect(mig).toContain(`'${v}'`);
    }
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

  it.skipIf(process.platform === 'win32')('executes Step 1 backup, Step 2/3 guarded setup, and Step 5 TOML-aware rollback on symlinked brains and aborts on every safety violation', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const blocks = bashBlocks(mig);
    const backupSnippet = blocks[0]!;
    const agySetupSnippet = blocks.find(block => block.includes('agy plugin install'))!;
    const codexSetupSnippet = blocks.find(block => block.includes('edu_home="$(cat') && block.includes('edu setup') && !block.includes('agy plugin install') && !block.includes('edu update'))!;
    const rollbackSnippet = blocks.find(block => block.includes('edu update v7.1.0'))!;
    expect(backupSnippet).toBeTruthy();
    expect(agySetupSnippet).toBeTruthy();
    expect(codexSetupSnippet).toBeTruthy();
    expect(rollbackSnippet).toBeTruthy();

    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-doc-'));
    temps.push(tmp);
    const realTmp = await realpath(tmp);
    const bin = join(realTmp, 'bin');
    const userHome = join(realTmp, 'user');
    const customEduHome = join(realTmp, 'custom-profile-home');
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
      mkdir(customEduHome, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(oldVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(decoyVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(codexDir, { recursive: true }),
      mkdir(otherCwd, { recursive: true }),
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

    // BLOCKER 1: $EDU_HOME/brain is a symlink while profile.json.brain holds the physical target!
    const physicalTarget = join(vault, '01-CONOCIMIENTO');
    await symlink(physicalTarget, join(customEduHome, 'brain'));
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));

    // BLOCKER 2: TOML contains a literal `[mcp_servers.edu]` inside a multiline string AND quoted `[mcp_servers."edu"]`!
    await writeFile(codexConfig, [
      'model = "gpt-5.4"',
      'system_note = """',
      '[mcp_servers.edu]',
      'args = ["literal-inside-multiline-string"]',
      '"""',
      '',
      '[mcp_servers.other]',
      'command = "other-mcp"',
      '',
      '[mcp_servers."edu"]',
      'command = "edu"',
      'args = ["mcp"]',
      '',
      '[mcp_servers."edu".env]',
      'EDU_AGENT = "codex"',
      '',
      '[features]',
      'keep = true',
      '',
    ].join('\n'));

    const runEnv = (extra: Record<string, string | undefined> = {}) => sanitizedEnv({
      HOME: userHome,
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      CODEX_HOME: codexDir,
      EDU_HOME: '/inherited/wrong-home',
      TARGET_EDU_HOME: customEduHome,
      BACKUP_ROOT: backupRoot,
      STUB_LOG: stubLog,
      STUB_SYNC_VAULT: vault,
      ...extra,
    });

    // 1) Happy path with relative TARGET_EDU_HOME + polluted GIT_* + symlinked brain (profile.json holds physical target)
    const pollutedGit = {
      GIT_DIR: join(decoyVault, '.git'),
      GIT_WORK_TREE: decoyVault,
      GIT_INDEX_FILE: join(decoyVault, '.git', 'index'),
      GIT_COMMON_DIR: join(decoyVault, '.git'),
      TARGET_EDU_HOME: './custom-profile-home',
    };
    const out = execFileSync('bash', ['-c', `${backupSnippet}\necho "PINNED=$EDU_HOME"`], { cwd: realTmp, env: runEnv(pollutedGit), encoding: 'utf8' });
    expect(out).toContain(`PINNED=${customEduHome}`);
    const backupDir = /Backup written to: (.+)/.exec(out)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    // MEDIUM 4: edu-home.txt must contain the verified ABSOLUTE path even when TARGET_EDU_HOME was relative!
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(customEduHome);
    const savedStanza = await readFile(join(backupDir!, 'codex-edu-stanza.toml'), 'utf8');
    expect(savedStanza).toContain('[mcp_servers."edu"]');
    expect(savedStanza).toContain('[mcp_servers."edu".env]');
    expect(savedStanza).not.toContain('literal-inside-multiline-string');
    expect(savedStanza).not.toContain('[mcp_servers.other]');

    // 2) Stale profile.json.brain pointing at oldVault aborts
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: join(oldVault, '01-CONOCIMIENTO'), remote: 'EduardoMoraga/edu-vault',
    }));
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ STUB_SYNC_VAULT: oldVault }), stdio: 'pipe' })).toThrow();
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: physicalTarget, remote: 'EduardoMoraga/edu-vault',
    }));

    // 3) MEDIUM 6: edu sync --status --json exit 1, {"vault":false}, array, null, or "" all abort
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ STUB_SYNC_FAIL: '1' }), stdio: 'pipe' })).toThrow();
    for (const bad of ['{}', '{"vault":false}', '{"vault":null}', '{"vault":""}', JSON.stringify([{ vault }])]) {
      expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv({ STUB_SYNC_RAW: bad }), stdio: 'pipe' }), bad).toThrow();
    }

    // 4) MEDIUM 5: ?token= query or embedded credentials never leak in mismatch errors
    for (const secretRemote of [
      'https://user:supersecret@github.com/EduardoMCheil/cheil-vault.git',
      'https://github.com/EduardoMCheil/cheil-vault?token=querysecret123',
    ]) {
      execFileSync('git', ['remote', 'set-url', 'origin', secretRemote], { cwd: vault, env: cleanEnv });
      let stderr = '';
      try { execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), stdio: 'pipe' }); }
      catch (error) { stderr = String((error as { stderr?: Buffer }).stderr ?? ''); }
      expect(stderr).toContain('Live vault origin mismatch:');
      expect(stderr).not.toContain('supersecret');
      expect(stderr).not.toContain('querysecret123');
    }
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });

    // 5) BLOCKER 3 + MEDIUM 4: Step 2/3 guarded setup aborts when edu-home.txt is missing, empty, or relative (never launches edu setup)
    const missingBackup = join(realTmp, 'backup-missing-home');
    await mkdir(missingBackup, { recursive: true });
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', codexSetupSnippet], { env: runEnv({ EDU_BACKUP: missingBackup }), stdio: 'pipe' })).toThrow();
    await writeFile(join(missingBackup, 'edu-home.txt'), 'relative/path\n');
    expect(() => execFileSync('bash', ['-c', codexSetupSnippet], { env: runEnv({ EDU_BACKUP: missingBackup }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 6) Step 5 rollback from a DIFFERENT cwd preserves multiline `[mcp_servers.edu]`, restores `[mcp_servers."edu"]`, and pins customEduHome
    await writeFile(codexConfig, [
      'model = "gpt-5.4"',
      'system_note = """',
      '[mcp_servers.edu]',
      'args = ["literal-inside-multiline-string"]',
      '"""',
      'added_later = true',
      '',
      '[mcp_servers.other]',
      'command = "other-mcp"',
      '',
      '[mcp_servers."edu"]',
      'command = "edu"',
      'args = ["mcp", "--profile", "personal", "--home", "/v8/path"]',
      '',
      '[mcp_servers."edu".env]',
      'EDU_AGENT = "codex"',
      'NEW_KEY = "v8"',
      '',
      '[features]',
      'keep = true',
      '',
    ].join('\n'));
    await writeFile(stubLog, '');
    execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    const restored = await readFile(codexConfig, 'utf8');
    expect(restored).toContain('literal-inside-multiline-string');
    expect(restored).toContain('added_later = true');
    expect(restored).toContain('[mcp_servers.other]');
    expect(restored).toContain('[features]');
    expect(restored).toContain('[mcp_servers."edu"]');
    expect(restored).toContain('args = ["mcp"]');
    expect(restored).not.toContain('--home');
    expect(restored).not.toContain('NEW_KEY');
    const rollbackCalls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(rollbackCalls.map(c => c.args[0])).toEqual(['update', 'setup', 'doctor']);
    expect(rollbackCalls.every(c => c.eduHome === customEduHome)).toBe(true);

    // 7) Rollback aborts without modifying config.toml or running edu update when TOML is malformed or edu-home.txt is relative
    const relBackup = join(realTmp, 'backup-relative');
    await mkdir(relBackup, { recursive: true });
    await writeFile(join(relBackup, 'edu-home.txt'), './custom-profile-home\n');
    await writeFile(join(relBackup, 'codex-edu-stanza.absent'), '');
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: realTmp, env: runEnv({ EDU_BACKUP: relBackup }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    const brokenToml = 'unclosed = """\n[mcp_servers.edu]\n';
    await writeFile(codexConfig, brokenToml);
    expect(() => execFileSync('bash', ['-c', rollbackSnippet], { cwd: otherCwd, env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' })).toThrow();
    expect(await readFile(codexConfig, 'utf8')).toBe(brokenToml);
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 8) Implicit personal (no profile.json) succeeds and malformed profile.json aborts
    await writeFile(codexConfig, 'model = "gpt-5.4"\n');
    await unlink(join(customEduHome, 'profile.json'));
    const outImplicit = execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), encoding: 'utf8' });
    const backupImplicit = /Backup written to: (.+)/.exec(outImplicit)?.[1]?.trim();
    expect(await readFile(join(backupImplicit!, 'codex-edu-stanza.absent'), 'utf8')).toBe('');
    await writeFile(join(customEduHome, 'profile.json'), '{not-json');
    expect(() => execFileSync('bash', ['-c', backupSnippet], { env: runEnv(), stdio: 'pipe' })).toThrow();
  });
});
