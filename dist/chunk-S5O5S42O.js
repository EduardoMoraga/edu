// src/brain/lifecycle.ts
var transitions = {
  decision: ["active", "reverted"],
  hypothesis: ["open", "confirmed", "refuted", "no-evidence"],
  commitment: ["pending", "delivered", "overdue"],
  lesson: ["candidate", "proven", "retired"],
  canonical: ["proposed", "accepted", "superseded"],
  session: ["open-session", "closed"]
};
function allowedStatuses(kind) {
  return transitions[kind === void 0 ? "" : kind] ?? [];
}
function validateStatus(kind, status) {
  if (!allowedStatuses(kind).includes(status)) throw new Error(`Invalid status '${status}' for kind '${kind ?? "unknown"}'`);
}
function validateTransition(kind, from, to) {
  validateStatus(kind, to);
  if (from === to) return;
  const legal = {
    decision: ["active>reverted"],
    hypothesis: ["open>confirmed", "open>refuted", "open>no-evidence"],
    commitment: ["pending>delivered", "pending>overdue", "overdue>delivered"],
    lesson: ["candidate>proven", "candidate>retired", "proven>retired"],
    canonical: ["proposed>accepted", "accepted>superseded"],
    session: ["open-session>closed"]
  };
  if (!(legal[kind ?? ""] ?? []).includes(`${from}>${to}`)) throw new Error(`Invalid lifecycle transition ${from ?? "(new)"} -> ${to} for ${kind ?? "unknown"}`);
}
function assertDecisionReversion(meta, patch) {
  if (meta.kind === "decision" && patch.status === "reverted" && (!patch.superseded_by || patch.superseded_by === meta.id)) {
    throw new Error("Reverting a decision requires a distinct superseding D- note; create the new decision with supersedes");
  }
}
function isClosedEpisode(meta) {
  return meta.tier === "episodic" && meta.status === "closed";
}

export {
  allowedStatuses,
  validateStatus,
  validateTransition,
  assertDecisionReversion,
  isClosedEpisode
};
//# sourceMappingURL=chunk-S5O5S42O.js.map