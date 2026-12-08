import {
  CLI_IDS
} from "./chunk-IF4OMWY6.js";

// src/core/agent.ts
var AGENT_IDS = ["cli", "claude", "codex", "pi", "opencode", "agy", "cursor", "grok", "grok-bot"];
function parseAgentId(value2) {
  const id = value2?.trim();
  if (!id) return "cli";
  if (AGENT_IDS.includes(id)) return id;
  throw new Error(`EDU_AGENT must be one of ${AGENT_IDS.join(", ")}, got "${id}"`);
}
var HOSTS = {
  claude: { client: "claude-code", provenance: "claude-code", env: [{ CLAUDECODE: true }] },
  codex: { client: "codex-mcp-client", provenance: "codex", env: [{ CODEX_THREAD_ID: true }, { CODEX_CI: "1" }] },
  pi: { client: "pi", provenance: "pi", env: [{ PI_CODING_AGENT: "true" }] },
  opencode: { client: "opencode", provenance: "opencode", env: [{ OPENCODE: "1", OPENCODE_SESSION_ID: true }] },
  agy: { client: "antigravity-client", provenance: "antigravity", env: [{ ANTIGRAVITY_AGENT: "1" }] },
  cursor: { client: "cursor", provenance: "cursor", env: [{ CURSOR_AGENT: "1" }], unless: "SAND_AGENT" },
  grok: { client: "grok-shell-", clientPrefix: true, provenance: "grok", env: [{ GROK_AGENT: "1" }, { GROK_SESSION_ID: true }] }
};
var HOST_IDS = Object.keys(HOSTS);
var value = (env, name) => env[name]?.trim() || void 0;
var holds = (env, sign) => Object.entries(sign).every(([name, expected]) => expected === true ? value(env, name) !== void 0 : value(env, name) === expected);
var runsUnder = (host, env) => host.env.some((sign) => holds(env, sign)) && !(host.unless && value(env, host.unless));
function identifyAgent({ env, clientName }) {
  if (value(env, "EDU_AGENT")) return parseAgentId(env.EDU_AGENT);
  const name = clientName?.trim().toLowerCase();
  const named = name ? HOST_IDS.find((id) => HOSTS[id].clientPrefix ? name.startsWith(HOSTS[id].client) : HOSTS[id].client === name) : void 0;
  if (named) return named;
  const under = HOST_IDS.filter((id) => runsUnder(HOSTS[id], env));
  return under.length === 1 ? under[0] : "cli";
}
var cliOfAgent = (agent) => CLI_IDS.find((cli) => cli === agent);
var provenanceOf = (agent) => HOSTS[agent]?.provenance ?? agent;

export {
  AGENT_IDS,
  identifyAgent,
  cliOfAgent,
  provenanceOf
};
//# sourceMappingURL=chunk-PHVJBVSJ.js.map