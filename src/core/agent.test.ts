import { describe, expect, it } from 'vitest';
import { AGENT_IDS, parseAgentId } from './agent.js';

describe('parseAgentId', () => {
  it('is cli when EDU_AGENT is unset or blank', () => {
    expect(parseAgentId(undefined)).toBe('cli');
    expect(parseAgentId('')).toBe('cli');
    expect(parseAgentId('  ')).toBe('cli');
  });

  it('accepts every agent id, trimmed', () => {
    for (const id of AGENT_IDS) expect(parseAgentId(` ${id} `)).toBe(id);
    expect(AGENT_IDS).toEqual(expect.arrayContaining(['claude', 'codex', 'pi', 'opencode', 'agy', 'cursor', 'grok-bot']));
  });

  it('rejects an unknown id and names the allowed ones', () => {
    expect(() => parseAgentId('gpt')).toThrow(/"gpt"/);
    for (const id of AGENT_IDS) expect(() => parseAgentId('gpt')).toThrow(new RegExp(`\\b${id}\\b`));
  });
});
