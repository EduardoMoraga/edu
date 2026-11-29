import { describe, expect, it } from 'vitest';
import { AGENT_IDS, agentFromEnv, parseAgentId } from './agent.js';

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

describe('agentFromEnv', () => {
  it('names the host from the variables it sets for its children', () => {
    expect(agentFromEnv({ CLAUDECODE: '1' })).toBe('claude');
    expect(agentFromEnv({ CODEX_SANDBOX: 'seatbelt' })).toBe('codex');
    expect(agentFromEnv({ CURSOR_AGENT: '1' })).toBe('cursor');
    expect(agentFromEnv({})).toBe('cli');
  });

  it('lets EDU_AGENT win over the host and still rejects an unknown id', () => {
    expect(agentFromEnv({ EDU_AGENT: 'grok-bot', CLAUDECODE: '1' })).toBe('grok-bot');
    expect(agentFromEnv({ EDU_AGENT: ' ', CODEX_HOME: '/x' })).toBe('codex');
    expect(() => agentFromEnv({ EDU_AGENT: 'gpt' })).toThrow(/"gpt"/);
  });
});
