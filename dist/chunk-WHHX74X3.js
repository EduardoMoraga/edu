// src/adapters/host-files.ts
import { join, win32 } from "path";
var HOST_IDS = ["claude", "codex", "pi", "opencode", "gemini"];
var FILES = {
  claude: [[".claude/CLAUDE.md", "instructions"], [".claude/settings.json", "json"], [".claude.json", "json"]],
  codex: [[".codex/AGENTS.md", "instructions"], [".codex/config.toml", "toml"], [".codex/hooks.json", "hooks"]],
  pi: [[".pi/agent/AGENTS.md", "instructions"], [".pi/agent/settings.json", "json"], [".pi/agent/mcp.json", "json"]],
  opencode: [
    [".config/opencode/AGENTS.md", "instructions"],
    [".config/opencode/opencode.json", "json"],
    [".config/opencode/opencode.jsonc", "jsonc"],
    // TUI plugins (logos, sidebars): OpenCode 2 lists them under `plugins` in cli.json (JSONC-tolerant,
    // so comments survive edits); OpenCode 1 under `plugin` in tui.json / tui.jsonc.
    [".config/opencode/cli.json", "jsonc"],
    [".config/opencode/tui.json", "json"],
    [".config/opencode/tui.jsonc", "jsonc"]
  ],
  gemini: [[".gemini/GEMINI.md", "instructions"], [".gemini/settings.json", "json"]]
};
var SKILL_DIRS = {
  claude: [".claude/skills", ".claude/agents"],
  codex: [".codex/skills", ".agents/skills"],
  pi: [".pi/agent/skills", ".pi/agent/extensions"],
  opencode: [".config/opencode/skills", ".config/opencode/plugins"],
  gemini: [".gemini/skills"]
};
function hostFiles(home, env = {}, hosts = HOST_IDS) {
  const root = env.USERPROFILE || home;
  return hosts.flatMap((host) => FILES[host].map(([relative, kind]) => {
    const pathJoin = /^[A-Za-z]:\\|^\\\\/.test(root) ? win32.join : join;
    const path = host === "opencode" && env.APPDATA && relative.startsWith(".config/opencode/") ? (/^[A-Za-z]:\\|^\\\\/.test(env.APPDATA) ? win32.join : join)(env.APPDATA, relative.slice(".config/".length)) : pathJoin(root, relative);
    return { host, path, relative, kind };
  }));
}
function parseHosts(value) {
  if (!value) return [...HOST_IDS];
  const hosts = value.split(",").map((host) => host.trim());
  const invalid = hosts.filter((host) => !HOST_IDS.includes(host));
  if (invalid.length) throw new Error(`Unknown host: ${invalid.join(", ")}`);
  return [...new Set(hosts)];
}

export {
  HOST_IDS,
  SKILL_DIRS,
  hostFiles,
  parseHosts
};
//# sourceMappingURL=chunk-WHHX74X3.js.map