import {
  estimateTokens,
  truncateToTokens
} from "./chunk-ICQNXX6J.js";

// src/mcp/instructions.ts
import { constants } from "fs";
import { lstat, open } from "fs/promises";
var INSTRUCTIONS_TOKEN_BUDGET = 1200;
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
async function loadInstructions(source) {
  const file = source.explicit ?? source.fallback;
  if (!file) return void 0;
  const label = source.explicit ? "--instructions file" : "EDU.md";
  const noFollow = source.noFollowFlag === void 0 ? constants.O_NOFOLLOW : source.noFollowFlag ?? void 0;
  const unreadable = (error) => {
    const code = error.code;
    if (code === "ELOOP") return new Error(`${label} must not be a symlink: ${file}`);
    if (source.explicit) return new Error(`--instructions file cannot be read: ${source.explicit}`);
    return code === "ENOENT" ? void 0 : error;
  };
  let checked;
  if (noFollow === void 0) {
    try {
      checked = await lstat(file);
    } catch (error) {
      const refusal = unreadable(error);
      if (refusal === void 0) return void 0;
      throw refusal;
    }
    if (checked.isSymbolicLink()) throw new Error(`${label} must not be a symlink: ${file}`);
    if (!checked.isFile()) throw new Error(`${label} must be a regular file: ${file}`);
  }
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (noFollow ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    const refusal = unreadable(error);
    if (refusal === void 0) return void 0;
    throw refusal;
  }
  let text;
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new Error(`${label} must be a regular file: ${file}`);
    if (checked && (opened.dev !== checked.dev || opened.ino !== checked.ino)) throw new Error(`${label} changed while it was opened: ${file}`);
    text = await handle.readFile({ encoding: "utf8" });
  } finally {
    await handle.close().catch(() => void 0);
  }
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  return clean ? boundInstructions(clean, source.budget) : void 0;
}

export {
  INSTRUCTIONS_TOKEN_BUDGET,
  boundInstructions,
  loadInstructions
};
//# sourceMappingURL=chunk-YC3RWPZ6.js.map