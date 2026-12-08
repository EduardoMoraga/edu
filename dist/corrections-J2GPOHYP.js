import {
  checksAccepted,
  loadChecks,
  runCheck
} from "./chunk-FRSHCK5D.js";
import "./chunk-CAQVQMTA.js";
import "./chunk-T3A5HW6S.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/evidence/corrections.ts
var DETAIL_CHARS = 200;
async function checkCorrections(options) {
  const { globalRoot, workspace, brain } = options;
  let checks;
  try {
    checks = await loadChecks(workspace);
  } catch (error) {
    return { total: 0, accepted: false, outcomes: [], unreadable: error instanceof Error ? error.message : String(error) };
  }
  const corrections = checks.filter((check) => check.correction !== void 0);
  if (!corrections.length) return { total: 0, accepted: true, outcomes: [] };
  if (!await checksAccepted(globalRoot, workspace, checks)) return { total: corrections.length, accepted: false, outcomes: [] };
  const outcomes = [];
  for (const check of corrections) {
    const note = check.correction;
    const title = (await brain.read(note))?.meta.title ?? null;
    try {
      const result = await runCheck(check, workspace);
      const output = result.output.replace(/\s+/g, " ").trim().slice(0, DETAIL_CHARS);
      const reason = result.timedOut ? `timed out after ${check.timeoutMs} ms` : `exit ${result.exitCode ?? "none"}`;
      outcomes.push({ checkId: check.id, note, title, ok: result.ok, detail: result.ok ? "" : `${reason}${output ? `: ${output}` : ""}` });
    } catch (error) {
      outcomes.push({ checkId: check.id, note, title, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return { total: corrections.length, accepted: true, outcomes };
}
export {
  checkCorrections
};
//# sourceMappingURL=corrections-J2GPOHYP.js.map