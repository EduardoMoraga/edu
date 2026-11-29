import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packageTemplatesDir } from '../platform/package.js';
import { buildCatalog, pickRoute, routeReport, routeTask, triggersOf, type RouteCandidate } from './index.js';

let base = '';
beforeEach(async () => { base = await mkdtemp(join(tmpdir(), 'edu-route-')); });
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

const roots = () => ({ projectRoot: join(base, 'project'), globalRoot: join(base, 'global'), templatesDir: packageTemplatesDir() });
const frontmatter = (name: string, description: string) => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\nBody.\n`;

async function put(root: string, kind: 'playbooks' | 'skills', name: string, description: string, fileName = name) {
  const directory = kind === 'playbooks' ? join(root, 'playbooks') : join(root, 'skills', fileName);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, kind === 'playbooks' ? `${fileName}.md` : 'SKILL.md'), frontmatter(name, description));
}

const candidate = (kind: RouteCandidate['kind'], name: string, description: string): RouteCandidate => ({ kind, name, description, triggers: triggersOf(description), source: 'bundled', path: `${name}.md` });
const best = async (task: string, kind: RouteCandidate['kind'], r = roots()) => pickRoute(routeTask(task, await buildCatalog(r)), kind);

describe('routing a task with the bundled playbooks and skills', () => {
  it('sends a read-only investigation to research', async () => {
    const pick = await best('investigate why the sync is slow, read only', 'playbook');
    expect(pick?.candidate).toMatchObject({ name: 'research', source: 'bundled' });
    expect(pick?.matched).toEqual(expect.arrayContaining(['read', 'only']));
  });

  it('sends a small fix to quick', async () => {
    const pick = await best('fix a typo in the readme', 'playbook');
    expect(pick?.candidate.name).toBe('quick');
    expect(pick?.matched).toEqual(['fix', 'typo']);
  });

  it('sends a Spanish second-opinion request to the edu-review skill, ignoring case and accents', async () => {
    for (const task of ['segunda opinión sobre este PR', 'SEGUNDA OPINION sobre este pr']) {
      const pick = await best(task, 'skill');
      expect(pick?.candidate.name).toBe('edu-review');
      expect(pick?.matched[0]).toBe('segunda opinión');
    }
  });

  it('falls back to default when nothing reaches the minimum, and says so', async () => {
    const report = routeReport('paint the garage blue', await buildCatalog(roots()));
    expect(report.picks).toEqual({ playbook: null, skill: null });
    expect(report.playbook).toBe('default');
    expect(routeReport('investigate the sync, read only', await buildCatalog(roots())).playbook).toBe('research');
  });

  it('does not pick a candidate that shares a single term, but lists it with --all', async () => {
    const report = routeReport('rename it', await buildCatalog(roots()), { all: true });
    expect(report.picks.playbook).toBeNull();
    expect(report.routes?.find(route => route.candidate.name === 'quick')).toMatchObject({ score: 1, matched: ['rename'] });
    expect(routeReport('rename it', await buildCatalog(roots())).routes).toBeUndefined();
  });
});

describe('routing real tasks over the bundled catalog', () => {
  // [task, playbook pick, skill pick]: what Eduardo types (Chilean Spanish) and the English it replaced.
  const rows: Array<[string, string | null, string | null]> = [
    ['arregla el typo del README', 'quick', null],
    ['corrige el typo en el changelog', 'quick', null],
    ['cámbiale el nombre a esta función', 'quick', null],
    ['cambia el nombre del archivo', 'quick', null],
    ['renombra esta variable', 'quick', null],
    ['hazme un cambio chico en el config', 'quick', null],
    ['un arreglo rápido en el README', 'quick', null],
    ['investiga por qué falla el sync, sin tocar nada', 'research', null],
    ['averigua cómo funciona el lock', 'research', null],
    ['no toques nada, solo mira', 'research', null],
    ['revisa este PR antes de mergear', null, 'edu-review'],
    ['dime si está listo para mergear', null, 'edu-review'],
    ['¿qué decidimos sobre las fechas?', null, 'edu-recall'],
    ['qué decidimos', null, 'edu-brain'],
    ['pídele a codex que haga los tests', null, 'edu-crew'],
    ['corre esto en paralelo', null, 'edu-crew'],
    ['ponme al día', null, 'edu-brief'],
    ['anota que decidimos usar pnpm', null, 'edu-remember'],
    ['anota que usamos pnpm en este repo', null, 'edu-remember'],
    ['anótalo', null, 'edu-remember'],
    ['guarda la lección de hoy', null, 'edu-remember'],
    ['orquesta esto con el equipo', null, 'edu-run'],
    ['qué están haciendo los agentes', null, 'edu-status'],
    ['qué aprendimos esta semana', null, 'edu-reflect'],
    // English, as before.
    ['fix a typo in the readme', 'quick', null],
    ['rename the config', 'quick', null],
    ['review the PR before merging', null, 'edu-review'],
    ['what did we decide about dates', null, 'edu-recall'],
    ['delegate this to codex', null, 'edu-crew'],
    ['paint the garage blue', null, null],
    // A constraint is the playbook's, not a skill's: "read only" must not drift to edu-reflect.
    ['read only', 'research', null],
    ['solo lectura', 'research', null],
    ['investigate why the sync is slow, read only', 'research', null],
  ];

  it.each(rows)('%s -> playbook %s, skill %s', async (task, playbook, skill) => {
    const report = routeReport(task, await buildCatalog(roots()));
    expect([report.picks.playbook?.candidate.name ?? null, report.picks.skill?.candidate.name ?? null]).toEqual([playbook, skill]);
    expect(report.playbook).toBe(playbook ?? 'default');
  });

  it('shows the trigger phrases first, then the shared terms', async () => {
    const report = routeReport('arregla el typo del README', await buildCatalog(roots()));
    expect(report.picks.playbook).toMatchObject({ score: 5, matched: ['arregla el typo', 'arregla', 'typo'], phrases: 1 });
  });
});

describe('the catalog', () => {
  it('lets a project entry shadow a global one and a global one shadow a bundled one, for playbooks and skills', async () => {
    const { projectRoot, globalRoot } = roots();
    await put(globalRoot, 'playbooks', 'research', 'Audit the billing ledger.');
    await put(globalRoot, 'playbooks', 'quick', 'Global quick method for ledger chores.');
    await put(projectRoot, 'playbooks', 'quick', 'Project quick method for invoice chores.');
    await put(projectRoot, 'skills', 'edu-review', "Project review. Triggers: 'ship it'");
    const catalog = await buildCatalog(roots());
    const named = (kind: string, name: string) => catalog.filter(entry => entry.kind === kind && entry.name === name);
    expect(named('playbook', 'research').map(entry => entry.source)).toEqual(['global']);
    expect(named('playbook', 'quick').map(entry => [entry.source, entry.description])).toEqual([['project', 'Project quick method for invoice chores.']]);
    expect(named('skill', 'edu-review').map(entry => entry.source)).toEqual(['project']);
    expect(named('playbook', 'default').map(entry => entry.source)).toEqual(['bundled']);
    expect((await best('audit the billing ledger', 'playbook'))?.candidate).toMatchObject({ name: 'research', source: 'global' });
    expect((await best('read only investigation', 'playbook'))?.candidate.name).not.toBe('research');
    expect((await best('ship it', 'skill'))?.candidate).toMatchObject({ name: 'edu-review', source: 'project' });
  });

  it('counts the global home once when the workspace has no brain of its own', async () => {
    const { globalRoot } = roots();
    await put(globalRoot, 'playbooks', 'audit', 'Audit the billing ledger.');
    const catalog = await buildCatalog({ ...roots(), projectRoot: globalRoot }, ['playbook']);
    expect(catalog.filter(entry => entry.name === 'audit').map(entry => entry.source)).toEqual(['global']);
  });

  it('skips entries that loadPlaybook could not load or that carry no description', async () => {
    const { projectRoot } = roots();
    await put(projectRoot, 'playbooks', 'renamed', 'Names itself differently.', 'file-name');
    await put(projectRoot, 'playbooks', 'bad name', 'A name loadPlaybook rejects.', 'bad name');
    await put(projectRoot, 'playbooks', 'blank', '   ');
    await mkdir(join(projectRoot, 'playbooks'), { recursive: true });
    await writeFile(join(projectRoot, 'playbooks', 'broken.md'), '---\nname: [unclosed\n---\n');
    await writeFile(join(projectRoot, 'playbooks', 'plain.md'), 'No frontmatter.');
    await writeFile(join(projectRoot, 'playbooks', 'notes.txt'), 'Not markdown.');
    const names = (await buildCatalog(roots(), ['playbook'])).filter(entry => entry.source === 'project').map(entry => entry.name);
    expect(names).toEqual([]);
  });

  it('reads triggers from single or double quotes after Triggers:, once each', () => {
    expect(triggersOf('Review things. Triggers: \'review this\', "second opinion", \'review this\'; \'revisa esto\'')).toEqual(['review this', 'second opinion', 'revisa esto']);
    expect(triggersOf("It says 'quoted' but has no trigger list")).toEqual([]);
  });
});

describe('scoring', () => {
  const catalog = [
    candidate('skill', 'zeta', "Handle deploys. Triggers: 'ship it'"),
    candidate('playbook', 'beta', "Handle deploys. Triggers: 'ship it'"),
    candidate('playbook', 'alpha', "Handle deploys. Triggers: 'ship it'"),
    candidate('playbook', 'terms', 'Ship the release carefully'),
  ];

  it('adds three per trigger phrase and one per shared term, ranking ties by kind then name', () => {
    const routes = routeTask('please ship it today', catalog);
    expect(routes.map(route => [route.candidate.kind, route.candidate.name, route.score])).toEqual([
      ['playbook', 'alpha', 4], ['playbook', 'beta', 4], ['skill', 'zeta', 4], ['playbook', 'terms', 1],
    ]);
    expect(routes[0]!.matched).toEqual(['ship it', 'ship']);
  });

  it('gives the same answer for any order of the catalog and any number of runs', () => {
    const first = JSON.stringify(routeTask('ship it with care', catalog));
    expect(JSON.stringify(routeTask('ship it with care', [...catalog].reverse()))).toBe(first);
    expect(JSON.stringify(routeTask('ship it with care', catalog))).toBe(first);
  });

  it('ignores function words and matches inflected terms', () => {
    const routes = routeTask('the deploy of a releases', catalog);
    expect(routes.map(route => [route.candidate.name, route.matched])).toEqual([['alpha', ['deploy']], ['beta', ['deploy']], ['terms', ['releases']], ['zeta', ['deploy']]]);
  });
});

describe('terms that mean the same thing', () => {
  const notes = [candidate('skill', 'notes', 'Record each decision and every lesson the team learns')];

  it('meets a Spanish word and its English concept, which share no stem', () => {
    expect(routeTask('anotamos lo que decidimos', notes)[0]).toMatchObject({ score: 1, matched: ['decidimos'] });
    expect(routeTask('guarda la lección', notes)[0]).toMatchObject({ score: 1, matched: ['leccion'] });
  });

  it('counts two task words of one concept once', () => {
    expect(routeTask('decidimos y anotamos la decisión y las decisiones', notes)[0]).toMatchObject({ score: 1, matched: ['decidimos'] });
  });

  it('keeps unrelated words apart', () => {
    expect(routeTask('paint the garage', notes)).toEqual([]);
  });
});

describe('breaking ties between candidates', () => {
  it('prefers the longer trigger phrase that matched, whatever the names', () => {
    const catalog = [
      candidate('skill', 'a-short', "Anything. Triggers: 'what did we decide'"),
      candidate('skill', 'z-long', "Anything. Triggers: 'what did we decide about'"),
    ];
    for (const order of [catalog, [...catalog].reverse()]) {
      expect(routeTask('what did we decide about dates', order).map(route => route.candidate.name)).toEqual(['z-long', 'a-short']);
    }
  });
});

describe('picking a skill after a playbook', () => {
  const playbook = candidate('playbook', 'audit', 'Read-only audit of the ledger');
  const journal = candidate('skill', 'journal', 'Keep a journal of each ledger entry, read-only');
  const mark = candidate('skill', 'mark', "Mark entries. Triggers: 'read only'");
  const skill = (task: string, catalog: RouteCandidate[]) => routeReport(task, catalog).picks.skill?.candidate.name ?? null;

  it('does not let a skill reuse the terms the picked playbook matched', () => {
    const report = routeReport('read only audit', [playbook, journal], { all: true });
    expect(report.picks.playbook?.candidate.name).toBe('audit');
    expect(report.routes?.find(route => route.candidate.name === 'journal')).toMatchObject({ score: 2, matched: ['read', 'only'] });
    expect(report.picks.skill).toBeNull();
  });

  it('still picks a skill on a trigger phrase, or on two terms of its own', () => {
    expect(skill('read only audit', [playbook, journal, mark])).toBe('mark');
    expect(skill('read only audit journal entry', [playbook, journal])).toBe('journal');
  });

  it('leaves playbook picks alone, and a skill keeps its terms when no playbook is picked', () => {
    expect(pickRoute(routeTask('read only audit', [playbook, journal]), 'playbook')?.candidate.name).toBe('audit');
    expect(skill('read only', [journal])).toBe('journal');
  });
});
