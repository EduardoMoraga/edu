import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openBrain } from '../../src/brain/index.js';
import { createCrewStore, type CrewStore } from '../../src/crew/store.js';
import {
  approvable,
  eduArgs,
  eduFailed,
  eduFrom,
  eduLoading,
  eduMissing,
  failureReason,
  isJobRef,
  plainArgv,
  unknownOption,
  verdictArgs,
} from '../../templates/claude-mod/deck-edu.ts';

/**
 * The Deck pane runs `edu` and feeds what it prints to deck-edu.ts. This drives the built `dist/cli.js` the same
 * way, in a sandbox, so the contract between the shipped CLI and the pane is checked without Claude Code.
 */
const CLI = join(import.meta.dirname, '..', '..', 'dist', 'cli.js');
const real = (path: string) => realpathSync.native(path);
const lf = (text: string) => text.replace(/\r\n/g, '\n');

interface Run { status: number | null; stdout: string; stderr: string }

let base = '';
let project = '';
let env: NodeJS.ProcessEnv = {};
let store: CrewStore;
let jobId = '';
let shortId = '';
let requestId = '';

function edu(args: readonly string[], input?: string): Run {
  const run = spawnSync(process.execPath, [CLI, ...args], { cwd: project, env, input, encoding: 'utf8', timeout: 30_000 });
  if (run.error) throw run.error;
  return { status: run.status, stdout: lf(run.stdout), stderr: lf(run.stderr) };
}

function pane(sessionId?: string, withSession = false): ReturnType<typeof eduFrom> {
  const args = eduArgs(sessionId, withSession);
  expect(plainArgv(args)).toBe(true);
  const run = edu(args);
  expect(run.status, run.stderr).toBe(0);
  return eduFrom(run.stdout, Date.now());
}

beforeAll(() => {
  if (!existsSync(CLI)) throw new Error(`${CLI} is missing: run "npm run build" before the journey`);
  base = real(mkdtempSync(join(tmpdir(), 'edu-journey-')));
  project = join(base, 'project');
  const home = join(base, 'home');
  const bin = join(base, 'bin');
  for (const dir of [project, home, bin]) mkdirSync(dir);
  const system = ['SystemRoot', 'TEMP', 'TMP'].flatMap(key => (process.env[key] === undefined ? [] : [[key, process.env[key]]]));
  env = {
    ...Object.fromEntries(system),
    HOME: home,
    USERPROFILE: home,
    EDU_HOME: join(base, 'edu-home'),
    EDU_CEILING_DIRECTORIES: base,
    NO_COLOR: '1',
    PATH: bin,
  };
  store = createCrewStore(join(project, '.edu'), { globalRoot: join(base, 'edu-home') });
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true, maxRetries: 5 });
});

describe('Edu Deck journey: dist/cli.js read through deck-edu.ts', () => {
  it('reads the brain and a job waiting for approval', async () => {
    expect(edu(['init', '--global']).status).toBe(0);
    expect(edu(['init']).status).toBe(0);
    const titles = ['Prefer small pull requests', 'Ship the Deck behind a flag', 'Reviews finish faster with context'];
    for (const [index, kind] of (['lesson', 'decision', 'hypothesis'] as const).entries()) {
      expect(edu(['brain', 'remember', titles[index]!, '--kind', kind]).status).toBe(0);
    }
    const proposal = await openBrain([{ scope: 'project', root: join(project, '.edu') }])
      .proposeCanonical({ tier: 'canonical', kind: 'standard', title: 'Review every pull request', body: 'Every change is reviewed before it merges.' });
    const job = await store.create({ cli: 'claude', task: 'Ship the journey', goal: 'Ship the journey', kind: 'orchestration', mode: 'headless', cwd: project, autonomy: 'auto' });
    const gated = await store.openApproval(job.id, { title: 'Run the plan?', unregisteredChecks: ['node scripts/verify.mjs'] });
    jobId = job.id;
    shortId = job.id.slice(0, 8);
    requestId = gated.approval!.requestId;
    expect(isJobRef(shortId)).toBe(true);

    const deck = pane();
    expect(deck.state).toBe('ready');
    expect(deck.scope).toBe('project');
    expect(real(deck.project!.root)).toBe(project);
    expect(deck.brain).toEqual({ canonical: 0, proposed: 1, toApprove: 1, episodic: 0, transitive: 3, lessons: 1 });
    expect(deck.recent.map(note => note.title)).toEqual(expect.arrayContaining([...titles, proposal.meta.title]));
    expect(deck.approvals).toBe(1);
    expect(deck.jobs).toHaveLength(1);
    const [waiting] = deck.jobs;
    expect(waiting).toMatchObject({ id: shortId, cli: 'claude', task: 'Ship the journey', status: 'awaiting-approval', requestId, unregisteredChecks: ['node scripts/verify.mjs'] });
    expect(approvable(waiting!)).toBe(true);
  });

  it('records a reject from the pane for the gate it showed, and refuses it once decided', async () => {
    const args = verdictArgs(shortId, 'reject', requestId);
    expect(plainArgv(args)).toBe(true);
    const verdict = edu(args);
    expect(verdict.status, verdict.stderr).toBe(0);

    await expect(store.takeDecision(jobId)).resolves.toEqual({ approve: false, by: 'deck' });
    const deck = pane();
    expect(deck.approvals).toBe(0);
    expect(deck.jobs[0]).toMatchObject({ id: shortId, status: 'running' });
    expect(deck.jobs[0]).not.toHaveProperty('requestId');
    expect(approvable(deck.jobs[0]!)).toBe(false);

    const stale = edu(verdictArgs(shortId, 'approve', requestId));
    expect(stale.status).toBe(1);
    expect(failureReason({ exitCode: 1, stdout: stale.stdout, stderr: stale.stderr })).toMatch(/not awaiting approval/);
  });

  it('reads the Edu session a host opened, and says so when there is none', () => {
    expect(pane().sessionKnown).toBe(false);
    const sessionId = randomUUID();
    const start = edu(['hook', 'session-start'], JSON.stringify({ session_id: sessionId, source: 'startup', cwd: project, hook_event_name: 'SessionStart' }));
    expect(start.status, start.stderr).toBe(0);
    const noteId = /Edu session id: (\S+)/.exec(start.stdout)?.[1];
    expect(noteId).toBeTruthy();

    const open = pane(sessionId, true);
    expect(open.sessionKnown).toBe(true);
    expect(open.session).toMatchObject({ id: noteId, status: 'open-session' });
    expect(open.brain?.episodic).toBe(1);

    const unknown = pane(randomUUID(), true);
    expect(unknown.sessionKnown).toBe(true);
    expect(unknown.session).toBeUndefined();
  });

  it('tells a missing edu from one that does not know an option', () => {
    const missing = spawnSync('edu', eduArgs(undefined, false), { cwd: project, env, encoding: 'utf8' });
    expect(missing.error).toMatchObject({ code: 'ENOENT' });
    const gone = eduMissing(eduLoading(), Date.now(), missing.error?.message);
    expect(gone.state).toBe('missing');
    expect(gone.error).toContain('ENOENT');

    const flag = ['deck', '--json', '--not-an-option'];
    expect(plainArgv(flag)).toBe(true);
    const unknownFlag = edu(flag);
    expect(unknownFlag.status).toBe(1);
    expect(unknownOption(unknownFlag.stderr)).toBe(true);
    const failed = eduFailed(eduLoading(), failureReason({ exitCode: 1, stdout: unknownFlag.stdout, stderr: unknownFlag.stderr }), Date.now());
    expect(failed).toMatchObject({ state: 'failed', error: expect.stringContaining('--not-an-option') });

    const noValue = edu(['deck', '--json', '--session']);
    expect(noValue.status).toBe(1);
    expect(unknownOption(noValue.stderr)).toBe(false);
  });
});
