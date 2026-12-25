import {
  createEduMcpServer
} from "./chunk-S6233BFJ.js";
import "./chunk-YHBDQX3Y.js";
import "./chunk-TVP4VM5J.js";
import "./chunk-WFZL7A2G.js";
import "./chunk-UEXZQBSO.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-4CDWGJUG.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-7AI2L26H.js";
import {
  sessionStart,
  workspaceBrief
} from "./chunk-J6J5DCJZ.js";
import "./chunk-E6MRELM6.js";
import "./chunk-WXEJTOZM.js";
import "./chunk-4IQPXQLE.js";
import "./chunk-B44GPNM5.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-T7GCSWBT.js";
import "./chunk-P2LRCMTP.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-H7MNQKTR.js";
import "./chunk-CPWCBBSN.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-RLDSRA7M.js";
import "./chunk-KUQYERTP.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-R37WVHIK.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  seedCorpus
} from "./chunk-FCMASWRZ.js";
import {
  openBrain
} from "./chunk-CBQZBWGN.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-YJJ3LOBV.js";
import {
  estimateTokens
} from "./chunk-ICQNXX6J.js";
import "./chunk-AVXPB3LX.js";
import "./chunk-GCXOIHR4.js";
import "./chunk-7KOZJWQ3.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-Q4IKPWKH.js";
import "./chunk-WHSMF2EZ.js";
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
//# sourceMappingURL=bench-context-GOLRBVSB.js.map