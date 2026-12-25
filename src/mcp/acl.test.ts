import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aclProblem, assertOwnerOnlyAcl, parseAclOutput, readWindowsAcls, SID_ADMINISTRATORS, SID_CREATOR_OWNER, SID_SYSTEM, type AclInfo } from './acl.js';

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

  it('parses every shape PowerShell 5.1 and 7 print, and refuses anything else', () => {
    const entry = (path: string, rules: unknown) => ({ path, owner: USER, user: USER, rules });
    const rule = { sid: USER, type: 'Allow', inheritOnly: false };
    // The wrapper object, a BOM and CRLF; a single rule printed as an object rather than an array; no rules at all.
    expect(parseAclOutput(`\uFEFF${JSON.stringify({ items: [entry('C:\\a', [rule]), entry('C:\\b', rule), entry('C:\\c', null)] })}\r\n`, ['C:\\a', 'C:\\b', 'C:\\c']))
      .toEqual([{ path: 'C:\\a', owner: USER, user: USER, rules: [{ sid: USER, type: 'Allow' }] }, { path: 'C:\\b', owner: USER, user: USER, rules: [{ sid: USER, type: 'Allow' }] }, { path: 'C:\\c', owner: USER, user: USER, rules: [] }]);
    // A bare entry (one path, unwrapped) and a bare array.
    expect(parseAclOutput(JSON.stringify(entry('C:\\a', [{ ...rule, inheritOnly: true }])), ['C:\\a'])[0]!.rules).toEqual([{ sid: USER, type: 'Allow', inheritOnly: true }]);
    expect(parseAclOutput(JSON.stringify([entry('C:\\a', [])]), ['C:\\a'])).toHaveLength(1);
    // What 5.1 produced when every path was read as one: one entry, owners as an array.
    expect(() => parseAclOutput(JSON.stringify({ items: [{ ...entry('C:\\a C:\\b', [rule]), owner: [USER, USER] }] }), ['C:\\a', 'C:\\b'])).toThrow('1 entries for 2 paths');
    expect(() => parseAclOutput(JSON.stringify({ items: [{ ...entry('C:\\a', [rule]), owner: [USER] }] }), ['C:\\a'])).toThrow('entry 1');
    expect(() => parseAclOutput(JSON.stringify({ items: [entry('C:\\b', [rule])] }), ['C:\\a'])).toThrow('entry 1');
    expect(() => parseAclOutput(JSON.stringify({ items: [entry('C:\\a', [{ sid: USER, type: 'Audit' }])] }), ['C:\\a'])).toThrow('a rule of entry 1');
    expect(() => parseAclOutput('WARNING: something', ['C:\\a'])).toThrow('not JSON');
  });

  it('refuses a path with a line break before running anything', async () => {
    await expect(readWindowsAcls(['C:\\a\nC:\\b'])).rejects.toThrow('line break');
    expect(await readWindowsAcls([])).toEqual([]);
  });

  it.runIf(process.platform === 'win32')('reads real access rules with PowerShell, and catches a grant to Everyone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'edu-acl-'));
    roots.push(root);
    const file = join(root, 'secret.txt');
    const other = join(root, 'other [1].txt');
    await writeFile(file, 'x');
    await writeFile(other, 'y');
    // One path, two and three: each comes back as its own entry, in order.
    const [alone] = await readWindowsAcls([file]);
    expect(alone!.path).toBe(file);
    const [folder, secret, second] = await readWindowsAcls([root, file, other]);
    expect(folder!.user).toMatch(/^S-1-5-/);
    expect([folder!.path, secret!.path, second!.path]).toEqual([root, file, other]);
    expect(secret!.rules.length).toBeGreaterThan(0);
    execFileSync('icacls', [file, '/grant', `*${EVERYONE}:R`]);
    const [shared, untouched] = await readWindowsAcls([file, other]);
    expect(aclProblem(shared!, false)).toContain(EVERYONE);
    expect(untouched!.rules.some(rule => rule.sid === EVERYONE)).toBe(false);
  });
});
