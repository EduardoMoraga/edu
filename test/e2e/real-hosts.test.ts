import { afterAll, expect } from 'vitest';
import { e2e, sandbox, type Sandbox } from './fixture.js';
import { call, httpClient, httpServer } from './mcp.js';

const requested = new Set(process.env.EDU_E2E_HOSTS?.split(',').map(host => host.trim()));
const hosts = ['claude', 'codex', 'agy', 'grok'] as const;
type Host = typeof hosts[number];
const matrix: { host: Host; os: string; scenario: string; status: 'pass' | 'fail' | 'skip'; reason?: string }[] = [];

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
      register(host, box, url);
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
