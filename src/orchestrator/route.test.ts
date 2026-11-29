import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EduEvent, Engine, EngineRunRequest } from '../core/contracts.js';
import { engineCapabilities } from '../engine/autonomy.js';
import { defaultConfig } from '../workspace/config.js';
import { loadPlaybook } from './playbook.js';
import { orchestrate } from './run.js';
import { packageTemplatesDir } from '../platform/package.js';

let base = '';
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'edu-run-route-')); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const brain = { openSession: async () => ({ meta: { id: 'session' } }), closeSession: async () => undefined } as never;
const context = { build: async () => ({ text: '', tokens: 0, budgetTokens: 100, sections: [], deferred: [] }) };
const empty = { requirements: [], checks: [], steps: [] };

async function run(goal: string, options: { playbookName?: string; configPlaybook?: string; projectPlaybooks?: Record<string, string> } = {}) {
  const root = join(base, 'project', '.edu');
  await mkdir(join(root, 'playbooks'), { recursive: true });
  for (const [name, text] of Object.entries(options.projectPlaybooks ?? {})) await writeFile(join(root, 'playbooks', `${name}.md`), text);
  const requests: EngineRunRequest[] = [];
  const events: EduEvent[] = [];
  let approvals = 0;
  const engine: Engine = {
    cli: 'claude', capabilities: engineCapabilities('claude'), available: async () => true,
    async *run(request, agentId) {
      requests.push(request);
      const text = request.prompt.includes('Create a safe') ? JSON.stringify(empty) : '{"verdict":"pass","issues":[]}';
      yield { type: 'agent.text', agentId, text, at: new Date().toISOString() };
      yield { type: 'agent.end', agentId, ok: true, summary: 'done', at: new Date().toISOString() };
    },
  };
  const result = await orchestrate(goal, {
    config: { ...defaultConfig('claude'), approvals: 'auto', ...(options.configPlaybook ? { playbook: options.configPlaybook } : {}) }, brain, context,
    engines: () => engine, available: ['claude'], cwd: join(base, 'project'), runsDir: join(root, 'runs'), globalRoot: join(base, 'home'),
    onEvent: event => { events.push(event); }, approve: async () => { approvals += 1; return true; }, ...(options.playbookName ? { playbookName: options.playbookName } : {}),
  });
  const ready = events.find((event): event is Extract<EduEvent, { type: 'spec.ready' }> => event.type === 'spec.ready');
  expect(result.ok, result.summary).toBe(true);
  return { spec: await readFile(ready!.path, 'utf8'), planPrompt: requests[0]!.prompt, approvals };
}

const playbook = (name: string, description: string, method: string) => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\nharness: H3\nrequireSpecApproval: true\nmaxFixRounds: 1\n---\n\n${method}\n`;

describe('an unnamed run', () => {
  it('uses the bundled playbook the goal routes to and records why in the spec', async () => {
    const { spec, planPrompt } = await run('investigate why the sync is slow, read only');
    expect(spec).toContain('Playbook: research (routed from the goal, matched: read, only)');
    expect(planPrompt).toContain('Playbook: research');
  });

  it('routes a Spanish goal the same way', async () => {
    expect((await run('investiga por qué falla el sync, sin tocar nada')).spec).toContain('Playbook: research (routed from the goal, matched: investiga, sin tocar nada');
    expect((await run('arregla el typo del README')).spec).toContain('Playbook: quick (routed from the goal, matched: arregla el typo');
  });

  it('prefers a project playbook that shadows the bundled one', async () => {
    const { spec, planPrompt } = await run('investigate why the sync is slow, read only', { projectPlaybooks: { research: playbook('research', 'Read only investigation by the project method.', 'Project research method.') } });
    expect(spec).toContain('Playbook: research (routed from the goal, matched: read, only');
    expect(planPrompt).toContain('Project research method.');
  });

  it('still asks for spec approval when the goal routes to a playbook that skips it', async () => {
    const routed = await run('fix a typo in the readme');
    expect(routed.spec).toContain('Playbook: quick (routed from the goal');
    expect(routed.approvals).toBe(1);
    expect((await run('fix a typo in the readme', { playbookName: 'quick' })).approvals).toBe(0);
  });

  it('uses default and records no route when nothing matches', async () => {
    const { spec, planPrompt } = await run('paint the garage blue');
    expect(spec).toContain('Playbook: default\n');
    expect(spec).not.toContain('routed');
    expect(planPrompt).toContain('Playbook: default');
  });
});

describe('a named run', () => {
  it('keeps the playbook it was given even when the goal routes elsewhere', async () => {
    for (const named of [{ playbookName: 'quick' }, { configPlaybook: 'quick' }]) {
      const { spec, planPrompt } = await run('investigate why the sync is slow, read only', named);
      expect(spec).toContain('Playbook: quick\n');
      expect(planPrompt).toContain('Playbook: quick');
    }
  });

  it('pins default when asked for it by name', async () => {
    const { spec } = await run('investigate why the sync is slow, read only', { playbookName: 'default' });
    expect(spec).toContain('Playbook: default\n');
    expect(spec).not.toContain('routed');
  });

  it('reports a playbook that does not exist instead of running another one', async () => {
    await expect(run('fix a typo in the readme', { playbookName: 'missing' })).rejects.toThrow("Playbook 'missing' not found");
  });
});

describe('loadPlaybook', () => {
  it('finds each bundled playbook by its own name', async () => {
    const locations = { globalRoot: join(base, 'home'), templatesDir: packageTemplatesDir() };
    for (const name of ['default', 'quick', 'research']) expect((await loadPlaybook(name, join(base, 'project'), locations)).name).toBe(name);
    expect((await loadPlaybook('research', join(base, 'project'), locations)).roles?.builder).toEqual({ autonomy: 'readonly' });
  });
});
