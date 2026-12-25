import {
  measuredEngine
} from "./chunk-3U3ZYT3I.js";
import "./chunk-6GXTQRCF.js";
import {
  buildContext
} from "./chunk-4I5C4YVQ.js";
import "./chunk-ICQNXX6J.js";
import {
  isGuidanceLinkError,
  readGuidanceFile
} from "./chunk-AVXPB3LX.js";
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

// src/chat/respond.ts
import { join } from "path";
var ROUTING_RULE = "If the user asks for work that should change files or needs a multi-step team, reply with exactly one line `TASK: <the goal, restated precisely>` and nothing else. Otherwise answer directly and concisely in the user's language, citing note ids like [[D-\u2026]] and stating claim bands.";
var CHAT_AGENT = "edu";
function contractCore(source) {
  const marked = /<!-- edu:core -->([\s\S]*?)<!-- \/edu:core -->/.exec(source)?.[1];
  return (marked ?? source.split("<!-- edu:extended -->", 1)[0] ?? source).trim();
}
var warnedContractLinks = /* @__PURE__ */ new Set();
async function readContract(contractPath) {
  try {
    return await readGuidanceFile(contractPath) ?? "";
  } catch (error) {
    if (!isGuidanceLinkError(error)) throw error;
    if (!warnedContractLinks.has(contractPath)) {
      warnedContractLinks.add(contractPath);
      process.emitWarning(`${error.message}; chat contract skipped`, "EduWarning");
    }
    return "";
  }
}
function promptFor(message, history) {
  const turns = history.turns.slice(-6);
  return [...turns.map((turn) => `${turn.role === "user" ? "User" : "Edu"}: ${turn.content}`), `User: ${message}`].join("\n\n");
}
async function respond(options) {
  const { message, history, config, brain, engines, cwd, onEvent, signal } = options;
  const contractPath = options.contractPath ?? join(cwd, ".edu", "EDU.md");
  const [pack, contract] = await Promise.all([
    buildContext(brain, { query: message, budgetTokens: config.context.budgetTokens }, { eduMdPath: contractPath }),
    readContract(contractPath)
  ]);
  const at = () => (/* @__PURE__ */ new Date()).toISOString();
  const noteIds = [...new Set(pack.sections.flatMap((section) => section.noteIds))];
  await onEvent({ type: "brain.recall", agentId: CHAT_AGENT, noteIds, at: at() });
  await onEvent({ type: "agent.spawn", agentId: CHAT_AGENT, role: "lead", cli: config.defaultCli, task: message, at: at() });
  await onEvent({ type: "agent.status", agentId: CHAT_AGENT, status: "running", at: at() });
  const systemPrompt = [contractCore(contract), pack.text, ROUTING_RULE, options.forceChat ? "For this /ask turn, answer directly; do not use TASK routing." : ""].filter(Boolean).join("\n\n");
  const pending = [];
  let output = "";
  let sessionId;
  let ended = false;
  let ok = false;
  const failures = [];
  try {
    for await (const event of measuredEngine(engines(config.defaultCli)).run({
      invocation: { id: crypto.randomUUID(), purpose: "chat" },
      cli: config.defaultCli,
      prompt: promptFor(message, history),
      systemPrompt,
      cwd,
      autonomy: "readonly",
      resumeSessionId: history.sessionId,
      signal
    }, CHAT_AGENT)) {
      if (event.type === "agent.text") output += event.text;
      else if (event.type === "agent.end") {
        ended = true;
        ok = event.ok;
        sessionId = event.sessionId;
        if (!event.ok && event.summary) failures.push(event.summary);
      } else {
        if (event.type === "error") failures.push(event.message);
        pending.push(event);
      }
    }
    const text = output.trim();
    if (failures.length) throw new Error(`Edu chat engine failed: ${failures.join("; ")}`);
    if (!ended) throw new Error("Edu chat engine stopped before finishing its answer");
    if (!ok) throw new Error("Edu chat engine failed");
    if (!text) throw new Error("Edu chat engine returned no answer");
    await onEvent({ type: "agent.text", agentId: CHAT_AGENT, text, at: at() });
    for (const event of pending) await onEvent(event);
    await onEvent({ type: "agent.end", agentId: CHAT_AGENT, ok: true, summary: text, ...sessionId ? { sessionId } : {}, at: at() });
    history.turns.push({ role: "user", content: message }, { role: "assistant", content: text });
    history.turns.splice(0, Math.max(0, history.turns.length - 6));
    if (sessionId) history.sessionId = sessionId;
    const task = !options.forceChat && /^TASK: ([^\r\n]+)$/.exec(text);
    return task ? { kind: "task", goal: task[1].trim() } : { kind: "chat", text };
  } catch (error) {
    for (const event of pending) await onEvent(event);
    await onEvent({ type: "agent.end", agentId: CHAT_AGENT, ok: false, summary: error instanceof Error ? error.message : String(error), ...ended && sessionId ? { sessionId } : {}, at: at() });
    throw error;
  }
}
export {
  respond
};
//# sourceMappingURL=respond-O5H2MHVK.js.map