import {
  estimateTokens,
  truncateToTokens
} from "./chunk-ICQNXX6J.js";

// src/mcp/instructions.ts
import { readFile } from "fs/promises";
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
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    if (error.code === "ENOENT") return void 0;
    throw error;
  }
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  return clean ? boundInstructions(clean, source.budget) : void 0;
}

export {
  INSTRUCTIONS_TOKEN_BUDGET,
  boundInstructions,
  loadInstructions
};
//# sourceMappingURL=chunk-7N72D66U.js.map