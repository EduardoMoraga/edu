import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aclProblem, assertOwnerOnlyAcl, readWindowsAcls, SID_ADMINISTRATORS, SID_CREATOR_OWNER, SID_SYSTEM, type AclInfo } from './acl.js';

const USER = 'S-1-5-21-1-2-3-1001';
const OTHER = 'S-1-5-21-1-2-3-1002';
const EVERYONE = 'S-1-1-0';
const USERS = 'S-1-5-32-545';
const info = (rules: AclInfo['rules'], owner = USER): AclInfo => ({ path: 'C:\\x', owner, user: USER, rules });
const own = [{ sid: USER, type: 'Allow' as const }, { sid: SID_SYSTEM, type: 'Allow' as const }, { sid: SID_ADMINISTRATORS, type: 'Allow' as const }];

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe('Windows owner-only access rules', () => {
  it('accepts the user, SYSTEM and Administrators, and nobody else', () => {
    expect(aclProblem(info(own), false)).toBeUndefined();
    expect(aclProblem(info(own, SID_ADMINISTRATORS), false)).toBeUndefined();
    expect(aclProblem(info([...own, { sid: EVERYONE, type: 'Allow' }]), false)).toContain(`other accounts (${EVERYONE})`);
    expect(aclProblem(info([...own, { sid: USERS, type: 'Allow' }, { sid: OTHER, type: 'Allow' }]), false)).toContain(`${USERS}, ${OTHER}`);
    expect(aclProblem(info(own, OTHER), false)).toContain('owned by another account');
    // Deny entries only take access away.
    expect(aclProblem(info([...own, { sid: EVERYONE, type: 'Deny' }]), false)).toBeUndefined();
  });

  it('on a folder, inheritable entries count: new files would carry them', () => {
    const inherited = [...own, { sid: USERS, type: 'Allow' as const, inheritOnly: true }];
    expect(aclProblem(info(inherited), false)).toBeUndefined();
    expect(aclProblem(info(inherited), true)).toContain(USERS);
    // CREATOR OWNER becomes the creating user on each new file.
    expect(aclProblem(info([...own, { sid: SID_CREATOR_OWNER, type: 'Allow', inheritOnly: true }]), true)).toBeUndefined();
    expect(aclProblem(info([...own, { sid: SID_CREATOR_OWNER, type: 'Allow' }]), false)).toContain(SID_CREATOR_OWNER);
  });

  it('fails closed when the rules cannot be read, and names the fix', async () => {
    await expect(assertOwnerOnlyAcl([{ path: 'C:\\t', label: 'EDU_MCP_TOKEN_FILE', directory: false }], async () => { throw new Error('PowerShell Get-Acl failed'); }))
      .rejects.toThrow('EDU_MCP_TOKEN_FILE: cannot verify its Windows access rules (PowerShell Get-Acl failed); refusing');
    await expect(assertOwnerOnlyAcl([{ path: 'C:\\t', label: 'EDU_MCP_TOKEN_FILE', directory: false }], async () => []))
      .rejects.toThrow('has no readable access rules');
    await expect(assertOwnerOnlyAcl([{ path: 'C:\\home', label: 'The home', directory: true }], async () => [info([...own, { sid: EVERYONE, type: 'Allow' }])]))
      .rejects.toThrow(`icacls "C:\\home" /inheritance:r /grant:r "%USERNAME%:(OI)(CI)F"`);
    await expect(assertOwnerOnlyAcl([{ path: 'C:\\t', label: 'x', directory: false }], async () => [info(own)])).resolves.toBeUndefined();
  });

  it.runIf(process.platform === 'win32')('reads real access rules with PowerShell, and catches a grant to Everyone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'edu-acl-'));
    roots.push(root);
    const file = join(root, 'secret.txt');
    await writeFile(file, 'x');
    const [folder, secret] = await readWindowsAcls([root, file]);
    expect(folder!.user).toMatch(/^S-1-5-/);
    expect(secret!.rules.length).toBeGreaterThan(0);
    execFileSync('icacls', [file, '/grant', `*${EVERYONE}:R`]);
    const [shared] = await readWindowsAcls([file]);
    expect(aclProblem(shared!, false)).toContain(EVERYONE);
  });
});
