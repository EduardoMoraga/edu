import { describe, expect, it } from 'vitest';
import { AGENT_IDS, cliOfAgent, identifyAgent, parseAgentId, provenanceOf } from './agent.js';

describe('parseAgentId', () => {
  it('is cli when EDU_AGENT is unset or blank', () => {
    expect(parseAgentId(undefined)).toBe('cli');
    expect(parseAgentId('')).toBe('cli');
    expect(parseAgentId('  ')).toBe('cli');
  });

  it('accepts every agent id, trimmed', () => {
    for (const id of AGENT_IDS) expect(parseAgentId(` ${id} `)).toBe(id);
    expect(AGENT_IDS).toEqual(expect.arrayContaining(['claude', 'codex', 'pi', 'opencode', 'agy', 'cursor', 'grok', 'grok-bot']));
  });

  it('rejects an unknown id and names the allowed ones', () => {
    expect(() => parseAgentId('gpt')).toThrow(/"gpt"/);
    for (const id of AGENT_IDS) expect(() => parseAgentId('gpt')).toThrow(new RegExp(`\\b${id}\\b`));
  });
});

/**
 * What each host gave its shell tool or its MCP child when it was run on 2026-11-29 (docs/guides/agent-identity.md),
 * trimmed to the variables that matter: each case also carries variables that identify nothing.
 */
const NOISE = { HOME: '/home/u', PATH: '/usr/bin', TERM: 'dumb', NO_COLOR: '1', COLORTERM: 'truecolor', AGENT: '1' };
const OBSERVED = {
  claude: { CLAUDECODE: '1', AI_AGENT: 'claude-code_2-1-332_harness', CLAUDE_CODE_ENTRYPOINT: 'sdk-cli', CLAUDE_CODE_SESSION_ID: 'abc' },
  codex: { CODEX_THREAD_ID: 't-1', CODEX_SESSION_ID: 's-1', CODEX_CI: '1', CODEX_VERSION: '0.172.0', CODEX_TOOL_CALL_ID: 'c-1' },
  pi: { PI_CODING_AGENT: 'true', AI_AGENT: 'pi' },
  opencode: { OPENCODE: '1', OPENCODE_TERMINAL: '1', OPENCODE_SESSION_ID: 'ses_1', AI_AGENT: 'opencode' },
  agy: { ANTIGRAVITY_AGENT: '1', ANTIGRAVITY_CONVERSATION_ID: 'c', ANTIGRAVITY_TRAJECTORY_ID: 't', ANTIGRAVITY_LS_VERSION: '1.5.20' },
  cursor: { CURSOR_AGENT: '1', CURSOR_CONVERSATION_ID: 'c', CURSOR_REQUEST_ID: 'r' },
  grok: { GROK_AGENT: '1', GROK_SESSION_ID: 'g-1' },
} as const;
const CLIENTS = { 'claude-code': 'claude', 'codex-mcp-client': 'codex', pi: 'pi', opencode: 'opencode', 'antigravity-client': 'agy', Cursor: 'cursor', 'grok-shell-edu': 'grok', 'grok-shell-probe': 'grok' } as const;

describe('identifyAgent from the host environment', () => {
  it.each(Object.entries(OBSERVED))('names %s from the variables it sets for its children', (agent, vars) => {
    expect(identifyAgent({ env: { ...NOISE, ...vars } })).toBe(agent);
  });

  it('is cli with no host variable, and for variables that are user input, not host identity', () => {
    expect(identifyAgent({ env: {} })).toBe('cli');
    expect(identifyAgent({ env: NOISE })).toBe('cli');
    expect(identifyAgent({ env: { CODEX_HOME: '/home/u/.codex' } })).toBe('cli');
    expect(identifyAgent({ env: { PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' } })).toBe('cli');
    expect(identifyAgent({ env: { CLAUDE_CODE_USE_BEDROCK: '1' } })).toBe('cli');
    expect(identifyAgent({ env: { OPENCODE_CONFIG: '/x' } })).toBe('cli');
    // agy sets neither of these, so a person's own export of them says nothing about agy.
    expect(identifyAgent({ env: { ANTIGRAVITY: '1', GEMINI_CLI: '1' } })).toBe('cli');
    expect(identifyAgent({ env: { CURSOR_CLI: '1', CURSOR_AGENT_CHAT_ID: 'z' } })).toBe('cli');
    // A host variable with a value the host never sets is not the host.
    expect(identifyAgent({ env: { PI_CODING_AGENT: 'false', CODEX_CI: '0', GROK_AGENT: 'grok-build' } })).toBe('cli');
  });

  it('needs the second variable opencode sets together with OPENCODE', () => {
    expect(identifyAgent({ env: { OPENCODE: '1' } })).toBe('cli');
    expect(identifyAgent({ env: { OPENCODE: '1', OPENCODE_SESSION_ID: 'ses_1' } })).toBe('opencode');
  });

  it('names no host when two hosts match: a nested host inherits the outer host variables', () => {
    expect(identifyAgent({ env: { ...OBSERVED.claude, ...OBSERVED.codex } })).toBe('cli');
    expect(identifyAgent({ env: { CLAUDECODE: '1', CODEX_THREAD_ID: 'x', PI_CODING_AGENT: 'true' } })).toBe('cli');
    expect(identifyAgent({ env: { ...OBSERVED.opencode, ...OBSERVED.pi } })).toBe('cli');
  });

  it('does not take a Grok Bot shell for Cursor', () => {
    // Grok Bot runs commands with CURSOR_AGENT=1 and SAND_AGENT=1 (source only). It names itself with EDU_AGENT.
    expect(identifyAgent({ env: { CURSOR_AGENT: '1', SAND_AGENT: '1' } })).toBe('cli');
    expect(identifyAgent({ env: { CURSOR_AGENT: '1', SAND_AGENT: '1', EDU_AGENT: 'grok-bot' } })).toBe('grok-bot');
  });
});

describe('identifyAgent from the MCP client name', () => {
  it.each(Object.entries(CLIENTS))('names %s as %s', (clientName, agent) => {
    expect(identifyAgent({ env: {}, clientName })).toBe(agent);
  });

  it('matches the whole name, ignoring case and padding', () => {
    expect(identifyAgent({ env: {}, clientName: '  CLAUDE-CODE ' })).toBe('claude');
    expect(identifyAgent({ env: {}, clientName: 'cursor' })).toBe('cursor');
    // Not a substring match: these are other products.
    for (const clientName of ['claude-ai', 'codex', 'agy', 'gemini-cli', 'antigravity', 'pi-mono', 'GitHub Copilot CLI', '']) {
      expect(identifyAgent({ env: {}, clientName }), clientName).toBe('cli');
    }
  });

  it('beats the environment, which is what the outer host left behind when hosts nest', () => {
    expect(identifyAgent({ env: OBSERVED.claude, clientName: 'codex-mcp-client' })).toBe('codex');
    expect(identifyAgent({ env: { ...OBSERVED.claude, ...OBSERVED.codex }, clientName: 'codex-mcp-client' })).toBe('codex');
    expect(identifyAgent({ env: { ...OBSERVED.claude, ...OBSERVED.pi }, clientName: 'pi' })).toBe('pi');
  });

  it('falls back to a single host in the environment when the client name is not one Edu knows', () => {
    expect(identifyAgent({ env: OBSERVED.pi, clientName: 'pi-coding-agent' })).toBe('pi');
    expect(identifyAgent({ env: { ...OBSERVED.pi, ...OBSERVED.claude }, clientName: 'pi-coding-agent' })).toBe('cli');
  });
});

describe('identifyAgent with EDU_AGENT', () => {
  it('wins over the client name and the environment, and is validated', () => {
    expect(identifyAgent({ env: { EDU_AGENT: 'grok-bot', CLAUDECODE: '1' } })).toBe('grok-bot');
    expect(identifyAgent({ env: { EDU_AGENT: ' cursor ', ...OBSERVED.codex }, clientName: 'claude-code' })).toBe('cursor');
    expect(identifyAgent({ env: { EDU_AGENT: 'agy', ...OBSERVED.claude, ...OBSERVED.codex } })).toBe('agy');
    expect(() => identifyAgent({ env: { EDU_AGENT: 'gpt' }, clientName: 'claude-code' })).toThrow(/"gpt"/);
  });

  it('is ignored when blank', () => {
    expect(identifyAgent({ env: { EDU_AGENT: ' ', CODEX_HOME: '/x' } })).toBe('cli');
    expect(identifyAgent({ env: { EDU_AGENT: '', ...OBSERVED.codex } })).toBe('codex');
  });
});

describe('what an agent is to the callers', () => {
  it('is a crew CLI only for the five CLIs the crew can start', () => {
    expect(AGENT_IDS.map(agent => [agent, cliOfAgent(agent)])).toEqual([
      ['cli', undefined], ['claude', 'claude'], ['codex', 'codex'], ['pi', 'pi'], ['opencode', 'opencode'], ['agy', 'agy'],
      ['cursor', undefined], ['grok', undefined], ['grok-bot', undefined],
    ]);
  });

  it('records the host names notes already carry as provenance', () => {
    expect(AGENT_IDS.map(agent => provenanceOf(agent))).toEqual(['cli', 'claude-code', 'codex', 'pi', 'opencode', 'antigravity', 'cursor', 'grok', 'grok-bot']);
  });
});
