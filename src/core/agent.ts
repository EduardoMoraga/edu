/**
 * The agents that can write one profile's brain: the five coding CLIs, the two hosts that reach Edu without a
 * CLI door (Cursor, Grok Bot) and `cli`, a person at a terminal. `EDU_AGENT` names one; otherwise the host's own
 * environment does, and with neither the writer is `cli`.
 */
export const AGENT_IDS = ['cli', 'claude', 'codex', 'pi', 'opencode', 'agy', 'cursor', 'grok-bot'] as const;
export type AgentId = typeof AGENT_IDS[number];

/** Parses `EDU_AGENT`. Unset or blank is `cli`; any other unknown value throws, naming the allowed ids. */
export function parseAgentId(value: string | undefined): AgentId {
  const id = value?.trim();
  if (!id) return 'cli';
  if ((AGENT_IDS as readonly string[]).includes(id)) return id as AgentId;
  throw new Error(`EDU_AGENT must be one of ${AGENT_IDS.join(', ')}, got "${id}"`);
}

/** The host CLI named by variables it sets for its child processes (hooks, MCP servers, shell tools). */
export function hostAgentFromEnv(env: NodeJS.ProcessEnv): Exclude<AgentId, 'cli' | 'grok-bot'> | undefined {
  if (env.CLAUDECODE) return 'claude';
  if (Object.keys(env).some(key => key.startsWith('CODEX_'))) return 'codex';
  if (Object.keys(env).some(key => key.startsWith('PI_'))) return 'pi';
  if (env.OPENCODE) return 'opencode';
  if (env.ANTIGRAVITY || env.ANTIGRAVITY_AGENT || env.GEMINI_CLI) return 'agy';
  if (env.CURSOR_AGENT) return 'cursor';
  return undefined;
}

/** Who writes in this process: `EDU_AGENT` when set, else the host the environment names, else `cli`. */
export function agentFromEnv(env: NodeJS.ProcessEnv): AgentId {
  return env.EDU_AGENT?.trim() ? parseAgentId(env.EDU_AGENT) : hostAgentFromEnv(env) ?? 'cli';
}
