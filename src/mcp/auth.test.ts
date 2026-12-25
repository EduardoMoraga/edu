import { describe, expect, it } from 'vitest';
import { bearerMatches, loadToken, MIN_TOKEN_LENGTH, validateToken } from './auth.js';

const TOKEN = 'x'.repeat(MIN_TOKEN_LENGTH);
const files = (text: string, mode = 0o100600) => ({ readFile: async () => text, mode: async () => mode, platform: 'linux' as const });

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
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN), mode: async () => { throw new Error('ENOENT'); } })).rejects.toThrow('cannot be read');
    await expect(loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN), readFile: async () => { throw new Error('EACCES'); } })).rejects.toThrow('cannot be read');
    expect(await loadToken({ EDU_MCP_TOKEN_FILE: '/t' }, { ...files(TOKEN, 0o100644), platform: 'win32' })).toBe(TOKEN);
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
