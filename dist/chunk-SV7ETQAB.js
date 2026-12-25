import {
  slugify
} from "./chunk-NJXD4YZC.js";
import {
  brainPath,
  isInside
} from "./chunk-TN77SU3F.js";
import {
  TIER_DIRS
} from "./chunk-IF4OMWY6.js";

// src/mcp/tools/annotations.ts
var READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
var BRAIN_WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
var STARTS_AGENTS = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
var SWITCHES_WORKSPACE = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
var STOPS_AGENT = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
var TOOL_ANNOTATIONS = {
  edu_brief: READ,
  edu_recall: READ,
  edu_read: READ,
  edu_capabilities: READ,
  edu_commitments: READ,
  edu_crew_status: READ,
  edu_crew_result: READ,
  edu_crew_artifact: READ,
  edu_projects: READ,
  edu_route: READ,
  // Switching writes nothing, but it replaces the brain this session writes to and the folder crew tools may
  // work in (a non-additive change of the session's environment), so hosts should ask first.
  edu_project_use: SWITCHES_WORKSPACE,
  edu_remember: BRAIN_WRITE,
  edu_feedback: BRAIN_WRITE,
  edu_propose_canonical: BRAIN_WRITE,
  edu_session_open: BRAIN_WRITE,
  edu_session_close: BRAIN_WRITE,
  edu_crew_dispatch: STARTS_AGENTS,
  edu_crew_review: STARTS_AGENTS,
  edu_orchestrate: STARTS_AGENTS,
  edu_crew_approve: STARTS_AGENTS,
  edu_crew_cancel: STOPS_AGENT
};

// src/mcp/policy.ts
import { join } from "path";
var REFRESHING_READS = /* @__PURE__ */ new Set(["edu_crew_status", "edu_crew_result"]);
var READ_ONLY_TOOLS = Object.entries(TOOL_ANNOTATIONS).filter(([name, annotations]) => annotations.readOnlyHint && !REFRESHING_READS.has(name)).map(([name]) => name);
function parseWriteFolders(value) {
  const items = (typeof value === "string" ? value.split(",") : value).map((item) => item.trim()).filter(Boolean);
  if (!items.length) throw new Error("--write-folders needs at least one folder relative to the brain folder, e.g. 2-episodic,3-transitive");
  return [...new Set(items.map(normalizeFolder))];
}
function normalizeFolder(raw) {
  if (raw.includes("\0")) throw new Error("Write folder must not contain a NUL byte");
  const slashed = raw.replace(/\\/g, "/");
  if (slashed.startsWith("/") || slashed.startsWith("~") || /^[a-zA-Z]:/.test(slashed)) throw new Error(`Write folder must be relative to the brain folder: ${raw}`);
  const parts = slashed.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) throw new Error(`Write folder must not contain "..": ${raw}`);
  if (!parts.length) throw new Error(`Write folder must name a folder inside the brain, not the brain itself: ${raw}. Omit --write-folders to allow the whole brain.`);
  return parts.join("/");
}
function isWritable(target, locations, folders) {
  return locations.some((location) => {
    const base = brainPath(location);
    return isInside(base, target) && folders.some((folder) => isInside(join(base, folder), target));
  });
}
function readOnlyError(tool) {
  return new Error(`${tool} is blocked: this Edu MCP server is read-only (the default for edu mcp --http). Read tools: ${READ_ONLY_TOOLS.join(", ")}. Restart the server with --readwrite to allow memory writes.`);
}
async function writeTargets(tool, input, scope) {
  const brain = brainPath(scope.locations()[0]);
  const tier = (name) => join(brain, TIER_DIRS[name]);
  const noteFile = async (id) => {
    const note = typeof id === "string" ? await scope.brain().read(id) : void 0;
    if (!note) throw new Error(`${tool} is blocked: note ${String(id)} was not found, so its folder cannot be checked against --write-folders`);
    return note.path;
  };
  switch (tool) {
    case "edu_project_use":
      return [];
    case "edu_session_open":
      return [tier("episodic")];
    // Closing may store lessons and runs maintenance, which can promote or retire notes in every tier.
    case "edu_session_close":
      return [tier("episodic"), tier("transitive"), tier("canonical")];
    case "edu_remember": {
      const own = tier(input.tier === "episodic" ? "episodic" : "transitive");
      return input.supersedes === void 0 ? [own] : [own, await noteFile(input.supersedes)];
    }
    case "edu_propose_canonical":
      return [join(tier("canonical"), slugify(typeof input.kind === "string" ? input.kind : "domain"))];
    case "edu_feedback":
      return [await noteFile(input.id)];
    default:
      return void 0;
  }
}
function createPolicyGuard(policy, scope) {
  const folders = policy.writeFolders?.length ? policy.writeFolders : void 0;
  return async (tool, input) => {
    if (REFRESHING_READS.has(tool) && (policy.readonly || folders)) {
      throw new Error(`${tool} is blocked: it refreshes crew jobs as it reads (an expired job is marked failed and its pane closed), which ${policy.readonly ? "a read-only" : "a --write-folders"} server never does. Use edu_crew_artifact to read a job's output.`);
    }
    if (TOOL_ANNOTATIONS[tool]?.readOnlyHint === true) return;
    if (policy.readonly) throw readOnlyError(tool);
    if (!folders) return;
    const targets = await writeTargets(tool, input, scope);
    if (!targets) throw new Error(`${tool} is blocked: its effects cannot be confined to --write-folders (${folders.join(", ")}). Restart without --write-folders to allow it.`);
    const outside = targets.find((target) => !isWritable(target, scope.locations(), folders));
    if (outside !== void 0) throw new Error(`${tool} is blocked: it would write outside --write-folders (${folders.join(", ")})`);
  };
}

export {
  TOOL_ANNOTATIONS,
  REFRESHING_READS,
  parseWriteFolders,
  createPolicyGuard
};
//# sourceMappingURL=chunk-SV7ETQAB.js.map