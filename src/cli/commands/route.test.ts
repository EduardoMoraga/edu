import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { captureContext, err, out, runCli } from '../../test-support/cli.js';

it('prints the best playbook and skill with the terms that matched, and the same text every run', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['route', 'investigate', 'why', 'the', 'sync', 'is', 'slow,', 'read', 'only']);
    expect(c.exitCode).toBeUndefined();
    expect(out(c)).toContain('Playbook: research (bundled, score 2), matched: read, only');
    expect(out(c)).toContain('Skill: none matched.');
    const first = out(c);
    c.stdout.length = 0;
    await runCli(c, ['route', 'investigate why the sync is slow, read only']);
    expect(out(c)).toBe(first);
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});

it('routes a Spanish request to a skill by its trigger and names the default fallback when nothing matches', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['route', 'segunda opinión sobre este PR']);
    expect(out(c)).toContain('Skill: edu-review (bundled');
    expect(out(c)).toContain('matched: segunda opinión');
    expect(out(c)).toContain('Playbook: none matched; the fallback is default.');
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});

it('routes the Spanish tasks to a playbook or a skill, and lets only a playbook claim a read-only constraint', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['route', 'arregla el typo del README']);
    expect(out(c)).toContain('Playbook: quick (bundled, score 5), matched: arregla el typo, arregla, typo');
    expect(out(c)).toContain('Skill: none matched.');
    c.stdout.length = 0;
    await runCli(c, ['route', 'investiga por qué falla el sync, sin tocar nada']);
    expect(out(c)).toContain('Playbook: research (bundled');
    expect(out(c)).toContain('matched: investiga, sin tocar nada');
    expect(out(c)).toContain('Skill: none matched.');
    c.stdout.length = 0;
    await runCli(c, ['route', '¿qué decidimos sobre las fechas?']);
    expect(out(c)).toContain('Skill: edu-recall (bundled');
    expect(out(c)).toContain('matched: qué decidimos sobre, decidimos');
    c.stdout.length = 0;
    await runCli(c, ['route', 'solo lectura']);
    expect(out(c)).toContain('Playbook: research (bundled');
    expect(out(c)).toContain('Skill: none matched.');
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});

it('lists every scored candidate with --all, and prints the report as JSON with --json', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['route', 'rename the config', '--all']);
    expect(out(c)).toContain('Playbook: quick (bundled, score 2), matched: rename, config');
    expect(out(c)).toContain('Every scored candidate:');
    c.stdout.length = 0;
    await runCli(c, ['route', 'fix a typo in the readme', '--json']);
    const report = JSON.parse(out(c)) as { task: string; playbook: string; picks: { playbook: { candidate: { name: string; source: string }; score: number; matched: string[] }; skill: null }; routes?: unknown };
    expect(report).toMatchObject({ task: 'fix a typo in the readme', playbook: 'quick', picks: { playbook: { candidate: { name: 'quick', source: 'bundled' }, score: 2, matched: ['fix', 'typo'] } } });
    expect(report.routes).toBeUndefined();
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});

it("prefers the project's playbook over the bundled one with the same name", async () => {
  const c = await captureContext();
  try {
    await mkdir(join(c.dirs.cwd, '.edu', 'playbooks'), { recursive: true });
    await writeFile(join(c.dirs.cwd, '.edu', 'playbooks', 'research.md'), '---\nname: research\ndescription: "Audit the billing ledger."\n---\n\nProject method.\n');
    await runCli(c, ['route', 'audit the billing ledger']);
    expect(out(c)).toContain('Playbook: research (project, score 3), matched: audit, billing, ledger');
    c.stdout.length = 0;
    await runCli(c, ['route', 'investigate the sync, read only']);
    expect(out(c)).toContain('Playbook: none matched');
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});

it('refuses a blank task', async () => {
  const c = await captureContext();
  try {
    await runCli(c, ['route', '  ']);
    expect(c.exitCode).toBe(1);
    expect(err(c)).toContain('Describe the task to route.');
  } finally { await rm(join(c.dirs.cwd, '..'), { recursive: true, force: true }); }
});
