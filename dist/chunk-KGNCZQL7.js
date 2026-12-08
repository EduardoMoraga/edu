import {
  touchPresence
} from "./chunk-NVF65BIM.js";
import {
  globalHome
} from "./chunk-TWOWKS6O.js";
import {
  identifyAgent
} from "./chunk-PHVJBVSJ.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import {
  openBrain
} from "./chunk-FU6F7SQ5.js";

// src/cli/workspace.ts
import { access } from "fs/promises";
async function openWorkspace(ctx, cwd) {
  const env = { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home };
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, primary: locations[0], brain: openBrain(locations, { agent: identifyAgent({ env: ctx.env }) }) };
}
var sessionEnv = (ctx) => ({ ...ctx.env, EDU_HOME: globalHome(ctx) });
async function announcePresence(ctx) {
  await touchPresence(sessionEnv(ctx), identifyAgent({ env: ctx.env })).catch(() => void 0);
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
//# sourceMappingURL=chunk-KGNCZQL7.js.map