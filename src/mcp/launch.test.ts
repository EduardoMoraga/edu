import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Command } from 'commander';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSessionProfile } from '../profile/profile.js';
import { assertExpectedProfile, collectProfile, parseProfileFlags, pinHome, resolveMcpLaunch, resolvePolicy } from './launch.js';
import { createStdioServer } from './stdio.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
/** Native absolute paths: `/srv/edu` on POSIX, `D:\srv\edu` (the current drive) on Windows. */
const abs = (...parts: string[]) => resolve('/', ...parts);
const dir = async () => { const root = await mkdtemp(join(tmpdir(), 'edu-mcp-launch-')); roots.push(root); return root; };

describe('--profile', () => {
  it('splits tool surface and session profile, keeping the old full|memory meaning', () => {
    expect(parseProfileFlags()).toEqual({});
    expect(parseProfileFlags(['memory'])).toEqual({ toolProfile: 'memory' });
    expect(parseProfileFlags(['personal'])).toEqual({ sessionProfile: 'personal' });
    expect(parseProfileFlags(['cheil', 'memory'])).toEqual({ toolProfile: 'memory', sessionProfile: 'cheil' });
    expect(parseProfileFlags(['memory', 'memory'])).toEqual({ toolProfile: 'memory' });
  });

  it('refuses unknown or conflicting values', () => {
    expect(() => parseProfileFlags(['work'])).toThrow('Unknown --profile value "work"');
    expect(() => parseProfileFlags(['full', 'memory'])).toThrow('conflict');
    expect(() => parseProfileFlags(['personal', 'cheil'])).toThrow('one server serves one profile');
  });

  it('is repeatable on the command line', () => {
    const cmd = new Command().exitOverride().option('--profile <value>', '', collectProfile);
    cmd.parse(['--profile', 'personal', '--profile', 'memory'], { from: 'user' });
    expect(cmd.opts().profile).toEqual(['personal', 'memory']);
  });
});

describe('--home', () => {
  it('pins EDU_HOME even when the host stripped it', () => {
    const user = abs('u');
    const cwd = abs('cwd');
    expect(pinHome({ HOME: user }, abs('srv', 'edu'), cwd).EDU_HOME).toBe(abs('srv', 'edu'));
    expect(pinHome({ HOME: user }, '~/.edu', cwd).EDU_HOME).toBe(join(user, '.edu'));
    expect(pinHome({ HOME: user }, '~\\.edu', cwd).EDU_HOME).toBe(join(user, '.edu'));
    expect(pinHome({ HOME: user }, '~', cwd).EDU_HOME).toBe(user);
    // Windows hosts may set USERPROFILE and no HOME.
    expect(pinHome({ USERPROFILE: user }, '~/.edu', cwd).EDU_HOME).toBe(join(user, '.edu'));
    expect(pinHome({ HOME: user }, join('rel', 'home'), cwd).EDU_HOME).toBe(join(cwd, 'rel', 'home'));
    expect(pinHome({ HOME: user, EDU_HOME: abs('old') }, abs('new'), cwd).EDU_HOME).toBe(abs('new'));
    expect(pinHome({ HOME: user, EDU_HOME: abs('old') }, undefined, cwd).EDU_HOME).toBe(abs('old'));
    expect(() => pinHome({}, '  ', cwd)).toThrow('--home needs a path');
  });

  it('serves the pinned home and checks --profile against it with EDU_HOME unset', async () => {
    const root = await dir();
    const home = join(root, 'pinned-home');
    const cwd = join(root, 'host-plugin-dir');
    await mkdir(home, { recursive: true });
    await mkdir(cwd, { recursive: true });
    const stripped: NodeJS.ProcessEnv = { HOME: join(root, 'user') };
    const launch = resolveMcpLaunch({ home, profile: ['personal'] }, { cwd, env: stripped });
    expect(stripped.EDU_HOME).toBeUndefined();
    expect(launch).toMatchObject({ transport: 'stdio', expectedProfile: 'personal', env: { EDU_HOME: home } });
    if (launch.transport !== 'stdio') throw new Error('expected stdio');
    const served = await loadSessionProfile({ env: launch.env });
    expect(served).toMatchObject({ id: 'personal', home });
    expect(() => assertExpectedProfile(served, launch.expectedProfile)).not.toThrow();

    const server = await createStdioServer(launch.options);
    const client = new Client({ name: 'codex', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b); await client.connect(a);
    try {
      const result = await client.callTool({ name: 'edu_remember', arguments: { tier: 'episodic', title: 'Pinned home note', body: 'x' } });
      expect(result.isError).not.toBe(true);
    } finally { await client.close(); }
    expect((await readdir(join(home, 'brain', '2-episodic'))).some(file => file.includes('pinned-home-note'))).toBe(true);

    await writeFile(join(home, 'profile.json'), JSON.stringify({ id: 'cheil', home, brain: join(home, 'brain'), remote: 'EduardoMCheil/cheil-vault' }));
    const cheil = await loadSessionProfile({ env: launch.env });
    expect(() => assertExpectedProfile(cheil, 'personal')).toThrow('--profile personal does not match the cheil profile');
    const pinnedCheil = resolveMcpLaunch({ home, profile: ['cheil'], http: true }, { cwd, env: stripped });
    expect(pinnedCheil.expectedProfile).toBe('cheil');
    expect(() => assertExpectedProfile(cheil, pinnedCheil.expectedProfile)).not.toThrow();
    expect(() => assertExpectedProfile(served, 'cheil')).toThrow('--profile cheil does not match the personal profile');
  });
});

describe('transport and policy flags', () => {
  const base = { cwd: abs('cwd'), env: { HOME: abs('u') } };

  it('keeps plain `edu mcp` on stdio with no policy', () => {
    const launch = resolveMcpLaunch({}, base);
    expect(launch.transport).toBe('stdio');
    expect(launch.options).not.toHaveProperty('policy');
    expect(resolveMcpLaunch({ profile: ['memory'], project: 'albert' }, base).options).toMatchObject({ toolProfile: 'memory', project: 'albert' });
  });

  it('defaults --http to 127.0.0.1:8787 semantics, read-only, with flags passed through', () => {
    const launch = resolveMcpLaunch({ http: true }, base);
    expect(launch).toMatchObject({ transport: 'http', options: { policy: { readonly: true }, allowRemote: false, allowCheilHttp: false } });
    expect(launch.options).not.toHaveProperty('host');
    expect(launch.options).not.toHaveProperty('port');
    const remote = resolveMcpLaunch({ http: true, host: '100.64.0.1', port: '9000', allowRemote: true, allowCheilHttp: true, instructions: 'rules.md', profile: ['cheil'] }, base);
    expect(remote).toMatchObject({ expectedProfile: 'cheil', options: { host: '100.64.0.1', port: 9000, allowRemote: true, allowCheilHttp: true, instructionsPath: join(abs('cwd'), 'rules.md') } });
  });

  it('refuses HTTP-only flags without --http and bad ports', () => {
    expect(() => resolveMcpLaunch({ host: '0.0.0.0' }, base)).toThrow('--host needs --http');
    expect(() => resolveMcpLaunch({ port: '1', allowRemote: true }, base)).toThrow('--port, --allow-remote need --http');
    expect(() => resolveMcpLaunch({ allowCheilHttp: true }, base)).toThrow('--allow-cheil-http needs --http');
    expect(() => resolveMcpLaunch({ corsOrigin: 'https://app.example' }, base)).toThrow('--cors-origin needs --http');
    const http = resolveMcpLaunch({ http: true, corsOrigin: 'https://app.example' }, base);
    expect(http.transport === 'http' && http.options.corsOrigin).toBe('https://app.example');
    for (const port of ['0', '65536', '80a', '-1']) expect(() => resolveMcpLaunch({ http: true, port }, base)).toThrow('--port must be an integer');
  });

  it('resolves read-only, read-write and write folders', () => {
    expect(resolvePolicy({ http: true }, {})).toEqual({ readonly: true });
    expect(resolvePolicy({ http: true, readwrite: true }, {})).toEqual({ readonly: false });
    expect(resolvePolicy({ http: true, readwrite: true, writeFolders: '2-episodic' }, {})).toEqual({ readonly: false, writeFolders: ['2-episodic'] });
    expect(resolvePolicy({ http: true, readwrite: true }, { EDU_MCP_WRITE_FOLDERS: '3-transitive' })).toEqual({ readonly: false, writeFolders: ['3-transitive'] });
    // The environment never loosens a read-only server, and never breaks one either.
    expect(resolvePolicy({ http: true }, { EDU_MCP_WRITE_FOLDERS: '3-transitive' })).toEqual({ readonly: true });
    expect(resolvePolicy({}, {})).toBeUndefined();
    expect(resolvePolicy({ readonly: true }, {})).toEqual({ readonly: true });
    expect(() => resolvePolicy({ readonly: true, readwrite: true }, {})).toThrow('not both');
    expect(() => resolvePolicy({ http: true, writeFolders: '2-episodic' }, {})).toThrow('--write-folders needs --readwrite');
    expect(() => resolvePolicy({ http: true, readwrite: true, writeFolders: '../x' }, {})).toThrow('".."');
    expect(resolvePolicy({ remote: '100.64.0.10' }, {})).toEqual({ readonly: true });
  });

  it('expands --remote <host> as a fail-closed HTTP shorthand and refuses invalid combinations', () => {
    const remote = resolveMcpLaunch({ remote: '100.64.0.10' }, base);
    expect(remote).toMatchObject({
      transport: 'http',
      options: { host: '100.64.0.10', allowRemote: true, remoteFlag: '--remote', allowCheilHttp: false, policy: { readonly: true } },
    });
    const ipv6 = resolveMcpLaunch({ remote: 'fd7a:115c:a1e0::1' }, base);
    expect(ipv6).toMatchObject({
      transport: 'http',
      options: { host: 'fd7a:115c:a1e0::1', allowRemote: true, remoteFlag: '--remote' },
    });
    const scopedIpv6 = resolveMcpLaunch({ remote: 'fe80::1%en0' }, base);
    expect(scopedIpv6).toMatchObject({
      transport: 'http',
      options: { host: 'fe80::1%en0', allowRemote: true, remoteFlag: '--remote' },
    });
    const bracketedIpv6 = resolveMcpLaunch({ remote: '[fd7a:115c:a1e0::1]' }, base);
    expect(bracketedIpv6).toMatchObject({
      transport: 'http',
      options: { host: 'fd7a:115c:a1e0::1', allowRemote: true, remoteFlag: '--remote' },
    });
    const bracketedScopedIpv6 = resolveMcpLaunch({ remote: '[fe80::1%en0]' }, base);
    expect(bracketedScopedIpv6).toMatchObject({
      transport: 'http',
      options: { host: 'fe80::1%en0', allowRemote: true, remoteFlag: '--remote' },
    });
    const rw = resolveMcpLaunch({ remote: '100.64.0.10', port: '9000', readwrite: true, writeFolders: '2-episodic', profile: ['personal'] }, base);
    expect(rw).toMatchObject({
      transport: 'http', expectedProfile: 'personal',
      options: { host: '100.64.0.10', port: 9000, allowRemote: true, remoteFlag: '--remote', allowCheilHttp: false, policy: { readonly: false, writeFolders: ['2-episodic'] } },
    });
    expect(() => resolveMcpLaunch({ remote: '   ' }, base)).toThrow('--remote needs a host address');
    expect(() => resolveMcpLaunch({ remote: '100.64.0.10', host: '0.0.0.0' }, base)).toThrow('not both');
    for (const wildcard of ['0', '0.0', '0.0.0', '0.0.0.0', '::', '[::]', '0:0:0:0:0:0:0:0', '::ffff:0.0.0.0', '::%0', '[::%0]', '::%en0', '0:0:0:0:0:0:0:0%eth0', '::ffff:0.0.0.0%0']) {
      expect(() => resolveMcpLaunch({ remote: wildcard }, base), wildcard).toThrow('refuses wildcard address');
    }
    for (const withPort of ['100.64.0.10:8787', 'edu.example.ts.net:9000', '[fd7a::1]:8787', '[fe80::1%en0]:8787']) {
      expect(() => resolveMcpLaunch({ remote: withPort }, base), withPort).toThrow('pass --port <n> separately');
    }
    for (const invalid of ['user@100.64.0.10', '100.64.0.10/mcp', '100.64.0.10?a=1', '100.64.0.10#frag', '100.64.0.10\\x', '100.64.0.10 extra', '100.64.0.10%0', 'fe80::1%', 'fe80::1%en0:9999', 'fe80::1%en0%1', 'fe80::1%en0|abc', '[::1', '::1]', '[100.64.0.10]', '[[::1]]']) {
      expect(() => resolveMcpLaunch({ remote: invalid }, base), invalid).toThrow('--remote takes a plain host or IP address');
    }
  });
});
