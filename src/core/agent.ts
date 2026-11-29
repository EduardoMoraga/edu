import { CLI_IDS, type CliId } from './contracts.js';

/**
 * The agents that can write one profile's brain: the coding CLIs, the Grok CLI, the two hosts that reach Edu
 * without a CLI door (Cursor, Grok Bot) and `cli`, a person at a terminal. `identifyAgent` names one from
 * evidence; `EDU_AGENT` overrides it. Hosts are listed in the order `edu presence` shows them.
 */
export const AGENT_IDS = ['cli', 'claude', 'codex', 'pi', 'opencode', 'agy', 'cursor', 'grok', 'grok-bot'] as const;
export type AgentId = typeof AGENT_IDS[number];

/** Parses `EDU_AGENT`. Unset or blank is `cli`; any other unknown value throws, naming the allowed ids. */
export function parseAgentId(value: string | undefined): AgentId {
  const id = value?.trim();
  if (!id) return 'cli';
  if ((AGENT_IDS as readonly string[]).includes(id)) return id as AgentId;
  throw new Error(`EDU_AGENT must be one of ${AGENT_IDS.join(', ')}, got "${id}"`);
}

/** A variable a host sets for the processes it starts: any non-blank value (`true`), or exactly this one. */
type Expected = string | true;
/** Variables that all hold. */
type Sign = Readonly<Record<string, Expected>>;

/** What Edu knows about a host it can recognise. Each row is an observation, not a guess: see docs/guides/agent-identity.md. */
interface Host {
  /** `clientInfo.name` the host sends on MCP `initialize`, lower case. Matched exactly, or as a prefix with `clientPrefix`. */
  readonly client: string;
  /** The host appends the server's registered name (Grok sends `grok-shell-edu` for a server named `edu`). */
  readonly clientPrefix?: true;
  /** The `agent` written into the provenance of a note this host's MCP client writes. */
  readonly provenance: string;
  /** Variables a process under this host sees. Any one `Sign` is enough. Never a prefix: `CODEX_HOME` and `PI_OFFLINE` are user input. */
  readonly env: readonly Sign[];
  /** A variable that rules the host out: another product sets this host's variables too. */
  readonly unless?: string;
}

type HostId = Exclude<AgentId, 'cli' | 'grok-bot'>;

/**
 * The hosts Edu recognises, observed with each CLI on 2026-11-29. The MCP child of codex, cursor, opencode and agy gets
 * none of these variables, so their `clientInfo.name` is the evidence there. Cursor is read from its source only.
 * Grok Bot has no row: its shell sets `CURSOR_AGENT` and `SAND_AGENT`, which rules cursor out and claims nothing,
 * so it names itself with `EDU_AGENT=grok-bot`.
 */
const HOSTS: Readonly<Record<HostId, Host>> = {
  claude: { client: 'claude-code', provenance: 'claude-code', env: [{ CLAUDECODE: true }] },
  codex: { client: 'codex-mcp-client', provenance: 'codex', env: [{ CODEX_THREAD_ID: true }, { CODEX_CI: '1' }] },
  pi: { client: 'pi', provenance: 'pi', env: [{ PI_CODING_AGENT: 'true' }] },
  opencode: { client: 'opencode', provenance: 'opencode', env: [{ OPENCODE: '1', OPENCODE_SESSION_ID: true }] },
  agy: { client: 'antigravity-client', provenance: 'antigravity', env: [{ ANTIGRAVITY_AGENT: '1' }] },
  cursor: { client: 'cursor', provenance: 'cursor', env: [{ CURSOR_AGENT: '1' }], unless: 'SAND_AGENT' },
  grok: { client: 'grok-shell-', clientPrefix: true, provenance: 'grok', env: [{ GROK_AGENT: '1' }, { GROK_SESSION_ID: true }] },
};
const HOST_IDS = Object.keys(HOSTS) as HostId[];

const value = (env: NodeJS.ProcessEnv, name: string) => env[name]?.trim() || undefined;
const holds = (env: NodeJS.ProcessEnv, sign: Sign) => Object.entries(sign).every(([name, expected]) => expected === true ? value(env, name) !== undefined : value(env, name) === expected);
const runsUnder = (host: Host, env: NodeJS.ProcessEnv) => host.env.some(sign => holds(env, sign)) && !(host.unless && value(env, host.unless));

export interface AgentEvidence {
  /** The environment of the process that writes. */
  env: NodeJS.ProcessEnv;
  /** `clientInfo.name` from the MCP `initialize` request, once the client has sent it. */
  clientName?: string;
}

/**
 * Who writes in this process. In order of trust:
 * 1. `EDU_AGENT`, validated. Whoever registers Edu with a host, or starts a worker CLI, sets it.
 * 2. The MCP client's `clientInfo.name`, case-insensitive: an exact match, or a known prefix for a host that appends the server name.
 * 3. The host's own variables, only when exactly one host matches. A nested host inherits the outer host's variables
 *    (codex under claude sees both), so two matches say nothing about who is writing.
 * 4. `cli`, a person at a terminal.
 */
export function identifyAgent({ env, clientName }: AgentEvidence): AgentId {
  if (value(env, 'EDU_AGENT')) return parseAgentId(env.EDU_AGENT);
  const name = clientName?.trim().toLowerCase();
  const named = name ? HOST_IDS.find(id => HOSTS[id].clientPrefix ? name.startsWith(HOSTS[id].client) : HOSTS[id].client === name) : undefined;
  if (named) return named;
  const under = HOST_IDS.filter(id => runsUnder(HOSTS[id], env));
  return under.length === 1 ? under[0]! : 'cli';
}

/** The crew CLI an agent is, when it is one of the CLIs the crew can start. */
export const cliOfAgent = (agent: AgentId): CliId | undefined => CLI_IDS.find(cli => cli === agent);

/** The `agent` recorded in note provenance for this agent: the host's own name (`claude-code`, `antigravity`), else its id. */
export const provenanceOf = (agent: AgentId): string => (HOSTS as Readonly<Partial<Record<AgentId, Host>>>)[agent]?.provenance ?? agent;
