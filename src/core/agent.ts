/**
 * The agents that can write one profile's brain: the five coding CLIs, the two hosts that reach Edu without a
 * CLI door (Cursor, Grok Bot) and `cli`, a person at a terminal. `EDU_AGENT` names one; unset means `cli`.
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
