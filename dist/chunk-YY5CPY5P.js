import {
  parseAgentId,
  touchPresence
} from "./chunk-YACB7CFT.js";
import {
  globalHome
} from "./chunk-DRWKZUPB.js";
import {
  resolveBrainLocations
} from "./chunk-ORYLFQE5.js";
import {
  openBrain
} from "./chunk-6KC4FDV7.js";

// src/cli/workspace.ts
import { access } from "fs/promises";
async function openWorkspace(ctx, cwd) {
  const env = { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home };
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, primary: locations[0], brain: openBrain(locations, { agent: parseAgentId(ctx.env.EDU_AGENT) }) };
}
var sessionEnv = (ctx) => ({ ...ctx.env, EDU_HOME: globalHome(ctx) });
async function announcePresence(ctx) {
  await touchPresence(sessionEnv(ctx), parseAgentId(ctx.env.EDU_AGENT)).catch(() => void 0);
}
async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
function lessonCount(byStatus) {
  return (byStatus.candidate ?? 0) + (byStatus.proven ?? 0);
}

export {
  openWorkspace,
  sessionEnv,
  announcePresence,
  exists,
  lessonCount
};
//# sourceMappingURL=chunk-YY5CPY5P.js.map