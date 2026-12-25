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

describe('v8 migration and security documentation', () => {
  it('documents v7.1-safe profile/vault verification, Codex backup/rollback, CORS Origin-only scope, and negative OAuth preconditions', async () => {
    const [mig, readme, readmeEs, arch] = await Promise.all([
      readFile(MIGRATION, 'utf8'), readFile(README, 'utf8'), readFile(README_ES, 'utf8'), readFile(ARCHITECTURE, 'utf8'),
    ]);
    // BLOCKER 1: never rely on v8-only doctor portable.profile in Step 1
    expect(mig).not.toContain('portable?.profile');
    expect(mig).not.toContain('portable.profile');
    // BLOCKER 2: live Git root + origin verification in both Bash and PowerShell
    expect(mig).toContain('rev-parse --show-toplevel');
    expect(mig).toContain('remote get-url origin');
    // BLOCKER 3: EDU_HOME pinned across backup, upgrade, and rollback
    expect(mig).toContain('export EDU_HOME="$HOME/.edu"');
    expect(mig).toContain('EDU_HOME="$HOME/.edu" edu update v7.1.0');
    // BLOCKER 4: explicit distinct EDU_HOME values + empty/same-profile guard on edu join
    for (const doc of [readme, readmeEs, arch]) {
      expect(doc).toContain('EduardoMoraga/edu-vault.git');
      expect(doc).toContain('EduardoMCheil/cheil-vault.git');
      expect(doc).toContain('EDU_HOME=');
    }
    // MEDIUM 5: Codex config saved or absence recorded, restored on rollback
    expect(mig).toContain('codex-config.toml');
    expect(mig).toContain('codex-config.absent');
    // MEDIUM 6: --cors-origin admits one exact browser Origin only; Host remains constrained
    for (const doc of [readme, readmeEs, mig, arch]) expect(doc).toContain('--cors-origin');
    // MEDIUM 7: negative OAuth test requires all 3 OAuth flags omitted and EDU_OAUTH_ISSUER unset
    for (const doc of [mig, arch]) {
      expect(doc).toContain('--oauth-approval-secret');
      expect(doc).toContain('EDU_OAUTH_ISSUER');
    }
  });

  it.skipIf(process.platform === 'win32')('executes the Bash backup snippet cleanly against synthetic v7.1.0 data and aborts on mismatches', async () => {
    const mig = await readFile(MIGRATION, 'utf8');
    const bashSnippet = /```bash\n([\s\S]*?)```/.exec(mig)?.[1];
    expect(bashSnippet).toBeTruthy();

    const tmp = await mkdtemp(join(tmpdir(), 'edu-mig-doc-'));
    temps.push(tmp);
    const bin = join(tmp, 'bin');
    const home = join(tmp, 'user');
    const eduHome = join(home, '.edu');
    const vault = join(tmp, 'edu-vault');
    const otherVault = join(tmp, 'cheil-vault');
    await Promise.all([
      mkdir(bin, { recursive: true }),
      mkdir(join(vault, '01-CONOCIMIENTO'), { recursive: true }),
      mkdir(join(otherVault, '_CONOCIMIENTO'), { recursive: true }),
      mkdir(eduHome, { recursive: true }),
      mkdir(join(home, '.codex'), { recursive: true }),
    ]);

    const stub = join(bin, 'edu');
    await writeFile(stub, [
      '#!/usr/bin/env node',
      'const args = process.argv.slice(2);',
      'if (args[0] === "doctor") { console.log(JSON.stringify({ node: process.version, profileReport: { profiles: [] } })); process.exit(0); }',
      'if (args[0] === "sync" && args.includes("--status")) { console.log(JSON.stringify({ last: null, vault: process.env.STUB_SYNC_VAULT || null, remote: null, scheduler: { installed: false }, conflictBranches: [], conflictCopies: [] })); process.exit(0); }',
      'process.exit(0);',
    ].join('\n'));
    await chmod(stub, 0o755);

    execFileSync('git', ['init', '-q'], { cwd: vault });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault });
    execFileSync('git', ['init', '-q'], { cwd: otherVault });
    execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/EduardoMCheil/cheil-vault.git'], { cwd: otherVault });
    await symlink(join(vault, '01-CONOCIMIENTO'), join(eduHome, 'brain'));
    await writeFile(join(eduHome, 'profile.json'), JSON.stringify({ id: 'personal', home: eduHome, brain: join(eduHome, 'brain'), remote: 'EduardoMoraga/edu-vault' }));
    await writeFile(join(home, '.codex', 'config.toml'), '[mcp_servers.edu]\ncommand = "edu"\nargs = ["mcp"]\n');

    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH ?? ''}`, EDU_HOME: '/inherited/cheil-home', STUB_SYNC_VAULT: vault };
    delete env.CODEX_HOME;

    // Happy path: succeeds on v7.1.0, keeps EDU_HOME pinned, and backs up codex-config.toml
    const out = execFileSync('bash', ['-c', `${bashSnippet}\necho "PINNED=$EDU_HOME"`], { env, encoding: 'utf8' });
    expect(out).toContain(`PINNED=${eduHome}`);
    const backupDir = /Backup written to: (.+)/.exec(out)?.[1]?.trim();
    expect(backupDir).toBeTruthy();
    expect(await readFile(join(backupDir!, 'codex-config.toml'), 'utf8')).toContain('[mcp_servers.edu]');

    // Stale cached last.vault disagreement aborts
    expect(() => execFileSync('bash', ['-c', bashSnippet!], { env: { ...env, STUB_SYNC_VAULT: otherVault }, stdio: 'pipe' })).toThrow();

    // Wrong live Git origin aborts
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMCheil/cheil-vault.git'], { cwd: vault });
    expect(() => execFileSync('bash', ['-c', bashSnippet!], { env, stdio: 'pipe' })).toThrow();
    execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/EduardoMoraga/edu-vault.git'], { cwd: vault });

    // Implicit personal (no profile.json) + absent Codex config succeeds and writes codex-config.absent
    await unlink(join(eduHome, 'profile.json'));
    await unlink(join(home, '.codex', 'config.toml'));
    const outImplicit = execFileSync('bash', ['-c', bashSnippet!], { env, encoding: 'utf8' });
    const backupDir2 = /Backup written to: (.+)/.exec(outImplicit)?.[1]?.trim();
    expect(await readFile(join(backupDir2!, 'codex-config.absent'), 'utf8')).toBe('');

    // Malformed profile.json aborts
    await writeFile(join(eduHome, 'profile.json'), '{not-json');
    expect(() => execFileSync('bash', ['-c', bashSnippet!], { env, stdio: 'pipe' })).toThrow();
  });
});
