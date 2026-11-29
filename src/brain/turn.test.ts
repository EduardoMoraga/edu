import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openBrain } from './brain.js';
import { turnLockDir, withTurn, withTurns, type TurnOwner } from './note-lock.js';

const dirs: string[] = [];
async function temp() { const path = await mkdtemp(join(tmpdir(), 'edu-turn-')); dirs.push(path); return path; }
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** A promise settled from outside, to hold a turn for as long as a test needs. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>(resolve => { open = resolve; });
  return { opened, open };
}
/** The next waiter reads the clock once for its deadline, then finds it 20 s later: past the 15 s wait, inside the 30 s stale age. */
function waitExpires() {
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValueOnce(now).mockReturnValue(now + 20_000);
}
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid!;
const owned = async (brain: string) => JSON.parse(await readFile(join(turnLockDir(brain), 'owner'), 'utf8')) as TurnOwner;
async function plantTurn(brain: string, owner: Partial<TurnOwner>, ageMs: number) {
  const lock = turnLockDir(brain);
  await mkdir(lock, { recursive: true });
  await writeFile(join(lock, 'owner'), JSON.stringify({ agent: 'claude', host: 'elsewhere', at: new Date().toISOString(), ...owner }));
  const old = new Date(Date.now() - ageMs);
  await utimes(lock, old, old);
}

describe('withTurn', () => {
  it('makes the second agent wait for the first, then run', async () => {
    const brain = await temp();
    const events: string[] = [];
    const release = gate();
    const first = withTurn(brain, 'claude', async () => { events.push('claude in'); await release.opened; events.push('claude out'); });
    await vi.waitFor(() => expect(events).toEqual(['claude in']));
    const second = withTurn(brain, 'codex', async () => { events.push('codex in'); });
    await sleep(100);
    expect(events).toEqual(['claude in']);
    release.open();
    await Promise.all([first, second]);
    expect(events).toEqual(['claude in', 'claude out', 'codex in']);
    await expect(stat(turnLockDir(brain))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('records who holds the turn', async () => {
    const brain = await temp();
    let seen: TurnOwner | undefined;
    await withTurn(brain, 'pi', async () => { seen = await owned(brain); });
    expect(seen).toMatchObject({ agent: 'pi', pid: process.pid, host: hostname() });
    expect(Date.parse(seen!.at)).not.toBeNaN();
  });

  it('names the holding agent when the wait times out', async () => {
    const brain = await temp();
    const release = gate();
    const holding = withTurn(brain, 'claude', () => release.opened);
    await vi.waitFor(async () => expect((await owned(brain)).agent).toBe('claude'));
    waitExpires();
    const body = vi.fn(async () => 'ran');
    await expect(withTurn(brain, 'codex', body)).rejects.toThrow(/timed out waiting for the brain turn, held by claude \(pid \d+ on .+ since .+\)/);
    expect(body).not.toHaveBeenCalled();
    release.open();
    await holding;
  });

  it('reclaims a turn that is old and whose process is gone', async () => {
    const brain = await temp();
    await plantTurn(brain, { agent: 'claude', pid: deadPid() }, 3_600_000);
    expect(await withTurn(brain, 'codex', async () => (await owned(brain)).agent)).toBe('codex');
  });

  it('keeps a turn that is old but whose process is alive', async () => {
    const brain = await temp();
    await plantTurn(brain, { agent: 'claude', pid: process.pid }, 3_600_000);
    waitExpires();
    const body = vi.fn(async () => undefined);
    await expect(withTurn(brain, 'codex', body)).rejects.toThrow(/held by claude/);
    expect(body).not.toHaveBeenCalled();
    expect((await owned(brain)).agent).toBe('claude');
  });

  it('keeps a turn whose process is gone but that is recent', async () => {
    const brain = await temp();
    await plantTurn(brain, { agent: 'claude', pid: deadPid() }, 1_000);
    waitExpires();
    await expect(withTurn(brain, 'codex', async () => undefined)).rejects.toThrow(/held by claude/);
  });

  it('does not deadlock when the holder takes the turn again', async () => {
    const brain = await temp();
    const events: string[] = [];
    await withTurn(brain, 'claude', async () => {
      await withTurn(brain, 'claude', async () => {
        await withTurn(brain, 'claude', async () => { events.push('innermost'); });
        events.push('inner');
      });
      expect((await owned(brain)).agent).toBe('claude');
      events.push('outer');
    });
    expect(events).toEqual(['innermost', 'inner', 'outer']);
    await expect(stat(turnLockDir(brain))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.runIf(process.platform !== 'win32')('recognises the same folder through a link', async () => {
    const brain = await temp();
    const alias = `${brain}-alias`; dirs.push(alias);
    await symlink(brain, alias);
    expect(await withTurn(brain, 'claude', () => withTurn(alias, 'claude', async () => 'nested'))).toBe('nested');
  });
});

describe('withTurns', () => {
  it('takes several brains in one fixed order, so opposite orders do not deadlock', async () => {
    const [a, b] = [await temp(), await temp()];
    const ran: string[] = [];
    await Promise.all([
      withTurns([a, b], 'claude', async () => { await sleep(20); ran.push('claude'); }),
      withTurns([b, a], 'codex', async () => { await sleep(20); ran.push('codex'); }),
    ]);
    expect(ran.sort()).toEqual(['claude', 'codex']);
  });
});

describe('a brain mutation takes the turn', () => {
  it('makes a second agent on the same brain wait for the first one\'s batch', async () => {
    const root = await temp();
    const location = { scope: 'project' as const, root };
    const claude = openBrain([location], { agent: 'claude' });
    const codex = openBrain([location], { agent: 'codex' });
    await claude.init(location);
    const release = gate();
    const events: string[] = [];
    const batch = claude.batch(async () => {
      await claude.write({ tier: 'transitive', kind: 'lesson', title: 'First, inside the batch', body: 'x' });
      events.push('claude wrote');
      await release.opened;
    });
    await vi.waitFor(() => expect(events).toEqual(['claude wrote']));
    const write = codex.write({ tier: 'transitive', kind: 'lesson', title: 'Second, from another agent', body: 'y' }).then(note => { events.push('codex wrote'); return note; });
    await sleep(100);
    expect(events).toEqual(['claude wrote']);
    release.open();
    await Promise.all([batch, write]);
    expect(events).toEqual(['claude wrote', 'codex wrote']);
    expect((await claude.list()).map(note => note.meta.title).sort()).toEqual(['First, inside the batch', 'Second, from another agent']);
  });

  it('lets a write that calls other writes finish (remember, supersede)', async () => {
    const root = await temp();
    const brain = openBrain([{ scope: 'project', root }], { agent: 'codex' });
    const old = await brain.write({ tier: 'transitive', kind: 'decision', title: 'Use Redis', body: 'x' });
    await brain.remember({ tier: 'transitive', kind: 'decision', title: 'Use Postgres', body: 'y', supersedes: old.meta.id });
    expect((await brain.read(old.meta.id))?.meta.status).toBe('reverted');
  });

  it('does not make a read wait for a turn', async () => {
    const root = await temp();
    const location = { scope: 'project' as const, root };
    const brain = openBrain([location]);
    await brain.write({ tier: 'transitive', kind: 'lesson', title: 'Readable while locked', body: 'x' });
    const release = gate();
    const holding = withTurn(join(root, 'brain'), 'claude', () => release.opened);
    await vi.waitFor(async () => expect((await owned(join(root, 'brain'))).agent).toBe('claude'));
    expect((await brain.list()).map(note => note.meta.title)).toEqual(['Readable while locked']);
    release.open();
    await holding;
  });
});
