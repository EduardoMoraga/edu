import {
  createEduMcpServer
} from "./chunk-M2LU6AIA.js";
import {
  selectWorkspace
} from "./chunk-V7PY3J53.js";
import {
  getCapabilities
} from "./chunk-VM2K73ZW.js";
import "./chunk-UPSPAYW3.js";
import {
  startHeartbeat
} from "./chunk-2XG4GDFC.js";
import "./chunk-QD5ELPAA.js";
import "./chunk-PG3FKJ6H.js";
import {
  identifyAgent
} from "./chunk-VSUT5F4U.js";
import "./chunk-S6RHR67T.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-DI2KFOJ6.js";
import "./chunk-OURLMRSP.js";
import "./chunk-JEFKRUHV.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import "./chunk-AINX4RRX.js";
import "./chunk-3JSZWR6K.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-R37WVHIK.js";
import "./chunk-KLV4TDB7.js";
import {
  openBrain
} from "./chunk-UY5TTWSH.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-YQNJG4DK.js";
import "./chunk-ICQNXX6J.js";
import "./chunk-LGFIFHLH.js";
import "./chunk-WBNGVQLP.js";
import "./chunk-EWBBPQVA.js";
import "./chunk-TN77SU3F.js";
import "./chunk-6VFEBPIR.js";

// src/mcp/stdio.ts
import { existsSync, statSync } from "fs";
import { join, resolve } from "path";
import { fileURLToPath } from "url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
async function runStdioServer(opts = {}) {
  const server = await createStdioServer(opts);
  const env = opts.env ?? process.env;
  let heartbeat;
  server.server.oninitialized = () => {
    heartbeat ??= startHeartbeat(env, identifyAgent({ env, clientName: server.server.getClientVersion()?.name }));
  };
  await server.connect(new StdioServerTransport());
  return server;
}
async function createStdioServer(opts = {}) {
  const env = opts.env ?? process.env;
  const cwd = opts.cwd ?? launchDirectory(env);
  const profile = opts.toolProfile ?? env.EDU_MCP_PROFILE ?? "full";
  if (profile !== "full" && profile !== "memory") throw new Error("Unknown MCP tool profile; use full or memory");
  const capabilities = () => JSON.stringify({ ...getCapabilities(), toolProfile: profile });
  const workspaceLocked = env.EDU_LOCK_WORKSPACE === "1";
  const project = workspaceLocked ? void 0 : opts.project?.trim() || env.EDU_PROJECT?.trim() || void 0;
  if (project) {
    const selection = await selectWorkspace(project, env, cwd, { create: true });
    return createEduMcpServer({
      locations: selection.locations,
      now: opts.now,
      env,
      workspace: selection.root ?? "global",
      capabilities,
      toolProfile: profile,
      eduMdPath: join(selection.locations[0].root, "EDU.md")
    });
  }
  const locations = await resolveBrainLocations(cwd, env);
  const brain = openBrain(locations, { agent: identifyAgent({ env }) });
  await brain.init(locations[0]);
  return createEduMcpServer({
    locations,
    now: opts.now,
    env,
    capabilities,
    toolProfile: profile,
    workspaceLocked,
    eduMdPath: join(locations[0].root, "EDU.md"),
    resolveLocations: async (mcp) => {
      if (workspaceLocked) return void 0;
      if (!mcp.server.getClientCapabilities()?.roots) return void 0;
      return resolveReboundLocations(cwd, env, async () => (await mcp.server.listRoots()).roots.map((root) => root.uri));
    }
  });
}
var RootsNotReady = class extends Error {
  constructor() {
    super("MCP client roots are not available yet");
  }
};
async function resolveReboundLocations(cwd, env, listRoots) {
  let roots;
  try {
    roots = await listRoots();
  } catch {
    roots = await listRoots();
  }
  const uri = roots.find((root) => root.startsWith("file://"));
  if (!uri) throw new RootsNotReady();
  const dir = resolve(fileURLToPath(uri));
  if (dir === resolve(cwd)) return void 0;
  return resolveBrainLocations(dir, env);
}
function launchDirectory(env, processCwd = process.cwd()) {
  const pwd = env.PWD;
  if (pwd && resolve(pwd) !== resolve(processCwd) && existsSync(pwd) && statSync(pwd).isDirectory() && /[\\/]plugins?[\\/]/.test(processCwd)) return pwd;
  return processCwd;
}
export {
  RootsNotReady,
  createStdioServer,
  launchDirectory,
  resolveReboundLocations,
  runStdioServer
};
//# sourceMappingURL=stdio-BAPRAI4X.js.map