import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { openBrain } from '../brain/index.js';
import { isInside } from '../brain/location.js';
import { resetNoteCache } from '../brain/store.js';
import { profilePathGuard } from '../cli/commands/mcp.js';
import type { BrainLocation } from '../core/contracts.js';
import type { HerdrRunner } from '../crew/herdr.js';
import { createCrewStore } from '../crew/store.js';
import { loadSessionProfile } from '../profile/profile.js';
import { startHttpServer, type HttpServerOptions, type RunningHttpServer } from './http.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const step of cleanup.splice(0).reverse()) await step(); });

/** A temp tree with a personal home, a plain work folder and a folder that stands for another profile's data. */
async function tree() {
  const root = await mkdtemp(join(tmpdir(), 'edu-mcp-guards-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'edu-home');
  const work = join(root, 'work');
  const foreign = join(root, 'cheil-zone');
  for (const dir of [home, work, foreign]) await mkdir(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = { EDU_HOME: home, HOME: root };
  // Stands in for pathBelongsToOtherProfile, which only recognizes C:\Cheil: on every OS this marks the foreign folder,
  // as spelled and as resolved (macOS temp folders live under /var, a link to /private/var).
  const foreignReal = await realpath(foreign);
  const isForeignPath = (path: string) => isInside(foreign, path) || isInside(foreignReal, path);
  return { root, home, work, foreign, env, isForeignPath };
}

async function options(given: Partial<HttpServerOptions> & { env: NodeJS.ProcessEnv; cwd: string; isForeignPath: HttpServerOptions['isForeignPath'] }): Promise<HttpServerOptions> {
  return { port: 0, policy: { readonly: true }, profile: await loadSessionProfile({ env: given.env }), ...given };
}

async function start(given: Parameters<typeof options>[0]): Promise<RunningHttpServer> {
  const running = await startHttpServer(await options(given));
  cleanup.push(() => running.close());
  return running;
}

/** Every entry under `dir` (symlinks not followed) with its kind, size, mtime and content hash. */
async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (current: string) => {
    for (const name of await readdir(current)) {
      const path = join(current, name);
      const info = await lstat(path);
      const key = relative(dir, path).replace(/\\/g, '/');
      if (info.isSymbolicLink()) out.set(key, `link:${await readlink(path)}`);
      else if (info.isDirectory()) { out.set(key, 'dir'); await walk(path); }
      else out.set(key, `file:${info.size}:${info.mtimeMs}:${createHash('sha256').update(await readFile(path)).digest('hex')}`);
    }
  };
  await walk(dir);
  return out;
}

const link = (target: string, path: string) => symlink(target, path, process.platform === 'win32' ? 'junction' : 'dir');
/** Removes a link itself, never what it points to (rmdir drops a Windows junction; unlink a POSIX symlink). */
const unlinkDir = (path: string) => process.platform === 'win32' ? rmdir(path) : unlink(path);

describe('edu mcp --http keeps every served brain inside the served profile', () => {
  const refused = /Refusing to serve the (project|global) brain over HTTP: it belongs to another profile than personal/;

  it('refuses a launch directory inside another profile, before creating anything', async () => {
    const t = await tree();
    await mkdir(join(t.foreign, '.edu'));
    const cwd = join(t.foreign, 'sub');
    await mkdir(cwd);
    const before = await snapshot(t.root);
    await expect(startHttpServer(await options({ env: t.env, cwd, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
    await expect(startHttpServer(await options({ env: t.env, cwd, isForeignPath: t.isForeignPath, policy: { readonly: false } }))).rejects.toThrow(refused);
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('refuses an explicit --project inside another profile, and never creates a project brain', async () => {
    const t = await tree();
    await mkdir(join(t.foreign, '.edu'));
    const before = await snapshot(t.root);
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, project: t.foreign, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
    // HTTP never creates a workspace brain: a folder without .edu is refused rather than initialized.
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, project: t.work, isForeignPath: t.isForeignPath, policy: { readonly: false } })))
      .rejects.toThrow('Not an Edu workspace');
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('follows a symlink or junction from a workspace .edu into another profile', async () => {
    const t = await tree();
    await mkdir(join(t.foreign, 'real-edu'));
    await link(join(t.foreign, 'real-edu'), join(t.work, '.edu'));
    const before = await snapshot(t.root);
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
    await expect(startHttpServer(await options({ env: t.env, cwd: t.root, project: t.work, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('follows a linked brain folder, even one that does not exist yet behind the link', async () => {
    const t = await tree();
    await mkdir(join(t.work, '.edu'));
    await link(t.foreign, join(t.work, '.edu', 'brain'));
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
    // A linked global home is checked the same way.
    const linkedHome = join(t.root, 'linked-home');
    await link(t.foreign, linkedHome);
    await expect(startHttpServer(await options({ env: { ...t.env, EDU_HOME: linkedHome }, cwd: t.root, isForeignPath: t.isForeignPath }))).rejects.toThrow(refused);
  });

  it('refuses a served brain that declares another profile in its profile.json', async () => {
    const t = await tree();
    await mkdir(join(t.work, '.edu'));
    await writeFile(join(t.work, '.edu', 'profile.json'), JSON.stringify({ id: 'cheil' }));
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: () => false }))).rejects.toThrow(refused);
    await writeFile(join(t.work, '.edu', 'profile.json'), '{not json');
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: () => false }))).rejects.toThrow(refused);
  });

  it('refuses an --instructions file from another profile, and a missing path guard', async () => {
    const t = await tree();
    const file = join(t.foreign, 'rules.md');
    await writeFile(file, 'secret rules');
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath, instructionsPath: file }))).rejects.toThrow('the --instructions file');
    await expect(startHttpServer({ ...(await options({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath })), isForeignPath: undefined } as unknown as HttpServerOptions))
      .rejects.toThrow('needs the profile path guard');
  });

  it('serves a workspace that belongs to the profile', async () => {
    const t = await tree();
    await mkdir(join(t.work, '.edu'));
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath });
    expect(running.profile.id).toBe('personal');
  });

  it('refuses a workspace brain linked into another profile\'s home with the real CLI guard (POSIX: no Cheil root)', async () => {
    const t = await tree();
    const cheilHome = join(t.root, 'cheil-home');
    await mkdir(join(cheilHome, 'brain', '3-transitive'), { recursive: true });
    await writeFile(join(cheilHome, 'profile.json'), JSON.stringify({ id: 'cheil', home: cheilHome, brain: join(cheilHome, 'brain'), remote: 'EduardoMCheil/cheil-vault' }));
    const guard = await profilePathGuard(await loadSessionProfile({ env: t.env }));
    // The real personal guard only knows C:\Cheil, so on POSIX the other home's profile.json is what refuses.
    expect(guard(cheilHome)).toBe(process.platform === 'win32' && /^c:\\cheil/i.test(cheilHome));
    await mkdir(join(t.work, '.edu'));
    await link(join(cheilHome, 'brain'), join(t.work, '.edu', 'brain'));
    const before = await snapshot(t.root);
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: guard }))).rejects.toThrow(refused);
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: guard, policy: { readonly: false } }))).rejects.toThrow(refused);
    expect(await snapshot(t.root)).toEqual(before);
    // Linked deeper, into one tier of that brain, the home is still found among the ancestors.
    await unlinkDir(join(t.work, '.edu', 'brain'));
    await link(join(cheilHome, 'brain', '3-transitive'), join(t.work, '.edu', 'brain'));
    await expect(startHttpServer(await options({ env: t.env, cwd: t.work, isForeignPath: guard }))).rejects.toThrow(refused);
    // The global home itself linked to the other home's brain is refused too.
    await expect(startHttpServer(await options({ env: { ...t.env, EDU_HOME: join(t.work, '.edu', 'brain') }, cwd: t.root, isForeignPath: guard }))).rejects.toThrow(refused);
  });

  it('ignores a profile.json of another tool in an enclosing folder', async () => {
    const t = await tree();
    await writeFile(join(t.root, 'profile.json'), JSON.stringify({ name: 'some app', theme: 'dark' }));
    await mkdir(join(t.work, '.edu'));
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: await profilePathGuard(await loadSessionProfile({ env: t.env })) });
    expect(running.profile.id).toBe('personal');
  });

  it('recognizes the profile home in its resolved form (Windows short names, junctions) without admitting anything else', async () => {
    const short = 'C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\edu-x\\edu-home';
    const long = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\edu-x\\edu-home';
    const cheil = { id: 'cheil' as const, home: short, brain: `${short}\\brain`, remote: 'EduardoMCheil/cheil-vault' as const };
    const physical = async (path: string) => path.replace(short, long);
    const guard = await profilePathGuard(cheil, physical);
    expect(guard(`${long}\\brain`)).toBe(false);
    expect(guard(long)).toBe(false);
    expect(guard(`${short}\\brain`)).toBe(false);
    expect(guard('C:\\Cheil\\_CONOCIMIENTO')).toBe(false);
    expect(guard('C:\\Users\\runneradmin\\personal\\.edu')).toBe(true);
    expect(guard('D:\\edu-home\\brain')).toBe(true);
    // Without the resolved form, the long path of the profile's own home reads as another profile's: the CI failure.
    expect((await profilePathGuard(cheil, async path => path))(`${long}\\brain`)).toBe(true);
    // Personal stays a pure Cheil-root rule, whatever the home resolves to.
    const personal = await profilePathGuard({ id: 'personal', home: short, brain: `${short}\\brain`, remote: 'EduardoMoraga/edu-vault' }, async () => 'C:\\Cheil\\trick');
    expect(personal('C:\\Cheil\\trick\\brain')).toBe(true);
  });

  it('builds the CLI guard from the profile rules', async () => {
    const personal = { id: 'personal' as const, home: 'D:\\Users\\edu\\.edu', brain: 'D:\\Users\\edu\\.edu\\brain', remote: 'EduardoMoraga/edu-vault' as const };
    const guard = await profilePathGuard(personal, async path => path);
    expect(guard('C:\\Cheil\\_CONOCIMIENTO\\brain')).toBe(true);
    expect(guard('c:/cheil/vault')).toBe(true);
    expect(guard('D:\\Users\\edu\\.edu\\brain')).toBe(false);
    expect(guard('/Users/edu/.edu/brain')).toBe(false);
    const cheil = await profilePathGuard({ id: 'cheil', home: 'C:\\Cheil\\.edu', brain: 'C:\\Cheil\\.edu\\brain', remote: 'EduardoMCheil/cheil-vault' }, async path => path);
    expect(cheil('C:\\Cheil\\.edu\\brain')).toBe(false);
    expect(cheil('D:\\Users\\edu\\.edu\\brain')).toBe(true);
  });
});

describe('edu mcp --http --readonly has no side effects', () => {
  async function populated() {
    const t = await tree();
    const location: BrainLocation = { scope: 'global', root: t.home };
    const brain = openBrain([location]);
    await brain.init(location);
    const lesson = await brain.write({ tier: 'transitive', kind: 'lesson', band: 'verified', title: 'Pricing uses ISO dates', body: 'Reports use ISO dates.' });
    await brain.write({ tier: 'transitive', kind: 'commitment', band: 'inferred', title: 'Ship the report', body: 'Due soon.', due: '2027-01-10' });
    await brain.write({ tier: 'episodic', title: 'Pricing review', body: 'We reviewed pricing.' });
    await brain.proposeCanonical({ tier: 'canonical', kind: 'standard', title: 'Cite note ids', body: 'Always.' });
    // An expired pane job: running, 1-minute timeout, created an hour ago.
    const store = createCrewStore(t.home);
    const job = await store.create({ cli: 'claude', task: 'Pane work', mode: 'pane', cwd: t.work, autonomy: 'ask', timeoutMinutes: 1 });
    await store.update(job.id, { status: 'running', paneId: 'pane-7', agentName: 'edu-y' });
    const jobFile = join(t.home, 'crew', `${job.id}.json`);
    const record = JSON.parse(await readFile(jobFile, 'utf8')) as Record<string, unknown>;
    await writeFile(jobFile, `${JSON.stringify({ ...record, createdAt: new Date(Date.now() - 60 * 60_000).toISOString() }, null, 2)}\n`);
    // Act like a fresh server process: no in-process or on-disk note cache, so a listing would save one.
    resetNoteCache();
    await rm(join(t.home, '.edu-local'), { recursive: true, force: true });
    const calls: string[][] = [];
    const runner: HerdrRunner = async args => { calls.push(args); return { stdout: JSON.stringify({ result: { agent: { agent_status: 'working' } } }), stderr: '' }; };
    return { ...t, lesson, job, jobFile, calls, crewOptions: { herdr: { runner, env: { HERDR_ENV: '1' }, hasBinary: async () => true } } };
  }

  async function client(url: string) {
    const c = new Client({ name: 'readonly-contract', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(url)));
    cleanup.push(() => c.close());
    return async (name: string, args: Record<string, unknown> = {}) => {
      const result = await c.callTool({ name, arguments: args });
      return { error: result.isError === true, text: (result.content as { text: string }[]).map(item => item.text).join('') };
    };
  }

  it('writes nothing and closes no pane on a populated brain with an expired crew job', async () => {
    const t = await populated();
    const before = await snapshot(t.root);
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath, crewOptions: t.crewOptions });
    const call = await client(running.url);

    for (const [name, args] of [
      ['edu_brief', {}], ['edu_recall', { query: 'pricing ISO dates' }], ['edu_read', { id: t.lesson.meta.id }],
      ['edu_commitments', {}], ['edu_projects', {}], ['edu_capabilities', {}], ['edu_route', { task: 'review a pull request' }],
      ['edu_crew_artifact', { jobId: t.job.id, kind: 'output' }],
    ] as const) {
      const result = await call(name, args);
      expect(result.error, `${name}: ${result.text}`).toBe(false);
    }
    expect((await call('edu_recall', { query: 'pricing ISO dates' })).text).toContain(t.lesson.meta.id);
    for (const name of ['edu_crew_status', 'edu_crew_result'] as const) {
      const result = await call(name, { jobId: t.job.id });
      expect(result.error, name).toBe(true);
      expect(result.text).toContain('refreshes crew jobs as it reads');
    }
    expect((await call('edu_crew_status')).error).toBe(true);
    for (const [name, args] of [['edu_remember', { tier: 'episodic', title: 'x', body: 'x' }], ['edu_session_open', { title: 'x' }], ['edu_crew_cancel', { jobId: t.job.id }]] as const) {
      expect((await call(name, args)).text, name).toContain('read-only');
    }
    await running.close();

    expect(t.calls).toEqual([]);
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('control: the same job really is expired, so a read-write server refreshing it closes its pane', async () => {
    const t = await populated();
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath, crewOptions: t.crewOptions, policy: { readonly: false } });
    const call = await client(running.url);
    expect((await call('edu_crew_status', { jobId: t.job.id })).text).toContain('"status":"failed"');
    expect(t.calls).toContainEqual(['pane', 'close', 'pane-7']);
  });

  it('starts on an empty home without creating a brain', async () => {
    const t = await tree();
    const before = await snapshot(t.root);
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath });
    const call = await client(running.url);
    expect((await call('edu_brief')).error).toBe(false);
    expect((await call('edu_recall', { query: 'anything' })).error).toBe(false);
    await running.close();
    expect(await snapshot(t.root)).toEqual(before);
  });

  it('--write-folders also refuses the refreshing crew reads', async () => {
    const t = await populated();
    const running = await start({ env: t.env, cwd: t.work, isForeignPath: t.isForeignPath, crewOptions: t.crewOptions, policy: { readonly: false, writeFolders: ['2-episodic'] } });
    const call = await client(running.url);
    expect((await call('edu_crew_status', { jobId: t.job.id })).text).toContain('a --write-folders server never does');
    expect(t.calls).toEqual([]);
  });
});
