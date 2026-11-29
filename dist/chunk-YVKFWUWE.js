import {
  stopsAtCeiling,
  withBrainDir
} from "./chunk-YPR7PZSQ.js";

// src/brain/locations.ts
import { realpathSync } from "fs";
import { stat } from "fs/promises";
import { homedir, userInfo } from "os";
import { dirname, join, resolve } from "path";
function osAccountHome() {
  try {
    return userInfo().homedir || void 0;
  } catch {
    return void 0;
  }
}
function samePath(file) {
  let real = resolve(file);
  try {
    real = realpathSync.native(real);
  } catch {
  }
  return process.platform === "win32" ? real.toLowerCase() : real;
}
function userHomeRoots(env, accountHome) {
  const homes = [env.HOME, env.USERPROFILE, homedir(), accountHome()].filter((home) => Boolean(home));
  return new Set(homes.map((home) => samePath(join(home, ".edu"))));
}
async function resolveBrainLocations(cwd = process.cwd(), env = process.env, options = {}) {
  const globalRoot = resolve(env.EDU_HOME || join(env.HOME || homedir(), ".edu"));
  const otherHomes = userHomeRoots(env, options.accountHome ?? osAccountHome);
  otherHomes.delete(samePath(globalRoot));
  const locations = [];
  let current = resolve(cwd);
  while (true) {
    const root = join(current, ".edu");
    try {
      if ((await stat(root)).isDirectory()) {
        if (!otherHomes.has(samePath(root))) locations.push(await withBrainDir({ scope: root === globalRoot ? "global" : "project", root }));
        break;
      }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const parent = dirname(current);
    if (parent === current || stopsAtCeiling(parent, env)) break;
    current = parent;
  }
  if (!locations.some((location) => location.root === globalRoot)) locations.push(await withBrainDir({ scope: "global", root: globalRoot }));
  return locations;
}

export {
  resolveBrainLocations
};
//# sourceMappingURL=chunk-YVKFWUWE.js.map