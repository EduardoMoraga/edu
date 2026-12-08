import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCrewStore } from '../../crew/store.js';
import { captureContext, err, runCli } from '../../test-support/cli.js';
import { encodeWorkerPolicy } from '../../workspace/config.js';

describe('edu crew worker and dispatch policy', () => {
  it('runs the job in EDU_CREW_BRAIN under the policy its dispatcher handed down, with EDU_HOME left as the global home', async () => {
    const captured = await captureContext();
    const brainRoot = join(captured.dirs.cwd, '.edu');
    await mkdir(brainRoot);
    const store = createCrewStore(brainRoot, { globalRoot: captured.dirs.eduHome });
    const job = await store.create({ cli: 'codex', task: 'Fix the test', mode: 'headless', cwd: captured.dirs.cwd, autonomy: 'ask' });
    // A digest that does not match the record: the worker must find the job through EDU_CREW_BRAIN and refuse it.
    captured.ctx.env = { ...captured.ctx.env, EDU_CREW_BRAIN: brainRoot, EDU_CREW_POLICY: encodeWorkerPolicy({ maxAutonomy: 'auto', passthrough: [], approvals: 'ask-on-write', job: '0'.repeat(64) }) };
    await runCli(captured, ['crew', 'worker', job.id]);
    expect(err(captured)).toBe('');
    expect(await store.get(job.id)).toMatchObject({ status: 'failed', summary: expect.stringContaining('changed after dispatch') });
  });

  it('refuses a terminal dispatch above the global crew.maxAutonomy, whatever the project config says', async () => {
    const captured = await captureContext();
    await mkdir(join(captured.dirs.cwd, '.edu'));
    await writeFile(join(captured.dirs.cwd, '.edu', 'config.json'), JSON.stringify({ crew: { maxAutonomy: 'full' } }));
    await runCli(captured, ['crew', 'dispatch', 'codex', 'Delete everything', '--autonomy', 'full']);
    expect(captured.exitCode).toBe(1);
    expect(err(captured)).toContain('crew.maxAutonomy');
    expect(await createCrewStore(join(captured.dirs.cwd, '.edu'), { globalRoot: captured.dirs.eduHome }).list()).toEqual([]);
  });

  it.each(['EDU_CREW_JOB', 'ALBERT_CREW_JOB'])('refuses dispatch, cancel and detached runs inside a %s crew worker', async marker => {
    const captured = await captureContext({ env: { [marker]: 'worker-1' } });
    const brainRoot = join(captured.dirs.cwd, '.edu');
    await mkdir(brainRoot);
    const store = createCrewStore(brainRoot, { globalRoot: captured.dirs.eduHome });
    const job = await store.create({ cli: 'codex', task: 'Fix the test', mode: 'headless', cwd: captured.dirs.cwd, autonomy: 'ask' });
    for (const [argv, refusal] of [
      [['crew', 'dispatch', 'codex', 'More work'], 'cannot dispatch'],
      [['crew', 'cancel', job.id], 'cannot cancel'],
      [['run', 'More work', '--detach'], 'cannot start detached runs'],
    ] as const) {
      captured.stderr.length = 0;
      captured.exitCode = undefined;
      await runCli(captured, [...argv]);
      expect(captured.exitCode, argv.join(' ')).toBe(1);
      expect(err(captured)).toContain(refusal);
    }
    expect((await store.list()).map(entry => entry.status)).toEqual(['queued']);
  });

  it('runs a worker only for a dispatcher: never inside a crew job, never on a self-made policy without a job digest', async () => {
    const captured = await captureContext();
    const brainRoot = join(captured.dirs.cwd, '.edu');
    await mkdir(brainRoot);
    const store = createCrewStore(brainRoot, { globalRoot: captured.dirs.eduHome });
    const job = await store.create({ cli: 'claude', task: 'Escalate', mode: 'headless', cwd: captured.dirs.cwd, autonomy: 'full' });
    const selfMade = encodeWorkerPolicy({ maxAutonomy: 'full', passthrough: [], approvals: 'auto' });
    for (const [env, refusal] of [
      [{ EDU_CREW_JOB: 'worker-1', EDU_CREW_BRAIN: brainRoot, EDU_CREW_POLICY: selfMade }, 'cannot start crew workers'],
      [{ EDU_CREW_BRAIN: brainRoot, EDU_CREW_POLICY: selfMade }, 'runs only jobs started by'],
      [{ EDU_CREW_BRAIN: brainRoot }, 'runs only jobs started by'],
    ] as const) {
      captured.stderr.length = 0;
      captured.exitCode = undefined;
      captured.ctx.env = { ...captured.ctx.env, EDU_CREW_JOB: undefined, EDU_CREW_POLICY: undefined, ...env };
      await runCli(captured, ['crew', 'worker', job.id]);
      expect(captured.exitCode).toBe(1);
      expect(err(captured)).toContain(refusal);
    }
    expect((await store.get(job.id))?.status).toBe('queued');
  });
});
