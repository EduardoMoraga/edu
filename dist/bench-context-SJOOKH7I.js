import {
  createEduMcpServer
} from "./chunk-SCMSNCDZ.js";
import "./chunk-5SUNFSWB.js";
import "./chunk-VZOYYM5S.js";
import "./chunk-RBBODY6C.js";
import "./chunk-ZNSPGZFV.js";
import "./chunk-X4DEIY6R.js";
import "./chunk-AINX4RRX.js";
import "./chunk-NRRA7AP3.js";
import "./chunk-V6HB3CPI.js";
import "./chunk-R5L6UM5M.js";
import {
  sessionStart,
  workspaceBrief
} from "./chunk-DPC2MZZF.js";
import "./chunk-CNEHHRXQ.js";
import "./chunk-LZP43TN2.js";
import "./chunk-FSKLT5LJ.js";
import "./chunk-I75FMYA2.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-TWOWKS6O.js";
import "./chunk-F6IZZZZY.js";
import "./chunk-UPSPAYW3.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-PHVJBVSJ.js";
import "./chunk-RRCOE44E.js";
import "./chunk-T2BRGQ4L.js";
import "./chunk-WW76C24A.js";
import "./chunk-AEIY3CPX.js";
import "./chunk-JSRG42I5.js";
import "./chunk-R37WVHIK.js";
import "./chunk-3U3ZYT3I.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-6GXTQRCF.js";
import "./chunk-I5GLGCYA.js";
import {
  seedCorpus
} from "./chunk-7QVDEBKJ.js";
import {
  openBrain
} from "./chunk-FYPGQ3RX.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-IHVZAXKJ.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-BKRA3WNY.js";
import "./chunk-H72E5E7C.js";
import {
  estimateTokens
} from "./chunk-ICQNXX6J.js";
import "./chunk-TZ2P3N3A.js";
import "./chunk-IMWH6VU2.js";
import "./chunk-6TYFMJA3.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-TUEOI4GR.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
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
//# sourceMappingURL=bench-context-SJOOKH7I.js.map