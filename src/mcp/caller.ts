/** Which host is calling the MCP server: the one detector of core/agent.ts, seen as note provenance and as a crew CLI. */
import { cliOfAgent, identifyAgent, provenanceOf } from '../core/agent.js';
import type { CliId } from '../core/contracts.js';

/** Provenance `agent` for an MCP client name (from initialize); undefined when the client sends none. */
export function agentOfClient(clientName: string | undefined): string | undefined {
  if (!clientName?.trim()) return undefined;
  const agent = identifyAgent({ env: {}, clientName });
  if (agent !== 'cli') return provenanceOf(agent);
  // Any other MCP client (Copilot, …) is recorded by its own name, normalized.
  const slug = clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return slug || undefined;
}

/** The crew CLI that is calling, so a review goes to a different one; undefined for a caller the crew cannot start. */
export function detectCallerCli(env: NodeJS.ProcessEnv, clientName?: string): CliId | undefined {
  return cliOfAgent(identifyAgent({ env, clientName }));
}
