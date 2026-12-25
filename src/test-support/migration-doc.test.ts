import { execFileSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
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
  it('documents v7.1-safe physical brain verification, Git override clearing, scoped Codex rollback, non-hardcoded home, and safe errors', async () => {
    const [mig, readme, readmeEs, arch] = await Promise.all([
      readFile(MIGRATION, 'utf8'), readFile(README, 'utf8'), readFile(README_ES, 'utf8'), readFile(ARCHITECTURE, 'utf8'),
    ]);
    // BLOCKER 1: never rely on v8-only doctor portable.profile; derive live root from physical $EDU_HOME/brain
    expect(mig).not.toContain('portable?.profile');
    expect(mig).not.toContain('portable.profile');
    expect(mig).toContain('physicalBrain');
    expect(mig).toContain('rev-parse --show-toplevel');
    expect(mig).toContain('remote get-url origin');
    // BLOCKER 2: Git overrides cleared in both Bash and PowerShell
    for (const v of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) {
      expect(mig).toContain(`-u ${v}`);
      expect(mig).toContain(`'${v}'`);
    }
    // BLOCKER 3: Codex backup & rollback touch only [mcp_servers.edu] and nested tables
    expect(mig).toContain('codex-edu-stanza.toml');
    expect(mig).toContain('codex-edu-stanza.absent');
    expect(mig).not.toContain('rm -f "$codex_config"');
    // BLOCKER 4: verified EDU_HOME saved in edu-home.txt and reused for update/setup/doctor/rollback (never hardcoded personal home)
    expect(mig).toContain('edu-home.txt');
    expect(mig).toContain('EDU_HOME="$edu_home" edu update v7.1.0');
    expect(mig).not.toContain('EDU_HOME="$HOME/.edu" edu update v7.1.0');
    // MEDIUM 5: PowerShell validates $LASTEXITCODE and JSON object after edu sync --status --json
    expect(mig).toContain('edu sync --status --json failed (exit $LASTEXITCODE)');
    expect(mig).toContain('Invalid JSON status object from edu sync --status --json');
    // MEDIUM 7: mismatch errors never echo raw originUrl or p.remote
    expect(mig).not.toContain('mismatch: ${p.remote}');
    expect(mig).not.toContain('mismatch: $originUrl');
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

  it.skipIf(process.platform === 'win32')('executes Step 1 backup and Step 5 rollback cleanly on a non-default home and aborts on every safety violation', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const blocks = bashBlocks(mig);
    const backupSnippet = blocks[0];
    const rollbackSnippet = blocks.find(block => block.includes('edu update v7.1.0'));
    expect(backupSnippet).toBeTruthy();
    expect(rollbackSnippet).toBeTruthy();

    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-doc-'));
    temps.push(tmp);
    const bin = join(tmp, 'bin');
    const userHome = join(tmp, 'user');
    // Use a non-default EDU_HOME (not ~/.edu) to prove backup/rollback never hardcode personal home.
    const customEduHome = join(tmp, 'custom-profile-home');
    const backupRoot = join(tmp, 'backups');
    const vault = join(tmp, 'edu-vault');
    const oldVault = join(tmp, 'old-edu-vault');
    const decoyVault = join(tmp, 'decoy-vault');
    const codexDir = join(tmp, 'codex-home');
    const codexConfig = join(codexDir, 'config.toml');

    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(userHome, { recursive: true }),
      mkdir(customEduHome, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(oldVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(decoyVault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(codexDir, { recursive: true }),
    ]);

    const cleanEnv = sanitizedEnv({ HOME: userHome, PATH: `${bin}:${process.env.PATH ?? ''}` });
    const gitInit = (cwd: string, remote: string) => {
      execFileSync('git', ['init', '-q'], { cwd, env: cleanEnv });
      execFileSync('git', ['remote', 'add', 'origin', remote], { cwd, env: cleanEnv });
    };
    gitInit(vault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(oldVault, 'https://github.com/EduardoMoraga/edu-vault.git');
    gitInit(decoyVault, 'https://github.com/EduardoMoraga/edu-vault.git');

    const stubLog = join(tmp, 'stub.log');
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

    await symlink(join(vault, '01-CONOCIMIENTO'), join(customEduHome, 'brain'));
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: join(customEduHome, 'brain'), remote: 'EduardoMoraga/edu-vault',
    }));
    await writeFile(codexConfig, [
      'model = "gpt-5.4"',
      '',
      '[mcp_servers.other]',
      'command = "other-mcp"',
      '',
      '[mcp_servers.edu]',
      'command = "edu"',
      'args = ["mcp"]',
      '',
      '[mcp_servers.edu.env]',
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

    // 1) Happy path with polluted GIT_* overrides pointing at decoyVault: still resolves real vault & saves non-default EDU_HOME + only [mcp_servers.edu]
    const pollutedGit = {
      GIT_DIR: join(decoyVault, '.git'),
      GIT_WORK_TREE: decoyVault,
      GIT_INDEX_FILE: join(decoyVault, '.git', 'index'),
      GIT_COMMON_DIR: join(decoyVault, '.git'),
    };
    const out = execFileSync('bash', ['-c', `${backupSnippet}\necho "PINNED=$EDU_HOME"`], { env: runEnv(pollutedGit), encoding: 'utf8' });
    expect(out).toContain(`PINNED=${customEduHome}`);
    const backupDir = /Backup written to: (.+)/.exec(out)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    expect((await readFile(join(backupDir!, 'edu-home.txt'), 'utf8')).trim()).toBe(customEduHome);
    const savedStanza = await readFile(join(backupDir!, 'codex-edu-stanza.toml'), 'utf8');
    expect(savedStanza).toContain('[mcp_servers.edu]');
    expect(savedStanza).toContain('[mcp_servers.edu.env]');
    expect(savedStanza).not.toContain('[mcp_servers.other]');
    expect(savedStanza).not.toContain('model = "gpt-5.4"');
    // Confirm edu sync ran with GIT_DIR cleared
    const logLines = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; gitDir: string | null });
    expect(logLines.at(-1)?.gitDir).toBeNull();

    // 2) Stale profile.json.brain + stale last.vault pointing at oldVault aborts because live $EDU_HOME/brain points at vault
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: join(oldVault, '01-CONOCIMIENTO'), remote: 'EduardoMoraga/edu-vault',
    }));
    expect(() => execFileSync('bash', ['-c', backupSnippet!], { env: runEnv({ STUB_SYNC_VAULT: oldVault }), stdio: 'pipe' })).toThrow();
    await writeFile(join(customEduHome, 'profile.json'), JSON.stringify({
      id: 'personal', home: customEduHome, brain: join(customEduHome, 'brain'), remote: 'EduardoMoraga/edu-vault',
    }));

    // 3) edu sync --status --json failure (exit 1) or invalid JSON aborts
    expect(() => execFileSync('bash', ['-c', backupSnippet!], { env: runEnv({ STUB_SYNC_FAIL: '1' }), stdio: 'pipe' })).toThrow();
    expect(() => execFileSync('bash', ['-c', backupSnippet!], { env: runEnv({ STUB_SYNC_RAW: '{}' }), stdio: 'pipe' })).toThrow();

    // 4) Wrong origin with embedded credentials aborts WITHOUT leaking credentials in stderr
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://user:supersecret@github.com/EduardoMCheil/cheil-vault.git'], { cwd: vault, env: cleanEnv });
    let originErr = '';
    try { execFileSync('bash', ['-c', backupSnippet!], { env: runEnv(), stdio: 'pipe' }); }
    catch (error) { originErr = String((error as { stderr?: Buffer }).stderr ?? ''); }
    expect(originErr).toContain('Live vault origin mismatch: eduardomcheil/cheil-vault');
    expect(originErr).not.toContain('supersecret');
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault, env: cleanEnv });

    // 5) Step 5 rollback restores ONLY [mcp_servers.edu] + nested table, preserves post-Step-1 user edits, and pins customEduHome
    await writeFile(codexConfig, [
      'model = "gpt-5.4"',
      'added_later = true',
      '',
      '[mcp_servers.other]',
      'command = "other-mcp"',
      '',
      '[mcp_servers.edu]',
      'command = "edu"',
      'args = ["mcp", "--profile", "personal", "--home", "/v8/path"]',
      '',
      '[mcp_servers.edu.env]',
      'EDU_AGENT = "codex"',
      'NEW_KEY = "v8"',
      '',
      '[features]',
      'keep = true',
      '',
    ].join('\n'));
    await writeFile(stubLog, '');
    execFileSync('bash', ['-c', rollbackSnippet!], { env: runEnv({ EDU_BACKUP: backupDir }), stdio: 'pipe' });
    const restored = await readFile(codexConfig, 'utf8');
    expect(restored).toContain('added_later = true');
    expect(restored).toContain('[mcp_servers.other]');
    expect(restored).toContain('[features]');
    expect(restored).toContain('args = ["mcp"]');
    expect(restored).not.toContain('--home');
    expect(restored).not.toContain('NEW_KEY');
    const rollbackCalls = (await readFile(stubLog, 'utf8')).trim().split('\n').map(l => JSON.parse(l) as { args: string[]; eduHome: string });
    expect(rollbackCalls.map(c => c.args[0])).toEqual(['update', 'setup', 'doctor']);
    expect(rollbackCalls.every(c => c.eduHome === customEduHome)).toBe(true);

    // 6) Rollback with codex-edu-stanza.absent removes ONLY [mcp_servers.edu] and keeps unrelated config.toml entries
    const absentBackup = join(tmp, 'backup-absent');
    await mkdir(absentBackup, { recursive: true });
    await writeFile(join(absentBackup, 'edu-home.txt'), `${customEduHome}\n`);
    await writeFile(join(absentBackup, 'codex-edu-stanza.absent'), '');
    execFileSync('bash', ['-c', rollbackSnippet!], { env: runEnv({ EDU_BACKUP: absentBackup }), stdio: 'pipe' });
    const stripped = await readFile(codexConfig, 'utf8');
    expect(stripped).toContain('added_later = true');
    expect(stripped).toContain('[mcp_servers.other]');
    expect(stripped).not.toContain('[mcp_servers.edu]');

    // 7) Rollback aborts if backup has neither snapshot nor absence marker (never runs edu update)
    const brokenBackup = join(tmp, 'backup-broken');
    await mkdir(brokenBackup, { recursive: true });
    await writeFile(join(brokenBackup, 'edu-home.txt'), `${customEduHome}\n`);
    await writeFile(stubLog, '');
    expect(() => execFileSync('bash', ['-c', rollbackSnippet!], { env: runEnv({ EDU_BACKUP: brokenBackup }), stdio: 'pipe' })).toThrow();
    expect(await readFile(stubLog, 'utf8')).toBe('');

    // 8) Implicit personal (no profile.json) + absent Codex stanza writes codex-edu-stanza.absent, and malformed profile.json aborts
    await unlink(join(customEduHome, 'profile.json'));
    const outImplicit = execFileSync('bash', ['-c', backupSnippet!], { env: runEnv(), encoding: 'utf8' });
    const backupImplicit = /Backup written to: (.+)/.exec(outImplicit)?.[1]?.trim();
    expect(await readFile(join(backupImplicit!, 'codex-edu-stanza.absent'), 'utf8')).toBe('');
    await writeFile(join(customEduHome, 'profile.json'), '{not-json');
    expect(() => execFileSync('bash', ['-c', backupSnippet!], { env: runEnv(), stdio: 'pipe' })).toThrow();
  });
});
