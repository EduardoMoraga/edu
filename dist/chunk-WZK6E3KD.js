import {
  parseJsonObject
} from "./chunk-EWO5MKGL.js";
import {
  exists,
  openWorkspace
} from "./chunk-KGNCZQL7.js";
import {
  withHostLock
} from "./chunk-UPSPAYW3.js";

// src/cli/hooks.ts
import { createHash } from "crypto";
import { join } from "path";
var str = (v) => typeof v === "string" && v.trim() ? v : void 0;
var clip = (text, max) => text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
var short = (id) => id.slice(0, 8);
async function safeHook(ctx, name, body) {
  try {
    await body();
  } catch (error) {
    ctx.err(`edu hook ${name}: ${error instanceof Error ? error.message : String(error)} (ignored)`);
  }
  ctx.setExitCode(0);
}
async function initializedWorkspace(ctx, cwd) {
  const ws = await openWorkspace(ctx, cwd);
  return await exists(join(ws.primary.root, "EDU.md")) ? ws : void 0;
}
async function workspaceBrief(ctx, cwd, options = {}) {
  const ws = await initializedWorkspace(ctx, cwd);
  if (!ws) return void 0;
  const { buildBriefContext, resolveBriefBudget } = await import("./context-ZCYTH3VC.js");
  const budget = await resolveBriefBudget(ws.primary.root, ctx.env, options.budgetTokens);
  const pack = await buildBriefContext(ws.brain, budget, { eduMdPath: join(ws.primary.root, "EDU.md") });
  return { ws, text: pack.text, pack };
}
var hostTag = (source, key) => `host:${source}:${key}`;
async function findHostSession(brain, tag) {
  return (await brain.list({ kind: "session" })).find((note) => note.meta.tags.includes(tag));
}
async function hostSession(root, brain, source, key, title, summary) {
  return withHostLock(root, source, key, async () => {
    const tag = hostTag(source, key);
    const note = await findHostSession(brain, tag) ?? await brain.write({ tier: "episodic", kind: "session", status: "open-session", title, body: "", source, tags: [tag] });
    if (summary === void 0 || note.meta.status !== "open-session") return note;
    return brain.closeSession(note.meta.id, summary);
  });
}
var HOSTS = {
  claude: { source: "claude", label: "Claude Code" },
  codex: { source: "codex", label: "Codex" },
  pi: { source: "pi", label: "Pi" }
};
async function sessionStart(ctx, cwd, options = {}) {
  const input = parseJsonObject(await ctx.readStdin(500));
  const result = await workspaceBrief(ctx, str(input?.cwd) ?? cwd);
  if (!result) return;
  const hostId = str(input?.session_id);
  const reported = str(input?.source);
  const host = HOSTS[options.host ?? ""] ?? (reported === "pi" ? HOSTS.pi : HOSTS.claude);
  const session = hostId && reported ? await hostSession(result.ws.primary.root, result.ws.brain, host.source, hostId, `${host.label} session ${short(hostId)}`) : void 0;
  const text = [result.text.trim(), session ? `Edu session id: ${session.meta.id}` : ""].filter(Boolean).join("\n\n");
  if (text) ctx.out(text);
}
async function agySessionStart(ctx, cwd) {
  let text = "";
  try {
    const input = parseJsonObject(await ctx.readStdin(500));
    const paths = Array.isArray(input?.workspacePaths) ? input.workspacePaths.filter((p) => typeof p === "string" && p.trim() !== "") : [];
    const result = await workspaceBrief(ctx, paths[0] ?? cwd);
    if (result) {
      const conversation = str(input?.conversationId);
      const session = conversation ? await hostSession(result.ws.primary.root, result.ws.brain, "agy", conversation, `Antigravity session ${short(conversation)}`) : void 0;
      text = [result.text.trim(), session ? `Edu session id: ${session.meta.id}` : ""].filter(Boolean).join("\n\n");
    }
  } finally {
    ctx.out(JSON.stringify(text ? { injectSteps: [{ systemMessage: { systemMessage: text } }] } : {}));
  }
}
async function sessionEnd(ctx, cwd) {
  const input = parseJsonObject(await ctx.readStdin(1e3));
  const sessionId = str(input?.session_id);
  if (!input || !sessionId) throw new Error("expected Claude SessionEnd JSON with session_id on stdin");
  const ws = await initializedWorkspace(ctx, str(input.cwd) ?? cwd);
  if (!ws) return;
  const host = str(input.source) === "pi" ? { source: "pi", label: "Pi" } : { source: "claude", label: "Claude Code" };
  const transcript = str(input.transcript_path);
  const reason = str(input.reason);
  const summary = [
    `${host.label} session ${sessionId} ended${reason ? ` (${reason})` : ""}.`,
    transcript ? `Transcript: ${transcript} (path only; its content was not read or summarized).` : "Transcript: not reported."
  ].join("\n");
  await hostSession(ws.primary.root, ws.brain, host.source, sessionId, `${host.label} session ${short(sessionId)}`, summary);
  const { autoMaintain } = await import("./auto-maintain-TOUKI7LT.js");
  await autoMaintain(ws.brain, ws.primary.root);
}
async function codexNotify(ctx, cwd, payload) {
  const input = parseJsonObject(payload ?? "");
  if (!input) throw new Error("expected Codex notify JSON as the last argument");
  if (input.type !== "agent-turn-complete") return;
  const ws = await initializedWorkspace(ctx, str(input.cwd) ?? cwd);
  if (!ws) return;
  const thread = str(input["thread-id"]) ?? str(input["turn-id"]) ?? "unknown";
  const messages = Array.isArray(input["input-messages"]) ? input["input-messages"].filter((m) => typeof m === "string") : [];
  const last = str(input["last-assistant-message"]);
  const summary = [
    `Codex turn completed (thread ${thread}).`,
    messages[0] ? `Asked: ${clip(messages[0], 200)}` : void 0,
    last ? `Answered: ${clip(last, 400)}` : void 0,
    "Captured: clipped question/answer only; nothing else was extracted."
  ].filter(Boolean).join("\n");
  const turn = str(input["turn-id"]) ?? createHash("sha256").update(JSON.stringify([thread, messages, last ?? ""])).digest("hex").slice(0, 16);
  await hostSession(ws.primary.root, ws.brain, "codex", `${thread}:${turn}`, `Codex turn ${short(thread)}`, summary);
  const { autoMaintain } = await import("./auto-maintain-TOUKI7LT.js");
  await autoMaintain(ws.brain, ws.primary.root);
}

export {
  safeHook,
  workspaceBrief,
  sessionStart,
  agySessionStart,
  sessionEnd,
  codexNotify
};
//# sourceMappingURL=chunk-WZK6E3KD.js.map