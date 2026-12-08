// src/evidence/metrics.ts
var resourceKeys = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd", "elapsedMs"];
function sumResources(rows) {
  const result = { models: [...new Set(rows.flatMap((row) => row?.models ?? []))] };
  for (const key of resourceKeys) result[key] = rows.length && rows.every((row) => typeof row?.[key] === "number" && Number.isFinite(row[key]) && row[key] >= 0) ? rows.reduce((sum, row) => sum + row[key], 0) : null;
  return result;
}
function aggregateMetrics(episodes, options = {}) {
  const selected = episodes.filter((episode) => {
    const time = Date.parse(episode.startedAt);
    return (!options.since || time >= Date.parse(options.since)) && (!options.until || time <= Date.parse(options.until));
  });
  const groups = /* @__PURE__ */ new Map();
  for (const episode of selected) {
    const key = JSON.stringify({ cli: episode.cli, role: episode.role, level: episode.level, window: timeWindow(episode.startedAt, options.window) });
    groups.set(key, [...groups.get(key) ?? [], episode]);
  }
  return [...groups.entries()].map(([key, rows]) => {
    const autonomous = rows.filter((episode) => episode.outcome === "autonomous_verified_success").length;
    const verificationRows = rows.flatMap((episode) => episode.verifications);
    const toolCount = rows.reduce((sum, episode) => sum + episode.toolCalls, 0);
    const attributionRows = rows.flatMap((episode) => episode.attributions);
    const completeAttributions = attributionRows.filter((event) => Boolean(event.observed && event.expected && event.failureType && event.next && event.evidence?.length && event.alternatives?.length)).length;
    const byHarnessGap = {};
    for (const episode of rows) for (const intervention of episode.interventions) {
      if (intervention.avoidable && intervention.harnessGap) byHarnessGap[intervention.harnessGap] = (byHarnessGap[intervention.harnessGap] ?? 0) + 1;
    }
    const group = JSON.parse(key);
    return {
      group,
      count: rows.length,
      avsr: autonomous / rows.length,
      mhir: rows.filter((episode) => episode.interventions.some((event) => event.avoidable)).length / rows.length,
      verificationAutonomy: verificationRows.length ? verificationRows.filter((event) => event.kind === "deterministic").length / verificationRows.length : 0,
      toolRecoveryRate: toolCount ? rows.reduce((sum, episode) => sum + episode.recoveredTools, 0) / toolCount : 0,
      attributionCompleteness: attributionRows.length ? completeAttributions / attributionRows.length : 0,
      entropyDelta: rows.reduce((sum, episode) => sum + episode.entropySeverity, 0) / rows.length,
      deterministicVerificationShare: verificationRows.length ? verificationRows.filter((event) => event.kind === "deterministic").length / verificationRows.length : 0,
      avoidableInterventionEpisodeRate: rows.filter((episode) => episode.interventions.some((event) => event.avoidable === true)).length / rows.length,
      meanMaxEntropySeverity: rows.reduce((sum, episode) => sum + episode.entropySeverity, 0) / rows.length,
      resources: sumResources(rows.map((row) => row.resources)),
      byHarnessGap
    };
  });
}
function timeWindow(value, unit) {
  if (!unit) return void 0;
  const date = new Date(value);
  if (unit === "day") return date.toISOString().slice(0, 10);
  if (unit === "month") return date.toISOString().slice(0, 7);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
}
export {
  aggregateMetrics,
  sumResources
};
//# sourceMappingURL=metrics-IW3V5Z2D.js.map