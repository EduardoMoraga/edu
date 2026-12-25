import {
  estimateTokens,
  truncateToTokens
} from "./chunk-ICQNXX6J.js";

// src/mcp/instructions.ts
import { constants } from "fs";
import { lstat, open } from "fs/promises";
var INSTRUCTIONS_TOKEN_BUDGET = 1200;
var INSTRUCTIONS_BYTE_CAP = 64 * 1024;
var MARKER = "\n\n[Instructions truncated; read the rest with edu_brief.]";
function boundInstructions(text, budget = INSTRUCTIONS_TOKEN_BUDGET) {
  if (estimateTokens(text) <= budget) return text;
  const room = budget - estimateTokens(MARKER);
  if (room <= 0) return truncateToTokens(text, budget);
  const lines = text.split("\n");
  let kept = 0;
  let spent = 0;
  for (const line of lines) {
    const cost = estimateTokens(`${line}
`);
    if (spent + cost > room) break;
    spent += cost;
    kept++;
  }
  const head = kept ? lines.slice(0, kept).join("\n").trimEnd() : truncateToTokens(lines[0], room);
  return `${head}${MARKER}`;
}
var InstructionsLinkError = class extends Error {
  constructor(file) {
    super(`Refusing to read instructions through a symbolic link: ${file}`);
    this.name = "InstructionsLinkError";
  }
};
async function readInstructionsFile(file, maxBytes = INSTRUCTIONS_BYTE_CAP, seams = {}) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
    throw error;
  }
  if (info.isSymbolicLink()) throw new InstructionsLinkError(file);
  if (!info.isFile()) return void 0;
  await seams.afterCheck?.();
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw new InstructionsLinkError(file);
    const size = Math.max(0, Math.min(maxBytes, opened.size));
    const buffer = Buffer.alloc(size);
    const { bytesRead } = size ? await handle.read(buffer, 0, size, 0) : { bytesRead: 0 };
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch (error) {
    if (error.code === "ELOOP") throw new InstructionsLinkError(file);
    throw error;
  } finally {
    await handle?.close();
  }
}
async function loadInstructions(source) {
  const file = source.explicit ?? source.fallback;
  if (!file) return void 0;
  let text;
  try {
    text = await readInstructionsFile(file);
  } catch (error) {
    if (error instanceof InstructionsLinkError) throw error;
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    throw error;
  }
  if (text === void 0) {
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    return void 0;
  }
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  return clean ? boundInstructions(clean, source.budget) : void 0;
}

export {
  INSTRUCTIONS_TOKEN_BUDGET,
  INSTRUCTIONS_BYTE_CAP,
  boundInstructions,
  InstructionsLinkError,
  readInstructionsFile,
  loadInstructions
};
//# sourceMappingURL=chunk-VWQNAFTQ.js.map