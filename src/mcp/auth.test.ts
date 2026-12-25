import { describe, expect, it } from 'vitest';
import { bearerMatches, loadToken, MIN_TOKEN_LENGTH, readOwnerOnlyFile, validateToken } from './auth.js';

const TOKEN = 'x'.repeat(MIN_TOKEN_LENGTH);
const UID = 501;
interface Fake { text?: string; mode?: number; uid?: number; file?: boolean; openError?: string; readError?: boolean }
/** One fake file handle: what was checked is what gets read. */
const files = (text: string, mode = 0o100600, fake: Omit<Fake, 'text' | 'mode'> = {}) => ({
  platform: 'linux' as const, uid: UID,
  open: async () => {
    if (fake.openError) throw Object.assign(new Error(fake.openError), { code: fake.openError });
    return {
      stat: async () => ({ mode, uid: fake.uid ?? UID, dev: 1, ino: 2, isFile: () => fake.file ?? true }),
      readFile: async () => { if (fake.readError) throw new Error('EACCES'); return text; },
      close: async () => undefined,
    };
  },
});

describe('Bearer token', () => {
  it('requires 32+ characters and no whitespace, naming the source but never the value', () => {
    expect(validateToken(TOKEN, 'EDU_MCP_TOKEN')).toBe(TOKEN);
    expect(() => validateToken('short-secret', 'EDU_MCP_TOKEN')).toThrow('EDU_MCP_TOKEN must be at least 32 characters');
    try { validateToken(`${TOKEN} tail`, 'EDU_MCP_TOKEN'); }
    catch (error) { expect((error as Error).message).not.toContain(TOKEN); }
    expect(() => validateToken(`${TOKEN}\t`, 'EDU_MCP_TOKEN')).toThrow('whitespace');
  });

  it('loads EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, never both', async () => {
    expect(await loadToken({})).toBeUndefined();
    expect(await loadToken({ EDU_MCP_TOKEN: '' })).toBeUndefined();
    expect(await loadToken({ EDU_MCP_TOKEN: TOKEN })).toBe(TOKEN);
    await expect(loadToken({ EDU_MCP_TOKEN: TOKEN, EDU_MCP_TOKEN_FILE: '/t' })).rejects.toThrow('not both');
    expect(await loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(`${TOKEN}\n`))).toBe(TOKEN);
    expect(await loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(`\uFEFF${TOKEN}\r\n`))).toBe(TOKEN);
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(`${TOKEN}\n\n`))).rejects.toThrow('whitespace');
  });

  it('refuses a token file others can read, or one that cannot be read', async () => {
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(TOKEN, 0o100644))).rejects.toThrow('chmod 600');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(TOKEN, 0o100600, { openError: 'ENOENT' }))).rejects.toThrow('cannot be read');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(TOKEN, 0o100600, { readError: true }))).rejects.toThrow('cannot be read');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(TOKEN, 0o100600, { uid: UID + 1 }))).rejects.toThrow('owned by the user');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, files(TOKEN, 0o100600, { file: false }))).rejects.toThrow('regular file');
    // Windows: mode bits mean nothing there; the access control list decides, and an unreadable one refuses.
    const ownerOnly = async () => [{ path: '/t', owner: 'S-1-5-21-9', user: 'S-1-5-21-9', rules: [{ sid: 'S-1-5-21-9', type: 'Allow' as const }, { sid: 'S-1-5-18', type: 'Allow' as const }] }];
    const shared = async () => [{ path: '/t', owner: 'S-1-5-21-9', user: 'S-1-5-21-9', rules: [{ sid: 'S-1-5-21-9', type: 'Allow' as const }, { sid: 'S-1-5-32-545', type: 'Allow' as const }] }];
    expect(await loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN, 0o100644), platform: 'win32', acl: ownerOnly })).toBe(TOKEN);
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN, 0o100600), platform: 'win32', acl: shared })).rejects.toThrow('EDU_MCP_TOKEN_FILE grants access to other accounts (S-1-5-32-545)');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN, 0o100600), platform: 'win32', acl: async () => { throw new Error('no PowerShell'); } })).rejects.toThrow('cannot verify its Windows access rules');
  });

  it('noFollow refuses a symlink on Windows too, where O_NOFOLLOW is 0: lstat first, then the opened file must be the one checked', async () => {
    const ownerOnly = async (paths: readonly string[]) => paths.map(path => ({ path, owner: 'S-1-5-21-9', user: 'S-1-5-21-9', rules: [{ sid: 'S-1-5-21-9', type: 'Allow' as const }] }));
    const opened: boolean[] = [];
    // The injected open follows links whatever it is told, as Windows does: only the lstat and identity checks stand.
    const windows = { ...files('{}'), platform: 'win32' as const, acl: ownerOnly };
    const tracked = { ...windows, open: async (file: string, noFollow: boolean) => { opened.push(noFollow); return windows.open(); } };
    const at = (ino: number, link = false) => async () => ({ dev: 1, ino, isSymbolicLink: () => link });
    await expect(readOwnerOnlyFile('/s', 'the store', { ...tracked, noFollow: true, lstat: at(2, true) })).rejects.toThrow('the store must not be a symlink');
    expect(opened).toEqual([]);
    await expect(readOwnerOnlyFile('/s', 'the store', { ...tracked, noFollow: true, lstat: at(3) })).rejects.toThrow('changed while it was opened');
    expect(await readOwnerOnlyFile('/s', 'the store', { ...tracked, noFollow: true, lstat: at(2) })).toBe('{}');
    await expect(readOwnerOnlyFile('/s', 'the store', { ...tracked, noFollow: true, lstat: async () => { throw Object.assign(new Error('gone'), { code: 'ENOENT' }); } })).resolves.toBeUndefined();
    // A token file may be a link (secret managers): without noFollow nothing is lstat-ed.
    expect(await readOwnerOnlyFile('/t', 'the token', { ...tracked, lstat: at(9, true) })).toBe('{}');
  });

  it('matches only the exact Bearer token', () => {
    expect(bearerMatches(`Bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(`bearer ${TOKEN}`, TOKEN)).toBe(true);
    expect(bearerMatches(undefined, TOKEN)).toBe(false);
    expect(bearerMatches([`Bearer ${TOKEN}`], TOKEN)).toBe(false);
    expect(bearerMatches(`Basic ${TOKEN}`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN}x`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN.slice(1)}`, TOKEN)).toBe(false);
    expect(bearerMatches(`Bearer ${TOKEN} extra`, TOKEN)).toBe(false);
    expect(bearerMatches('Bearer ', TOKEN)).toBe(false);
  });
});
