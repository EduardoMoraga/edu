import {
  createEduMcpServer
} from "./chunk-NR5A2GB4.js";
import "./chunk-7ZXZRJ2Z.js";
import "./chunk-6PHQT7MX.js";
import "./chunk-4PFA4K6T.js";
import "./chunk-ODJ5SLDI.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-CVMKEXYX.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-DUPZAXIO.js";
import {
  sessionStart,
  workspaceBrief
} from "./chunk-GQQPC6PS.js";
import "./chunk-EULRP6N3.js";
import "./chunk-HYZELBP7.js";
import "./chunk-E5XP5MEC.js";
import "./chunk-3DTKHKWX.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-TWOWKS6O.js";
import "./chunk-YDVVWX32.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-H7MNQKTR.js";
import "./chunk-VMEXKWFI.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-BGW6FMNX.js";
import "./chunk-JSRG42I5.js";
import "./chunk-R37WVHIK.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  seedCorpus
} from "./chunk-AKAP6D2K.js";
import {
  openBrain
} from "./chunk-ICQSSS7F.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-4I5C4YVQ.js";
import {
  estimateTokens
} from "./chunk-ICQNXX6J.js";
import "./chunk-AVXPB3LX.js";
import "./chunk-DPFVK5VF.js";
import "./chunk-OYME2TO2.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-TYL44YMH.js";
import "./chunk-BJ2FMJLF.js";
import "./chunk-TN77SU3F.js";
import "./chunk-4WUGZPWF.js";
import "./chunk-U76EFX5G.js";

// src/cli/bench-context.ts
import { mkdir, mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
function commonPrefixLength(a, b) {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}
var bytes = (text) => Buffer.byteLength(text, "utf8");
function benchContext(base, cwd, stdin, out) {
  return {
    cwd,
    env: { HOME: join(base, "home"), EDU_HOME: join(base, "home", ".edu"), EDU_CEILING_DIRECTORIES: base, NO_COLOR: "1" },
    home: join(base, "home"),
    out: (text) => void out.push(text),
    err: () => void 0,
    readStdin: async () => stdin,
    isTTY: false,
    stdinIsTTY: false,
    confirm: async () => false,
    detectClis: async () => [],
    setExitCode: () => void 0
  };
}
async function hookOutput(base, cwd, sessionId) {
  const out = [];
  await sessionStart(benchContext(base, cwd, JSON.stringify({ session_id: sessionId, source: "startup", cwd }), out), cwd);
  return out.join("\n");
}
async function mcpToolCost(locations, profile) {
  const server = createEduMcpServer({ locations, env: {}, toolProfile: profile });
  const client = new Client({ name: "edu-bench", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    const json = JSON.stringify(tools);
    return {
      tools: tools.length,
      tokens: estimateTokens(json),
      bytes: bytes(json),
      perTool: tools.map((tool) => ({ name: tool.name, tokens: estimateTokens(JSON.stringify(tool)) })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
    };
  } finally {
    await client.close();
    await server.close();
  }
}
async function runContextBench(options = {}) {
  const base = await mkdtemp(join(options.tmpRoot ?? tmpdir(), "edu-bench-context-"));
  try {
    const cwd = join(base, "project");
    await mkdir(join(base, "home"), { recursive: true });
    await seedCorpus(join(cwd, ".edu"));
    const plain = await workspaceBrief(benchContext(base, cwd, "", []), cwd);
    if (!plain) throw new Error("bench brain was not initialized");
    const first = await hookOutput(base, cwd, "bench-session-a");
    const second = await hookOutput(base, cwd, "bench-session-b");
    await openBrain([{ scope: "project", root: join(cwd, ".edu") }]).recall("scheduler locks");
    const afterRecall = await hookOutput(base, cwd, "bench-session-a");
    const chars = commonPrefixLength(first, second);
    const prefix = first.slice(0, first.lastIndexOf("\n", chars - 1) + 1 || (chars === first.length && chars === second.length ? chars : 0));
    const firstLines = first.split("\n");
    const difference = second.split("\n").find((line, i) => line !== firstLines[i]);
    const secondTokens = estimateTokens(second);
    const prefixTokens = estimateTokens(prefix);
    const locations = [{ scope: "project", root: join(cwd, ".edu") }];
    return {
      brief: { budgetTokens: plain.pack.budgetTokens, tokens: estimateTokens(plain.text), bytes: bytes(plain.text), hookTokens: estimateTokens(first), hookBytes: bytes(first) },
      stability: {
        identical: first === second,
        firstTokens: estimateTokens(first),
        secondTokens,
        commonPrefixTokens: prefixTokens,
        commonPrefixRatio: secondTokens ? Math.round(prefixTokens / secondTokens * 1e4) / 1e4 : 1,
        firstDifference: first === second ? null : difference ?? "(second output is a prefix of the first)",
        afterRecallIdentical: afterRecall === first
      },
      mcp: { full: await mcpToolCost(locations, "full"), memory: await mcpToolCost(locations, "memory") }
    };
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
export {
  commonPrefixLength,
  mcpToolCost,
  runContextBench
};
//# sourceMappingURL=bench-context-2ABOCTNB.js.map