import {
  getGlyphs,
  renderStatusline
} from "./chunk-IK4YS5DS.js";
import {
  lessonCount,
  openWorkspace
} from "./chunk-BMG2C2EJ.js";
import {
  identityName
} from "./chunk-VIPPJNXT.js";

// src/cli/statusline.ts
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
function parseJsonObject(text) {
  if (!text.trim()) return void 0;
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : void 0;
  } catch {
    return void 0;
  }
}
function ctxPercentFromClaude(input) {
  if (!input) return void 0;
  const direct = num(input.ctxPercent);
  if (direct !== void 0) return direct;
  const win = input.context_window;
  if (!isObject(win)) return void 0;
  const used = num(win.used_percentage);
  if (used !== void 0) return used;
  const size = num(win.context_window_size);
  if (!size || size <= 0) return void 0;
  const current = win.current_usage;
  if (isObject(current)) {
    const tokens = (num(current.input_tokens) ?? 0) + (num(current.cache_creation_input_tokens) ?? 0) + (num(current.cache_read_input_tokens) ?? 0);
    return tokens / size * 100;
  }
  const total = num(win.total_input_tokens);
  return total === void 0 ? void 0 : total / size * 100;
}
function claudeCwd(input) {
  if (!input) return void 0;
  const ws = input.workspace;
  if (isObject(ws) && typeof ws.current_dir === "string") return ws.current_dir;
  return typeof input.cwd === "string" ? input.cwd : void 0;
}
async function statuslineText(ctx, cwd, stdinText) {
  const input = parseJsonObject(stdinText);
  const { brain, primary } = await openWorkspace(ctx, claudeCwd(input) ?? cwd);
  const [stats, name] = await Promise.all([brain.stats(), identityName(primary.root)]);
  return renderStatusline(
    { brainNotes: stats.total, lessons: lessonCount(stats.byStatus), ctxPercent: ctxPercentFromClaude(input) },
    { glyphs: getGlyphs(ctx.env), name }
  );
}

export {
  parseJsonObject,
  statuslineText
};
//# sourceMappingURL=chunk-G73JSHMH.js.map