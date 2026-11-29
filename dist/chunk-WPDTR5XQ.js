import {
  touchPresence
} from "./chunk-PVAJ77XX.js";
import {
  globalHome
} from "./chunk-3GP7AXNZ.js";
import {
  identifyAgent
} from "./chunk-XZ556HTW.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import {
  openBrain
} from "./chunk-2C4HK4NI.js";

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
//# sourceMappingURL=chunk-WPDTR5XQ.js.map