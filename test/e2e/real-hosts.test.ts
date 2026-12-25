import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { afterAll, expect } from 'vitest';
import { e2e, sandbox, type Sandbox } from './fixture.js';
import { call, httpClient, httpServer } from './mcp.js';

const requested = new Set(process.env.EDU_E2E_HOSTS?.split(',').map(host => host.trim()));
const hosts = ['claude', 'codex', 'agy', 'grok'] as const;
type Host = typeof hosts[number];
const matrix: { host: Host; os: string; scenario: string; status: 'pass' | 'fail' | 'skip'; reason?: string }[] = [];

function configPath(host: Host, home: string, env: NodeJS.ProcessEnv) {
  switch (host) {
    case 'claude': return join(env.CLAUDE_CONFIG_DIR || home, '.claude.json');
    case 'codex': return join(env.CODEX_HOME || join(home, '.codex'), 'config.toml');
    case 'agy': return join(env.GEMINI_CLI_HOME || home, '.gemini', 'config', 'mcp_config.json');
    case 'grok': return join(env.GROK_HOME || join(home, '.grok'), 'config.toml');
  }
}

// Check both default and overridden locations without opening any caller config or logging its contents.
function callerConfigs(host: Host) {
  const paths = new Set([configPath(host, homedir(), {}), configPath(host, homedir(), process.env)]);
  return [...paths].map(file => {
    const info = statSync(file, { bigint: true, throwIfNoEntry: false });
    return info && [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs];
  });
}

function register(host: Host, box: Sandbox, url: URL) {
  const name = 'edu-e2e';
  const mcp = (...args: string[]) => box.run(host, ['mcp', ...args]);
  switch (host) {
    case 'claude': {
      mcp('add', '--transport', 'http', name, url.href);
      const details = mcp('get', name);
      expect(details).toContain(url.href);
      expect(details).toMatch(/Status: .*Connected/);
      break;
    }
    case 'grok':
      mcp('add', '--transport', 'http', name, url.href);
      expect(mcp('list')).toContain(url.href);
      expect(mcp('list-tools', name)).toContain('edu_brief');
      break;
    case 'codex':
      mcp('add', name, '--url', url.href);
      expect(JSON.parse(mcp('get', name, '--json'))).toMatchObject({
        name, enabled: true, transport: { type: 'streamable_http', url: url.href },
      });
      break;
    case 'agy': {
      mcp('add', '--type', 'http', name, url.href);
      const row = mcp('list').split('\n').find(line => line.includes(name));
      expect(row).toContain('enabled');
      expect(row).toContain(url.href);
    }
  }
}

for (const host of hosts) {
  e2e(`${host} registers the isolated HTTP server`, async ({ skip }) => {
    const scenario = host === 'claude' ? 'mcp get health' : host === 'grok' ? 'mcp list-tools' : 'registration + SDK brief';
    const row = { host, os: process.platform, scenario };
    if (!requested.has(host)) {
      matrix.push({ ...row, status: 'skip', reason: 'not requested' });
      return skip('not requested');
    }
    const box = sandbox();
    const config = configPath(host, box.env.HOME!, box.env);
    expect(config.startsWith(box.root + sep)).toBe(true);
    expect(existsSync(config)).toBe(false);
    const before = callerConfigs(host);
    try {
      box.run(host, ['--version']);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        matrix.push({ ...row, status: 'skip', reason: 'not on PATH' });
        return skip('not on PATH');
      }
      matrix.push({ ...row, status: 'fail' });
      throw error;
    }
    try {
      const url = await httpServer(box);
      try { register(host, box, url); }
      finally { expect(callerConfigs(host)).toEqual(before); }
      expect(realpathSync.native(config).startsWith(box.root + sep)).toBe(true);
      const saved = readFileSync(config, 'utf8');
      expect(saved).toContain('edu-e2e');
      expect(saved).toContain(url.href);
      expect(await call(await httpClient(url), 'edu_brief')).toContain('amber lighthouse');
      matrix.push({ ...row, status: 'pass' });
    } catch (error) {
      matrix.push({ ...row, status: 'fail' });
      throw error;
    }
  });
}

afterAll(() => {
  if (matrix.length) console.log(JSON.stringify({ hosts: matrix }));
});
