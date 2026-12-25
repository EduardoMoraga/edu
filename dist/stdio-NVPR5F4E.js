import {
  createEduMcpServer
} from "./chunk-D7Q3JKJI.js";
import "./chunk-QG57N7NY.js";
import "./chunk-TCVDI23S.js";
import {
  selectWorkspace
} from "./chunk-RBBODY6C.js";
import "./chunk-ZNSPGZFV.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-NRRA7AP3.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-R5L6UM5M.js";
import {
  getCapabilities
} from "./chunk-VM2K73ZW.js";
import {
  startHeartbeat
} from "./chunk-FSKLT5LJ.js";
import "./chunk-I75FMYA2.js";
import "./chunk-UPSPAYW3.js";
import "./chunk-D4XEW6AN.js";
import {
  identifyAgent
} from "./chunk-PHVJBVSJ.js";
import "./chunk-RRCOE44E.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-AEIY3CPX.js";
import "./chunk-JSRG42I5.js";
import "./chunk-R37WVHIK.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  openBrain
} from "./chunk-FYPGQ3RX.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-IHVZAXKJ.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-JCX2RJEX.js";
import "./chunk-WIQDN5GH.js";
import "./chunk-ICQNXX6J.js";
import "./chunk-TZ2P3N3A.js";
import "./chunk-IMWH6VU2.js";
import "./chunk-6TYFMJA3.js";
import "./chunk-YEX5NTPF.js";
import {
  suspendNoteCacheSaves
} from "./chunk-TUEOI4GR.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/mcp/stdio.ts
import { existsSync, statSync } from "fs";
import { join, resolve } from "path";
import { fileURLToPath } from "url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
async function runStdioServer(opts = {}) {
  if (opts.policy?.readonly) suspendNoteCacheSaves();
  const server = await createStdioServer(opts);
  const env = opts.env ?? process.env;
  let heartbeat;
  server.server.oninitialized = () => {
    if (opts.policy?.readonly) return;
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
    const selection = await selectWorkspace(project, env, cwd, { create: !opts.policy?.readonly });
    return createEduMcpServer({
      locations: selection.locations,
      now: opts.now,
      env,
      workspace: selection.root ?? "global",
      capabilities,
      toolProfile: profile,
      policy: opts.policy,
      instructions: opts.instructions,
      eduMdPath: join(selection.locations[0].root, "EDU.md")
    });
  }
  const locations = await resolveBrainLocations(cwd, env);
  if (!opts.policy?.readonly) await openBrain(locations, { agent: identifyAgent({ env }) }).init(locations[0]);
  return createEduMcpServer({
    locations,
    now: opts.now,
    env,
    capabilities,
    toolProfile: profile,
    policy: opts.policy,
    instructions: opts.instructions,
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
//# sourceMappingURL=stdio-NVPR5F4E.js.map