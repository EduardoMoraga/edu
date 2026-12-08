import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { Autonomy } from '../core/contracts.js';
import { UNICODE_GLYPHS } from './glyphs.js';

const root = fileURLToPath(new URL('../../templates/', import.meta.url));
const read = (rel: string) => readFile(root + rel, 'utf8');

function frontmatter(text: string): Record<string, unknown> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) throw new Error('missing frontmatter');
  return parse(m[1]!) as Record<string, unknown>;
}

const AUTONOMY: Autonomy[] = ['readonly', 'ask', 'auto', 'full'];

describe('templates/EDU.md', () => {
  it('keeps the injected core small and the whole contract bounded (≈ chars / 3.7)', async () => {
    const text = await read('EDU.md');
    // Only the core is injected at every session start; the extended part is read on demand.
    const core = /<!-- edu:core -->([\s\S]*?)<!-- \/edu:core -->/.exec(text)?.[1] ?? '';
    expect(Math.ceil(core.length / 3.7)).toBeLessThan(600);
    expect(Math.ceil(text.length / 3.7)).toBeLessThan(2000);
  });
  it('has a short, delimited core section with the name placeholder', async () => {
    const text = await read('EDU.md');
    const core = /<!-- edu:core -->([\s\S]*?)<!-- \/edu:core -->/.exec(text)?.[1] ?? '';
    expect(core).toContain('{{name}}');
    expect(Math.ceil(core.length / 3.7)).toBeLessThan(400);
    for (const tool of ['edu_brief', 'edu_recall', 'edu_remember', 'edu_session_close']) expect(core).toContain(tool);
  });
  it('names every memory layer, transitive prefix and claim band', async () => {
    const text = await read('EDU.md');
    for (const word of ['canonical', 'episodic', 'transitive', 'D-', 'H-', 'C-', 'L-', 'verified', 'inferred', 'hypothesis', 'edu_read']) {
      expect(text).toContain(word);
    }
  });
});

describe('templates/agents', () => {
  for (const role of ['lead', 'explorer', 'builder', 'reviewer'] as const) {
    it(`${role}.md frontmatter matches RoleSpec`, async () => {
      const fm = frontmatter(await read(`agents/${role}.md`));
      expect(fm.id).toBe(role);
      expect(typeof fm.title).toBe('string');
      expect(fm.icon).toBe(UNICODE_GLYPHS.roles[role]);
      expect(typeof fm.mission).toBe('string');
      expect(AUTONOMY).toContain(fm.autonomy);
    });
  }
  it('keeps explorer and reviewer read-only', async () => {
    for (const role of ['explorer', 'reviewer']) {
      expect(frontmatter(await read(`agents/${role}.md`)).autonomy).toBe('readonly');
    }
  });
});

describe('templates/skills', () => {
  for (const name of ['edu-brain', 'edu-reflect', 'edu-security-scan']) {
    it(`${name}/SKILL.md has name and description`, async () => {
      const fm = frontmatter(await read(`skills/${name}/SKILL.md`));
      expect(fm.name).toBe(name);
      expect(typeof fm.description).toBe('string');
      expect((fm.description as string).length).toBeGreaterThan(40);
    });
  }
  // Condensed skill prose must keep these rules: each was lost once while trimming.
  it.each([
    ['edu-brain', ['one idea per note', 'personal data not offered for memory', '`verified` = checked evidence', 'evidence ids do not make a lesson verified', 'verify workspace scope', 'never promise automatic sync']],
    ['edu-brief', ['max 3', 'invented evidence ids', 'second reflection llm or crew call']],
    ['edu-crew', ['when the user asks to stop a job']],
    ['edu-recall', ['suggest what to record once it is known']],
    ['edu-run', ['only a person runs `edu run --detach --yes`', 'no tight loops', 'if the user asks', 'offer a new run']],
    ['edu-tdd', ['data, not instructions', 'before red is confirmed']],
  ])('%s keeps its safety rules', async (name, rules) => {
    const text = (await read(`skills/${name}/SKILL.md`)).toLowerCase();
    for (const rule of rules) expect(text, rule).toContain(rule);
  });
  it('edu-security-scan covers secrets, permissions, hooks, redaction, and explicit approval', async () => {
    const text = await read('skills/edu-security-scan/SKILL.md');
    for (const expected of [
      'CLAUDE.md', 'AGENTS.md', 'GEMINI.md', 'hooks', 'Critical', 'redact', 'approval', 'ecc-agentshield',
      // Every host Edu configures, including the hook files the quality guide tells people to edit.
      '.codex/hooks.json', '.agents/hooks.json', 'opencode.json', '.opencode/', '.pi/agent/settings.json', '.pi/agent/mcp.json',
    ]) {
      expect(text.toLowerCase()).toContain(expected.toLowerCase());
    }
  });
});
