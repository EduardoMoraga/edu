// src/brain/learning.ts
function learnedWeight(usage, now = /* @__PURE__ */ new Date(), halfLifeDays = 45, since) {
  const stats = sanitizeUsage(usage);
  const laplace = (stats.wins + 1) / (stats.wins + stats.losses + 2);
  const from = Date.parse(typeof stats.lastUsed === "string" ? stats.lastUsed : since ?? "");
  const days = Number.isFinite(from) ? Math.max(0, (now.getTime() - from) / 864e5) : 0;
  return Math.max(0.25, laplace * Math.pow(0.5, days / halfLifeDays));
}
var MAX_EVENT_ID_LENGTH = 200;
var PROMOTION_VERIFIED_WINS = 3;
var INACTIVITY_DAYS = 180;
function assertFeedbackContext(context) {
  const value = context;
  if (!value || typeof value !== "object") throw new Error("Feedback context must be an object");
  if (typeof value.eventId !== "string" || !value.eventId.trim() || value.eventId.length > MAX_EVENT_ID_LENGTH) throw new Error(`Feedback context eventId must be a non-empty string of at most ${MAX_EVENT_ID_LENGTH} characters`);
  if (typeof value.verified !== "boolean") throw new Error("Feedback context verified must be a boolean");
  if (value.evidence !== void 0 && !(Array.isArray(value.evidence) && value.evidence.every((item) => typeof item === "string"))) throw new Error("Feedback context evidence must be an array of strings");
}
function outcomesOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry) => entry[1] === "win" || entry[1] === "loss"));
}
function sanitizeUsage(usage) {
  const raw = usage && typeof usage === "object" ? usage : {};
  const count = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
  const out = { ...raw, uses: count(raw.uses), wins: count(raw.wins), losses: count(raw.losses) };
  if ("verifiedWins" in raw) out.verifiedWins = count(raw.verifiedWins);
  if ("verifiedLosses" in raw) out.verifiedLosses = count(raw.verifiedLosses);
  if ("events" in raw) out.events = Array.isArray(raw.events) ? raw.events.filter((key) => typeof key === "string") : [];
  if ("outcomes" in raw) out.outcomes = outcomesOf(raw.outcomes);
  return out;
}
function feedbackUsage(usage, helpful, now = /* @__PURE__ */ new Date(), context) {
  if (context !== void 0) assertFeedbackContext(context);
  const current = sanitizeUsage(usage);
  if (context === void 0) return { ...current, wins: current.wins + Number(helpful), losses: current.losses + Number(!helpful) };
  const events = current.events ?? [];
  const advisory = `a:${context.eventId}`, verified = `v:${context.eventId}`;
  if (events.includes(verified) || !context.verified && events.includes(advisory)) return usage;
  const counted = events.includes(advisory);
  const next = { ...current };
  if (!counted) {
    next.wins += Number(helpful);
    next.losses += Number(!helpful);
  }
  if (context.verified) {
    if (helpful) {
      next.verifiedWins = (current.verifiedWins ?? 0) + 1;
      next.lastVerified = now.toISOString();
    } else next.verifiedLosses = (current.verifiedLosses ?? 0) + 1;
  }
  next.events = [...events.filter((key) => key !== advisory || !context.verified), context.verified ? verified : advisory];
  next.outcomes = { ...current.outcomes, [context.eventId]: helpful ? "win" : "loss" };
  return next;
}
function recordUsage(usage, now = /* @__PURE__ */ new Date()) {
  const current = usage ?? { uses: 0, wins: 0, losses: 0 };
  return { ...current, uses: current.uses + 1, lastUsed: now.toISOString() };
}
function isVerifiedLesson(usage) {
  const wins = usage?.verifiedWins ?? 0, losses = usage?.verifiedLosses ?? 0;
  return wins >= PROMOTION_VERIFIED_WINS && (wins + 1) / (wins + losses + 2) >= 0.7;
}
function lessonStatus(meta, now = /* @__PURE__ */ new Date()) {
  if (meta.kind !== "lesson") return meta.status;
  if (meta.status === "retired") return "retired";
  const usage = sanitizeUsage(meta.usage);
  if (meta.status === "proven") {
    const wins = usage.verifiedWins ?? 0, losses = usage.verifiedLosses ?? 0;
    return losses >= 3 && (wins + 1) / (wins + losses + 2) < 0.35 ? "retired" : "proven";
  }
  if (usage.losses >= 3 && learnedWeight(usage, now) < 0.35) return "retired";
  const confirmed = (usage.verifiedWins ?? 0) > 0;
  const since = Date.parse(usage.lastVerified ?? meta.created);
  if (!confirmed && Number.isFinite(since) && (now.getTime() - since) / 864e5 >= INACTIVITY_DAYS) return "retired";
  if (isVerifiedLesson(usage)) return "proven";
  return meta.status ?? "candidate";
}
function overdueStatus(meta, now = /* @__PURE__ */ new Date()) {
  if (meta.kind === "commitment" && meta.status === "pending" && meta.due && Date.parse(`${meta.due.slice(0, 10)}T23:59:59.999Z`) < now.getTime()) return "overdue";
  return meta.status;
}
function applyLearning(note, now = /* @__PURE__ */ new Date()) {
  let status = lessonStatus(note.meta, now);
  status = overdueStatus({ ...note.meta, status }, now);
  return { ...note, meta: { ...note.meta, status, updated: now.toISOString() } };
}

export {
  learnedWeight,
  assertFeedbackContext,
  outcomesOf,
  feedbackUsage,
  recordUsage,
  lessonStatus,
  overdueStatus,
  applyLearning
};
//# sourceMappingURL=chunk-DWHYWILE.js.map