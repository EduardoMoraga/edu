import { randomUUID } from 'node:crypto';
import { readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, onTestFinished } from 'vitest';
import { cli, e2e, sandbox, type Sandbox } from './fixture.js';
import { call, remember, stdio, verifyNote } from './mcp.js';

e2e('four simultaneous writers leave four distinct, readable notes', async () => {
  const box = sandbox();
  const titles = ['SwarmQuartz', 'SwarmJasper', 'SwarmAgate', 'SwarmTopaz'];
  // Finish all four handshakes before releasing the writes to separate processes.
  const writers = await Promise.all(titles.map(title => stdio(box, [], title)));
  const ids = await Promise.all(writers.map((client, i) => remember(client, titles[i]!)));
  await Promise.all(writers.map(client => client.close()));
  expect(new Set(ids).size).toBe(4);
  expect(readdirSync(join(box.brain, '2-episodic')).filter(file => file.endsWith('.md'))).toHaveLength(4);

  const reader = await stdio(box, ['--readonly']);
  const hits = await call(reader, 'edu_recall', { query: 'Payload' });
  expect(hits.split('\n').map(line => line.split(' ')[0]).sort()).toEqual([...ids].sort());
  for (const [i, title] of titles.entries()) await verifyNote(reader, title, ids[i]!);
});

function machine() {
  const box = sandbox();
  Object.assign(box.env, {
    GIT_AUTHOR_NAME: 'Eduardo Moraga', GIT_COMMITTER_NAME: 'Eduardo Moraga',
    GIT_AUTHOR_EMAIL: 'eduardo.moraga.o@gmail.com', GIT_COMMITTER_EMAIL: 'eduardo.moraga.o@gmail.com',
    GIT_CONFIG_GLOBAL: join(box.root, 'gitconfig'),
  });
  return box;
}

function sync(box: Sandbox, host: string) {
  const result = box.run(process.execPath, [cli, 'sync', '--cloud', '--vault', box.brain, '--host', host, '--json']);
  expect(JSON.parse(result)).toMatchObject({ state: 'ok', conflictCopies: [] });
}

// Only the opt-in test may contact a remote. Never clone its default branch.
function emptyRemote(remote: string, a: Sandbox, b: Sandbox) {
  const url = isAbsolute(remote) ? pathToFileURL(remote) : new URL(remote);
  if (!['https:', 'ssh:', 'file:'].includes(url.protocol) || url.password || url.search || url.hash ||
      (url.protocol === 'https:' && url.username) || /cheil|edu-vault/i.test(decodeURIComponent(url.href))) {
    throw new Error('Use a disposable remote without embedded credentials');
  }
  if (url.protocol === 'file:') {
    const path = fileURLToPath(url);
    const rel = relative(realpathSync(tmpdir()), realpathSync(path));
    if (!rel || rel.startsWith('..') || isAbsolute(rel) ||
        a.run('git', ['rev-parse', '--is-bare-repository'], path) !== 'true') {
      throw new Error('Local remotes must be bare repositories under the system temp directory');
    }
  }
  if (url.protocol === 'ssh:') {
    // SSH otherwise looks up configuration and identity files via the OS account.
    for (const { env } of [a, b]) {
      if (process.env.SSH_AUTH_SOCK) env.SSH_AUTH_SOCK = process.env.SSH_AUTH_SOCK;
      writeFileSync(join(env.HOME!, 'known_hosts'), process.env.EDU_E2E_GIT_KNOWN_HOSTS ?? '');
      env.GIT_SSH_COMMAND = 'ssh -F none -o BatchMode=yes -o IdentityFile=none -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$HOME/known_hosts"';
    }
  }
  if (a.run('git', ['ls-remote', '--refs', url.href])) throw new Error('EDU_E2E_GIT_REMOTE must be empty');
  return url.href;
}

async function roundTrip(remote?: string) {
  const a = machine();
  const b = machine();
  const branch = 'edu-e2e-' + randomUUID();
  const origin = remote ? emptyRemote(remote, a, b) : join(a.root, 'bare.git');
  const git = (...args: string[]) => a.run('git', args);
  if (!remote) git('init', '--bare', origin);
  git('init', '-b', branch);
  writeFileSync(join(a.cwd, '.gitignore'), '.edu-local/\n');
  git('add', '.gitignore');
  git('commit', '-m', 'test: seed disposable brain');
  git('push', origin, branch);
  if (remote) onTestFinished(() => { git('push', origin, '--delete', branch); });
  for (const box of [a, b]) {
    box.run('git', ['clone', '--single-branch', '--branch', branch, origin, box.brain]);
  }

  const first = await stdio(a);
  const outbound = await remember(first, 'Outwardbound');
  await first.close();
  sync(a, 'alpha');
  sync(b, 'beta');
  const second = await stdio(b);
  await verifyNote(second, 'Outwardbound', outbound);
  const reply = await remember(second, 'Homewardbound');
  await second.close();
  sync(b, 'beta');
  sync(a, 'alpha');
  const reader = await stdio(a, ['--readonly']);
  await verifyNote(reader, 'Outwardbound', outbound);
  await verifyNote(reader, 'Homewardbound', reply);
  expect(a.run('git', ['rev-parse', 'HEAD'], a.brain)).toBe(b.run('git', ['rev-parse', 'HEAD'], b.brain));
}

e2e('edu sync exchanges notes in both directions via a local bare repository', () => roundTrip());

const remote = process.env.EDU_E2E_GIT_REMOTE?.trim();
if (remote) e2e('edu sync exchanges notes via the requested empty remote', () => roundTrip(remote));
