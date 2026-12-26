import {
  canonicalAnchor
} from "./chunk-6VKNJRFI.js";

// src/adapters/paths.ts
import { join, resolve, sep } from "path";
function hostConfigDirs(home, env = {}, options = {}) {
  return {
    claude: resolve((options.claudeConfig ?? true) && env.CLAUDE_CONFIG_DIR || join(home, ".claude")),
    codex: resolve(env.CODEX_HOME || join(home, ".codex")),
    pi: resolve(env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent")),
    opencode: resolve(home, ".config", "opencode"),
    gemini: resolve(home, ".gemini")
  };
}
var installDirs = (home, env = {}) => hostConfigDirs(home, env, { claudeConfig: false });
function pathsFor(cli, scope, root, home, dirs = installDirs(home)) {
  const project = scope === "project";
  const sharedSkills = join(project ? root : home, ".agents/skills");
  switch (cli) {
    case "claude": {
      const base = join(project ? root : home, ".claude");
      return {
        instructions: [join(project ? root : base, "CLAUDE.md")],
        skills: join(base, "skills"),
        agents: join(base, "agents"),
        mcp: join(project ? root : home, project ? ".mcp.json" : ".claude.json"),
        settings: join(base, "settings.json"),
        outputStyle: join(base, "output-styles/edu.md")
      };
    }
    case "codex":
      return {
        instructions: [join(project ? root : dirs.codex, "AGENTS.md")],
        skills: sharedSkills,
        mcp: join(dirs.codex, "config.toml")
      };
    case "pi":
      return {
        instructions: [join(project ? root : dirs.pi, "AGENTS.md")],
        skills: sharedSkills,
        mcp: join(dirs.pi, "mcp.json")
      };
    case "opencode":
      return {
        instructions: [join(project ? root : dirs.opencode, "AGENTS.md")],
        skills: sharedSkills,
        mcp: join(project ? root : dirs.opencode, "opencode.json")
      };
    case "agy":
      return {
        instructions: project ? [join(root, "GEMINI.md"), join(root, "AGENTS.md")] : [join(dirs.gemini, "GEMINI.md"), join(dirs.gemini, "AGENTS.md")],
        skills: sharedSkills
      };
  }
}
function sharedTargetPaths(home, dirs = installDirs(home)) {
  return [join(dirs.codex, "config.toml"), join(dirs.pi, "mcp.json")];
}
function configuredBases(root, home, dirs = installDirs(home)) {
  return [...new Set([root, home].flatMap((base) => [resolve(base), ...[".edu", ".agents", ".claude"].map((name) => resolve(base, name))]).concat([".codex", ".pi", ".config/opencode", ".gemini"].map((name) => resolve(home, name))).concat([dirs.codex, dirs.pi]))];
}
async function pinConfiguredBases(root, home, dirs = installDirs(home)) {
  return Promise.all(configuredBases(root, home, dirs).map(async (path) => ({ path, canonical: await canonicalAnchor(path) })));
}
function baseFor(path, pins) {
  const target = resolve(path);
  return pins.filter((pin) => target === pin.path || target.startsWith(pin.path + sep)).sort((a, b) => b.path.length - a.path.length)[0];
}
function nativePath(value) {
  if (typeof value !== "string") return value;
  if (/^\\\\\?\\UNC\\/i.test(value)) return `\\\\${value.slice(8)}`;
  return /^\\\\\?\\[A-Za-z]:\\/.test(value) ? value.slice(4) : value;
}
function samePath(a, b, platform = process.platform) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = nativePath(a);
  const right = nativePath(b);
  if (platform !== "win32") return left === right;
  const normal = (path) => path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  return normal(left) === normal(right);
}

export {
  hostConfigDirs,
  installDirs,
  pathsFor,
  sharedTargetPaths,
  configuredBases,
  pinConfiguredBases,
  baseFor,
  nativePath,
  samePath
};
//# sourceMappingURL=chunk-KIXXX7TO.js.map