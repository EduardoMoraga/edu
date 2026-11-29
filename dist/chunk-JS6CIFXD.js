import {
  agentFromEnv,
  touchPresence
} from "./chunk-KMRTHO3S.js";
import {
  globalHome
} from "./chunk-DRWKZUPB.js";
import {
  resolveBrainLocations
} from "./chunk-YVKFWUWE.js";
import {
  openBrain
} from "./chunk-6KC4FDV7.js";

// src/cli/workspace.ts
import { access } from "fs/promises";
async function openWorkspace(ctx, cwd) {
  const env = { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home };
  const locations = await resolveBrainLocations(cwd, env);
  return { locations, primary: locations[0], brain: openBrain(locations, { agent: agentFromEnv(ctx.env) }) };
}
var sessionEnv = (ctx) => ({ ...ctx.env, EDU_HOME: globalHome(ctx) });
async function announcePresence(ctx) {
  await touchPresence(sessionEnv(ctx), agentFromEnv(ctx.env)).catch(() => void 0);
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
//# sourceMappingURL=chunk-JS6CIFXD.js.map