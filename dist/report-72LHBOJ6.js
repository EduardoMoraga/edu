// src/setup/report.ts
var BRIEF = {
  claude: { plugin: { brief: "hook", via: "SessionStart hook" }, adapter: { brief: "hook", via: "SessionStart hook (settings.json)" } },
  codex: { plugin: { brief: "hook", via: "SessionStart hook (trust it once in Codex)" }, adapter: { brief: "instructions", via: "AGENTS.md block" } },
  pi: { plugin: { brief: "hook", via: "Pi extension" }, adapter: { brief: "instructions", via: "AGENTS.md block" } },
  // OpenCode is always installed from managed files; its TUI plugin attaches the brief to each session.
  opencode: { plugin: { brief: "hook", via: "TUI plugin session instructions" }, adapter: { brief: "hook", via: "TUI plugin session instructions (AGENTS.md block in opencode run)" } },
  agy: { plugin: { brief: "hook", via: "SessionStart hook" }, adapter: { brief: "instructions", via: "GEMINI.md / AGENTS.md block" } }
};
function hostRows(report, clis, options) {
  return [...new Set(clis)].map((host) => {
    const method = report.fallback.includes(host) ? "adapter" : "plugin";
    const failure = report.failed.find((f) => f.cli === host);
    const mcp = !options.eduOnPath ? "edu-missing" : host === "agy" && method === "adapter" ? "manual" : "ok";
    const changed = report.installed.includes(host) || report.fallback.includes(host);
    return {
      host,
      method,
      mcp,
      ...BRIEF[host][method],
      restart: Boolean(report.upgraded) || changed,
      ...failure ? { note: `native installer failed: ${failure.message.split("\n").slice(-2).join(" ").slice(0, 200)}` } : {}
    };
  });
}
var HEADERS = {
  en: ["host", "method", "MCP", "brief", "restart"],
  es: ["host", "m\xE9todo", "MCP", "brief", "reiniciar"]
};
function formatHostTable(rows, lang) {
  const yes = lang === "es" ? "s\xED" : "yes";
  const cells = rows.map((r) => [r.host, r.method, r.mcp, r.brief, r.restart ? yes : "no"]);
  const table = [[...HEADERS[lang]], ...cells];
  const widths = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
  return table.map((row) => row.map((cell, i) => i === row.length - 1 ? cell : cell.padEnd(widths[i])).join("  ").trimEnd());
}
export {
  formatHostTable,
  hostRows
};
//# sourceMappingURL=report-72LHBOJ6.js.map