import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openBrain, type Brain } from '../brain/index.js';
import { BRIEF_TOKENS_ENV, DEFAULT_BRIEF_TOKENS, resolveBriefBudget } from './budget.js';
import { brief } from './brief.js';
import { buildBriefContext, buildContext } from './pack.js';
import { estimateTokens } from './tokens.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'edu-brief-budget-'));
  roots.push(root);
  const location = { scope: 'project' as const, root };
  const brain = openBrain([location]);
  await brain.init(location);
  const eduMdPath = join(root, 'EDU.md');
  await writeFile(eduMdPath, '# Identity\nKeep promises.\n<!-- edu:extended -->\nHidden extended section.');
  return { root, brain, eduMdPath };
}

const FILLER = 'The rollout needs a checksum review before the weekly report goes out. '.repeat(6);
const at = (day: number) => `2026-02-${String(day).padStart(2, '0')}T00:00:00Z`;

async function seedMixedBrain(brain: Brain) {
  const verifiedUser = await brain.write({ tier: 'transitive', kind: 'decision', band: 'verified', source: 'user', title: 'Pin checksum V9', body: FILLER, created: '2026-01-01T00:00:00Z' });
  const decisions: string[] = [];
  for (let i = 1; i <= 14; i++) decisions.push((await brain.write({ tier: 'transitive', kind: 'decision', band: 'inferred', source: 'claude', title: `Inferred decision ${i}`, body: FILLER, created: at(i) })).meta.id);
  const proven = await brain.write({ tier: 'transitive', kind: 'lesson', status: 'proven', band: 'verified', title: 'Proven lesson', body: FILLER, created: at(20) });
  const weak = await brain.write({ tier: 'transitive', kind: 'lesson', status: 'candidate', band: 'hypothesis', title: 'Weak candidate', body: FILLER, created: at(21) });
  await brain.write({ tier: 'transitive', kind: 'commitment', title: 'Ship the report', body: 'Weekly.', due: '2026-10-09' });
  await brain.write({ tier: 'transitive', kind: 'hypothesis', band: 'hypothesis', title: 'Reports help', body: 'Maybe.' });
  for (let i = 1; i <= 3; i++) await brain.write({ tier: 'episodic', title: `Episode ${i}`, body: 'Summary of the session.', created: at(i) });
  return { verifiedUser: verifiedUser.meta.id, decisions, proven: proven.meta.id, weak: weak.meta.id };
}

const includedIds = (pack: Awaited<ReturnType<typeof buildBriefContext>>) => new Set(pack.sections.flatMap(section => section.noteIds));

describe('brief budget', () => {
  it.each([200, 600, 1500, 4000])('fits a budget of %i tokens', async (budget) => {
    const { brain, eduMdPath } = await fixture();
    await seedMixedBrain(brain);
    const pack = await buildBriefContext(brain, budget, { eduMdPath, now: new Date('2026-10-08T00:00:00Z') });
    expect(estimateTokens(pack.text)).toBeLessThanOrEqual(budget);
    if (budget >= 600) expect(pack.text).toMatch(/more notes via edu_recall/);
    expect(pack.tokens).toBe(estimateTokens(pack.text));
    expect(pack.budgetTokens).toBe(budget);
  });

  it('gives lessons a place next to decisions when a brain has many decisions', async () => {
    const { brain, eduMdPath } = await fixture();
    const ids = await seedMixedBrain(brain);
    const pack = await buildBriefContext(brain, 900, { eduMdPath });
    expect(includedIds(pack)).toContain(ids.proven);
    expect(pack.deferred).toEqual(expect.arrayContaining([ids.decisions[0]]));
  });

  it('never lets episodes or canonical hits take the index pointer, at any budget, with or without a query', async () => {
    const { brain, eduMdPath } = await fixture();
    for (const [index, title] of ['Release standard', 'Report standard'].entries()) {
      const note = await brain.proposeCanonical({ tier: 'canonical', kind: 'standard', title, body: `Checksum rule ${index}. ${FILLER}` });
      await brain.acceptCanonical(note.meta.id);
    }
    await seedMixedBrain(brain);
    const now = new Date('2026-10-08T00:00:00Z');
    // From 200 tokens up the pointer fits after the identity core and the open work of this brain.
    for (const query of [undefined, 'checksum']) {
      for (let budget = 200; budget <= 1700; budget += 3) {
        const pack = await buildContext(brain, { budgetTokens: budget, ...(query ? { query } : {}) }, { eduMdPath, now, trackUsage: false });
        const titles = pack.sections.map(section => section.title);
        const message = `budget ${budget}${query ? `, query "${query}"` : ''}`;
        expect(pack.tokens, message).toBeLessThanOrEqual(budget);
        if (titles.includes('Last 3 episodes') || titles.includes('Canonical hits')) expect(titles, message).toContain('Index pointer');
        // Without a query open work comes first and the pointer never yields to anything.
        if (!query) expect(titles, message).toContain('Index pointer');
      }
    }
  });

  it('puts open work before the index pointer in a query brief, as in a brief without one', async () => {
    const { brain, eduMdPath } = await fixture();
    await seedMixedBrain(brain);
    const pack = await buildContext(brain, { query: 'checksum', budgetTokens: 120 }, { eduMdPath, trackUsage: false });
    const titles = pack.sections.map(section => section.title);
    expect(titles).toContain('Active commitments & open hypotheses');
    expect(pack.tokens).toBeLessThanOrEqual(120);
  });

  it('keeps a verified user decision and defers a hypothesis-band candidate under a tight budget', async () => {
    const { brain, eduMdPath } = await fixture();
    const ids = await seedMixedBrain(brain);
    const pack = await buildBriefContext(brain, 300, { eduMdPath });
    expect(includedIds(pack)).toContain(ids.verifiedUser);
    expect(pack.text).toContain('Pin checksum V9');
    expect(pack.deferred).toContain(ids.weak);
    expect(pack.text).not.toContain('Weak candidate');
    expect(pack.deferred.length).toBeGreaterThan(0);
    expect(pack.deferred.filter(id => includedIds(pack).has(id))).toEqual([]);
  });

  it('admits more notes as the budget grows, and every note the smaller budget kept stays', async () => {
    const { brain, eduMdPath } = await fixture();
    const ids = await seedMixedBrain(brain);
    const small = await buildBriefContext(brain, 450, { eduMdPath });
    const medium = await buildBriefContext(brain, 900, { eduMdPath });
    const large = await buildBriefContext(brain, 4000, { eduMdPath });
    const [smallIds, mediumIds, largeIds] = [small, medium, large].map(includedIds) as [Set<string>, Set<string>, Set<string>];
    expect(mediumIds.size).toBeGreaterThan(smallIds.size);
    expect(largeIds.size).toBeGreaterThan(mediumIds.size);
    for (const id of smallIds) expect(mediumIds).toContain(id);
    for (const id of mediumIds) expect(largeIds).toContain(id);
    expect([...mediumIds].filter(id => small.deferred.includes(id)).length).toBeGreaterThan(0);
    expect(largeIds).toContain(ids.proven);
    expect(largeIds).toContain(ids.weak);
    expect(large.deferred).toEqual([]);
  });

  it('lists at least five decisions and five lessons at the default budget on a brain with real-sized notes', async () => {
    const { root, brain } = await fixture();
    // The size of a working brain: a ~400-token identity core, four accepted profile notes, long self-describing titles
    // (their slug ids repeat them) and bodies of several sentences.
    const eduMdPath = join(root, 'EDU.md');
    await writeFile(eduMdPath, `# Edu\n<!-- edu:core -->\n${'Reuse the injected brief and keep the session id; recall then read on demand. '.repeat(18)}\n<!-- /edu:core -->`);
    for (const [kind, title] of [['person', 'Ada profile'], ['preference', 'How to work with Ada'], ['standard', 'Commit style'], ['identity', 'Agent voice']] as const) {
      const note = await brain.proposeCanonical({ tier: 'canonical', kind, title, body: `${title}. ${'Short answers by default, one question at a time, evidence before agreement. '.repeat(8)}` });
      await brain.acceptCanonical(note.meta.id);
    }
    const body = (n: number) => `Stated on 2026-11-${String(n % 28 + 1).padStart(2, '0')}. ${'The reason is that the first rollout skipped the checksum review and the report went out wrong. '.repeat(6)}`;
    const subjects = ['payments retry window', 'weekly report checksum review', 'dashboard refresh schedule', 'vendor price export', 'staging database restore', 'release branch naming', 'alert routing for the night shift', 'invoice rounding for exports'];
    for (let i = 0; i < 30; i++) await brain.write({ tier: 'transitive', kind: 'decision', band: i % 3 ? 'inferred' : 'verified', source: i % 2 ? 'claude' : 'user', title: `The ${subjects[i % subjects.length]} stays as agreed with the client (round ${i})`, body: body(i), created: at(i % 28 + 1) });
    for (let i = 0; i < 50; i++) await brain.write({ tier: 'transitive', kind: 'lesson', status: i % 5 ? 'candidate' : 'proven', band: 'verified', title: `When the ${subjects[i % subjects.length]} fails, check the last rollout first (case ${i})`, body: body(i), created: at(i % 28 + 1) });
    await brain.write({ tier: 'transitive', kind: 'commitment', title: 'Finish the vendor benchmark', body: 'Open.', due: '2026-12-01' });
    for (let i = 0; i < 3; i++) await brain.write({ tier: 'transitive', kind: 'hypothesis', band: 'hypothesis', title: `Open question number ${i} about the weekly report`, body: 'Maybe.' });
    for (let i = 1; i <= 3; i++) await brain.write({ tier: 'episodic', title: `Episode ${i}`, body: 'Summary of the session.', created: at(i) });

    const pack = await buildBriefContext(brain, DEFAULT_BRIEF_TOKENS, { eduMdPath });
    const listed = (prefix: string) => pack.text.split('\n').filter(line => line.startsWith(`- [[${prefix}-`)).length;
    expect(listed('D')).toBeGreaterThanOrEqual(5);
    expect(listed('L')).toBeGreaterThanOrEqual(5);
    expect(pack.tokens).toBeLessThanOrEqual(DEFAULT_BRIEF_TOKENS);
    expect(pack.text).toContain('## Index pointer');
  });

  it('is byte-identical whatever the clock or the exposure', async () => {
    const { brain, eduMdPath } = await fixture();
    const ids = await seedMixedBrain(brain);
    const first = await brief(brain, 600, { eduMdPath, now: new Date('2026-10-08T00:00:00Z') });
    await brain.recordUse([ids.weak, ids.decisions[0]!], new Date('2026-10-09T00:00:00Z'));
    await brain.recall('weak candidate checksum');
    expect(await brief(brain, 600, { eduMdPath, now: new Date('2031-03-01T12:34:56Z') })).toBe(first);
    expect(await brief(brain, 600, { eduMdPath, now: new Date('2026-10-08T00:00:00Z') })).toBe(first);
  });

  it('ranks by standing, then band, then user source, then newest, then id', async () => {
    const { brain, eduMdPath } = await fixture();
    const write = (kind: 'decision' | 'lesson', title: string, extra: Record<string, unknown>) =>
      brain.write({ tier: 'transitive', kind, title, body: 'Short body.', ...extra });
    await write('lesson', 'Zeta candidate verified', { status: 'candidate', band: 'verified', created: at(9) });
    await write('lesson', 'Yankee proven unbanded', { status: 'proven', created: at(9) });
    await write('decision', 'X-ray hypothesis newest', { band: 'hypothesis', created: at(9) });
    await write('decision', 'Whiskey inferred user old', { band: 'inferred', source: 'user', created: at(1) });
    await write('decision', 'Victor inferred other new', { band: 'inferred', source: 'claude', created: at(8) });
    await write('decision', 'Uniform verified other old', { band: 'verified', source: 'claude', created: at(2) });
    await write('decision', 'Tango verified user older', { band: 'verified', source: 'user', created: at(1) });
    await write('decision', 'Sierra verified user newer', { band: 'verified', source: 'user', created: at(3) });
    const text = await brief(brain, 4000, { eduMdPath });
    const order = ['Sierra verified user newer', 'Tango verified user older', 'Uniform verified other old', 'Whiskey inferred user old', 'Victor inferred other new', 'X-ray hypothesis newest', 'Yankee proven unbanded', 'Zeta candidate verified'];
    expect(order.map(title => text.indexOf(title))).toEqual(order.map(title => text.indexOf(title)).sort((a, b) => a - b));
    expect(order.map(title => text.indexOf(title)).every(index => index >= 0)).toBe(true);
  });

  it('breaks a complete tie by id, so equal notes never swap places', async () => {
    const { brain, eduMdPath } = await fixture();
    for (const title of ['Tie b', 'Tie a', 'Tie c']) await brain.write({ tier: 'transitive', kind: 'decision', band: 'inferred', title, body: 'Same.', created: at(5) });
    const text = await brief(brain, 4000, { eduMdPath });
    const ids = [...text.matchAll(/\[\[(D-[^\]]+)\]\]/g)].map(match => match[1]!);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual([...ids].sort());
  });
});

describe('resolveBriefBudget', () => {
  it('goes request, then the environment, then the config, then the default', async () => {
    const { root } = await fixture();
    expect(await resolveBriefBudget(root, {})).toBe(DEFAULT_BRIEF_TOKENS);
    await writeFile(join(root, 'config.json'), JSON.stringify({ brief: { budgetTokens: 700 } }));
    expect(await resolveBriefBudget(root, {})).toBe(700);
    expect(await resolveBriefBudget(root, { [BRIEF_TOKENS_ENV]: '900' })).toBe(900);
    expect(await resolveBriefBudget(root, { [BRIEF_TOKENS_ENV]: '900' }, 1100)).toBe(1100);
  });

  it.each(['0', '-5', '1.5', 'abc', '', '12 tokens'])('skips an environment value of %j', async (value) => {
    const { root } = await fixture();
    await writeFile(join(root, 'config.json'), JSON.stringify({ brief: { budgetTokens: 700 } }));
    expect(await resolveBriefBudget(root, { [BRIEF_TOKENS_ENV]: value })).toBe(700);
  });

  it.each([0, -1, 1.5, '800', null, {}])('skips a configured value of %j', async (value) => {
    const { root } = await fixture();
    await writeFile(join(root, 'config.json'), JSON.stringify({ brief: { budgetTokens: value } }));
    expect(await resolveBriefBudget(root, {})).toBe(DEFAULT_BRIEF_TOKENS);
  });

  it('survives a config that is not JSON', async () => {
    const { root } = await fixture();
    await writeFile(join(root, 'config.json'), '{ not json');
    expect(await resolveBriefBudget(root, {})).toBe(DEFAULT_BRIEF_TOKENS);
  });
});
