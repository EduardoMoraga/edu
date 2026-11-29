import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { captureContext, runCli } from '../test-support/cli.js';
import { resolveBrainLocations } from './locations.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'edu-home-walk-'));
  roots.push(root);
  return root;
}

it('stops at the account home brain when HOME and EDU_HOME point at a temp home', async () => {
  const root = await tempRoot();
  const account = join(root, 'account');
  await mkdir(join(account, '.edu'), { recursive: true });
  await mkdir(join(account, 'Projects', 'edu-bot'), { recursive: true });
  const temp = join(root, 'smoke', 'home');
  const locations = await resolveBrainLocations(join(account, 'Projects', 'edu-bot'), { HOME: temp, EDU_HOME: join(temp, '.edu') }, { accountHome: () => account });
  expect(locations).toEqual([{ scope: 'global', root: join(temp, '.edu') }]);
});

it('keeps a project brain that sits below the account home', async () => {
  const root = await tempRoot();
  const account = join(root, 'account');
  await mkdir(join(account, '.edu'), { recursive: true });
  await mkdir(join(account, 'Projects', 'app', '.edu'), { recursive: true });
  const locations = await resolveBrainLocations(join(account, 'Projects', 'app'), { EDU_HOME: join(root, 'cheil') }, { accountHome: () => account });
  expect(locations).toEqual([
    { scope: 'project', root: join(account, 'Projects', 'app', '.edu') },
    { scope: 'global', root: join(root, 'cheil') },
  ]);
});

it('writes a cheil note into the cheil home, not into the personal ~/.edu above the cwd', async () => {
  const c = await captureContext();
  roots.push(join(c.dirs.cwd, '..'));
  const personal = join(c.dirs.home, '.edu');
  const cheil = join(c.dirs.home, '.edu-cheil');
  const project = join(c.dirs.home, 'Projects', 'edu-bot');
  await mkdir(join(personal, 'brain'), { recursive: true });
  await mkdir(project, { recursive: true });
  c.ctx.env.EDU_HOME = cheil;

  await runCli(c, ['init', '--global']);
  await runCli(c, ['--cwd', project, 'brain', 'remember', 'Reports use ISO dates', '--kind', 'decision', '--body', 'fixture']);

  expect(c.exitCode ?? 0, c.stderr.join('\n')).toBe(0);
  expect(existsSync(join(cheil, 'brain', '3-transitive', 'D-reports-use-iso-dates.md'))).toBe(true);
  expect(await readdir(join(personal, 'brain'))).toEqual([]);
});
