import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

// Records the first import of each heavy module. Every `edu` call (including the session-start hook)
// builds the whole command tree, so bench, eval and experiment must load only when they run.
const { loaded, track } = vi.hoisted(() => {
  const loaded: string[] = [];
  const track = (name: string) => async (importOriginal: () => Promise<unknown>) => { loaded.push(name); return importOriginal(); };
  return { loaded, track };
});
vi.mock('../bench/activation.js', track('bench/activation') as never);
vi.mock('./bench-context.js', track('bench/context') as never);
vi.mock('../bench/retrieval.js', track('bench/retrieval') as never);
vi.mock('../bench/fixtures/corpus.js', track('bench/corpus') as never);
vi.mock('../eval/index.js', track('eval') as never);
vi.mock('../eval/aggregate.js', track('eval/aggregate') as never);
vi.mock('../experiment/run.js', track('experiment') as never);
vi.mock('../setup/index.js', track('setup') as never);
vi.mock('../crew/index.js', track('crew') as never);
vi.mock('../crew/store.js', track('crew/store') as never);
vi.mock('../detach/engine.js', track('detach') as never);
vi.mock('../update/update.js', track('update') as never);
vi.mock('../vault/vault.js', track('vault') as never);
vi.mock('../reflect/auto-maintain.js', track('auto-maintain') as never);

import { captureContext, out, runCli } from '../test-support/cli.js';

it('loads heavy subcommand modules only when those commands run', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['--version']);
    for (const help of [['bench'], ['eval', 'aggregate'], ['eval', 'suite'], ['experiment', 'inspect'], ['experiment', 'run'], ['setup'], ['crew'], ['detach'], ['update'], ['vault']]) {
      expect((await runCli(c, [...help, '--help']))?.code).toBe('commander.helpDisplayed');
    }
    await runCli(c, ['brain', 'status']);
    await runCli(c, ['hook', 'session-start']);
    expect(c.exitCode).toBe(0);
    c.exitCode = undefined;
    expect(loaded).toEqual([]);

    await runCli(c, ['bench', 'activation']);
    expect(out(c)).toContain('Edu');
    expect(loaded).toEqual(['bench/activation']);

    const trials = join(c.dirs.cwd, 'trials.json');
    await writeFile(trials, '[]');
    await runCli(c, ['eval', 'aggregate', trials, '--json']);
    expect(c.exitCode).toBeUndefined();
    expect(loaded).toContain('eval');
    expect(loaded).not.toContain('bench/corpus');
    expect(loaded).not.toContain('experiment');
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});
