import {
  createPlainFormatter
} from "./chunk-ECRVBJKY.js";
import {
  action,
  look,
  parseIntOption,
  parsePositive,
  printJson,
  registerPluginSetup,
  statusLine
} from "./chunk-IZ5OBS4M.js";
import {
  t,
  uiLang
} from "./chunk-RRYWWZZB.js";
import {
  sameRemote
} from "./chunk-BQ5EPEAN.js";
import {
  getCapabilities
} from "./chunk-VM2K73ZW.js";
import {
  agySessionStart,
  codexNotify,
  safeHook,
  sessionEnd,
  sessionStart,
  workspaceBrief
} from "./chunk-J6J5DCJZ.js";
import {
  statuslineText
} from "./chunk-E6MRELM6.js";
import {
  announcePresence,
  exists,
  lessonCount,
  openWorkspace,
  sessionEnv
} from "./chunk-WXEJTOZM.js";
import {
  listPresence,
  touchPresence
} from "./chunk-4IQPXQLE.js";
import {
  parseWriteFolders
} from "./chunk-B44GPNM5.js";
import {
  detectTheme,
  formatTokens,
  getGlyphs,
  renderBanner
} from "./chunk-IK4YS5DS.js";
import {
  globalHome,
  processContext,
  resolveGlobals
} from "./chunk-T7GCSWBT.js";
import {
  effectiveConfig,
  identityName
} from "./chunk-P2LRCMTP.js";
import {
  joinBinding,
  loadSessionProfile,
  parseProfileId,
  pathBelongsToOtherProfile,
  readHomeProfile,
  resolveSessionHome,
  sameProfileHome
} from "./chunk-D4XEW6AN.js";
import {
  identifyAgent
} from "./chunk-H7MNQKTR.js";
import {
  initBrain
} from "./chunk-CPWCBBSN.js";
import {
  resolveBrainLocations
} from "./chunk-T2BRGQ4L.js";
import {
  CREW_BRAIN_ENV,
  isCrewWorker
} from "./chunk-WW76C24A.js";
import {
  CREW_POLICY_ENV,
  decodeWorkerPolicy
} from "./chunk-RLDSRA7M.js";
import {
  childEnv
} from "./chunk-R37WVHIK.js";
import {
  sumUsage,
  tokenMeasurement,
  usageValue
} from "./chunk-6GXTQRCF.js";
import {
  binaryOnPath,
  eduServiceMcpLaunch,
  spawnCli,
  whichSync
} from "./chunk-I5GLGCYA.js";
import {
  compileReportLines,
  listCanonicalProposals,
  openBrain,
  reviewCanonicalProposals
} from "./chunk-CBQZBWGN.js";
import {
  readProjects,
  registerProject
} from "./chunk-WWHJ2R3C.js";
import {
  packageRoot,
  packageTemplatesDir,
  packageVersion
} from "./chunk-NMJNTHQG.js";
import {
  atomicWrite
} from "./chunk-Q4IKPWKH.js";
import {
  brainPath,
  isInside
} from "./chunk-TN77SU3F.js";
import {
  CLI_IDS,
  TIER_DIRS
} from "./chunk-4WUGZPWF.js";
import {
  parseMarkdownLenient
} from "./chunk-U76EFX5G.js";

// src/cli/program.ts
import { Command } from "commander";

// src/cli/commands/bench.ts
import { mkdir, readFile, writeFile } from "fs/promises";
import { dirname, resolve } from "path";
var BENCH_SCHEMA = "edu-bench/1";
var SUITES = ["retrieval", "context", "activation"];
var pct = (value) => `${(value * 100).toFixed(1)}%`.padStart(7);
var metricRow = (label, m) => `${label.padEnd(16)} ${String(m.n).padStart(3)} ${pct(m.recallAt1)} ${pct(m.recallAt5)} ${pct(m.recallAt10)} ${m.mrr.toFixed(3).padStart(6)}`;
var altCount = (r) => r.queries.filter((q) => q.alt).length;
function retrievalTable(r, misses = false) {
  const corpus = r.corpus.source === "builtin" ? `corpus v${r.corpus.version}` : `corpus ${r.corpus.source}`;
  return [
    `Retrieval (${corpus}: ${r.corpus.notes} notes, ${r.corpus.byLang.es} es / ${r.corpus.byLang.en} en, ${r.corpus.queries} queries)`,
    `${"class".padEnd(16)}   n      R@1     R@5    R@10    MRR`,
    ...Object.entries(r.byClass).map(([cls, m]) => metricRow(cls, m)),
    metricRow("overall", r.overall),
    `latency p50 ${r.latencyMs.p50.toFixed(1)} ms \xB7 p95 ${r.latencyMs.p95.toFixed(1)} ms (brain.recall, limit 10${altCount(r) ? `; ${altCount(r)} queries fused with alt` : ""})`,
    ...misses ? missLines(r) : []
  ];
}
function missLines(r) {
  const missed = r.queries.filter((q) => q.rank !== 1);
  if (!missed.length) return ["", "misses: none"];
  return ["", `misses (${missed.length}):`, ...missed.map((q) => `  ${q.id.padEnd(6)} ${q.class.padEnd(14)} rank ${q.rank === null ? "-" : String(q.rank)}  expected ${q.expected}  top3 ${q.top3.join(", ") || "-"}  "${q.query}"`)];
}
function contextTable(c) {
  const s = c.stability;
  return [
    "Context cost (estimated tokens)",
    `session brief      ${String(c.brief.tokens).padStart(6)}  (budget ${c.brief.budgetTokens}; hook output ${c.brief.hookTokens})`,
    `brief stability    ${s.identical ? "identical" : "differs"}; common prefix ${s.commonPrefixTokens}/${s.secondTokens} tokens (${pct(s.commonPrefixRatio).trim()})`,
    ...s.firstDifference ? [`  first difference: ${s.firstDifference.slice(0, 100)}`] : [],
    `brief after recall ${s.afterRecallIdentical ? "identical" : "differs"}`,
    `MCP tools (full)   ${String(c.mcp.full.tokens).padStart(6)}  (${c.mcp.full.tools} tools)`,
    `MCP tools (memory) ${String(c.mcp.memory.tokens).padStart(6)}  (${c.mcp.memory.tools} tools)`
  ];
}
async function writeOut(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}
`);
}
function registerBench(program, ctx) {
  program.command("bench").description("measure memory efficiency in temporary brains: retrieval quality, context cost, live-agent activation").argument("[suite]", `retrieval | context | activation (default: retrieval and context)`).option("--json", "machine-readable output").option("--out <file>", "also write the JSON result to <file>").option("--seed <dir>", "activation: seed <dir>/.edu with the scenario and print the prompt").option("--grade <file>", "activation: grade an agent answer (text file) from 0 to 5").option("--corpus <file>", "retrieval: run on a JSON corpus {notes:[{key,title,body,tier,kind,status?,tags?}], queries:[{q,target,class,alt?}]}; alt: up to 3 rephrasings/translations of q, fused with it (multi-query recall)").option("--misses", "retrieval: list queries whose target did not rank first").option("--no-alt", "retrieval: ignore corpus alt phrasings and rank q alone").action(action(ctx, async ({ g, opts }, suiteArg) => {
    const suite = suiteArg;
    if (suite && !SUITES.includes(suite)) throw new Error(`Unknown bench suite "${suite}"; use ${SUITES.join(", ")}`);
    if ((opts.seed || opts.grade) && suite !== "activation") throw new Error("--seed and --grade belong to `edu bench activation`");
    if ((opts.corpus || opts.misses || opts.alt === false) && suite !== "retrieval") throw new Error("--corpus, --misses and --no-alt belong to `edu bench retrieval`");
    const json2 = g.json || opts.json;
    const emit = async (value, lines) => {
      if (opts.out) await writeOut(resolve(g.cwd, opts.out), value);
      if (json2) printJson(ctx, value);
      else for (const line of lines) ctx.out(line);
    };
    if (suite === "activation") {
      const { ACTIVATION_PROMPT, gradeActivation, seedActivation } = await import("./activation-BCLZIW7V.js");
      if (opts.grade) {
        const grade = gradeActivation(await readFile(resolve(g.cwd, opts.grade), "utf8"));
        return emit(grade, [`activation score ${grade.score}/${grade.max}`, ...grade.checks.map((check) => `${check.passed ? "\u2713" : "\u2717"} ${check.id.padEnd(16)} ${check.detail}`)]);
      }
      if (opts.seed) {
        const seed = await seedActivation(resolve(g.cwd, opts.seed));
        return emit(seed, json2 ? [] : [seed.prompt]);
      }
      return emit({ prompt: ACTIVATION_PROMPT }, [ACTIVATION_PROMPT]);
    }
    const report = { schema: BENCH_SCHEMA, edu: packageVersion(), node: process.version, generatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    if (!suite || suite === "retrieval") {
      const { loadCorpus, runRetrievalBench } = await import("./retrieval-ECEJY6OW.js");
      let options = {};
      if (opts.corpus) {
        const path = resolve(g.cwd, opts.corpus);
        const corpus = await loadCorpus(path);
        options = { notes: corpus.notes, queries: corpus.queries, source: opts.corpus, version: corpus.version };
      }
      if (opts.alt === false) options.useAlt = false;
      report.retrieval = await runRetrievalBench(options);
    }
    if (!suite || suite === "context") {
      const { runContextBench } = await import("./bench-context-GOLRBVSB.js");
      report.context = await runContextBench();
    }
    await emit(report, [
      ...report.retrieval ? retrievalTable(report.retrieval, opts.misses) : [],
      ...report.retrieval && report.context ? [""] : [],
      ...report.context ? contextTable(report.context) : []
    ]);
  }));
}

// src/cli/commands/brain/shared.ts
import { join } from "path";
function oneOf(value, allowed, flag) {
  if (!allowed.includes(value)) throw new Error(`${flag} must be one of ${allowed.join(", ")}, got "${value}"`);
  return value;
}
async function writableWorkspace(ctx, cwd, lang) {
  const ws = await openWorkspace(ctx, cwd);
  if (!await exists(join(ws.primary.root, "EDU.md"))) {
    throw new Error(lang === "es" ? "No hay cerebro inicializado \u2014 ejecuta: edu init" : "No brain found \u2014 run: edu init");
  }
  await announcePresence(ctx);
  return ws;
}
var collect = (value, previous) => [...previous, value];

// src/cli/commands/brain/inspect.ts
function recallWhy(hit, lang) {
  const reason = hit.reason;
  if (!reason) return hit.why;
  const weight = reason.weight.toFixed(2);
  const main = reason.named !== void 0 ? t(lang, "brain.recallNamed", { name: reason.named, weight }) : t(lang, "brain.recallMatched", { terms: (reason.matched ?? []).join(", "), weight });
  return reason.passage ? `${main} ${t(lang, "brain.recallPassage", { passage: JSON.stringify(reason.passage) })}` : main;
}
function registerBrainInspect(brain, ctx) {
  brain.command("status").description("notes per tier, kind and status").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const stats = await ws.brain.stats();
      if (g.json || opts.json) return printJson(ctx, { locations: ws.locations, ...stats });
      const { glyphs } = look(ctx);
      ctx.out(`${glyphs.brain} ${stats.total} notes ${glyphs.sep} ${lessonCount(stats.byStatus)} lessons`);
      for (const loc of ws.locations) ctx.out(`  ${loc.scope.padEnd(8)} ${loc.root}`);
      ctx.out(`  canonical ${stats.byTier.canonical} ${glyphs.sep} episodic ${stats.byTier.episodic} ${glyphs.sep} transitive ${stats.byTier.transitive}`);
      const kinds = Object.entries(stats.byKind).sort(([a], [b]) => a.localeCompare(b));
      if (kinds.length) ctx.out(`  ${kinds.map(([k, n]) => `${k} ${n}`).join(` ${glyphs.sep} `)}`);
    })
  );
  brain.command("recall").description("search the brain (relevance \xD7 learned weight)").argument("<query...>", "what to look for").option("--alt <query>", "the same question rephrased or translated, fused with it (repeatable, up to 3)", collect, []).option("--limit <n>", "maximum hits", "8").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }, query) => {
      const alt = opts.alt ?? [];
      if (alt.length > 3) throw new Error("--alt accepts at most 3 phrasings");
      const ws = await openWorkspace(ctx, g.cwd);
      const hits = await ws.brain.recall(alt.length ? [query ?? "", ...alt] : query ?? "", { limit: parseIntOption(opts.limit ?? "8", "--limit") });
      if (g.json || opts.json) {
        return printJson(ctx, hits.map((h) => ({ id: h.note.meta.id, title: h.note.meta.title, tier: h.note.meta.tier, band: h.note.meta.band, score: h.score, why: h.why })));
      }
      if (!hits.length) return ctx.out(t(g.lang, "brain.empty"));
      for (const hit of hits) {
        const band = hit.note.meta.band ? ` [${hit.note.meta.band}]` : "";
        ctx.out(`${hit.score.toFixed(2).padStart(6)}  ${hit.note.meta.id}${band}  ${hit.note.meta.title}`);
        ctx.out(`        ${recallWhy(hit, g.lang)}`);
      }
    })
  );
  brain.command("read").description("print a note: id, legacy id or alias (D-010), unique id prefix, filename or exact title").argument("<reference...>", "what the note is called").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts, cmd }) => {
      const reference = cmd.args.join(" ").trim();
      const ws = await openWorkspace(ctx, g.cwd);
      const result = await ws.brain.resolve(reference);
      const json2 = g.json || opts.json;
      if (!result) {
        ctx.setExitCode(1);
        return json2 ? printJson(ctx, { reference, found: false }) : ctx.err(t(g.lang, "brain.readMissing", { reference }));
      }
      if ("candidates" in result) {
        ctx.setExitCode(1);
        if (json2) return printJson(ctx, { reference, ambiguous: true, via: result.via, candidates: result.candidates.map((n) => ({ id: n.meta.id, title: n.meta.title, legacy_id: n.meta.legacy_id })) });
        ctx.out(t(g.lang, "brain.readAmbiguous", { reference, via: result.via, count: result.candidates.length }));
        for (const n of result.candidates) ctx.out(`  ${n.meta.id}  ${n.meta.title}`);
        return;
      }
      const { note, via } = result;
      if (json2) return printJson(ctx, { via, id: note.meta.id, path: note.path, meta: note.meta, body: note.body });
      const { glyphs } = look(ctx);
      ctx.out(`${note.meta.id} ${glyphs.sep} ${note.meta.title}${note.meta.status ? ` ${glyphs.sep} ${note.meta.status}` : ""}${note.meta.band ? ` [${note.meta.band}]` : ""}`);
      ctx.out(note.path);
      ctx.out("");
      ctx.out(note.body);
    })
  );
}

// src/cli/commands/brain/notes.ts
import { join as join2 } from "path";
var KINDS = ["decision", "hypothesis", "commitment", "lesson"];
var BANDS = ["verified", "inferred", "hypothesis"];
function registerBrainNotes(brain, ctx) {
  brain.command("remember").description("write a decision, hypothesis, commitment or lesson").argument("<title...>", "one-line title").option("--kind <kind>", KINDS.join(" | "), "lesson").option("--body <text>", "markdown body").option("--band <band>", `${BANDS.join(" | ")} (default hypothesis)`).option("--due <date>", "due date for commitments (YYYY-MM-DD)").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }, title) => {
      const kind = oneOf(opts.kind ?? "lesson", KINDS, "--kind");
      const band = opts.band ? oneOf(opts.band, BANDS, "--band") : "hypothesis";
      const ws = await writableWorkspace(ctx, g.cwd, g.lang);
      const { note, report } = await ws.brain.remember({
        tier: "transitive",
        kind,
        title: (title ?? "").trim(),
        body: opts.body ?? "",
        source: "user",
        band,
        ...opts.due ? { due: opts.due } : {}
      });
      if (g.json || opts.json) return printJson(ctx, { id: note.meta.id, path: note.path, band, report });
      ctx.out(t(g.lang, "brain.remembered", { id: note.meta.id }));
      if (!opts.band) ctx.out(`  ${t(g.lang, "brain.defaultBand")}`);
      for (const line of compileReportLines(report)) ctx.out(`  ${line}`);
    })
  );
  brain.command("share").description("move a note to the shared global brain (default) or back to this project, keeping its id").argument("<id>", "note id, alias, unique prefix or exact title").option("--to <scope>", "global | project", "global").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }, reference) => {
      const scope = oneOf(opts.to ?? "global", ["global", "project"], "--to");
      const ws = await openWorkspace(ctx, g.cwd);
      const target = ws.locations.find((loc) => loc.scope === scope);
      const es = g.lang === "es";
      if (!target || !await exists(join2(target.root, "EDU.md"))) {
        throw new Error(scope === "global" ? es ? "No hay cerebro global inicializado \u2014 ejecuta: edu init --global" : "No global brain found \u2014 run: edu init --global" : es ? "No hay cerebro de proyecto aqu\xED \u2014 ejecuta: edu init" : "No project brain here \u2014 run: edu init");
      }
      await announcePresence(ctx);
      const result = await ws.brain.resolve(reference ?? "");
      if (!result) throw new Error(t(g.lang, "brain.readMissing", { reference: reference ?? "" }));
      if ("candidates" in result) throw new Error(`${t(g.lang, "brain.readAmbiguous", { reference: reference ?? "", via: result.via, count: result.candidates.length })} ${result.candidates.map((note) => note.meta.id).join(", ")}`);
      const from = ws.locations.find((loc) => isInside(brainPath(loc), result.note.path))?.scope ?? ws.primary.scope;
      const moved = await ws.brain.move(result.note.meta.id, target.root);
      if (g.json || opts.json) return printJson(ctx, { id: moved.meta.id, from, to: scope, path: moved.path });
      ctx.out(es ? `Compartida ${moved.meta.id}: ${from} \u2192 ${scope} (${moved.path})` : `Shared ${moved.meta.id}: ${from} \u2192 ${scope} (${moved.path})`);
    })
  );
}

// src/cli/commands/brain/review.ts
var REVIEW = {
  en: {
    none: "Nothing to approve: no proposed canonical notes.",
    header: "{count} proposed canonical note(s) waiting for you:",
    hint: "Approve: edu brain approve <id> | --all   \xB7   Reject: edu brain approve --reject <id>",
    accepted: "Accepted {id}",
    rejected: "Rejected {id} (deleted; recorded in episodic)",
    failed: "Could not review {id}: {error}",
    nothing: "Say what to review: edu brain approve <id...> | --all | --reject <id>",
    summary: "{accepted} accepted \xB7 {rejected} rejected \xB7 {errors} error(s)",
    worker: "A crew worker cannot approve or reject canonical notes; a person decides them.",
    needTty: "Approving canonical notes is a person's decision: run it in a terminal, or pass --yes to confirm you are that person."
  },
  es: {
    none: "Nada que aprobar: no hay notas can\xF3nicas propuestas.",
    header: "{count} nota(s) can\xF3nica(s) propuesta(s) esperan tu aprobaci\xF3n:",
    hint: "Aprobar: edu brain approve <id> | --all   \xB7   Rechazar: edu brain approve --reject <id>",
    accepted: "Aceptada {id}",
    rejected: "Rechazada {id} (borrada; queda registro en episodic)",
    failed: "No se pudo revisar {id}: {error}",
    nothing: "Indica qu\xE9 revisar: edu brain approve <id...> | --all | --reject <id>",
    summary: "{accepted} aceptadas \xB7 {rejected} rechazadas \xB7 {errors} error(es)",
    worker: "Un worker del crew no puede aprobar ni rechazar notas can\xF3nicas; las decide una persona.",
    needTty: "Aprobar notas can\xF3nicas lo decide una persona: ejec\xFAtalo en una terminal, o pasa --yes para confirmar que eres esa persona."
  }
};
var fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? `{${key}}`));
function registerBrainReview(brain, ctx) {
  brain.command("proposals").description("canonical notes proposed for your approval (title, source, band, why)").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const items = await listCanonicalProposals(ws.brain);
      if (g.json || opts.json) return printJson(ctx, items);
      const m = REVIEW[g.lang];
      if (!items.length) return ctx.out(m.none);
      const { glyphs } = look(ctx);
      ctx.out(fill(m.header, { count: items.length }));
      for (const p of items) {
        ctx.out(`  ${p.id}  ${p.title}`);
        ctx.out(`      ${p.band} ${glyphs.sep} ${p.source} ${glyphs.sep} ${p.why}`);
      }
      ctx.out("");
      ctx.out(m.hint);
    })
  );
  brain.command("approve").description("accept proposed canonical notes (ids or --all) or reject them (--reject <id>, repeatable)").argument("[ids...]", "proposal ids to accept (see: edu brain proposals)").option("--all", "accept every pending proposal (except those passed to --reject)").option("--reject <id>", "reject a proposal: deleted, with a record in episodic memory (repeatable)", collect, []).option("--reason <text>", "why the rejected proposals were wrong (kept in the record)").option("--yes", "confirm a person is deciding when stdin is not a terminal (scripts)").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts, cmd }) => {
      const ids = cmd.args.filter(Boolean);
      const reject = opts.reject ?? [];
      const m = REVIEW[g.lang];
      if (isCrewWorker(ctx.env)) throw new Error(m.worker);
      if (!ctx.stdinIsTTY && !opts.yes) throw new Error(m.needTty);
      if (!ids.length && !opts.all && !reject.length) throw new Error(m.nothing);
      const ws = await openWorkspace(ctx, g.cwd);
      await announcePresence(ctx);
      const result = await reviewCanonicalProposals(ws.brain, { approve: ids, all: Boolean(opts.all), reject, reason: opts.reason });
      if (result.accepted.length || result.rejected.length) await ws.brain.rebuildIndex();
      if (result.errors.length) ctx.setExitCode(1);
      if (g.json || opts.json) return printJson(ctx, result);
      if (!result.accepted.length && !result.rejected.length && !result.errors.length) return ctx.out(m.none);
      for (const id of result.accepted) ctx.out(fill(m.accepted, { id }));
      for (const id of result.rejected) ctx.out(fill(m.rejected, { id }));
      for (const e of result.errors) ctx.err(fill(m.failed, e));
      ctx.out(fill(m.summary, { accepted: result.accepted.length, rejected: result.rejected.length, errors: result.errors.length }));
    })
  );
}

// src/cli/commands/brain/sources.ts
import { join as join3, resolve as resolve2 } from "path";
function registerBrainSources(brain, ctx) {
  brain.command("import").description("import an Albert vault or MORAGENT memory (read-only on the source)").argument("<source>", "albert | moragent").argument("<path>", "source directory").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }, source, path) => {
      const kind = oneOf(source ?? "", ["albert", "moragent"], "source");
      const ws = await writableWorkspace(ctx, g.cwd, g.lang);
      const { importAlbert, importMoragent } = await import("./brain-STTNX6GJ.js");
      const report = await (kind === "albert" ? importAlbert : importMoragent)(resolve2(g.cwd, path ?? ""), ws.brain);
      if (g.json || opts.json) return printJson(ctx, { imported: report.imported.map((n) => n.meta.id), skipped: report.skipped, errors: report.errors, warnings: report.warnings });
      ctx.out(t(g.lang, "brain.imported", { imported: report.imported.length, skipped: report.skipped.length, errors: report.errors.length, warnings: report.warnings.length }));
      for (const warning of report.warnings) ctx.err(`  ${t(g.lang, "brain.importWarning", { warning })}`);
      for (const error of report.errors) ctx.err(`  ${error}`);
    })
  );
  brain.command("link").description("link the brain into an Obsidian vault as <vault>/Edu/<project>").argument("<vault>", "Obsidian vault directory").action(
    action(ctx, async ({ g }, vault) => {
      const ws = await writableWorkspace(ctx, g.cwd, g.lang);
      const { brainDir, createVaultLink, linkPath } = await import("./link-B6LOVKLP.js");
      const vaultPath = resolve2(g.cwd, vault ?? "");
      const link = linkPath(vaultPath, ws.primary);
      const target = brainDir(ws.primary);
      let outcome;
      try {
        outcome = await createVaultLink(link, target);
      } catch (error) {
        if (error.code === "ELINKCONFLICT") throw new Error(t(g.lang, "brain.linkConflict", { link }));
        throw error;
      }
      const configPath = join3(ws.primary.root, "config.json");
      if (await exists(configPath)) {
        const { loadConfig, saveConfig } = await import("./config-2HIMJDTO.js");
        const config = await loadConfig(configPath);
        await saveConfig(configPath, { ...config, brain: { ...config.brain, obsidianVault: vaultPath } });
      }
      ctx.out(t(g.lang, outcome === "created" ? "brain.linked" : "brain.linkExists", { link, target }));
    })
  );
}

// src/cli/commands/brain/upkeep.ts
var TIDY_KINDS = ["sessions", "hypotheses", "aliases"];
var LINT_KINDS = ["unreadable", "missing-page", "contradiction", "stale-claim", "overdue", "duplicate", "orphan"];
function registerBrainUpkeep(brain, ctx) {
  brain.command("maintain").description("decay, promote/retire lessons, flag overdue commitments, rebuild the index").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await writableWorkspace(ctx, g.cwd, g.lang);
      const { autoMaintain } = await import("./auto-maintain-HZNRNWIE.js");
      const result = await autoMaintain(ws.brain, ws.primary.root, { force: true });
      if (!result.ran) throw new Error(result.reason);
      const { report } = result;
      if (g.json || opts.json) return printJson(ctx, report);
      ctx.out(t(g.lang, "brain.maintained", { changed: report.changed.length, promoted: report.promoted.length, retired: report.retired.length, overdue: report.overdue.length }));
    })
  );
  brain.command("tidy").description("plan what maintenance never cleans (empty sessions, stale hypotheses, broken links with a known target); --apply runs the reviewed plan with a backup").option("--apply", "apply the saved plan (edit it first to drop what you do not want)").option("--only <kinds>", `with --apply: comma list of ${TIDY_KINDS.join(", ")}`).option("--stale-days <n>", "age in days after which an open hypothesis is proposed as no-evidence", "30").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await writableWorkspace(ctx, g.cwd, g.lang);
      const { applyTidy, loadTidyPlan, planTidy, saveTidyPlan } = await import("./tidy-JM3I4WAU.js");
      if (opts.apply) {
        const plan2 = await loadTidyPlan(ws.primary);
        if (!plan2) throw new Error(t(g.lang, "brain.tidyNoPlan"));
        const only = opts.only?.split(",").map((kind) => oneOf(kind.trim(), TIDY_KINDS, "--only"));
        const result = await applyTidy(ws.brain, ws.primary, plan2, { only });
        if (g.json || opts.json) return printJson(ctx, result);
        ctx.out(t(g.lang, "brain.tidyApplied", { sessions: result.sessions, hypotheses: result.hypotheses, aliases: result.aliases, skipped: result.skipped.length, backup: result.backup }));
        for (const skip of result.skipped) ctx.out(`  - ${skip.id}: ${skip.reason}`);
        return;
      }
      const staleDays = parseIntOption(opts.staleDays ?? "30", "--stale-days");
      const plan = await planTidy(ws.brain, ws.primary, { staleDays });
      const path = await saveTidyPlan(ws.primary, plan);
      if (g.json || opts.json) return printJson(ctx, { ...plan, path });
      if (!plan.sessions.length && !plan.hypotheses.length && !plan.aliases.length && !plan.manual.length) return ctx.out(t(g.lang, "brain.tidyNothing"));
      ctx.out(t(g.lang, "brain.tidyPlan", { sessions: plan.sessions.length, hypotheses: plan.hypotheses.length, days: staleDays, aliases: plan.aliases.length, manual: plan.manual.length, unresolved: plan.unresolved }));
      for (const h of plan.hypotheses) ctx.out(`  H ${h.created.slice(0, 10)} ${h.title}`);
      for (const a of plan.aliases) ctx.out(`  A ${a.id} \u2190 ${a.add.join(", ")}`);
      for (const m of plan.manual) ctx.out(`  ! [[${m.link}]] \u2192 ${m.target} (${m.reason})`);
      ctx.out(t(g.lang, "brain.tidySaved", { path }));
    })
  );
  brain.command("lint").description("read-only health check: orphans, missing pages, possible contradictions, stale claims, overdue commitments, duplicates").option("--stale-days <n>", 'age in days after which a time-sensitive claim without "(as of YYYY-MM-DD)" is stale', "90").option("--strict", "exit with code 1 when a finding has severity error").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const { lintBrain } = await import("./lint-U7KZY5KO.js");
      const staleDays = parseIntOption(opts.staleDays ?? "90", "--stale-days");
      const report = await lintBrain(ws.brain, { staleDays, root: brainPath(ws.primary) });
      if (opts.strict && report.summary.error) ctx.setExitCode(1);
      if (g.json || opts.json) return printJson(ctx, report);
      for (const line of lintTable(report, g.lang)) ctx.out(line);
    })
  );
}
function lintTable(report, lang = "en") {
  const lines = [];
  for (const kind of LINT_KINDS) {
    const group = report.findings.filter((finding) => finding.kind === kind);
    if (!group.length) continue;
    lines.push(`${kind} (${group.length})`);
    for (const finding of group) {
      lines.push(`  ${finding.severity.padEnd(7)} ${finding.ids.join(", ")}`);
      lines.push(`          ${finding.message}`);
      lines.push(`          fix: ${finding.fix}`);
    }
    lines.push("");
  }
  const { summary } = report;
  if (!summary.total) lines.push(t(lang, "brain.lintNone", { notes: report.notes }));
  else lines.push(t(lang, "brain.lintSummary", { total: summary.total, notes: report.notes, error: summary.error, warning: summary.warning, info: summary.info, kinds: LINT_KINDS.filter((kind) => summary[kind]).map((kind) => `${kind} ${summary[kind]}`).join(", ") }));
  return lines;
}

// src/cli/commands/brain.ts
function registerBrain(program, ctx) {
  const brain = program.command("brain").description("inspect and grow the second brain");
  registerBrainInspect(brain, ctx);
  registerBrainNotes(brain, ctx);
  registerBrainUpkeep(brain, ctx);
  registerBrainSources(brain, ctx);
  registerBrainReview(brain, ctx);
}

// src/cli/commands/capabilities.ts
function registerCapabilities(program, ctx) {
  program.command("capabilities").alias("whats-new").description("describe this installed Edu version, improvements, limits and restart requirements").option("--json", "machine-readable capabilities for agents and scripts").action(action(ctx, async ({ g, opts }) => {
    const capabilities = getCapabilities();
    if (g.json || opts.json) return printJson(ctx, capabilities);
    ctx.out(`Edu ${capabilities.version}`);
    for (const feature of capabilities.features) ctx.out(`- ${feature}`);
    ctx.out("\nLimits:");
    for (const limitation of capabilities.limitations) ctx.out(`- ${limitation}`);
    ctx.out("\nCommands:");
    for (const command of capabilities.commands) ctx.out(`  ${command}`);
  }));
}

// src/cli/commands/create.ts
import { homedir } from "os";
import { join as join5, relative, resolve as resolve3 } from "path";

// src/cli/commands/setup.ts
import { join as join4 } from "path";
var CLI_CHOICES = ["claude", "codex", "pi", "opencode", "agy"];
function parseCli(value) {
  const id = value.trim().toLowerCase();
  if (!CLI_CHOICES.includes(id)) throw new Error(`Unknown CLI "${value}" (expected ${CLI_CHOICES.join(", ")})`);
  return id;
}
function parseCliList(value) {
  if (value.trim().toLowerCase() === "all") return "all";
  const list = value.split(",").map((v) => v.trim()).filter(Boolean).map(parseCli);
  if (!list.length) throw new Error("--cli needs at least one CLI");
  return [...new Set(list)];
}
function parseScope(value) {
  if (value === void 0 || value === "project") return "project";
  if (value === "global") return "global";
  throw new Error(`--scope must be project or global, got "${value}"`);
}
function registerSetup(program, ctx) {
  program.command("init").description("create a brain: ./.edu (or ~/.edu with --global), config, roles and skills").option("--global", "initialize the global brain (EDU_HOME or ~/.edu)").option("--name <name>", "identity name", "Edu").option("--cli <cli>", "default CLI (claude, codex, pi, opencode, agy)").action(
    action(ctx, async ({ g, opts }) => {
      const root = opts.global ? globalHome(ctx) : join4(g.cwd, ".edu");
      const detected = await ctx.detectClis();
      const report = await initBrain({
        location: { scope: opts.global ? "global" : "project", root },
        templatesDir: packageTemplatesDir(),
        name: opts.name,
        cli: opts.cli ? parseCli(opts.cli) : void 0,
        lang: g.lang,
        detected
      });
      if (!opts.global) await registerProject(globalHome(ctx), g.cwd);
      ctx.out(t(g.lang, "init.done", { root: report.root }));
      ctx.out(t(g.lang, report.configCreated ? "init.config.created" : "init.config.kept", { cli: report.defaultCli }));
      ctx.out(t(g.lang, "init.copied", { agents: report.agents.length, skills: report.skills.length }));
      ctx.out("");
      ctx.out(t(g.lang, "init.next"));
      for (const key of ["init.next.setup", "init.next.demo", "init.next.run"]) ctx.out(`  ${t(g.lang, key)}`);
    })
  );
  program.command("install").description("connect Edu to your coding CLIs (reversible; recorded in a manifest)").option("--cli <list>", 'comma-separated CLIs, or "all" (default: detected CLIs)').option("--scope <scope>", "project or global", "project").option("--dry-run", "print the plan without writing anything").option("-y, --yes", "apply without asking").option("--json", "machine-readable plan output").action(
    action(ctx, async ({ g, opts }) => {
      const scope = parseScope(opts.scope);
      let clis;
      if (opts.cli) clis = parseCliList(opts.cli);
      else {
        clis = await ctx.detectClis();
        if (!clis.length) throw new Error(t(g.lang, "install.noCli"));
      }
      const { planInstall, describePlan, applyInstall, getManifestPath } = await import("./adapters-RNZTZ5F5.js");
      const plan = await planInstall({ clis, scope, root: g.cwd, home: ctx.home, templatesDir: packageTemplatesDir(), env: ctx.env });
      const json2 = g.json || opts.json;
      if (json2 && opts.dryRun) {
        printJson(ctx, {
          scope: plan.scope,
          root: plan.root,
          actions: plan.actions.map(({ cli, clis: shared, kind, path, description }) => ({ cli, clis: shared ?? [cli], kind, path, description })),
          notes: plan.notes
        });
        return;
      }
      ctx.out(describePlan(plan));
      if (opts.dryRun) {
        ctx.out(t(g.lang, "install.dryRun"));
        return;
      }
      if (!opts.yes) {
        if (!ctx.isTTY || !ctx.stdinIsTTY) throw new Error(t(g.lang, "install.needYes"));
        if (!await ctx.confirm(t(g.lang, "install.confirm"))) {
          ctx.out(t(g.lang, "install.aborted"));
          return;
        }
      }
      const planned = plan.notes.length;
      const manifest2 = await applyInstall(plan);
      const manifestPath = getManifestPath(scope, plan.root, plan.home);
      const kept = plan.notes.slice(planned);
      if (json2) printJson(ctx, { manifest: manifestPath, actions: manifest2.actions.length, notes: kept });
      else {
        for (const note of kept) ctx.out(`! ${note}`);
        ctx.out(t(g.lang, "install.done", { count: manifest2.actions.length, manifest: manifestPath }));
      }
    })
  );
  program.command("uninstall").description("remove exactly what edu setup / edu install added (global and this project); the brain is kept").option("--scope <scope>", "only project or only global (default: both)").option("--force", "restore even if Edu-managed files were edited since install").option("-y, --yes", "do not ask; with --purge-brain, confirms the deletion when no terminal is available").option("--keep-brain", "keep the brain (the default)").option("--purge-brain", "also delete the global brain (EDU_HOME or ~/.edu); asks first").action(
    action(ctx, async ({ g, opts }) => {
      const es = g.lang === "es";
      if (opts.keepBrain && opts.purgeBrain) throw new Error(es ? "Use --keep-brain o --purge-brain, no ambos." : "Use --keep-brain or --purge-brain, not both.");
      const scope = opts.scope === void 0 ? void 0 : parseScope(opts.scope);
      const brainRoot = globalHome(ctx);
      let purgeBrain = false;
      if (opts.purgeBrain) {
        const { assertPurgeableBrain } = await import("./uninstall-C2T37SHW.js");
        if (await exists(join4(brainRoot, "EDU.md"))) {
          await assertPurgeableBrain(brainRoot, ctx.home);
          const question = es ? `\xBFBorrar el cerebro ${brainRoot} con todas sus notas? Esto no se puede deshacer.` : `Delete the brain ${brainRoot} and all its notes? This cannot be undone.`;
          if (ctx.isTTY && ctx.stdinIsTTY) purgeBrain = await ctx.confirm(question);
          else if (opts.yes) purgeBrain = true;
          else throw new Error(es ? "--purge-brain sin terminal necesita tambi\xE9n --yes." : "--purge-brain without a terminal also needs --yes.");
          if (!purgeBrain) ctx.out(es ? "El cerebro se conserva." : "Keeping the brain.");
        }
      }
      const { uninstallEdu } = await import("./uninstall-C2T37SHW.js");
      const profile = await loadSessionProfile({ env: { ...ctx.env, EDU_HOME: brainRoot } });
      const report = await uninstallEdu({ home: ctx.home, cwd: g.cwd, brainRoot, scope, force: Boolean(opts.force), purgeBrain, profileId: profile.id });
      if (g.json) {
        printJson(ctx, report);
        return;
      }
      if (!report.removed.length) ctx.out(es ? "Nada que eliminar: no hay instalaci\xF3n de Edu registrada." : "Nothing to remove: no recorded Edu installation.");
      for (const scopeName of [...new Set(report.removed.map((r) => r.scope))]) ctx.out(t(g.lang, "uninstall.done", { scope: scopeName }));
      for (const s of report.schedules) ctx.out(es ? `Programaci\xF3n eliminada (${s.kind}): ${s.name}` : `Schedule removed (${s.kind}): ${s.name}`);
      if (report.brain.action === "purged") ctx.out(es ? `Cerebro borrado: ${report.brain.path} (un remoto de edu sync/join no se toca).` : `Brain deleted: ${report.brain.path} (any edu sync/join remote is untouched).`);
      else if (report.brain.action === "kept") ctx.out(es ? `Cerebro conservado: ${report.brain.path} (b\xF3rrelo con edu uninstall --purge-brain).` : `Brain kept: ${report.brain.path} (delete it with edu uninstall --purge-brain).`);
      else if (report.brain.action === "not-a-brain") ctx.out(es ? `${report.brain.path} no es un cerebro de Edu (no tiene EDU.md); se deja como est\xE1.` : `${report.brain.path} is not an Edu brain (no EDU.md); left as it is.`);
      ctx.out(es ? "Para quitar el comando: npm uninstall -g edu-agent" : "To remove the command too: npm uninstall -g edu-agent");
    })
  );
}

// src/cli/commands/create.ts
var M = {
  es: {
    read: "Le\xEDdo {name} ({chars} caracteres)",
    llm: "Extrayendo conocimiento con {cli} (sin interfaz)\u2026",
    det: "Extrayendo por t\xEDtulos (sin LLM)\u2026",
    chunk: "  parte {part}/{parts} con {cli}\u2026",
    noCli: "No hay claude, codex, pi ni opencode instalado: extracci\xF3n por t\xEDtulos (sin LLM).",
    fallback: "{cli} no devolvi\xF3 un JSON v\xE1lido ({error}); uso la extracci\xF3n por t\xEDtulos.",
    created: "Espacio de {name} listo en {root}",
    added: "Agregado al cerebro {brain}",
    notes: "Notas: {proposed} propuestas para aprobar (edu brain proposals / approve) \xB7 {terms} t\xE9rminos de glosario \xB7 {playbooks} playbooks",
    sources: "Fuentes copiadas a {dir}: {list}",
    mode: { llm: "Extracci\xF3n: {cli}", "no-llm": "Extracci\xF3n: por t\xEDtulos (--no-llm)", "no-cli": "Extracci\xF3n: por t\xEDtulos (no hay CLI)", fallback: "Extracci\xF3n: por t\xEDtulos (fall\xF3 {cli})" },
    registry: { registered: "Registrado en {path}", already: "Ya estaba registrado en {path}" },
    registryFail: "No se registr\xF3: {reason}",
    next: "Siguiente:",
    nextCd: 'cd "{root}" && claude      (o codex \xB7 pi \xB7 opencode)',
    nextObsidian: "Obsidian \u2192 Open folder as vault \u2192 {root}"
  },
  en: {
    read: "Read {name} ({chars} characters)",
    llm: "Extracting knowledge with {cli} (headless)\u2026",
    det: "Extracting by headings (no LLM)\u2026",
    chunk: "  part {part}/{parts} with {cli}\u2026",
    noCli: "No claude, codex, pi or opencode installed: extracting by headings (no LLM).",
    fallback: "{cli} did not return valid JSON ({error}); using the heading extraction.",
    created: "{name}'s workspace is ready at {root}",
    added: "Added to the brain at {brain}",
    notes: "Notes: {proposed} proposed for approval (edu brain proposals / approve) \xB7 {terms} glossary terms \xB7 {playbooks} playbooks",
    sources: "Sources copied to {dir}: {list}",
    mode: { llm: "Extraction: {cli}", "no-llm": "Extraction: by headings (--no-llm)", "no-cli": "Extraction: by headings (no CLI found)", fallback: "Extraction: by headings ({cli} failed)" },
    registry: { registered: "Registered in {path}", already: "Already registered in {path}" },
    registryFail: "Not registered: {reason}",
    next: "Next:",
    nextCd: 'cd "{root}" && claude      (or codex \xB7 pi \xB7 opencode)',
    nextObsidian: "Obsidian \u2192 Open folder as vault \u2192 {root}"
  }
};
var fill2 = (text, vars) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? `{${key}}`));
function modeLine(lang, mode) {
  const m = M[lang].mode;
  if (mode.kind === "llm") return fill2(m.llm, { cli: mode.cli });
  return fill2(m[mode.reason], { cli: mode.cli ?? "" });
}
function registerCreate(program, ctx, deps = {}) {
  program.command("create").description("turn documents (.md .txt .docx .pdf) into a self-contained, Obsidian-ready workspace with a named agent").argument("[docs...]", "documents to learn from (never modified)").option("--name <agent>", "the agent's name, e.g. Albert (also the folder name)").option("--dir <parent>", "folder that will hold the workspace (default ~/Edu)").option("--lang <lang>", "folder and README language: es | en (default EDU_LANG, then locale, then es)").option("--cli <cli>", "CLI that extracts the knowledge: claude, codex, pi or opencode (default: first installed)").option("--no-llm", "deterministic extraction by headings, no LLM").option("--add", "add the documents to the workspace you are in").option("-y, --yes", "use the target folder even if it is not empty").option("--json", "machine-readable result").action(action(ctx, async ({ g, opts, cmd }) => {
    const { addDocuments, createWorkspace } = await import("./create-4IQNWBUG.js");
    const { workspaceLang } = await import("./layout-DNW2UEBT.js");
    const docs = cmd.args.map((path) => resolve3(g.cwd, path));
    const lang = workspaceLang(opts.lang ?? cmd.optsWithGlobals().lang, ctx.env);
    const m = M[lang];
    const lk = look(ctx);
    const json2 = Boolean(opts.json || g.json);
    const say = (text) => {
      if (!json2) ctx.out(text);
    };
    const progress = (event) => {
      if (event.type === "read") say(statusLine(lk, "ok", fill2(m.read, { name: event.name, chars: event.chars })));
      else if (event.type === "extract") say(event.mode === "llm" ? fill2(m.llm, { cli: event.cli ?? "" }) : m.det);
      else if (event.type === "chunk" && event.parts > 1) say(fill2(m.chunk, event));
      else if (event.type === "no-cli") say(statusLine(lk, "warn", m.noCli));
      else if (event.type === "fallback") ctx.err(statusLine(lk, "warn", fill2(m.fallback, { cli: event.cli, error: event.error.slice(0, 200) })));
    };
    const cli = opts.cli ? parseCli(opts.cli) : void 0;
    const detected = opts.llm === false ? [] : await ctx.detectClis();
    const extractDeps = { detected, runner: deps.runner, engineFactory: ctx.engineFactory, progress };
    const noLlm = opts.llm === false;
    if (opts.add) {
      const result2 = await addDocuments({ docs, cwd: g.cwd, cli, noLlm, env: { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home } }, extractDeps);
      if (json2) return printJson(ctx, result2);
      say(statusLine(lk, "ok", fill2(m.added, { brain: result2.brain })));
      say(`  ${modeLine(lang, result2.mode)}`);
      say(`  ${notesLine(lang, result2.report)}`);
      say(`  ${fill2(m.sources, { dir: relative(result2.root, result2.sourcesDir), list: result2.sources.join(", ") })}`);
      return;
    }
    const result = await createWorkspace({
      docs,
      agentName: opts.name ?? "",
      parent: resolve3(g.cwd, opts.dir ?? resolve3(ctx.env.HOME || ctx.home || homedir(), "Edu")),
      lang,
      cli,
      noLlm,
      yes: Boolean(opts.yes),
      eduHome: globalHome(ctx),
      templatesDir: packageTemplatesDir()
    }, extractDeps);
    if (json2) return printJson(ctx, result);
    say(statusLine(lk, "ok", fill2(m.created, { name: result.identity.name, root: result.root })));
    say(`  ${modeLine(lang, result.mode)}`);
    say(`  ${notesLine(lang, result.report)}`);
    say(`  ${fill2(m.sources, { dir: `${result.layout.knowledge}/${result.layout.sources}`, list: result.sources.join(", ") })}`);
    say(`  ${result.registry === "registered" || result.registry === "already" ? fill2(m.registry[result.registry], { path: join5(globalHome(ctx), "projects.json") }) : fill2(m.registryFail, { reason: result.registry })}`);
    say("");
    say(m.next);
    say(`  ${fill2(m.nextCd, { root: result.root })}`);
    say(`  ${fill2(m.nextObsidian, { root: result.root })}`);
  }));
}
function notesLine(lang, report) {
  return fill2(M[lang].notes, { proposed: report.proposed, terms: report.glossaryTerms, playbooks: report.playbooks.length });
}

// src/cli/commands/connect.ts
import { createHash } from "crypto";
import { existsSync } from "fs";
import { readFile as readFile2 } from "fs/promises";
import { dirname as dirname2 } from "path";
var defaultRunner = (bin, args, env) => new Promise((resolve11) => {
  let output = "";
  const child = spawnCli(bin, args, { env, stdio: ["ignore", "pipe", "pipe"] });
  const collect2 = (chunk) => {
    if (output.length < 4 * 1024 * 1024) output += chunk.toString("utf8");
  };
  child.stdout?.on("data", collect2);
  child.stderr?.on("data", collect2);
  const timer = setTimeout(() => child.kill(), 12e4);
  child.on("error", (error) => {
    clearTimeout(timer);
    resolve11({ ok: false, output: output || error.message });
  });
  child.on("close", (code) => {
    clearTimeout(timer);
    resolve11({ ok: code === 0, output: output || (code === 0 ? "" : `hermes exited with ${code ?? "a signal"}`) });
  });
});
var sha256 = (data) => createHash("sha256").update(data).digest("hex");
var tail = (text, lines = 8) => {
  const all = text.replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").map((line) => line.trim()).filter(Boolean);
  const verdict = all.filter((line) => /Transport:|Connected|Tools discovered|failed|not found|error/i.test(line));
  return (verdict.length ? verdict : all.slice(-lines)).map((line) => `    ${line}`).join("\n");
};
function registerConnect(program, ctx, deps = {}) {
  const runner2 = deps.runner ?? defaultRunner;
  const connect = program.command("connect").description("connect Edu to an agent gateway (hermes)");
  connect.command("hermes").description("add Edu as an MCP server in Hermes so Telegram and other Hermes chats can use it").option("--project <name|path>", 'pin a workspace (registry name, agent name, path, or "global")').option("--config <path>", "Hermes config.yaml (default: $HERMES_HOME/config.yaml or ~/.hermes/config.yaml)").option("--remove-dead", "also remove MCP servers whose command no longer exists").option("--no-test", "skip `hermes mcp test edu`").option("--restart", "run `hermes gateway restart` afterwards (kills running Hermes agents)").option("--dry-run", "show the planned edits without writing").option("--undo [id]", "restore the Hermes config saved by the latest (or named) connect").option("--list", "list active connect backups").option("--force", "with --undo: restore even if the config changed since").action(action(ctx, async ({ g, opts }) => {
    const es = g.lang === "es";
    const {
      applyHermesPlan,
      commandExistsOn,
      hermesConfigPath,
      hermesEntry,
      HERMES_SERVER,
      listHermesBackups,
      planHermesConnect,
      undoHermes
    } = await import("./hermes-YLZZUOKC.js");
    const eduHome = globalHome(ctx);
    const path = hermesConfigPath(ctx.env, ctx.home, opts.config);
    const env = { ...ctx.env, HERMES_HOME: dirname2(path) };
    const hermes = whichSync("hermes", ctx.env);
    const reloadHint = es ? "Para que el gateway cargue el cambio: escribe /reload-mcp en Telegram, o reinicia con `hermes gateway restart` (o `edu connect hermes --restart`)." : "To load the change in the gateway: send /reload-mcp in Telegram, or restart with `hermes gateway restart` (or `edu connect hermes --restart`).";
    if (opts.list) {
      const backups = await listHermesBackups(eduHome);
      ctx.out(backups.length ? backups.map((b) => `${b.id}  ${b.path}  ${b.changes.join("; ")}`).join("\n") : es ? "No hay respaldos activos." : "No active connect backups.");
      return;
    }
    if (opts.undo !== void 0) {
      const restored = await undoHermes(eduHome, { id: typeof opts.undo === "string" ? opts.undo : void 0, path, force: opts.force });
      ctx.out(es ? `Restaurado ${restored.path} desde ${restored.id} (id\xE9ntico byte a byte).` : `Restored ${restored.path} from ${restored.id} (byte-for-byte).`);
      ctx.out(reloadHint);
      return;
    }
    if (!existsSync(path)) throw new Error(es ? `No encontr\xE9 la configuraci\xF3n de Hermes en ${path}. Instala Hermes o usa --config.` : `Hermes config not found at ${path}. Install Hermes or pass --config.`);
    if (opts.project) {
      const { selectWorkspace } = await import("./projects-7P5BVANF.js");
      await selectWorkspace(opts.project, { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home }, g.cwd, { create: true });
    }
    const entry = hermesEntry(eduServiceMcpLaunch({ env: ctx.env }), opts.project);
    const before = await readFile2(path, "utf8");
    const plan = planHermesConnect(before, { entry, removeDead: opts.removeDead, commandExists: commandExistsOn(ctx.env, ctx.home) });
    ctx.out(`Hermes: ${path}`);
    ctx.out(`  mcp_servers.${HERMES_SERVER}: ${entry.command} ${entry.args.join(" ")}`);
    for (const change of plan.changes) ctx.out(`  + ${change}`);
    for (const dead of plan.dead) ctx.out(es ? `  ! ${dead.name}: ${dead.command} no existe (qu\xEDtalo con --remove-dead)` : `  ! ${dead.name}: ${dead.command} does not exist (remove it with --remove-dead)`);
    for (const warning of plan.warnings) ctx.out(`  ! ${warning}`);
    if (!plan.changes.length) ctx.out(es ? "Ya estaba conectado: no se escribi\xF3 nada." : "Already connected: nothing was written.");
    else if (opts.dryRun) {
      ctx.out(es ? "Simulaci\xF3n: no se escribi\xF3 nada." : "Dry run: nothing was written.");
      return;
    } else {
      const manifest2 = await applyHermesPlan(eduHome, path, plan);
      ctx.out(es ? `Aplicado. Respaldo: ${manifest2.id}. Revertir: edu connect hermes --undo` : `Applied. Backup: ${manifest2.id}. Undo: edu connect hermes --undo`);
    }
    if (opts.test !== false) {
      if (!hermes) ctx.out(es ? "  hermes no est\xE1 en el PATH: omit\xED `hermes mcp test edu`." : "  hermes is not on PATH: skipped `hermes mcp test edu`.");
      else {
        const hashBefore = sha256(await readFile2(path));
        const result = await runner2(hermes, ["mcp", "test", HERMES_SERVER], env);
        const passed = result.ok && /Connected \(\d+ms\)/.test(result.output) && !/Connection failed|not found in config/i.test(result.output);
        ctx.out(`${passed ? "\u2713" : "\u2717"} hermes mcp test ${HERMES_SERVER}
${tail(result.output)}`);
        if (sha256(await readFile2(path)) !== hashBefore) ctx.out(es ? "  ! Hermes reescribi\xF3 su configuraci\xF3n durante la prueba." : "  ! Hermes rewrote its config during the test.");
        if (!passed) ctx.setExitCode(1);
      }
    }
    if (opts.restart) {
      if (!hermes) throw new Error(es ? "hermes no est\xE1 en el PATH; no pude reiniciar el gateway." : "hermes is not on PATH; cannot restart the gateway.");
      const result = await runner2(hermes, ["gateway", "restart"], env);
      ctx.out(`${result.ok ? "\u2713" : "\u2717"} hermes gateway restart
${tail(result.output, 6)}`);
      if (!result.ok) ctx.setExitCode(1);
    } else if (plan.changes.length) ctx.out(reloadHint);
  }));
}

// src/cli/commands/crew.ts
function parseCli2(value) {
  if (!CLI_IDS.includes(value)) throw new Error(`Unknown CLI "${value}" (expected ${CLI_IDS.join(", ")})`);
  return value;
}
function registerCrew(program, ctx) {
  const crew = async (cwd, extra = {}) => {
    const [ws, { createCrew }] = await Promise.all([openWorkspace(ctx, cwd), import("./crew-KITG2KJN.js")]);
    return createCrew({ brainRoot: ws.primary.root, locations: ws.locations, workspaceRoot: cwd, ...extra });
  };
  const print = (json2, value, view) => {
    ctx.out(json2 ? JSON.stringify(value) : view().join("\n"));
  };
  const root = program.command("crew").description("dispatch and inspect crew jobs");
  root.command("dispatch <cli> <task>").description("dispatch a crew job").option("--pane", "dispatch into a visible Herdr pane when available").option("--autonomy <level>", "readonly, ask, auto, or full", "ask").option("--timeout <minutes>", "stop the job after this many minutes (default: crew.timeoutMinutes of the workspace, else of the global config, else 60)").option("--json", "print the job record (for scripts)").action(action(ctx, async ({ g, opts }, cliArg, task) => {
    if (isCrewWorker(ctx.env)) throw new Error("A crew worker cannot dispatch crew jobs");
    const cli = parseCli2(cliArg);
    const autonomy = opts.autonomy;
    if (!["readonly", "ask", "auto", "full"].includes(autonomy ?? "")) throw new Error("Autonomy must be readonly, ask, auto, or full");
    const timeoutMinutes = opts.timeout === void 0 ? void 0 : Number(opts.timeout);
    const job = await (await crew(g.cwd)).dispatch({ cli, task, mode: opts.pane ? "pane" : "headless", cwd: g.cwd, autonomy, timeoutMinutes });
    const { dispatchedView } = await import("./crew-view-DRMAQWLE.js");
    print(opts.json || g.json, job, () => dispatchedView(job));
  }));
  root.command("cancel <id>").description("cancel a crew job: stop its worker (or close its pane) and mark it cancelled").option("--json", "print the job record (for scripts)").action(action(ctx, async ({ g, opts }, id) => {
    if (isCrewWorker(ctx.env)) throw new Error("A crew worker cannot cancel crew jobs");
    const job = await (await crew(g.cwd)).cancel(id);
    const { cancelledView } = await import("./crew-view-DRMAQWLE.js");
    print(opts.json || g.json, job, () => cancelledView(job));
  }));
  root.command("status [id]").description("show crew jobs, or one job with its open approval gate").option("--json", "print the job records (for scripts)").action(action(ctx, async ({ g, opts }, id) => {
    const found = await (await crew(g.cwd)).status(id);
    const { jobsView, jobView } = await import("./crew-view-DRMAQWLE.js");
    print(opts.json || g.json, found, () => Array.isArray(found) ? jobsView(found, Date.now()) : jobView(found, Date.now()));
  }));
  root.command("result <id>").description("wait for a crew result").option("--wait <seconds>", "maximum wait time in seconds", "60").action(action(ctx, async ({ g, opts }, id) => {
    const wait = Number(opts.wait);
    if (!Number.isFinite(wait) || wait < 0) throw new Error("--wait must be a non-negative number of seconds");
    ctx.out(JSON.stringify(await (await crew(g.cwd)).result(id, wait)));
  }));
  for (const [name, approved] of [["approve", true], ["reject", false]]) {
    root.command(`${name} <id>`).description(`${name} the pending orchestration approval`).option("--request <requestId>", "the approval request you reviewed (see `edu crew status <id>`); refused if another gate is open now").option("--via <channel>", "who is deciding: cli (default) or deck", "cli").action(action(ctx, async ({ g, opts }, id) => {
      if (isCrewWorker(ctx.env)) throw new Error(`A crew worker cannot ${name} crew jobs`);
      if (opts.via !== "cli" && opts.via !== "deck") throw new Error("--via must be cli or deck");
      ctx.out(JSON.stringify(await (await crew(g.cwd)).approve(id, approved, { by: opts.via, requestId: opts.request, env: ctx.env })));
    }));
  }
  root.command("review").description("independent read-only review of a diff or a plan by several CLIs, merged into one findings list").option("--base <ref>", "git ref to diff against (default HEAD)").option("--plan <file>", "review a plan or spec file in the workspace instead of a diff").option("--reviewers <n>", "how many reviewers to ask (default 2, at most every installed read-only CLI)").option("--cli <id...>", "ask exactly these CLIs, in this order (claude, codex, pi)").option("--json", "print the report (for scripts)").action(action(ctx, async ({ g, opts }) => {
    if (isCrewWorker(ctx.env)) throw new Error("A crew worker cannot start reviews");
    const detectClis = ctx.availableClis ? async () => ctx.availableClis : ctx.detectClis;
    const report = await (await crew(g.cwd, { callerEnv: ctx.env, engineFactory: ctx.engineFactory, detectClis })).review({
      base: opts.base,
      plan: opts.plan,
      reviewers: opts.reviewers === void 0 ? void 0 : Number(opts.reviewers),
      clis: opts.cli?.map(parseCli2)
    });
    print(opts.json || g.json, report, () => report.summary.split("\n"));
  }));
  root.command("worker <id>").description("run a queued crew job (internal detached entry point)").action(async (id) => {
    const globalRoot = globalHome(ctx);
    const refuse = (why) => {
      ctx.err(`Crew worker refused: ${why}`);
      ctx.setExitCode(1);
    };
    if (isCrewWorker(ctx.env)) return refuse("a crew worker cannot start crew workers");
    const policy = decodeWorkerPolicy(ctx.env[CREW_POLICY_ENV]);
    if (!ctx.env[CREW_POLICY_ENV] || policy.job === void 0) return refuse("this internal entry point runs only jobs started by `edu crew dispatch` or `edu run --detach`");
    try {
      const { runWorker } = await import("./crew-KITG2KJN.js");
      await runWorker(id, { brainRoot: ctx.env[CREW_BRAIN_ENV] || globalRoot, globalRoot, policy });
    } catch (error) {
      ctx.err(`Crew worker failed: ${error instanceof Error ? error.message : String(error)}`);
      ctx.setExitCode(1);
    }
  });
}

// src/cli/commands/deck.ts
import { readFile as readFile3, readdir, stat } from "fs/promises";
import { basename, dirname as dirname3, join as join6, resolve as resolve4 } from "path";
async function files(dir, recursive = false) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const groups = await Promise.all(entries.map(async (entry) => {
      const path = join6(dir, entry.name);
      if (entry.isDirectory() && recursive) return files(path, true);
      if (!entry.isFile()) return [];
      try {
        const info = await stat(path);
        return [{ path, name: entry.name, at: info.mtimeMs }];
      } catch {
        return [];
      }
    }));
    return groups.flat();
  } catch {
    return [];
  }
}
function noteText(source) {
  try {
    const { meta, body } = parseMarkdownLenient(source);
    const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim();
    return {
      title: heading || (typeof meta.title === "string" ? meta.title : ""),
      status: typeof meta.status === "string" ? meta.status : "",
      kind: typeof meta.kind === "string" ? meta.kind : "",
      id: typeof meta.id === "string" ? meta.id : "",
      tags: Array.isArray(meta.tags) ? meta.tags.filter((tag) => typeof tag === "string") : []
    };
  } catch {
    return { title: /^#\s+(.+)$/m.exec(source)?.[1]?.trim() ?? "", status: "", kind: "", id: "", tags: [] };
  }
}
async function latestSpec(root) {
  const candidates = (await files(join6(root, "specs"))).filter((file) => file.name.endsWith(".md"));
  const newest = candidates.sort((a, b) => b.at - a.at)[0];
  if (!newest) return null;
  try {
    const source = await readFile3(newest.path, "utf8");
    return {
      name: newest.name.slice(0, -3),
      requirements: (source.match(/^- \*\*R-/gm) ?? []).length,
      checks: (source.match(/^### C-/gm) ?? []).length
    };
  } catch {
    return null;
  }
}
var object = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var string = (value, fallback = "") => typeof value === "string" ? value : fallback;
async function crewJobs(root) {
  const newest = (await files(join6(root, "crew"))).filter((file) => file.name.endsWith(".json")).sort((a, b) => b.at - a.at).slice(0, 8);
  const parsed = await Promise.all(newest.map(async (file) => {
    try {
      const job = JSON.parse(await readFile3(file.path, "utf8"));
      if (!object(job)) return null;
      const usage = object(job.usage) ? job.usage : {};
      const started = Date.parse(string(job.createdAt));
      const ended = Date.parse(string(job.endedAt));
      const gate = job.status === "awaiting-approval" && object(job.approval) ? job.approval : void 0;
      const requestId = gate ? string(gate.requestId) : "";
      const checks = gate && Array.isArray(gate.unregisteredChecks) ? gate.unregisteredChecks.filter((item) => typeof item === "string") : [];
      return {
        id: string(job.id, file.name).slice(0, 8),
        cli: string(job.cli, "?"),
        task: string(job.goal, string(job.task)).replace(/\s+/g, " ").trim(),
        status: string(job.status, "queued"),
        mode: job.kind === "orchestration" ? "run" : string(job.mode, "headless"),
        startedAt: Number.isFinite(started) ? started : file.at,
        endedAt: Number.isFinite(ended) ? ended : null,
        tokens: tokenMeasurement(usage).value,
        tokensKnown: tokenMeasurement(usage).known,
        ...requestId ? { requestId } : {},
        ...checks.length ? { unregisteredChecks: checks } : {}
      };
    } catch {
      return null;
    }
  }));
  return parsed.filter((job) => job !== null);
}
async function deckSnapshot(root, env = process.env, options = {}) {
  const cwd = resolve4(root);
  let primary;
  try {
    primary = (await resolveBrainLocations(cwd, env))[0];
  } catch {
  }
  const scope = primary?.scope === "project" ? "project" : "global";
  const projectRoot = primary?.scope === "project" ? dirname3(primary.root) : cwd;
  const eduRoot = primary?.root ?? join6(cwd, ".edu");
  const empty = {
    version: 1,
    project: { name: basename(projectRoot), root: projectRoot },
    scope,
    identity: "Edu",
    brain: { present: false, canonical: 0, proposed: 0, toApprove: 0, episodic: 0, transitive: 0, lessons: 0 },
    maintenance: { lastRun: null, promoted: 0, retired: 0, overdue: 0 },
    spec: null,
    jobs: [],
    approvals: 0,
    recent: [],
    updatedAt: Date.now()
  };
  const hostTag = options.hostSession ? `host:${options.host || "claude"}:${options.hostSession}` : void 0;
  if (hostTag) empty.session = null;
  try {
    if (!primary) return empty;
    const brainDir = brainPath(primary);
    if (!(await stat(brainDir)).isDirectory()) return empty;
    const tiers = Object.entries(TIER_DIRS);
    const noteFiles = (await Promise.all(tiers.map(
      async ([tier, dir]) => (await files(join6(brainDir, dir), true)).filter((file) => file.name.endsWith(".md") && !file.name.endsWith(".base.md")).map((file) => ({ ...file, tier }))
    ))).flat();
    const notes = await Promise.all(noteFiles.map(async (file) => {
      try {
        return { ...file, ...noteText(await readFile3(file.path, "utf8")) };
      } catch {
        return { ...file, title: "", status: "", kind: "", id: "", tags: [] };
      }
    }));
    const byStatus = {};
    for (const note of notes) {
      if (note.tier === "canonical") {
        if (note.status === "accepted") empty.brain.canonical++;
        if (note.status === "proposed") empty.brain.proposed++;
      } else if (note.tier === "episodic") empty.brain.episodic++;
      else {
        empty.brain.transitive++;
        if (note.kind === "lesson" || note.name.startsWith("L-")) byStatus[note.status] = (byStatus[note.status] ?? 0) + 1;
        if ((note.kind === "commitment" || note.name.startsWith("C-")) && note.status === "overdue") empty.maintenance.overdue++;
      }
    }
    if (hostTag) {
      const session = notes.find((note) => note.tier === "episodic" && note.kind === "session" && note.tags.includes(hostTag));
      if (session) empty.session = { id: session.id || session.name.replace(/\.md$/, ""), status: session.status, title: session.title };
    }
    empty.brain.toApprove = empty.brain.proposed;
    empty.brain.present = true;
    empty.brain.lessons = lessonCount(byStatus);
    empty.recent = notes.filter((note) => note.title).sort((a, b) => b.at - a.at).slice(0, 5).map((note) => ({ title: note.title, tier: note.tier, at: note.at }));
    const [identity, spec, jobs, stamp] = await Promise.all([
      identityName(eduRoot),
      latestSpec(eduRoot),
      crewJobs(eduRoot),
      import("./auto-maintain-HZNRNWIE.js").then((m) => m.readMaintainState(eduRoot))
    ]);
    if (stamp) Object.assign(empty.maintenance, { lastRun: stamp.lastRun, promoted: stamp.promoted, retired: stamp.retired });
    empty.identity = identity;
    empty.spec = spec;
    empty.jobs = jobs;
    empty.approvals = jobs.filter((job) => job.status === "awaiting-approval").length;
  } catch {
  }
  return empty;
}
function registerDeck(program, ctx) {
  program.command("deck").description("show the Edu brain, latest spec and crew jobs").option("--json", "print the versioned snapshot for host renderers").option("--session <id>", "also report the Edu session this host session opened (the host's own session id)").option("--host <name>", "the host that opened that session", "claude").action(async (opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    const deck = await deckSnapshot(g.cwd, ctx.env, { hostSession: opts.session, host: opts.host });
    if (g.json) {
      ctx.out(JSON.stringify(deck));
      return;
    }
    const glyphs = getGlyphs(ctx.env);
    ctx.out(`${glyphs.brain} EDU ${glyphs.sep} ${deck.identity} ${glyphs.sep} ${deck.project.name}${deck.scope === "global" ? ` ${glyphs.sep} global brain` : ""}`);
    const brain = deck.brain;
    const attention = [brain.toApprove ? `${brain.toApprove} to approve` : "", deck.maintenance.overdue ? `${deck.maintenance.overdue} overdue` : ""].filter(Boolean).join(" \xB7 ");
    ctx.out(`Brain  ${brain.present ? `${brain.canonical} canonical \xB7 ${brain.proposed} proposed \xB7 ${brain.episodic} episodic \xB7 ${brain.transitive} transitive \xB7 ${brain.lessons} lessons${attention ? ` \xB7 ${attention}` : ""}` : "not found"}`);
    ctx.out(`Spec   ${deck.spec ? `${deck.spec.name} \xB7 ${deck.spec.requirements} requirements \xB7 ${deck.spec.checks} ${deck.spec.checks === 1 ? "check" : "checks"}` : "none"}`);
    ctx.out(`Crew   ${deck.jobs.length} ${deck.jobs.length === 1 ? "job" : "jobs"} \xB7 ${deck.approvals} ${deck.approvals === 1 ? "approval" : "approvals"}`);
    for (const job of deck.jobs) ctx.out(`  ${job.status} ${job.cli} ${job.id} ${glyphs.sep} ${job.task}`);
    if (deck.session !== void 0) ctx.out(`Session ${deck.session ? `${deck.session.id} \xB7 ${deck.session.status}` : "not recorded"}`);
  });
}

// src/cli/commands/doctor.ts
import { delimiter, join as join7 } from "path";

// src/cli/commands/sync.ts
import { realpathSync } from "fs";
var ALERT = /* @__PURE__ */ new Set(["conflict", "error"]);
function describeSync(result, now = Date.now()) {
  if (!result) return "never synced on this machine";
  const minutes = Math.round((now - Date.parse(result.at)) / 6e4);
  const age2 = minutes < 1 ? "just now" : minutes < 120 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
  return `${result.state} ${age2}: ${result.message}${result.head ? ` (${result.head})` : ""}`;
}
var userHome = (ctx) => process.platform === "win32" ? ctx.env.USERPROFILE || ctx.home : ctx.home;
async function sessionProfile(ctx, eduHome) {
  return loadSessionProfile({ env: { ...ctx.env, EDU_HOME: eduHome } });
}
async function scheduleSync(ctx, options) {
  const [{ findVault }, { installSchedule }] = await Promise.all([import("./sync-C2YVZU7J.js"), import("./sync-service-PY2PVB5X.js")]);
  const eduHome = options.eduHome ?? globalHome(ctx);
  const profileId = options.profileId ?? (await sessionProfile(ctx, eduHome)).id;
  const vault = options.vault ?? await findVault(eduHome, ctx.env).catch(() => void 0);
  return installSchedule({
    home: userHome(ctx),
    eduHome,
    node: process.execPath,
    cli: realpathSync(process.argv[1] ?? ""),
    minutes: options.minutes,
    path: ctx.env.PATH,
    args: options.cloud ? ["--cloud"] : [],
    env: ctx.env.EDU_HOME || options.eduHome ? { EDU_HOME: eduHome } : {},
    vault,
    profileId
  });
}
function parseMinutes(value, profileId = "personal") {
  if (value === void 0) return profileId === "cheil" ? 15 : 5;
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 1) throw new Error("--minutes must be a whole number of minutes");
  return minutes;
}
async function syncStatus(ctx, vaultOption, profileId) {
  const [{ conflictBranches, findVault, readSyncState, remoteUrl, trackedConflictCopies }, { scheduleStatus }] = await Promise.all([
    import("./sync-C2YVZU7J.js"),
    import("./sync-service-PY2PVB5X.js")
  ]);
  const eduHome = globalHome(ctx);
  const id = profileId ?? (await sessionProfile(ctx, eduHome)).id;
  const last = await readSyncState(eduHome) ?? null;
  const vault = vaultOption ?? last?.vault ?? await findVault(eduHome, ctx.env).catch(() => void 0);
  return {
    last,
    vault: vault ?? null,
    remote: vault ? await remoteUrl(vault, ctx.env) ?? null : null,
    scheduler: await scheduleStatus({ home: userHome(ctx), eduHome, vault, profileId: id }),
    conflictBranches: vault ? await conflictBranches(vault, ctx.env) : [],
    conflictCopies: vault ? await trackedConflictCopies(vault, ctx.env) : []
  };
}
function printSync(ctx, result) {
  ctx.out(`Sync: ${describeSync(result)}`);
  for (const file of result.resolved) ctx.out(`  kept upstream: ${file}`);
  for (const file of result.merged ?? []) ctx.out(`  merged both sides: ${file}`);
  for (const copy of result.conflictCopies ?? []) ctx.out(`  conflict copy: ${copy.path} \u2192 ${copy.local}`);
  if (result.branch) ctx.out(`  conflict branch: ${result.branch}`);
}
function registerSync(program, ctx) {
  program.command("sync").description("sync the shared brain with GitHub: conflicting notes keep both versions").option("--status", "show the last sync, remote, scheduler and open conflict branches").option("--install", "run the sync on a schedule (systemd user timer, macOS LaunchAgent or Windows Task Scheduler)").option("--uninstall", "remove the scheduled sync").option("--replace-legacy", "with --install, remove detected older sync agents after confirmation").option("-y, --yes", "confirm --replace-legacy without prompting").option("--minutes <n>", "schedule interval with --install (default 5 for personal, 15 for cheil)").option("--cloud", "cloud sandbox: keep usage counters and Obsidian bases local").option("--host <name>", "machine label in commit messages and conflict branches").option("--vault <dir>", "vault repository (default: the repository holding ~/.edu/brain)").option("--reason <why>", "what triggered the sync (timer, start, stop...)", "manual").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const eduHome = globalHome(ctx);
    const profile = await sessionProfile(ctx, eduHome);
    const json2 = g.json || opts.json;
    const cloud = Boolean(opts.cloud) || ctx.env.EDU_SYNC_CLOUD === "1";
    if (opts.replaceLegacy && !opts.install) throw new Error("--replace-legacy requires --install");
    if (opts.status) {
      const status = await syncStatus(ctx, opts.vault, profile.id);
      if (json2) return printJson(ctx, status);
      const last = status.last ?? void 0;
      ctx.out(`Sync: ${describeSync(last)}`);
      for (const copy of status.conflictCopies) ctx.out(`Conflict copy: ${copy.path} \u2192 ${copy.local}`);
      if (last?.branch) ctx.out(`Conflict branch: ${last.branch}`);
      ctx.out(`Remote: ${status.remote ?? "none"}`);
      ctx.out(`Scheduler: ${status.scheduler.installed ? `${status.scheduler.kind} (installed)` : "not installed"}`);
      for (const file of status.scheduler.legacy) ctx.out(`Legacy sync agent: ${file}`);
      ctx.out(`Open sync-conflict branches: ${status.conflictBranches.length}${status.conflictBranches.length ? ` (${status.conflictBranches.join(", ")})` : ""}`);
      if (!last || ALERT.has(last.state) || status.conflictCopies.length) ctx.setExitCode(1);
      return;
    }
    const [{ findVault, syncBrain, writeSyncState }, { legacySchedules, notify, replaceLegacySchedules, uninstallSchedule }] = await Promise.all([
      import("./sync-C2YVZU7J.js"),
      import("./sync-service-PY2PVB5X.js")
    ]);
    if (opts.uninstall) {
      const result2 = await uninstallSchedule({ home: userHome(ctx), eduHome, profileId: profile.id });
      if (json2) return printJson(ctx, result2);
      ctx.out(result2.removed.length ? `Removed the scheduled sync (${result2.kind}): ${result2.removed.join(", ")}` : `No scheduled sync files found (${result2.kind}).`);
      return;
    }
    if (opts.install) {
      const minutes = parseMinutes(opts.minutes, profile.id);
      const vault = opts.vault ?? await findVault(eduHome, ctx.env).catch(() => void 0);
      const legacy = await legacySchedules({ home: userHome(ctx), vault, profileId: profile.id });
      let removedLegacy = [];
      if (opts.replaceLegacy && legacy.length) {
        if (!opts.yes) {
          if (!ctx.stdinIsTTY) throw new Error("Use --yes to replace legacy agents non-interactively.");
          if (!await ctx.confirm(`Unload and remove ${legacy.length} legacy sync ${legacy.length === 1 ? "agent" : "agents"}?`)) {
            ctx.out("Cancelled. Nothing was changed.");
            return;
          }
        }
      }
      const result2 = await scheduleSync(ctx, { minutes, cloud, vault, profileId: profile.id });
      if (opts.replaceLegacy && result2.started) {
        removedLegacy = await replaceLegacySchedules({ home: userHome(ctx), vault, profileId: profile.id });
        result2.legacy = [];
      }
      if (json2) return printJson(ctx, { ...result2, removedLegacy });
      for (const file of removedLegacy) ctx.out(`Removed legacy sync agent: ${file}`);
      ctx.out(`Scheduled sync (${result2.kind}, every ${minutes} min): ${result2.files.join(", ")}`);
      if (!result2.started) ctx.err("The schedule files are written but could not be started; start them by hand.");
      for (const file of result2.legacy) ctx.out(`Legacy sync agent also runs: ${file} (use --replace-legacy to remove it)`);
      return;
    }
    const result = await syncBrain({ eduHome, vault: opts.vault, host: opts.host, cloud, reason: opts.reason, env: ctx.env, profile });
    const previous = await writeSyncState(eduHome, result);
    if (!cloud && ALERT.has(result.state) && (previous?.state !== result.state || previous?.branch !== result.branch)) {
      await notify(result.state === "conflict" ? "Edu: conflicto de sincronizaci\xF3n" : "Edu: el sync fall\xF3", result.message);
    }
    if (json2) return printJson(ctx, result);
    printSync(ctx, result);
    if (ALERT.has(result.state)) ctx.setExitCode(1);
  }));
}

// src/cli/commands/doctor.ts
var AUTH_HINTS = {
  claude: "run `claude` once and sign in, or set ANTHROPIC_API_KEY",
  codex: "run `codex login`",
  pi: "run `pi` and use /login, or set a provider API key",
  opencode: "run `opencode auth login`",
  agy: "run `agy` once and sign in"
};
function nodeLine(version, lang) {
  const major = Number(/^v?(\d+)/.exec(version)?.[1] ?? 0);
  return major >= 22 ? { level: "ok", text: t(lang, "doctor.node", { version }) } : { level: "fail", text: t(lang, "doctor.nodeOld", { version }) };
}
async function mcpHelp(env) {
  try {
    const child = spawnCli("edu", ["mcp", "--help"], { env: childEnv("edu", {}, { source: env, passthrough: [] }), stdio: ["ignore", "pipe", "ignore"] });
    return await new Promise((resolve11) => {
      let usage = "";
      child.stdout?.setEncoding("utf8").on("data", (chunk) => {
        if (usage.length < 4096) usage += chunk;
      });
      const timer = setTimeout(() => {
        child.stdout?.destroy();
        child.kill("SIGKILL");
        resolve11(false);
      }, 5e3);
      const finish = (ok) => {
        clearTimeout(timer);
        resolve11(ok);
      };
      child.once("error", () => finish(false));
      child.once("close", (code) => finish(code === 0 && /edu mcp\b/.test(usage)));
    });
  } catch {
    return false;
  }
}
async function portableBrain(ctx, profile, onPath) {
  const { remoteUrl } = await import("./sync-C2YVZU7J.js");
  const origin = profile && await remoteUrl(profile.brain, {
    ...ctx.env,
    GIT_DIR: void 0,
    GIT_WORK_TREE: void 0,
    GIT_CEILING_DIRECTORIES: [ctx.env.GIT_CEILING_DIRECTORIES, ctx.env.EDU_CEILING_DIRECTORIES, profile.home].filter(Boolean).join(delimiter)
  });
  const remote = !origin ? "unknown" : sameRemote(origin, `https://github.com/${profile.remote}`) ? "match" : "mismatch";
  const toolProfile = ctx.env.EDU_MCP_PROFILE ?? "full";
  const runnable = !!profile && onPath && (toolProfile === "full" || toolProfile === "memory") && await mcpHelp(ctx.env);
  return {
    profile: profile?.id ?? null,
    home: globalHome(ctx),
    homeSource: ctx.env.EDU_HOME ? "EDU_HOME" : "default",
    remote,
    mcp: { transport: "stdio", toolProfile, runnable }
  };
}
function registerDoctor(program, ctx) {
  program.command("doctor").description("check Node, coding CLIs, integrations, brains, profiles and the Obsidian link").option("--json", "machine-readable output").option("--context", "measure startup instructions and competing integrations").option("--integrations", "nonmutating optional integration policy and configuration preflight").action(
    action(ctx, async ({ g, opts }) => {
      const lang = g.lang;
      if (opts.integrations) {
        const { integrationPreflight } = await import("./integrations-SPZL6KZG.js");
        const report = await integrationPreflight(ctx.home, ctx.env);
        if (g.json || opts.json) {
          printJson(ctx, report);
          return;
        }
        ctx.out(report.diagnostic);
        ctx.out(report.piToolDiscovery);
        for (const item of report.integrations) ctx.out(`${item.id}: ${item.state}; license=${item.license}; registered=${item.registered}; compatibility=${item.runtimeCompatibility}. ${item.overlap}`);
        return;
      }
      if (opts.context) {
        const { scanContext } = await import("./context-4JSNVLWI.js");
        const report = await scanContext({ home: ctx.home, env: ctx.env });
        if (g.json || opts.json) {
          printJson(ctx, report);
          return;
        }
        for (const host of report.hosts) {
          const owners = Object.entries(host.tokens.byOwner).filter(([, count]) => count > 0).map(([owner, count]) => `${owner} ${count}`).join(", ");
          const hookOwners = Object.entries(host.hooks.byOwner).map(([owner, count]) => `${owner} ${count}`).join(", ") || "none";
          const mcpOwners = Object.entries(host.mcpServers.byOwner).map(([owner, count]) => `${owner} ${count}`).join(", ") || "none";
          ctx.out(lang === "es" ? `${host.host}: ~${host.tokens.total} tokens antes de escribir (${owners}). Hooks: ${host.hooks.total} (${hookOwners}); MCP: ${host.mcpServers.total} (${mcpOwners}); plugins: ${host.plugins.join(", ") || "ninguno"}.` : `${host.host}: ~${host.tokens.total} tokens before you type (${owners}). Hooks: ${host.hooks.total} (${hookOwners}); MCP: ${host.mcpServers.total} (${mcpOwners}); plugins: ${host.plugins.join(", ") || "none"}.`);
          if (host.competingMemory) ctx.out(lang === "es" ? `  Memorias en competencia: ${host.memoryWriters.join(", ")}.` : `  Competing memory writers: ${host.memoryWriters.join(", ")}.`);
          if (host.competingOrchestration) ctx.out(lang === "es" ? `  Orquestadores en competencia: ${host.orchestrationProtocols.join(", ")}.` : `  Competing orchestrators: ${host.orchestrationProtocols.join(", ")}.`);
          if (host.detachCommand) ctx.out(`  ${host.detachCommand}`);
          for (const warning of host.warnings) ctx.out(`  ${warning}`);
        }
        return;
      }
      const lines = [nodeLine(process.version, lang)];
      const onPath = await binaryOnPath("edu", ctx.env);
      lines.push(onPath ? { level: "ok", text: lang === "es" ? "`edu` est\xE1 en el PATH" : "`edu` is on PATH" } : { level: "fail", text: lang === "es" ? "`edu` no est\xE1 en el PATH: los hosts no pueden iniciar `edu mcp` ni los hooks. Agregue el bin global de npm (npm prefix -g) al PATH." : "`edu` is not on PATH: hosts cannot start `edu mcp` or its hooks. Add the npm global bin directory (npm prefix -g) to PATH." });
      const profileAt = lines.length;
      const [
        { diagnose, installProblems, quarantineProblem },
        { formatProfileLines, inspectCopies },
        { brainDir, linkPath, linkState },
        { readSyncState },
        { checkCorrections }
      ] = await Promise.all([
        import("./diagnose-P52IZ5KP.js"),
        import("./profiles-7LRWGUZQ.js"),
        import("./link-B6LOVKLP.js"),
        import("./sync-C2YVZU7J.js"),
        import("./corrections-RFRY6DK7.js")
      ]);
      const diagnoseOptions = { root: g.cwd, home: process.platform === "win32" ? ctx.env.USERPROFILE || ctx.home : ctx.home, env: ctx.env, packageRoot: packageRoot() };
      const clis = await diagnose(diagnoseOptions);
      const problems = await installProblems(diagnoseOptions);
      for (const problem of problems) lines.push(problem);
      for (const d of clis) {
        if (!d.installed) lines.push({ level: "warn", text: t(lang, "doctor.cliMissing", { cli: d.cli }) });
        else if (d.drift) lines.push({ level: "fail", text: t(lang, "doctor.cliDrift", { cli: d.cli }) });
        else if (d.integrated) lines.push({ level: "ok", text: t(lang, "doctor.cliReady", { cli: d.cli, scopes: [...d.scopes, ...d.native].join(", ") }) });
        else lines.push({ level: "warn", text: t(lang, "doctor.cliNotIntegrated", { cli: d.cli }) });
        for (const note of d.notes) lines.push({ level: "warn", text: note });
        if (d.installed) lines.push({ level: "ok", text: t(lang, "doctor.auth", { hint: AUTH_HINTS[d.cli] }) });
      }
      const ws = await openWorkspace(ctx, g.cwd);
      const projects = await readProjects(globalHome(ctx));
      for (const project of projects.projects) {
        const ready = await exists(project.root) && await exists(project.brain);
        lines.push({ level: ready ? "ok" : "warn", text: t(lang, ready ? "doctor.project" : "doctor.projectMissing", { name: project.name, root: project.root }) });
      }
      const locations = ws.locations.some((l) => l.scope === "global") ? ws.locations : [...ws.locations, { scope: "global", root: globalHome(ctx) }];
      const brains = [];
      for (const loc of locations) {
        const ready = await exists(join7(loc.root, "EDU.md"));
        const brain = ready ? openBrain([loc]) : void 0;
        const total = brain ? (await brain.stats()).total : 0;
        const quarantined = brain ? await brain.problems() : [];
        brains.push({ ...loc, ready, total, quarantined: { count: quarantined.length, paths: quarantined.map((problem) => problem.path) } });
        lines.push(
          ready ? { level: "ok", text: t(lang, "doctor.brain", { scope: loc.scope, root: loc.root, total }) } : { level: "warn", text: t(lang, "doctor.brainMissing", { scope: loc.scope, root: loc.root, flag: loc.scope === "global" ? " --global" : "" }) }
        );
        const unreadable = quarantineProblem(loc.scope, brainPath(loc), quarantined, lang);
        if (unreadable) lines.push(unreadable);
      }
      let vault = { state: "none" };
      const userHome2 = process.platform === "win32" ? ctx.env.USERPROFILE || ctx.home : ctx.home;
      const vaultRoots = [];
      let obsidianRoot;
      if (await exists(join7(ws.primary.root, "config.json"))) {
        const config = await effectiveConfig(ws.primary.root, []);
        if (config.brain.obsidianVault) {
          obsidianRoot = config.brain.obsidianVault;
          const link = linkPath(config.brain.obsidianVault, ws.primary);
          vault = { link, state: await linkState(link, brainDir(ws.primary)) };
        }
      }
      const defaultVault = join7(userHome2, "EduVault");
      if (vault.state === "none" && await exists(join7(defaultVault, "Home.md"))) {
        const link = linkPath(defaultVault, ws.primary);
        vault = { link, state: await linkState(link, brainDir(ws.primary)) };
      }
      if (await exists(defaultVault)) vaultRoots.push(defaultVault);
      if (obsidianRoot) vaultRoots.push(obsidianRoot);
      if (vault.state === "none") lines.push({ level: "warn", text: t(lang, "doctor.vaultNone") });
      else if (vault.state === "ok") lines.push({ level: "ok", text: t(lang, "doctor.vaultOk", { link: vault.link }) });
      else lines.push({ level: "fail", text: t(lang, "doctor.vaultBroken", { link: vault.link }) });
      const sync = await readSyncState(globalHome(ctx));
      if (sync?.vault) vaultRoots.push(sync.vault);
      const session = globalHome(ctx);
      const fallbackHome = join7(userHome2, ".edu");
      const sameHome = process.platform === "win32" ? session.toLowerCase() === fallbackHome.toLowerCase() : session === fallbackHome;
      const homes = [session];
      if (!sameHome && await exists(fallbackHome)) homes.push(fallbackHome);
      const extraProjects = [];
      for (const home of homes) {
        if (home === session) continue;
        try {
          const registry = await readProjects(home);
          extraProjects.push(...registry.projects.map((project) => ({ name: project.name, brain: project.brain, home })));
        } catch {
        }
      }
      const profileReport = await inspectCopies({
        platform: process.platform,
        env: ctx.env,
        homes,
        vaults: vaultRoots,
        projects: [
          ...projects.projects.map((project) => ({ name: project.name, brain: project.brain, home: session })),
          ...extraProjects
        ]
      });
      const profileLines = formatProfileLines(profileReport, lang).map((line) => line.plain ? { level: line.level, text: line.text, plain: true } : { level: line.level, text: line.text });
      const active = profileReport.profiles.find((profile) => sameProfileHome(profile.home, session));
      const portable = await portableBrain(ctx, active, onPath);
      const pinnedRemote = portable.remote === "mismatch" && await exists(join7(session, "profile.json"));
      const es = lang === "es";
      const remoteText = es ? { match: "coincide", mismatch: "no coincide", unknown: "desconocido" } : { match: "match", mismatch: "mismatch", unknown: "unknown" };
      lines.splice(
        profileAt,
        0,
        { level: active ? "ok" : "fail", text: `${es ? "Perfil activo" : "Active profile"}: ${portable.profile ?? "invalid"} \xB7 EDU_HOME (${portable.homeSource}): ${session}` },
        {
          level: portable.remote === "match" ? "ok" : pinnedRemote ? "fail" : "warn",
          text: `${es ? "Remoto Git de la b\xF3veda" : "Vault Git remote"}: ${remoteText[portable.remote]} (${active?.remote ?? "-"})`
        },
        {
          level: portable.mcp.runnable ? "ok" : "fail",
          text: `edu mcp (stdio, ${portable.mcp.toolProfile}): ${portable.mcp.runnable ? es ? "disponible" : "available" : es ? "no disponible" : "unavailable"}`
        },
        ...profileLines
      );
      if (sync) {
        const stale = Date.now() - Date.parse(sync.at) > 30 * 6e4;
        const level = sync.state === "conflict" || sync.state === "error" ? "fail" : stale || sync.state !== "ok" ? "warn" : "ok";
        lines.push({ level, text: `${lang === "es" ? "Sync del cerebro" : "Brain sync"}: ${describeSync(sync)}${sync.branch ? ` [${sync.branch}]` : ""}` });
      }
      const corrections = await checkCorrections({ globalRoot: globalHome(ctx), workspace: g.cwd, brain: ws.brain });
      if (corrections.unreadable !== void 0) lines.push({ level: "fail", text: t(lang, "doctor.correctionsUnreadable", { message: corrections.unreadable }) });
      else if (corrections.total) {
        lines.push({ level: "ok", text: t(lang, "doctor.corrections"), plain: true });
        if (!corrections.accepted) lines.push({ level: "warn", text: t(lang, "doctor.correctionsWaiting", { count: corrections.total }) });
        for (const outcome of corrections.outcomes) {
          const vars = { note: outcome.note, title: outcome.title ? ` "${outcome.title}"` : "", check: outcome.checkId, detail: outcome.detail };
          lines.push(outcome.ok ? { level: "ok", text: t(lang, "doctor.correctionOk", vars) } : { level: "fail", text: t(lang, "doctor.correctionFail", vars) });
        }
      }
      if (lines.some((line) => line.level === "fail")) ctx.setExitCode(1);
      if (g.json || opts.json) {
        printJson(ctx, { node: process.version, clis, problems, projects: projects.projects, brains, vault, sync: sync ?? null, profileReport, portable, corrections, lines });
        return;
      }
      const style = look(ctx);
      ctx.out(t(lang, "doctor.title"));
      for (const line of lines) {
        if (line.plain) ctx.out(line.text);
        else ctx.out(line.text.startsWith("  ") ? `  ${line.text.trim()}` : statusLine(style, line.level, line.text));
      }
    })
  );
}

// src/cli/commands/dream.ts
import { realpathSync as realpathSync2 } from "fs";
import { join as join8 } from "path";
function registerDream(program, ctx) {
  program.command("dream").description("consolidate recent sessions from every host into a reviewable plan (new lessons, promotions, archive, link and claim fixes); nothing changes until --apply").option("--days <n>", "closed sessions from the last <n> days", "14").option("--stale-days <n>", 'age after which a time-sensitive claim needs an "(as of YYYY-MM-DD)" marker', "90").option("--unused-days <n>", "propose archiving candidate lessons and open hypotheses unused this long", "90").option("--min-sessions <n>", "sessions a topic must recur in to become a new-lesson proposal", "3").option("--model", "also ask the default agent CLI for proposals over the same evidence (uses a model)").option("--budget <n>", "prompt token budget with --model", "8000").option("--apply", "apply the checked proposals of the saved plan (edit the checkboxes first)").option("--install", "write the plan every night (systemd user timer or macOS LaunchAgent); never applies it").option("--uninstall", "stop and delete the nightly dream of this project (edu uninstall removes all of them)").option("--hour <n>", "hour of the nightly run with --install (0-23)", "3").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const json2 = g.json || opts.json;
    if (opts.uninstall) {
      if (opts.install) throw new Error("Use --install or --uninstall, not both.");
      const { uninstallDreamSchedules } = await import("./dream-schedule-T24IUDA5.js");
      const removed = await uninstallDreamSchedules({ home: ctx.home, eduHome: globalHome(ctx), cwd: g.cwd });
      if (json2) return printJson(ctx, { removed });
      if (!removed.length) ctx.out("No nightly dream is scheduled for this project.");
      for (const r of removed) ctx.out(`Removed the nightly dream (${r.kind}): ${r.removed.join(", ")}`);
      if (removed.some((r) => !r.stopped)) ctx.err("The schedule files are deleted but the service manager did not confirm the stop.");
      return;
    }
    const ws = await openWorkspace(ctx, g.cwd);
    if (!await exists(join8(ws.primary.root, "EDU.md"))) throw new Error("No brain found \u2014 run: edu init");
    const plans = await import("./dream-plan-R26F55PO.js");
    if (opts.install) {
      const hour = Number(opts.hour ?? "3");
      const { installDreamSchedule } = await import("./dream-schedule-T24IUDA5.js");
      const result = await installDreamSchedule({ home: ctx.home, eduHome: globalHome(ctx), node: process.execPath, cli: realpathSync2(process.argv[1] ?? ""), cwd: g.cwd, hour, path: ctx.env.PATH });
      if (json2) return printJson(ctx, result);
      ctx.out(`Scheduled a nightly dream (${result.kind}, ${String(hour).padStart(2, "0")}:30): ${result.files.join(", ")}`);
      ctx.out("Each run only writes the plan; review it and run edu dream --apply yourself.");
      if (!result.started) ctx.err("The schedule files are written but could not be started; start them by hand.");
      return;
    }
    const { applyDream, planDream } = await import("./dream-VXYYARXY.js");
    if (opts.apply) {
      const plan2 = await plans.loadDreamPlan(ws.primary);
      if (!plan2) throw new Error("No dream plan yet \u2014 run: edu dream");
      const { result, plan: updated } = await applyDream(ws.brain, ws.primary, plan2);
      await plans.saveDreamPlan(ws.primary, updated);
      if (json2) return printJson(ctx, result);
      ctx.out(`Dream applied: ${result.applied.length} proposal(s), ${result.unchecked} left unchecked, ${result.skipped.length} skipped. Backup: ${result.backup}`);
      for (const id of result.written) ctx.out(`  + ${id}`);
      for (const skip of result.skipped) ctx.out(`  - ${skip.id}: ${skip.reason}`);
      return;
    }
    let engine;
    if (opts.model) {
      const available = await ctx.detectClis();
      if (!available.length) throw new Error("--model needs an installed agent CLI (claude, codex, \u2026); run edu dream without --model for the deterministic plan.");
      const config = await effectiveConfig(ws.primary.root, available);
      const { createEngine } = await import("./engine-OAKPCQFQ.js");
      engine = createEngine(available.includes(config.defaultCli) ? config.defaultCli : available[0]);
    }
    const plan = await planDream(ws.brain, ws.primary, {
      days: parseIntOption(opts.days ?? "14", "--days"),
      staleDays: parseIntOption(opts.staleDays ?? "90", "--stale-days"),
      unusedDays: parseIntOption(opts.unusedDays ?? "90", "--unused-days"),
      minSessions: parseIntOption(opts.minSessions ?? "3", "--min-sessions"),
      ...engine ? { engine, budgetTokens: parseIntOption(opts.budget ?? "8000", "--budget") } : {}
    });
    const path = await plans.saveDreamPlan(ws.primary, plan);
    if (json2) return printJson(ctx, { ...plan, path });
    const checked = plan.proposals.filter((p) => p.checked).length;
    ctx.out(`Dream over ${plan.sessions} session(s) from the last ${plan.days} days: ${plan.proposals.length} proposal(s) (${checked} checked), ${plan.findings.length} lint finding(s).`);
    for (const p of plan.proposals) ctx.out(`  [${p.checked ? "x" : " "}] ${p.id} ${p.kind.padEnd(16)} ${p.title} (prevalence ${p.prevalence})`);
    if (plan.model?.dropped.length) ctx.out(`  ${plan.model.dropped.length} model proposal(s) dropped (see the plan file).`);
    ctx.out(`Plan: ${path}`);
    ctx.out("Review the checkboxes, then run: edu dream --apply");
  }));
}

// src/cli/commands/detach.ts
function registerDetach(program, ctx) {
  program.command("detach").description("reversibly remove competing CLI instructions, hooks, MCP servers and plugins").argument("[tools...]", "tool IDs to detach (never edu)").option("--host <hosts>", "comma-separated coding CLI hosts").option("--dry-run", "show planned edits without writing").option("--yes", "apply without prompting").option("--keep-binaries", "do not suggest binary uninstall commands").option("--undo [id]", "restore the latest or named detach backup").option("--list", "list active detach backups").option("--force", "overwrite drifted files during undo").action(action(ctx, async ({ g, opts }, rawTools) => {
    const es = g.lang === "es";
    const [{ createDetachPlan, applyDetach, listDetachBackups, undoDetach }, { parseHosts }] = await Promise.all([
      import("./engine-OFN65AJ5.js"),
      import("./host-files-5M3AQZE7.js")
    ]);
    if (opts.list) {
      const ids = await listDetachBackups(ctx.home);
      ctx.out(ids.length ? ids.join("\n") : es ? "No hay respaldos activos." : "No active detach backups.");
      return;
    }
    if (opts.undo !== void 0) {
      const result = await undoDetach({ home: ctx.home, id: typeof opts.undo === "string" ? opts.undo : void 0, force: opts.force });
      ctx.out(es ? `Restaurado ${result.id}: ${result.restored.join(", ")}` : `Restored ${result.id}: ${result.restored.join(", ")}`);
      return;
    }
    const tools = rawTools?.split(" ").filter(Boolean) ?? [];
    const plan = await createDetachPlan({ home: ctx.home, env: ctx.env, hosts: parseHosts(opts.host), tools });
    const dryRun = opts.dryRun || (!ctx.isTTY || !ctx.stdinIsTTY) && !opts.yes;
    ctx.out(es ? `Plan: ${plan.files.length} archivo(s), ~${plan.tokensSaved} tokens menos.` : `Plan: ${plan.files.length} file(s), ~${plan.tokensSaved} fewer tokens.`);
    for (const host of plan.hosts) {
      const files2 = plan.files.filter((file) => file.host === host);
      if (!files2.length) continue;
      const tokens = files2.reduce((sum, file) => sum + file.tokensSaved, 0);
      ctx.out(es ? `  ${host}: ${files2.length} archivo(s), ~${tokens} tokens; ${files2.flatMap((file) => file.changes).join(", ")}` : `  ${host}: ${files2.length} file(s), ~${tokens} tokens; ${files2.flatMap((file) => file.changes).join(", ")}`);
    }
    if (dryRun || !plan.files.length) {
      ctx.out(es ? "Simulaci\xF3n: no se escribi\xF3 nada." : "Dry run: nothing was written.");
      return;
    }
    if (!opts.yes && !await ctx.confirm(es ? "\xBFAplicar estos cambios con respaldo?" : "Apply these backed-up changes?")) {
      ctx.out(es ? "Cancelado: no se escribi\xF3 nada." : "Cancelled: nothing was written.");
      return;
    }
    const applied = await applyDetach(plan);
    ctx.out(es ? `Aplicado. Respaldo: ${applied.id}. Revertir: edu detach --undo ${applied.id}` : `Applied. Backup: ${applied.id}. Undo: edu detach --undo ${applied.id}`);
    if (!opts.keepBinaries) {
      const suggestions = [
        plan.tools.includes("gentle-ai") && "brew uninstall gentle-ai",
        plan.tools.includes("engram") && "brew uninstall engram",
        plan.tools.includes("moragent") && "npm uninstall -g moragent"
      ].filter(Boolean);
      if (suggestions.length) ctx.out(es ? `Los binarios siguen instalados. Si ya no se necesitan: ${suggestions.join(" \xB7 ")}` : `Binaries remain installed. If no longer needed: ${suggestions.join(" \xB7 ")}`);
    }
  }));
}

// src/cli/commands/evidence.ts
import { readdir as readdir2, readFile as readFile4 } from "fs/promises";
import { join as join9 } from "path";
function registerEvidence(program, ctx) {
  program.command("metrics").description("summarize evidence from recent episode packages").option("--since <window>", "time window, e.g. 30d or an ISO timestamp", "30d").option("--by <dimension>", "group by cli, role, or level", "cli").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const by = oneOf2(opts.by ?? "cli", ["cli", "role", "level"], "--by");
    const since = parseSince(opts.since ?? "30d");
    const ws = await openWorkspace(ctx, g.cwd);
    const { aggregateMetrics } = await import("./metrics-IW3V5Z2D.js");
    const episodes = await readEpisodes(join9(ws.primary.root, "runs"));
    const projected = episodes.map((episode) => ({ ...episode, cli: by === "cli" ? episode.cli : void 0, role: by === "role" ? episode.role : void 0, level: by === "level" ? episode.level : void 0 }));
    const rows = aggregateMetrics(projected, { since }).map((group) => ({
      group: group.group[by],
      avsr: group.avsr,
      mhir: group.mhir,
      verificationAutonomy: group.verificationAutonomy,
      toolRecoveryRate: group.toolRecoveryRate,
      attributionCompleteness: group.attributionCompleteness,
      entropyDelta: group.entropyDelta,
      n: group.count,
      deterministicVerificationShare: group.deterministicVerificationShare,
      avoidableInterventionEpisodeRate: group.avoidableInterventionEpisodeRate,
      meanMaxEntropySeverity: group.meanMaxEntropySeverity,
      resources: group.resources
    }));
    if (opts.json || g.json) return printJson(ctx, rows);
    ctx.out(`${by.padEnd(8)} AVSR   avoidable-episodes  deterministic-share  recovery/calls  attribution-fields  mean-max-severity  n`);
    for (const row of rows) ctx.out(`${String(row.group ?? "unknown").padEnd(8)} ${pct2(row.avsr)} ${pct2(row.mhir)} ${pct2(row.verificationAutonomy)} ${pct2(row.toolRecoveryRate)} ${pct2(row.attributionCompleteness)} ${row.entropyDelta.toFixed(2).padStart(7)} ${row.n}`);
    if (!rows.length) ctx.out("No episode packages in this window.");
  }));
  const checks = program.command("checks").description("manage deterministic checks under .edu/harness/checks.json");
  checks.command("list").description("list registered deterministic checks").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const { checksAccepted, loadChecks } = await import("./registry-5BI6H4YF.js");
    const items = await loadChecks(g.cwd);
    if (opts.json || g.json) return printJson(ctx, items);
    if (!items.length) return ctx.out("No deterministic checks registered.");
    for (const item of items) ctx.out(`${item.id}  [${item.requirementIds.join(", ")}]  ${item.command}`);
    ctx.out(await checksAccepted(globalHome(ctx), g.cwd, items) ? "Accepted on this machine: runs use them as registered checks." : "Not accepted on this machine (new, or changed since): runs treat them as unregistered. Review them, then run edu checks accept.");
  }));
  checks.command("accept").description("trust this workspace's checks.json on this machine, so runs use it as registered checks (pinned until it changes)").option("--yes", "confirm a person is deciding when stdin is not a terminal (scripts)").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    if (isCrewWorker(ctx.env)) throw new Error("A crew worker cannot accept checks");
    if (!ctx.stdinIsTTY && !opts.yes) throw new Error("Accepting checks is a person's decision: run it in a terminal, or pass --yes to confirm you are that person.");
    const { acceptChecks, checkSetHash, loadChecks } = await import("./registry-5BI6H4YF.js");
    const items = await loadChecks(g.cwd);
    if (!items.length) throw new Error("No deterministic checks registered here (.edu/harness/checks.json)");
    if (!opts.json && !g.json) {
      ctx.out("These commands will run through the shell, with your environment, in runs of this workspace:");
      for (const item of items) ctx.out(`  ${item.id}: ${item.command}${item.correction ? `  (correction ${item.correction}: edu doctor runs it too)` : ""}`);
    }
    if (!opts.yes && !await ctx.confirm("Accept them?")) throw new Error("Not accepted.");
    await acceptChecks(globalHome(ctx), g.cwd, items);
    if (opts.json || g.json) return printJson(ctx, { accepted: items.map((item) => item.id), hash: checkSetHash(items) });
    ctx.out(`Accepted ${items.length} check(s). Editing checks.json makes them unregistered again until you accept the new set.`);
  }));
  checks.command("add").description("register a deterministic shell check, or one that enforces a recorded correction").option("--id <id>", "unique check id (with --correction: correction-<note id>)").option("--req <ids>", "comma-separated requirement ids (with --correction: the note id)").option("--correction <note-id>", "brain note this check enforces; edu doctor runs it once the set is accepted").requiredOption("--cmd <command>", "shell command to run").option("--expect-stdout <text>", "required stdout substring").option("--expect-exit <code>", "expected exit code", "0").option("--timeout <ms>", "timeout in milliseconds", "30000").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const correction = opts.correction?.trim();
    if (opts.correction !== void 0 && !correction) throw new Error("--correction must not be empty");
    if (correction && !await (await openWorkspace(ctx, g.cwd)).brain.read(correction)) {
      throw new Error(`No note "${correction}" in this workspace's brain: record the correction first (edu brain remember --kind lesson)`);
    }
    const id = opts.id?.trim() ?? (correction ? `correction-${correction}` : "");
    const requirementIds = opts.req === void 0 && correction ? [correction] : (opts.req ?? "").split(",").map((value) => value.trim()).filter(Boolean);
    const command = opts.cmd?.trim() ?? "";
    if (!id || !requirementIds.length || !command) throw new Error("--id, --req, and --cmd must not be empty (--correction supplies --id and --req)");
    const exitCode = integer(opts.expectExit ?? "0", "--expect-exit", 0);
    const timeoutMs = integer(opts.timeout ?? "30000", "--timeout", 1);
    const { loadChecks, saveChecks } = await import("./registry-5BI6H4YF.js");
    const current = await loadChecks(g.cwd);
    if (current.some((item2) => item2.id === id)) throw new Error(`A check with id "${id}" already exists`);
    const item = { id, requirementIds, command, expect: { exitCode, ...opts.expectStdout !== void 0 ? { stdoutIncludes: opts.expectStdout } : {} }, timeoutMs, ...correction ? { correction } : {} };
    await saveChecks(g.cwd, [...current, item]);
    if (opts.json || g.json) return printJson(ctx, item);
    ctx.out(`Added check ${id}. Runs use the changed set once you accept it: edu checks accept`);
  }));
  checks.command("run").description("run every registered deterministic check").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const { loadChecks, runCheck } = await import("./registry-5BI6H4YF.js");
    const items = await loadChecks(g.cwd);
    const results = await Promise.all(items.map((item) => runCheck(item, g.cwd)));
    if (opts.json || g.json) printJson(ctx, results);
    else {
      for (const result of results) ctx.out(`${result.ok ? "\u2713" : "\u2717"} ${result.checkId}: ${result.output.replace(/\s+/g, " ").trim()}`);
      if (!results.length) ctx.out("No deterministic checks registered.");
    }
    if (results.some((result) => !result.ok)) ctx.setExitCode(1);
  }));
}
async function readEpisodes(root) {
  let entries;
  try {
    entries = await readdir2(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const summaries = [];
  const { classifyPackage } = await import("./classify-VPNW3ATZ.js");
  for (const item of entries.filter((value) => value.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const entry = item.name;
    const dir = join9(root, entry);
    const [task, outcome, interventions, verifications, attributions, tools, entropy] = await Promise.all([
      json(join9(dir, "task.json")),
      json(join9(dir, "outcome.json")),
      jsonl(join9(dir, "intervention.jsonl")),
      jsonl(join9(dir, "verification.jsonl")),
      jsonl(join9(dir, "attribution.jsonl")),
      jsonl(join9(dir, "tool.jsonl")),
      json(join9(dir, "entropy.json"))
    ]);
    const metrics = object2(outcome.metrics);
    const actions = await jsonl(join9(dir, "action.jsonl"));
    const start = actions.find((event) => event.type === "run.start");
    if (!start) continue;
    const label = await classifyPackage(dir);
    const level = metrics.harnessLevel;
    const toolCalls = tools.filter((event) => event.type === "tool.call");
    const recoveredTools = countRecoveredTools(tools);
    const findings = Array.isArray(entropy.findings) ? entropy.findings : [];
    summaries.push({
      runId: typeof task.runId === "string" ? task.runId : entry,
      ...typeof metrics.cli === "string" ? { cli: metrics.cli } : {},
      ...typeof metrics.role === "string" ? { role: metrics.role } : {},
      ...level ? { level } : {},
      startedAt: typeof start.at === "string" ? start.at : "",
      outcome: label,
      interventions: interventions.filter((event) => event.type === "intervention"),
      verifications,
      toolCalls: toolCalls.length,
      recoveredTools,
      attributions,
      entropySeverity: findings.reduce((max, finding) => Math.max(max, Number(object2(finding).severity) || 0), 0),
      resources: readResources(actions, metrics)
    });
  }
  return summaries;
}
function readResources(events, metrics) {
  const usage = events.filter((event) => event.type === "usage").map((event) => object2(event.usage));
  const numeric = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  const total = sumUsage(usage);
  const totals = {
    inputTokens: usageValue(total, "inputTokens"),
    outputTokens: usageValue(total, "outputTokens"),
    cacheReadTokens: usageValue(total, "cacheReadTokens"),
    cacheWriteTokens: usageValue(total, "cacheWriteTokens"),
    costUsd: usageValue(total, "costUsd"),
    elapsedMs: null,
    models: []
  };
  const start = events.find((event) => event.type === "run.start");
  const end = events.findLast((event) => event.type === "run.end");
  const elapsed = Date.parse(String(end?.at)) - Date.parse(String(start?.at));
  return {
    ...totals,
    elapsedMs: (start && end ? numeric(elapsed) : null) ?? numeric(metrics.elapsedMs),
    models: [...new Set(events.filter((event) => event.type === "agent.spawn" && typeof event.model === "string" && event.model.trim()).map((event) => String(event.model)))]
  };
}
function countRecoveredTools(events) {
  const calls = /* @__PURE__ */ new Map();
  const failed = /* @__PURE__ */ new Set();
  let recovered = 0;
  for (const event of events) {
    if (event.type === "tool.call") {
      const key = JSON.stringify([event.agentId, event.tool, event.input]);
      calls.set(String(event.callId), key);
    } else if (event.type === "tool.result") {
      const key = calls.get(String(event.callId));
      if (!key) continue;
      if (event.ok === false) failed.add(key);
      else if (event.ok === true && failed.has(key)) {
        recovered++;
        failed.delete(key);
      }
    }
  }
  return recovered;
}
async function json(path) {
  try {
    return object2(JSON.parse(await readFile4(path, "utf8")));
  } catch (error) {
    if (error instanceof SyntaxError || error.code === "ENOENT") return {};
    throw error;
  }
}
async function jsonl(path) {
  try {
    return (await readFile4(path, "utf8")).split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      try {
        return object2(JSON.parse(line));
      } catch {
        return {};
      }
    });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
function object2(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function oneOf2(value, choices, flag) {
  if (!choices.includes(value)) throw new Error(`${flag} must be one of ${choices.join(", ")}`);
  return value;
}
function integer(value, flag, minimum) {
  if (!/^\d+$/.test(value) || Number(value) < minimum || !Number.isSafeInteger(Number(value))) throw new Error(`${flag} must be an integer >= ${minimum}`);
  return Number(value);
}
function parseSince(value) {
  const relative2 = /^(\d+)([dhw])$/.exec(value);
  if (relative2) {
    const units = { d: 864e5, h: 36e5, w: 6048e5 };
    const time2 = Date.now() - Number(relative2[1]) * units[relative2[2]];
    return new Date(time2).toISOString();
  }
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error("--since must be a duration such as 30d or a valid date");
  return new Date(time).toISOString();
}
function pct2(value) {
  return `${(value * 100).toFixed(0)}%`.padStart(6);
}

// src/cli/commands/experiment.ts
import { lstat, readFile as readFile5 } from "fs/promises";
import { resolve as resolve5 } from "path";
var runner = () => import("./run-M44N2NF4.js");
async function manifest(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw new Error("Manifest must be a regular UTF-8 JSON file <= 2 MiB");
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile5(path));
}
function registerExperiment(program, ctx) {
  const command = program.command("experiment").description("explicitly approved trusted commands in disposable workspace copies (no OS sandbox)");
  command.command("inspect").argument("<manifest>").description("read-only manifest, inventory and approval hash; prints JSON").action(action(ctx, async ({ g }, path) => {
    printJson(ctx, await (await runner()).inspectExperiment(await manifest(resolve5(g.cwd, path))));
  }));
  command.command("run").argument("<manifest>").description("run both approved arms; retain JSON evidence without activating changes").requiredOption("--approve <sha256>", "SHA-256 of the exact inspected manifest bytes").requiredOption("--evidence <directory>", "explicit retained evidence directory outside the original source tree").action(action(ctx, async ({ g, opts }, path) => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.on("SIGINT", cancel);
    process.on("SIGTERM", cancel);
    try {
      const { runExperiment } = await runner();
      const result = await runExperiment(await manifest(resolve5(g.cwd, path)), { approve: opts.approve, evidenceRoot: resolve5(g.cwd, opts.evidence), signal: controller.signal });
      printJson(ctx, result);
      if (Object.values(result.arms).some((arm) => arm.status !== "ok")) ctx.setExitCode(1);
    } finally {
      process.removeListener("SIGINT", cancel);
      process.removeListener("SIGTERM", cancel);
    }
  }));
}

// src/cli/commands/eval.ts
import { readFile as readFile6 } from "fs/promises";
import { resolve as resolve6 } from "path";
var DEFAULT_MIN_TRIALS = 10;
function registerEvaluation(program, ctx) {
  const evaluation = program.command("eval").description("honest evaluation of memory: trial aggregation and a deterministic behaviour suite (no model calls)");
  evaluation.command("aggregate").description("aggregate recorded trials (native-clean, edu-cold, memory-static, memory-adaptive) for one model and harness").argument("<file>", 'JSON file: an array of trials or { "trials": [...] }').option("--min-trials <n>", "minimum trials per arm before a comparison is reported", String(DEFAULT_MIN_TRIALS)).option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }, file) => {
    const { aggregateTrials, parseTrials } = await import("./eval-6EODZR3T.js");
    const trials = parseTrials(JSON.parse(await readFile6(resolve6(g.cwd, file ?? ""), "utf8")));
    const report = aggregateTrials(trials, { minTrialsPerArm: parseIntOption(opts.minTrials ?? String(DEFAULT_MIN_TRIALS), "--min-trials") });
    if (opts.json || g.json) return printJson(ctx, report);
    ctx.out(`status: ${report.status}${report.reasons.length ? ` (${report.reasons.join(", ")})` : ""}`);
    ctx.out(`model: ${report.model ?? "-"}  harness: ${report.harness ?? "-"}  trials: ${report.trials}`);
    for (const [arm, s] of Object.entries(report.arms)) ctx.out(`${arm.padEnd(16)} n=${s.n} success=${(s.successRate * 100).toFixed(0)}% tokens/success=${s.tokensPerSuccess === null ? "n/a" : s.tokensPerSuccess.toFixed(0)} total-tokens=${s.tokensKnown.total ? s.tokens.total : "unknown"}`);
    for (const c of report.comparisons) ctx.out(`${c.baseline} -> ${c.candidate}: ${c.status}${c.reasons.length ? ` (${c.reasons.join(", ")})` : ""}`);
    for (const limit of report.limits) ctx.out(`- ${limit}`);
  }));
  evaluation.command("suite").description("run the deterministic transfer -> distractor -> correction memory suite in temporary brains").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }) => {
    const { aggregateTrials, runMemorySuite } = await import("./eval-6EODZR3T.js");
    const result = await runMemorySuite();
    const report = aggregateTrials(result.trials);
    if (opts.json || g.json) return printJson(ctx, { ...result, aggregate: report });
    ctx.out("Deterministic memory suite (rule-based solver, NOT an LLM benchmark)");
    for (const [arm, row] of Object.entries(result.byArm)) ctx.out(`${arm.padEnd(16)} ${row.passed}/${row.total}  ${Object.entries(row.byPhase).map(([phase, value]) => `${phase} ${value}`).join("  ")}`);
    ctx.out(`aggregate status: ${report.status} (${report.reasons.join(", ")})`);
    for (const limit of result.limits) ctx.out(`- ${limit}`);
  }));
}

// src/cli/commands/integrations.ts
import { Argument, Option } from "commander";

// src/platform/quality-profile.ts
var QUALITY_HOSTS = ["claude", "codex", "agy"];
function qualityProfile(host) {
  const guard = { type: "command", command: `edu hook guard-delete --host ${host}`, timeout: 10 };
  const stop = { type: "command", command: `edu hook format-typecheck --host ${host}`, timeout: 20 };
  if (host === "agy") return { "edu-quality": {
    PreToolUse: [{ matcher: "^run_command$", hooks: [guard] }],
    Stop: [stop]
  } };
  return { hooks: {
    PreToolUse: [{ matcher: host === "codex" ? "^Bash$" : "^(Bash|PowerShell)$", hooks: [guard] }],
    Stop: [{ hooks: [stop] }]
  } };
}

// src/cli/commands/integrations.ts
function registerIntegrations(program, ctx) {
  program.command("brief").description("print the session brief (same as the session-start hook and the edu_brief MCP tool); with a query, add the notes that match it").argument("[query...]", "optional goal to recall notes for").option("--budget <tokens>", "size of the brief in tokens (default: EDU_BRIEF_TOKENS, then brief.budgetTokens in config.json, then 2400)").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts, cmd }) => {
      const query = cmd.args.join(" ").trim();
      const result = await workspaceBrief(ctx, g.cwd, opts.budget !== void 0 ? { budgetTokens: parseIntOption(opts.budget, "--budget") } : {});
      if (!result) throw new Error(t(g.lang, "brief.noBrain"));
      const hits = query ? await result.ws.brain.recall(query, { limit: 5 }) : [];
      if (g.json || opts.json) {
        const { pack } = result;
        return printJson(ctx, { text: result.text, budgetTokens: pack.budgetTokens, tokens: pack.tokens, deferred: { count: pack.deferred.length, ids: pack.deferred }, ...query ? { query, hits: hits.map((h) => ({ id: h.note.meta.id, title: h.note.meta.title, band: h.note.meta.band, status: h.note.meta.status, why: h.why })) } : {} });
      }
      ctx.out(result.text);
      if (!query) return;
      ctx.out("");
      ctx.out(t(g.lang, "brief.relevant", { query }));
      if (!hits.length) ctx.out(`- ${t(g.lang, "brain.empty")}`);
      for (const h of hits) ctx.out(`- [[${h.note.meta.id}]] ${h.note.meta.title}${h.note.meta.band ? ` (${h.note.meta.band})` : ""}`);
    })
  );
  program.command("mcp").description("serve the brain over MCP (stdio) for any MCP-capable CLI").action(
    action(ctx, async ({ g }) => {
      const { runStdioServer } = await import("./stdio-LC5LNSR5.js");
      await runStdioServer({ cwd: g.cwd, env: { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home } });
    })
  );
  program.command("statusline").description("one status line for Claude Code (reads its statusline JSON from stdin)").action(async (_opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    try {
      ctx.out(await statuslineText(ctx, g.cwd, await ctx.readStdin(100)));
    } catch {
      ctx.out("EDU");
    }
  });
  const hook = program.command("hook").description("lifecycle hooks called by coding CLIs (never fail the host)");
  hook.command("quality-profile").description("print the opt-in quality hooks config for a host").addArgument(new Argument("<host>").choices([...QUALITY_HOSTS])).action((host) => printJson(ctx, qualityProfile(host)));
  hook.command("guard-delete").description("deny direct recursive deletes of protected paths in a shell tool call").addOption(new Option("--host <host>").choices([...QUALITY_HOSTS]).default("claude")).action(async (opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "guard-delete", async () => {
      const { guardDelete } = await import("./quality-hooks-DCRHWB2D.js");
      await guardDelete(ctx, g.cwd, opts.host);
    });
  });
  hook.command("format-typecheck").description("run a trusted project\u2019s npm formatter and typecheck scripts at Stop").addOption(new Option("--host <host>").choices([...QUALITY_HOSTS]).default("claude")).action(async (opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "format-typecheck", async () => {
      const { formatTypecheck } = await import("./quality-hooks-DCRHWB2D.js");
      await formatTypecheck(ctx, g.cwd, opts.host);
    });
  });
  hook.command("session-start").description("print the session brief (Claude / Codex SessionStart additional context)").option("--host <host>", "host that runs the hook, for session attribution (claude, codex, pi)").action(async (opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "session-start", () => sessionStart(ctx, g.cwd, { host: opts.host }));
  });
  hook.command("agy-session-start").description("inject the session brief into Antigravity (agy SessionStart JSON on stdin, injectSteps JSON out)").action(async (_opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "agy-session-start", () => agySessionStart(ctx, g.cwd));
  });
  hook.command("session-end").description("record the finished session as a closed episode (Claude SessionEnd JSON on stdin)").action(async (_opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "session-end", () => sessionEnd(ctx, g.cwd));
  });
  hook.command("codex-notify").description("record a completed Codex turn (notify JSON as the last argument)").argument("[payload...]", "notify JSON").action(async (payload, _opts, cmd) => {
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    await safeHook(ctx, "codex-notify", () => codexNotify(ctx, g.cwd, payload?.at(-1)));
  });
}

// src/cli/commands/learn.ts
import { join as join10 } from "path";
function tokenTable(pack, glyphs) {
  const width = Math.max(7, ...pack.sections.map((s) => s.title.length));
  const rule = glyphs.rule.repeat(width + 20);
  const rows = pack.sections.map((s) => `${s.title.padEnd(width)}  ${String(s.tokens).padStart(6)}  ${String(s.noteIds.length).padStart(5)}`);
  return [
    `${"section".padEnd(width)}  ${"tokens".padStart(6)}  ${"notes".padStart(5)}`,
    rule,
    ...rows,
    rule,
    `${"total".padEnd(width)}  ${String(pack.tokens).padStart(6)}  of ${formatTokens(pack.budgetTokens)}`
  ];
}
function registerLearn(program, ctx) {
  program.command("context").description("show the context pack Edu would inject, with a token table").option("--query <q>", "focus the pack on a topic").option("--budget <n>", "token budget (default: config)").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const config = await effectiveConfig(ws.primary.root, []);
      const budgetTokens = opts.budget ? parseIntOption(opts.budget, "--budget") : config.context.budgetTokens;
      const { buildContext } = await import("./context-A6RIZNOH.js");
      const pack = await buildContext(ws.brain, { budgetTokens, ...opts.query ? { query: opts.query } : {} }, { eduMdPath: join10(ws.primary.root, "EDU.md"), trackUsage: false });
      if (g.json || opts.json) return printJson(ctx, pack);
      const { glyphs } = look(ctx);
      ctx.out(t(g.lang, "context.title", { tokens: pack.tokens, budget: pack.budgetTokens }));
      ctx.out("");
      ctx.out(pack.text);
      ctx.out("");
      for (const line of tokenTable(pack, glyphs)) ctx.out(line);
      if (pack.deferred.length) ctx.out(t(g.lang, "context.deferred", { count: pack.deferred.length }));
    })
  );
  program.command("reflect").description("learn from recent episodes: lessons, hypotheses, skill proposals").option("--since <window>", "how far back to look (e.g. 7d, 24h)", "7d").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const episodes = await ws.brain.list({ tier: "episodic", kind: "session", status: "closed" });
      if (!episodes.length) {
        if (g.json || opts.json) return printJson(ctx, { lessons: [], hypotheses: [], feedback: [], skillProposals: [], canonicalProposals: [], episodesRead: 0, message: "Nothing to reflect yet." });
        return ctx.out("Nothing to reflect yet.");
      }
      const available = await ctx.detectClis();
      if (!available.length) throw new Error(t(g.lang, "reflect.noCli"));
      const config = await effectiveConfig(ws.primary.root, available);
      const cli = available.includes(config.defaultCli) ? config.defaultCli : available[0];
      const [{ reflect }, { createEngine }] = await Promise.all([import("./reflect-R75TRYJ4.js"), import("./engine-OAKPCQFQ.js")]);
      const report = await reflect({ brain: ws.brain, engine: createEngine(cli), since: opts.since ?? "7d", brainRoot: ws.primary.root });
      if (g.json || opts.json) return printJson(ctx, report);
      if (report.message) return ctx.out(report.message);
      ctx.out(t(g.lang, "reflect.done", {
        episodes: report.episodesRead,
        lessons: report.lessons.length,
        hypotheses: report.hypotheses.length,
        skills: report.skillProposals.length,
        canonical: report.canonicalProposals.length
      }));
      for (const p of report.skillProposals) ctx.out(`  ${p.id}  ${p.path}`);
    })
  );
  const proposals = program.command("proposals").description("review self-improvement proposals (never applied without you)");
  proposals.command("list").description("proposals waiting for a decision").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const { listProposals } = await import("./reflect-R75TRYJ4.js");
      const items = (await listProposals(ws.brain, ws.primary.root)).filter((p) => p.status === "proposed");
      if (g.json || opts.json) return printJson(ctx, items);
      if (!items.length) return ctx.out(t(g.lang, "proposals.empty"));
      for (const p of items) ctx.out(`${p.id}  ${p.name}  ${p.rationale}`);
    })
  );
  proposals.command("accept").description("apply a proposal").argument("<id>", "proposal id").action(
    action(ctx, async ({ g }, id) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const { acceptProposal } = await import("./reflect-R75TRYJ4.js");
      const accepted = await acceptProposal(ws.brain, id ?? "", ws.primary.root);
      ctx.out(t(g.lang, "proposals.accepted", { id: accepted.id, path: accepted.path }));
    })
  );
  proposals.command("reject").description("discard a proposal").argument("<id>", "proposal id").action(
    action(ctx, async ({ g }, id) => {
      const ws = await openWorkspace(ctx, g.cwd);
      const { rejectProposal } = await import("./reflect-R75TRYJ4.js");
      await rejectProposal(ws.brain, id ?? "", ws.primary.root);
      ctx.out(t(g.lang, "proposals.rejected", { id: id ?? "" }));
    })
  );
}

// src/mcp/launch.ts
import { homedir as homedir2 } from "os";
import { isAbsolute, join as join11, resolve as resolve7 } from "path";
function assertExpectedProfile(profile, expected) {
  if (expected && profile.id !== expected) throw new Error(`--profile ${expected} does not match the ${profile.id} profile of ${profile.home}; refusing to serve another profile's brain`);
}
var collectProfile = (value, previous) => [...previous ?? [], value];
function parseProfileFlags(values = []) {
  let toolProfile;
  let sessionProfile2;
  for (const raw of values) {
    const value = raw.trim();
    if (value === "full" || value === "memory") {
      if (toolProfile && toolProfile !== value) throw new Error(`--profile ${toolProfile} and --profile ${value} conflict; pick one tool surface`);
      toolProfile = value;
    } else if (value === "personal" || value === "cheil") {
      const id = value;
      if (sessionProfile2 && sessionProfile2 !== id) throw new Error(`--profile ${sessionProfile2} and --profile ${id} conflict; one server serves one profile`);
      sessionProfile2 = id;
    } else {
      throw new Error(`Unknown --profile value "${raw}": use full|memory (tool surface) or personal|cheil (session profile)`);
    }
  }
  return { ...toolProfile ? { toolProfile } : {}, ...sessionProfile2 ? { sessionProfile: sessionProfile2 } : {} };
}
function pinHome(env, home, cwd) {
  const wanted = home?.trim();
  if (home !== void 0 && !wanted) throw new Error("--home needs a path");
  if (!wanted) return env;
  const user = env.HOME || env.USERPROFILE || homedir2();
  const path = wanted === "~" ? user : wanted.startsWith("~/") || wanted.startsWith("~\\") ? join11(user, wanted.slice(2)) : isAbsolute(wanted) ? wanted : resolve7(cwd, wanted);
  return { ...env, EDU_HOME: resolve7(path) };
}
function parsePort(value) {
  const port = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got "${value}"`);
  return port;
}
function resolvePolicy(flags, env) {
  if (flags.readonly && flags.readwrite) throw new Error("Pass --readonly or --readwrite, not both");
  const readonly = flags.readwrite ? false : flags.readonly ? true : Boolean(flags.http);
  if (flags.writeFolders !== void 0 && readonly) throw new Error("--write-folders needs --readwrite: a read-only server writes nothing");
  const rawFolders = flags.writeFolders ?? (readonly ? void 0 : env.EDU_MCP_WRITE_FOLDERS?.trim() || void 0);
  const writeFolders = rawFolders === void 0 ? void 0 : parseWriteFolders(rawFolders);
  if (!flags.http && !flags.readonly && !flags.readwrite && !writeFolders) return void 0;
  return { readonly, ...writeFolders ? { writeFolders } : {} };
}
function resolveMcpLaunch(flags, base) {
  const { toolProfile, sessionProfile: sessionProfile2 } = parseProfileFlags(flags.profile);
  const env = pinHome(base.env, flags.home, base.cwd);
  const policy = resolvePolicy(flags, env);
  if (!flags.http) {
    const httpOnly = [["--host", flags.host], ["--port", flags.port], ["--allow-remote", flags.allowRemote], ["--allow-cheil-http", flags.allowCheilHttp], ["--cors-origin", flags.corsOrigin]].filter(([, value]) => value !== void 0 && value !== false).map(([name]) => name);
    if (httpOnly.length) throw new Error(`${httpOnly.join(", ")} ${httpOnly.length === 1 ? "needs" : "need"} --http`);
    return {
      transport: "stdio",
      env,
      ...sessionProfile2 ? { expectedProfile: sessionProfile2 } : {},
      ...flags.instructions ? { instructionsPath: resolve7(base.cwd, flags.instructions) } : {},
      options: { cwd: base.cwd, env, project: flags.project, toolProfile, ...policy ? { policy } : {} }
    };
  }
  return {
    transport: "http",
    env,
    ...sessionProfile2 ? { expectedProfile: sessionProfile2 } : {},
    options: {
      cwd: base.cwd,
      env,
      project: flags.project,
      toolProfile,
      policy,
      ...flags.host !== void 0 ? { host: flags.host } : {},
      ...flags.port !== void 0 ? { port: parsePort(flags.port) } : {},
      allowRemote: Boolean(flags.allowRemote),
      allowCheilHttp: Boolean(flags.allowCheilHttp),
      ...flags.instructions ? { instructionsPath: resolve7(base.cwd, flags.instructions) } : {},
      ...flags.corsOrigin !== void 0 ? { corsOrigin: flags.corsOrigin } : {}
    }
  };
}

// src/cli/commands/mcp.ts
async function profilePathGuard(profile, physical) {
  const resolvePhysical = physical ?? (await import("./http-652ROI2C.js")).physicalPath;
  const resolved = { ...profile, home: await resolvePhysical(profile.home), brain: await resolvePhysical(profile.brain) };
  return (physicalPath) => pathBelongsToOtherProfile(profile, physicalPath) && pathBelongsToOtherProfile(resolved, physicalPath);
}
function resolveOAuthFlags(flags) {
  const given = [["--oauth", flags.oauth], ["--oauth-issuer", flags.oauthIssuer]].filter(([, value]) => value !== void 0 && value !== false).map(([name]) => name);
  if (!given.length) return void 0;
  if (!flags.http) throw new Error(`${given.join(", ")} ${given.length === 1 ? "needs" : "need"} --http`);
  return flags.oauthIssuer !== void 0 ? { issuer: flags.oauthIssuer } : {};
}
function registerMcpProject(program, ctx) {
  const mcp = program.commands.find((c) => c.name() === "mcp");
  if (!mcp) throw new Error("The mcp command must be registered before its --project option");
  mcp.description("serve the brain over MCP: stdio (default) or Streamable HTTP (--http)").option("--project <name|path>", 'serve this workspace: registry name, agent name, path, or "global" (env EDU_PROJECT)').option("--profile <value>", "repeatable: tool surface full|memory (env EDU_MCP_PROFILE) and/or session profile personal|cheil, which must match the home", collectProfile).option("--home <path>", "Edu home to serve (sets EDU_HOME for this server; for hosts that strip the environment)").option("--http", "serve Streamable HTTP instead of stdio (read-only by default)").option("--host <ip>", "HTTP bind address (default 127.0.0.1; non-loopback needs --allow-remote plus a token, or --oauth with --oauth-issuer)").option("--port <n>", "HTTP port (default 8787)").option("--allow-remote", "allow a non-loopback bind; requires EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, or --oauth with --oauth-issuer").option("--readonly", "block every tool that changes memory or starts agents (default with --http)").option("--readwrite", "allow memory writes over --http").option("--write-folders <csv>", "with --readwrite: brain-relative folders writes must stay in, e.g. 2-episodic,3-transitive (env EDU_MCP_WRITE_FOLDERS)").option("--allow-cheil-http", "allow --http on a cheil profile (refused by default)").option("--cors-origin <origin>", "with --http: let one browser origin call the server, e.g. https://app.example (never *)").option("--instructions <path>", "MCP server instructions file (default with --http: the workspace EDU.md)").option("--oauth", "with --http: run the built-in OAuth 2.1 authorization server (owner consent with an approval secret from EDU_OAUTH_APPROVAL_SECRET or EDU_OAUTH_APPROVAL_SECRET_FILE, else generated and printed); on a non-loopback --host also pass --allow-remote and --oauth-issuer").option("--oauth-issuer <url>", "with --http: public https origin clients reach this server at, e.g. https://edu.example.ts.net (implies --oauth; required with --allow-remote)").action(
    action(ctx, async ({ g, opts }) => {
      const { oauth: _oauth, oauthIssuer: _issuer, ...mcpFlags } = opts;
      const oauth = resolveOAuthFlags(opts);
      const launch = resolveMcpLaunch(mcpFlags, { cwd: g.cwd, env: { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home } });
      const profile = launch.transport === "http" || launch.expectedProfile ? await loadSessionProfile({ env: launch.env }) : void 0;
      if (profile) assertExpectedProfile(profile, launch.expectedProfile);
      if (launch.transport === "stdio") {
        const { loadInstructions } = await import("./instructions-TJ4XIGDJ.js");
        const instructions = launch.instructionsPath ? await loadInstructions({ explicit: launch.instructionsPath }) : void 0;
        const { runStdioServer } = await import("./stdio-LC5LNSR5.js");
        await runStdioServer({ ...launch.options, ...instructions ? { instructions } : {} });
        return;
      }
      const { startHttpServer } = await import("./http-652ROI2C.js");
      if (!profile) throw new Error("HTTP MCP needs the session profile of the served home");
      const running = await startHttpServer({ ...launch.options, profile, isForeignPath: await profilePathGuard(profile), ...oauth ? { oauth } : {} });
      const policy = launch.options.policy;
      const access2 = policy.readonly ? "read-only" : policy.writeFolders?.length ? `read-write (${policy.writeFolders.join(", ")})` : "read-write";
      ctx.err(`Edu MCP over HTTP: ${running.url} \xB7 ${access2} \xB7 profile ${running.profile.id}`);
      if (running.oauth) {
        ctx.err(`OAuth 2.1: issuer ${running.oauth.issuer} \xB7 resource ${running.oauth.resource}`);
        ctx.err(running.oauth.generatedSecret ? `Owner approval secret for this run (type it on the consent page; never share it): ${running.oauth.approvalSecret}` : "Owner approval secret: the one you set (EDU_OAUTH_APPROVAL_SECRET or EDU_OAUTH_APPROVAL_SECRET_FILE)");
      }
      const stop = () => {
        void running.close();
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    })
  );
}

// src/cli/commands/route.ts
var describe = (route) => `${route.candidate.name} (${route.candidate.source}, score ${route.score}), matched: ${route.matched.join(", ")}`;
function formatRoute(report) {
  const { playbook, skill } = report.picks;
  return [
    playbook ? `Playbook: ${describe(playbook)}` : "Playbook: none matched; the fallback is default.",
    skill ? `Skill: ${describe(skill)}` : "Skill: none matched.",
    ...report.routes ? ["", "Every scored candidate:", ...report.routes.map((route) => `  ${String(route.score).padStart(3)}  ${route.candidate.kind.padEnd(8)} ${route.candidate.name} [${route.candidate.source}]: ${route.matched.join(", ")}`)] : []
  ];
}
function registerRoute(program, ctx) {
  program.command("route").description("show which playbook and skill fit a task, and why (no model runs)").argument("<task...>", "what you want done").option("--all", "list every scored candidate, not just the best of each kind").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }, task) => {
    if (!task.trim()) throw new Error("Describe the task to route.");
    const { primary, locations } = await openWorkspace(ctx, g.cwd);
    const { buildCatalog, routeReport } = await import("./route-Z5ZOXWQF.js");
    const catalog = await buildCatalog({ projectRoot: primary.root, globalRoot: locations.find((location) => location.scope === "global")?.root ?? globalHome(ctx), templatesDir: packageTemplatesDir() });
    const report = routeReport(task, catalog, { all: opts.all });
    if (opts.json || g.json) return printJson(ctx, report);
    for (const line of formatRoute(report)) ctx.out(line);
  }));
}

// src/cli/commands/presence.ts
var TEXT = {
  en: { none: "No agent has registered in this profile. An agent registers with: edu presence touch", live: "live", idle: "idle", ago: "{age} ago", registered: "Registered {agent} in {profile} ({host}, pid {pid})" },
  es: { none: "Ning\xFAn agente se ha registrado en este perfil. Un agente se registra con: edu presence touch", live: "activo", idle: "inactivo", ago: "hace {age}", registered: "Registrado {agent} en {profile} ({host}, pid {pid})" }
};
var fill3 = (text, vars) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? `{${key}}`));
function age(entry, now) {
  const seconds = Math.max(0, Math.round((now - Date.parse(entry.seenAt)) / 1e3));
  return seconds < 120 ? `${seconds}s` : seconds < 7200 ? `${Math.round(seconds / 60)}m` : `${Math.round(seconds / 3600)}h`;
}
function registerPresence(program, ctx) {
  const presence = program.command("presence").description("which agents are live in this profile").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const entries = await listPresence(sessionEnv(ctx));
      if (g.json || opts.json) return printJson(ctx, entries);
      const m = TEXT[g.lang];
      if (!entries.length) return ctx.out(m.none);
      const now = Date.now();
      for (const entry of entries) {
        ctx.out(`${entry.agent.padEnd(9)} ${(entry.live ? m.live : m.idle).padEnd(9)} ${entry.profile.padEnd(9)} ${entry.host}  pid ${entry.pid}  ${fill3(m.ago, { age: age(entry, now) })}`);
      }
    })
  );
  presence.command("touch").description("register this agent (EDU_AGENT, else the host it runs under, else cli) in the profile, or refresh its heartbeat; for hooks and copy-paste doors").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const record = await touchPresence(sessionEnv(ctx), identifyAgent({ env: ctx.env }));
      if (g.json || opts.json) return printJson(ctx, record);
      ctx.out(fill3(TEXT[g.lang].registered, { agent: record.agent, profile: record.profile, host: record.host, pid: record.pid }));
    })
  );
}

// src/cli/commands/watch.ts
function registerWatch(program, ctx) {
  program.command("watch").description("watch crew jobs live: one agent per job, wrapped output, / commands").argument("[jobId]", "only this job (full id or unique prefix)").option("--poll <ms>", "how often to check for new jobs and events", "500").action(
    action(ctx, async ({ g, opts, cmd }, jobId) => {
      const pollMs = parseIntOption(opts.poll ?? "500", "--poll");
      const ws = await openWorkspace(ctx, g.cwd);
      const [{ createCrew }, { fsCrewSource }] = await Promise.all([import("./crew-KITG2KJN.js"), import("./crew-5U6BYNNZ.js")]);
      const crew = createCrew({ brainRoot: ws.primary.root, locations: ws.locations, workspaceRoot: g.cwd });
      const disk = fsCrewSource(ws.primary.root, (jobId2) => crew.status(jobId2));
      const source = {
        ...disk,
        // crew.status() refreshes pane jobs and marks jobs whose worker died before they are listed.
        list: async () => (await crew.status()).map((job) => ({
          id: job.id,
          cli: job.cli,
          task: job.task,
          status: job.status,
          createdAt: job.createdAt,
          endedAt: job.endedAt,
          summary: job.summary,
          mode: job.mode
        }))
      };
      const id = jobId?.trim() || void 0;
      const { watchInTui, watchPlain } = await import("./watch-64B6UJDA.js");
      if (!ctx.isTTY) return watchPlain(ctx, { source, jobId: id, lang: g.lang });
      const { cliDispatch, selfRunner } = await import("./commands-RICMR7LW.js");
      const explicitLang = cmd.optsWithGlobals().lang !== void 0;
      await watchInTui({
        source,
        jobId: id,
        lang: g.lang,
        uiLang: uiLang(g.lang, ctx.env, explicitLang),
        name: await identityName(ws.primary.root),
        pollMs,
        brain: ws.brain,
        dispatch: cliDispatch(selfRunner(), g.cwd)
      });
    })
  );
}

// src/cli/commands/live.ts
import { join as join12, resolve as resolve8 } from "path";
function printPlain(ctx, events) {
  const format = createPlainFormatter(getGlyphs(ctx.env));
  for (const event of events) {
    const line = format(event);
    if (line) ctx.out(line);
  }
}
async function openHome(ctx, g) {
  const { shouldRunFirstSetup, runPluginSetup } = await import("./plugins-KUX52GLV.js");
  if (await shouldRunFirstSetup(ctx)) {
    await runPluginSetup(ctx, g);
    return;
  }
  const style = look(ctx);
  const ws = await openWorkspace(ctx, g.cwd);
  const [stats, name, clis] = await Promise.all([ws.brain.stats(), identityName(ws.primary.root), ctx.detectClis()]);
  ctx.out(renderBanner({ unicode: style.glyphs.unicode, theme: style.theme, name, version: packageVersion() }));
  ctx.out("");
  ctx.out(t(g.lang, "home.brain", { total: stats.total, lessons: lessonCount(stats.byStatus) }));
  ctx.out(clis.length ? t(g.lang, "home.clis", { clis: clis.join(", ") }) : t(g.lang, "home.noClis"));
  ctx.out(t(g.lang, "home.hint"));
  const { runHome } = await import("./live-XY3ZLPRT.js");
  await runHome(ctx, { cwd: g.cwd, lang: g.lang, name });
}
function modeFrom(opts) {
  if (opts.solo && opts.crew) throw new Error("choose one of --solo or --crew");
  return opts.solo ? "solo" : opts.crew ? "crew" : void 0;
}
function harnessFrom(value) {
  if (value === void 0) return void 0;
  const harness = value;
  if (!["H0", "H1", "H2", "H3"].includes(harness)) throw new Error("--harness must be H0, H1, H2, or H3");
  return harness;
}
function registerLive(program, ctx) {
  program.command("run").description("run a goal: plan, approve, execute, review, learn").argument("[goal...]", "what you want done (or use --resume)").option("--resume <runId>", "re-plan a persisted goal in this workspace with fresh approvals").option("--solo", "one CLI plays every role").option("--crew", "roles mapped to different CLIs").option("--cli <cli>", "CLI to use as the default engine").option("--harness <level>", "evidence support level: H0 | H1 | H2 | H3").option("--playbook <name>", "method to use for this run").option("--detach", "run as a watchable crew job").option("-y, --yes", "approve every step automatically (planner-proposed checks still need a person, or the next flag)").option("--allow-unregistered-checks", "run checks the planner proposed (not in .edu/harness/checks.json) through the shell without asking").action(
    action(ctx, async ({ g, opts }, goal) => {
      const mode = modeFrom(opts);
      const harnessLevel = harnessFrom(opts.harness);
      const cli = opts.cli ? parseCli(opts.cli) : void 0;
      let text = (goal ?? "").trim();
      if (opts.resume) {
        if (text) throw new Error("choose a goal or --resume, not both");
        const ws = await openWorkspace(ctx, g.cwd);
        const { resumeGoal } = await import("./resume-IJOFS3TN.js");
        text = await resumeGoal(join12(ws.primary.root, "runs"), opts.resume, g.cwd);
      }
      if (!text) throw new Error("a goal is required");
      if (opts.detach) {
        const [{ createCrew }, { isCrewWorker: isCrewWorker2 }] = await Promise.all([import("./crew-KITG2KJN.js"), import("./store-VLQHIPQC.js")]);
        if (isCrewWorker2(ctx.env)) throw new Error("A crew worker cannot start detached runs");
        const ws = await openWorkspace(ctx, g.cwd);
        const job = await createCrew({ brainRoot: ws.primary.root, locations: ws.locations, workspaceRoot: g.cwd, engineFactory: ctx.engineFactory, detectClis: ctx.detectClis }).orchestrate({
          goal: text,
          cwd: g.cwd,
          mode,
          cli,
          harnessLevel,
          playbook: opts.playbook,
          autoApprove: Boolean(opts.yes),
          allowUnregisteredChecks: Boolean(opts.allowUnregisteredChecks)
        });
        ctx.out(JSON.stringify(job));
        return;
      }
      if (ctx.isTTY) {
        const ws = await openWorkspace(ctx, g.cwd);
        const { runInTui } = await import("./live-XY3ZLPRT.js");
        const result = await runInTui(ctx, { goal: text, cwd: g.cwd, lang: g.lang, mode, harnessLevel, cli, playbook: opts.playbook, autoApprove: Boolean(opts.yes), allowUnregisteredChecks: Boolean(opts.allowUnregisteredChecks), name: await identityName(ws.primary.root) });
        if (result) ctx.out(t(g.lang, "run.done", { status: t(g.lang, result.ok ? "run.ok" : "run.failed"), summary: result.summary }));
        if (!result?.ok) ctx.setExitCode(1);
        return;
      }
      await runPlain(ctx, g, text, mode, cli, harnessLevel, opts.playbook, Boolean(opts.yes), Boolean(opts.allowUnregisteredChecks));
    })
  );
  program.command("ui").description("open the live view, or replay a recorded run").option("--replay <file>", "runs/<id>.jsonl to replay").option("--speed <n>", "replay speed multiplier", "1").action(
    action(ctx, async ({ g, opts }) => {
      if (!opts.replay) {
        if (ctx.isTTY) await openHome(ctx, g);
        else ctx.out(program.helpInformation());
        return;
      }
      const speed = parsePositive(opts.speed ?? "1", "--speed");
      const { loadRun, timedEvents } = await import("./replay-MTGKHMKG.js");
      const run = await loadRun(opts.replay);
      for (const issue of run.issues) ctx.err(`${opts.replay}:${issue.line}: ${issue.message} (skipped)`);
      if (!ctx.isTTY) return printPlain(ctx, run.events);
      const { playInTui } = await import("./live-XY3ZLPRT.js");
      await playInTui(timedEvents(run.events, { speed, maxDelayMs: 2e3 }), "Edu", uiLang(g.lang, ctx.env));
    })
  );
  program.command("demo").description("watch a scripted crew in the live view (no LLM needed)").option("--speed <n>", "playback speed multiplier", "1").option("--save <file>", "save the demo event stream as JSONL for replay").action(
    action(ctx, async ({ g, opts }) => {
      const speed = parsePositive(opts.speed ?? "1", "--speed");
      const { demoEvents } = await import("./demo-WF3HATVH.js");
      const events = demoEvents();
      if (opts.save) await atomicWrite(resolve8(g.cwd, opts.save), `${events.map((event) => JSON.stringify(event)).join("\n")}
`);
      if (!ctx.isTTY) {
        ctx.out(t(g.lang, "demo.plain"));
        return printPlain(ctx, events);
      }
      const [{ timedEvents }, { playInTui }] = await Promise.all([import("./replay-MTGKHMKG.js"), import("./live-XY3ZLPRT.js")]);
      await playInTui(timedEvents(events, { speed }), "Edu", uiLang(g.lang, ctx.env));
    })
  );
}
async function runPlain(ctx, g, goal, mode, cli, harnessLevel, playbook, yes, allowUnregisteredChecks = false) {
  const available = ctx.availableClis ?? await ctx.detectClis();
  if (!available.length) throw new Error(t(g.lang, "run.noCli"));
  if (!yes && !ctx.stdinIsTTY) throw new Error("Plain runs require --yes when stdin is not a TTY");
  const { executeRun } = await import("./session-WOUTRQWB.js");
  const format = createPlainFormatter(getGlyphs(ctx.env));
  const abort = new AbortController();
  const onSigint = () => {
    ctx.err(t(g.lang, "run.cancelling"));
    abort.abort();
  };
  process.once("SIGINT", onSigint);
  try {
    const result = await executeRun(ctx, {
      goal,
      cwd: g.cwd,
      lang: g.lang,
      mode,
      cli,
      harnessLevel,
      playbook,
      autoApprove: yes,
      allowUnregisteredChecks,
      engines: ctx.engineFactory,
      available,
      signal: abort.signal,
      onEvent: (event) => {
        const line = format(event);
        if (line) ctx.out(line);
      },
      approve: async (request) => yes || ctx.confirm(request.title)
    });
    if (!result.ok) ctx.setExitCode(1);
  } finally {
    process.removeListener("SIGINT", onSigint);
  }
}

// src/cli/commands/join.ts
import { resolve as resolve9 } from "path";
async function resolveJoinBinding(ctx, flag) {
  const source = { env: ctx.env, platform: process.platform };
  if (!flag) {
    const existing = await readHomeProfile(source);
    return existing ? joinBinding(existing.id, existing.home, { platform: process.platform }) : void 0;
  }
  return joinBinding(parseProfileId(flag), resolveSessionHome(source), { platform: process.platform });
}
var ALERT2 = /* @__PURE__ */ new Set(["conflict", "error"]);
var SAID = {
  cloned: "cloned the shared brain",
  merged: "merged this brain with the shared brain",
  imported: "brought this brain into a clone of the shared brain",
  "already-joined": "already joined; synced"
};
function registerJoin(program, ctx) {
  program.command("join").description("attach this profile's home to its shared brain (clone or merge, then sync). One home, one vault.").argument("<repo-url>", "Git URL of the brain repository; credentials come from Git or GH_TOKEN").option("--profile <personal|cheil>", "profile this home joins: personal (EduardoMoraga/edu-vault) or cheil (EduardoMCheil/cheil-vault)").option("--path <dir>", "where the repository lives (default ~/.edu/brain, ~/.edu/vault with --subdir, or C:\\Cheil for cheil on Windows)").option("--subdir <dir>", "folder inside the repository that holds the brain (personal: 01-CONOCIMIENTO, cheil: _CONOCIMIENTO)").option("--branch <name>", "branch to follow", "main").option("--cloud", "cloud sandbox: keep usage counters and Obsidian bases local").option("--install", "also schedule `edu sync` under this profile's own task (EduSync-personal or EduSync-cheil on Windows)").option("--minutes <n>", "schedule interval with --install (default 5 for personal, 15 for cheil)").option("--host <name>", "machine label in commits, conflict branches and kept local copies").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }, url) => {
    const binding = await resolveJoinBinding(ctx, opts.profile);
    const eduHome = binding?.home ?? globalHome(ctx);
    const minutes = parseMinutes(opts.minutes, binding?.id);
    const cloud = Boolean(opts.cloud) || ctx.env.EDU_SYNC_CLOUD === "1";
    const [{ joinBrain }, { writeSyncState }] = await Promise.all([import("./join-KSV52XIO.js"), import("./sync-C2YVZU7J.js")]);
    const report = await joinBrain({
      url,
      eduHome,
      binding,
      path: opts.path ? resolve9(g.cwd, opts.path) : void 0,
      subdir: opts.subdir,
      branch: opts.branch,
      cloud,
      host: opts.host,
      env: ctx.env,
      platform: process.platform
    });
    if (report.sync) await writeSyncState(eduHome, report.sync);
    let schedule;
    let scheduleError;
    if (opts.install) {
      try {
        schedule = await scheduleSync(ctx, { minutes, cloud, ...binding ? { eduHome, profileId: binding.id } : {} });
      } catch (error) {
        scheduleError = error.message;
      }
    }
    const failed = report.sync && ALERT2.has(report.sync.state) || scheduleError !== void 0;
    if (failed) ctx.setExitCode(1);
    if (g.json || opts.json) return printJson(ctx, { ...report, schedule, scheduleError });
    ctx.out(`Joined ${report.remote} (${report.branch}): ${SAID[report.action]}`);
    if (binding) ctx.out(`  profile: ${binding.id}`);
    ctx.out(`  repository: ${report.repo}`);
    ctx.out(`  brain: ${report.brain}${report.brain !== report.link ? ` (linked from ${report.link})` : ""}`);
    if (report.added.length) ctx.out(`  from this machine: ${report.added.length} file(s) added to the shared brain`);
    for (const kept of report.keptBoth) ctx.out(`  kept both: ${kept.path} (this machine's version: ${kept.local})`);
    if (report.keptBoth.length) ctx.out("  Review the .local-* copies and merge or delete them; nothing was discarded.");
    if (report.backup) ctx.out(`  previous brain folder kept at: ${report.backup}`);
    for (const line of report.setup) ctx.out(`  setup: ${line}`);
    if (report.sync) printSync(ctx, report.sync);
    if (schedule) {
      ctx.out(`Scheduled sync (${schedule.kind}, every ${minutes} min): ${schedule.files.join(", ")}`);
      if (!schedule.started) ctx.err("The schedule files are written but could not be started; start them by hand.");
      for (const file of schedule.legacy) ctx.out(`Legacy sync agent also runs: ${file} (edu sync --install --replace-legacy removes it)`);
    }
    if (scheduleError) ctx.err(`Scheduling failed: ${scheduleError}`);
  }));
}

// src/cli/commands/update.ts
import { access } from "fs/promises";
var M2 = {
  en: {
    offline: "Cannot check for updates: {reason}. Are you offline? Edu {current} stays as it is.",
    failedCheck: "Cannot check for updates: {reason}. Edu {current} stays as it is.",
    upToDate: "Edu {current} is up to date (latest release {tag}).",
    ahead: "Edu {current} is ahead of the latest release {tag} (development build). Nothing to do.",
    same: "Edu {current} is already the release {tag}.",
    available: "Update available: {current} \u2192 {version}",
    older: "{tag} is older than the running Edu {current}. Run `edu update {tag}` to install it anyway.",
    runIt: "Run: edu update",
    checkout: "Note: this edu runs from {root} (not an npm global install); the release goes to npm's global prefix.",
    steps: { download: "Downloading {asset} and checking it against SHA256SUMS\u2026", install: "Installing {asset}\u2026", verify: "Checking the new version\u2026", setup: "Running the new `edu setup --yes`\u2026", migrate: "Migrating registered workspaces\u2026" },
    downloadFailed: "Download or checksum verification failed; nothing was installed. Edu {current} stays as it is.",
    unverified: "Warning: {tag} predates verified releases, so its package was installed WITHOUT a checksum check.",
    installFailed: "Install failed; verify the installed binary before retrying. npm may have changed files.",
    verifyFailed: "npm finished, but the new version could not be verified.",
    installed: "Edu {version} installed.",
    setupOk: "Setup refreshed for your CLIs.",
    setupFailed: "Setup did not finish; run `edu setup --yes` again.",
    migrateSkipped: "Workspace migration skipped: {detail}",
    migrateFailed: "Workspace migration had problems: {detail}",
    migrated: "Workspaces: {migrated} migrated \xB7 {missing} missing (skipped) \xB7 {failed} failed",
    news: "What's new in {tag}:",
    more: "Full notes: {url}",
    migrateNone: "No registered workspaces."
  },
  es: {
    offline: "No se pudo buscar actualizaciones: {reason}. \xBFSin conexi\xF3n? Edu {current} queda como est\xE1.",
    failedCheck: "No se pudo buscar actualizaciones: {reason}. Edu {current} queda como est\xE1.",
    upToDate: "Edu {current} est\xE1 al d\xEDa (\xFAltima versi\xF3n {tag}).",
    ahead: "Edu {current} va por delante de la \xFAltima versi\xF3n publicada {tag} (versi\xF3n de desarrollo). Nada que hacer.",
    same: "Edu {current} ya es la versi\xF3n {tag}.",
    available: "Hay una actualizaci\xF3n: {current} \u2192 {version}",
    older: "{tag} es anterior a Edu {current}. Ejecuta `edu update {tag}` para instalarla igual.",
    runIt: "Ejecuta: edu update",
    checkout: "Nota: este edu corre desde {root} (no es una instalaci\xF3n global de npm); la versi\xF3n se instala en el prefijo global de npm.",
    steps: { download: "Descargando {asset} y comprob\xE1ndolo con SHA256SUMS\u2026", install: "Instalando {asset}\u2026", verify: "Verificando la nueva versi\xF3n\u2026", setup: "Ejecutando el nuevo `edu setup --yes`\u2026", migrate: "Migrando los espacios registrados\u2026" },
    downloadFailed: "La descarga o la verificaci\xF3n del checksum fall\xF3; no se instal\xF3 nada. Edu {current} queda como est\xE1.",
    unverified: "Aviso: {tag} es anterior a las versiones verificadas; su paquete se instal\xF3 SIN comprobar el checksum.",
    installFailed: "La instalaci\xF3n fall\xF3; verifica el binario antes de reintentar. npm puede haber cambiado archivos.",
    verifyFailed: "npm termin\xF3, pero no se pudo verificar la nueva versi\xF3n.",
    installed: "Edu {version} instalado.",
    setupOk: "Setup actualizado para tus CLIs.",
    setupFailed: "El setup no termin\xF3; ejecuta `edu setup --yes` otra vez.",
    migrateSkipped: "Migraci\xF3n de espacios omitida: {detail}",
    migrateFailed: "La migraci\xF3n de espacios tuvo problemas: {detail}",
    migrated: "Espacios: {migrated} migrados \xB7 {missing} no encontrados (omitidos) \xB7 {failed} con error",
    news: "Novedades de {tag}:",
    more: "Notas completas: {url}",
    migrateNone: "No hay espacios registrados."
  }
};
var fill4 = (text, vars) => text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? `{${key}}`));
function defaultUpdateDeps(ctx) {
  return {
    fetch: globalThis.fetch.bind(globalThis),
    run: async (...args) => (await import("./process-H24FFQ6R.js")).spawnRunner(...args),
    exists: (path) => access(path).then(() => true, () => false),
    execPath: process.execPath,
    platform: process.platform,
    packageRoot: packageRoot(),
    currentVersion: packageVersion(),
    env: ctx.env
  };
}
function registerUpdate(program, ctx, overrides = {}) {
  program.command("update").description("update Edu to the latest GitHub release (setup and workspace migration included)").argument("[tag]", "a specific release, e.g. v0.8.0 (default: latest)").option("--check", "only report whether an update is available").option("--to <tag>", "same as [tag] (`--version` is taken by `edu --version`)").option("--json", "machine-readable output").option("--allow-unverified", "install a release older than 6.0, which has no SHA256SUMS (not recommended)").action(
    action(ctx, async ({ g, opts }, tagArg) => {
      const [{ UpdateError, whatsNew }, { checkForUpdate, installPrefix, performUpdate }] = await Promise.all([
        import("./release-NCSWKF7R.js"),
        import("./update-UJHS5AW4.js")
      ]);
      const deps = { ...defaultUpdateDeps(ctx), ...overrides };
      const m = M2[g.lang];
      const tag = tagArg || opts.to;
      const json2 = g.json || opts.json;
      let check;
      try {
        check = await checkForUpdate(deps, tag);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (json2) printJson(ctx, { ok: false, current: deps.currentVersion, error: reason, code: error instanceof UpdateError ? error.code : "error" });
        else ctx.err(fill4(error instanceof UpdateError && error.code === "offline" ? m.offline : m.failedCheck, { reason, current: deps.currentVersion }));
        return ctx.setExitCode(1);
      }
      const { release, relation, current } = check;
      const vars = { current, tag: release.tag, version: release.version, asset: release.assetName, url: release.url, root: deps.packageRoot };
      const news = whatsNew(release.body);
      const install = relation === "newer" || Boolean(tag) && relation === "older";
      if (opts.check || !install) {
        if (json2) return printJson(ctx, { current, latest: release.version, tag: release.tag, relation, updateAvailable: relation === "newer", url: release.url, asset: release.assetUrl, whatsNew: news });
        if (relation === "same") return ctx.out(fill4(tag ? m.same : m.upToDate, vars));
        if (relation === "older" && !tag) return ctx.out(fill4(m.ahead, vars));
        if (relation === "older") return ctx.out(fill4(m.older, vars));
        ctx.out(fill4(m.available, vars));
        if (news.length) {
          ctx.out(fill4(m.news, vars));
          for (const line of news) ctx.out(`  ${line}`);
        }
        ctx.out(tag ? `Run: edu update ${release.tag}` : m.runIt);
        return;
      }
      const lk = look(ctx);
      if (!json2 && !installPrefix(deps.packageRoot, deps.platform)) ctx.out(fill4(m.checkout, vars));
      const outcome = await performUpdate(deps, release, (step) => {
        if (!json2) ctx.out(fill4(m.steps[step], vars));
      }, { allowUnverified: Boolean(opts.allowUnverified) });
      if (!outcome.ok) ctx.setExitCode(1);
      if (json2) return printJson(ctx, { current, version: release.version, tag: release.tag, ...outcome, restartRequired: outcome.installed, whatsNew: news });
      const byStep = new Map(outcome.steps.map((s) => [s.step, s]));
      const download = byStep.get("download");
      if (download?.status === "failed") {
        ctx.err(statusLine(lk, "fail", fill4(m.downloadFailed, vars)));
        if (download.detail) ctx.err(`  ${download.detail}`);
        return;
      }
      if (outcome.verified === false) ctx.err(statusLine(lk, "warn", fill4(m.unverified, vars)));
      const install_ = byStep.get("install");
      if (install_?.status === "failed") {
        ctx.err(statusLine(lk, "fail", fill4(m.installFailed, vars)));
        if (install_.detail) ctx.err(install_.detail.split("\n").map((l) => `  ${l}`).join("\n"));
        return;
      }
      const verify = byStep.get("verify");
      if (verify?.status === "failed") {
        ctx.err(statusLine(lk, "fail", m.verifyFailed));
        if (verify.detail) ctx.err(`  ${verify.detail}`);
        return;
      }
      ctx.out(statusLine(lk, "ok", fill4(m.installed, vars)));
      const setup = byStep.get("setup");
      if (setup?.status === "ok") ctx.out(statusLine(lk, "ok", m.setupOk));
      else if (setup) {
        ctx.err(statusLine(lk, "warn", m.setupFailed));
        if (setup.detail) ctx.err(setup.detail.split("\n").map((l) => `  ${l}`).join("\n"));
      }
      const migrate = byStep.get("migrate");
      if (migrate?.status === "skipped") ctx.out(statusLine(lk, "warn", fill4(m.migrateSkipped, { detail: migrate.detail ?? "" })));
      else if (outcome.migrations) {
        const count = (s) => outcome.migrations.filter((w) => w.status === s).length;
        ctx.out(statusLine(lk, migrate?.status === "ok" ? "ok" : "warn", fill4(m.migrated, { migrated: count("migrated"), missing: count("missing"), failed: count("failed") })));
        if (migrate?.status === "failed" && migrate.detail) ctx.err(`  ${migrate.detail}`);
      } else if (migrate?.status === "failed") ctx.err(statusLine(lk, "warn", fill4(m.migrateFailed, { detail: migrate.detail ?? "" })));
      if (migrate?.status !== "ok") ctx.err(g.lang === "es" ? "Actualizaci\xF3n incompleta. Reintenta: edu internal migrate-workspaces --json" : "Upgrade incomplete. Retry: edu internal migrate-workspaces --json");
      if (news.length) {
        ctx.out("");
        ctx.out(fill4(m.news, vars));
        for (const line of news) ctx.out(`  ${line}`);
      }
      ctx.out(fill4(m.more, vars));
      ctx.out(g.lang === "es" ? "Reinicia tus CLIs y servidores MCP para cargar la versi\xF3n e instrucciones nuevas." : "Restart your CLIs and MCP servers to load the new version and instructions.");
    })
  );
  const internal = program.command("internal", { hidden: true }).description("internal hooks used by edu update");
  internal.command("migrate-workspaces").description("back up and migrate managed contracts in global and registered project brains; preserves memory").option("--json", "machine-readable output").action(
    action(ctx, async ({ g, opts }) => {
      const { migrateWorkspaces } = await import("./migrate-QVHAPXJE.js");
      const results = await migrateWorkspaces(globalHome(ctx));
      if (results.some((r) => r.status !== "migrated")) ctx.setExitCode(1);
      if (g.json || opts.json) return printJson(ctx, results);
      if (!results.length) return ctx.out(M2[g.lang].migrateNone);
      const lk = look(ctx);
      for (const r of results) {
        const level = r.status === "migrated" ? "ok" : r.status === "failed" ? "fail" : "warn";
        ctx.out(statusLine(lk, level, `${r.name}  ${r.status}${r.detail ? ` \xB7 ${r.detail}` : ""}  ${r.root}`));
      }
    })
  );
}

// src/cli/commands/vault.ts
import { join as join13, resolve as resolve10 } from "path";
function registerVault(program, ctx) {
  program.command("vault").description("create or check a safe Obsidian window onto registered project brains").argument("[path]", "vault directory (default ~/EduVault)").option("--name <name>", "vault title", "Edu").option("--no-register", "do not add the vault to Obsidian").option("--check", "report unsafe paths, broken links and note counts without writing").option("--json", "machine-readable output").action(action(ctx, async ({ g, opts }, path) => {
    const home = process.platform === "win32" ? ctx.env.USERPROFILE || ctx.home : ctx.home;
    const vaultPath = path ? resolve10(g.cwd, path) : join13(home, "EduVault");
    const common = { path: vaultPath, home, eduHome: globalHome(ctx) };
    const { checkVault, createVault } = await import("./vault-EFSJRJBA.js");
    if (opts.check) {
      const report2 = await checkVault(common);
      if (g.json || opts.json) return printJson(ctx, report2);
      ctx.out(`Vault: ${report2.path}`);
      if (report2.unsafe) ctx.err(`Unsafe vault path: ${report2.unsafe}`);
      for (const link of report2.links) ctx.out(`  ${link.name}: ${link.state} (${link.notes} notes)`);
      for (const name of report2.missingProjects) ctx.err(`Missing registered project: ${name}`);
      for (const warning of report2.warnings) ctx.err(`Warning: ${warning}`);
      if (report2.unsafe || report2.links.some((link) => link.state !== "ok")) ctx.setExitCode(1);
      return;
    }
    const report = await createVault({ ...common, name: opts.name, register: opts.register, env: ctx.env });
    if (g.json || opts.json) return printJson(ctx, report);
    ctx.out(`Edu vault: ${report.path}`);
    ctx.out(`Linked: ${report.linked.join(", ") || "none"}`);
    for (const conflict of report.conflicts) ctx.err(`Link conflict (not replaced): ${conflict}`);
    for (const name of report.missingProjects) ctx.err(`Missing registered project (not removed): ${name}`);
    ctx.out(`Obsidian registration: ${report.registration}`);
    ctx.out(`Next: open Obsidian and choose the ${report.name} vault.`);
  }));
}

// src/cli/program.ts
var GROUPS = [
  ["Get started:", ["setup", "create", "init", "vault", "sync", "join", "install", "uninstall", "update", "doctor", "detach", "capabilities", "help"]],
  ["Work:", ["run", "route", "ui", "demo", "deck", "crew", "watch", "presence", "experiment"]],
  ["Brain:", ["brief", "brain", "context", "reflect", "dream", "proposals", "metrics", "checks", "eval", "bench"]],
  ["Integrations:", ["mcp", "connect", "statusline", "hook"]]
];
function createProgram(overrides = {}, options = {}) {
  const ctx = { ...processContext(), ...overrides };
  const program = new Command("edu");
  if (options.exitOverride) program.exitOverride();
  program.description("an installable, LLM-agnostic agentic harness: a second brain that learns, a crew you can see").version(packageVersion(), "-v, --version", "print the version").helpOption("-h, --help", "show help").option("--cwd <dir>", "run as if started in <dir>").option("--lang <lang>", "message language: en | es").configureOutput({ writeOut: (s) => ctx.out(s.replace(/\n$/, "")), writeErr: (s) => ctx.err(s.replace(/\n$/, "")) }).showSuggestionAfterError(true);
  program.addHelpText("before", () => {
    const glyphs = getGlyphs(ctx.env);
    return `${renderBanner({ unicode: glyphs.unicode, theme: detectTheme(ctx.env, ctx.isTTY), version: packageVersion() })}
`;
  });
  program.action(async (_opts, cmd) => {
    if (cmd.args.length) {
      cmd.unknownCommand();
    }
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    if (!ctx.isTTY) {
      program.outputHelp();
      return;
    }
    try {
      await openHome(ctx, g);
    } catch (error) {
      ctx.err(t(g.lang, "error.prefix", { message: error instanceof Error ? error.message : String(error) }));
      ctx.setExitCode(1);
    }
  });
  registerSetup(program, ctx);
  registerCreate(program, ctx);
  registerVault(program, ctx);
  registerSync(program, ctx);
  registerJoin(program, ctx);
  registerLive(program, ctx);
  registerRoute(program, ctx);
  registerBrain(program, ctx);
  registerLearn(program, ctx);
  registerDream(program, ctx);
  registerDoctor(program, ctx);
  registerDetach(program, ctx);
  registerEvidence(program, ctx);
  registerEvaluation(program, ctx);
  registerBench(program, ctx);
  registerExperiment(program, ctx);
  registerCapabilities(program, ctx);
  registerIntegrations(program, ctx);
  registerMcpProject(program, ctx);
  registerConnect(program, ctx);
  registerPluginSetup(program, ctx);
  registerCrew(program, ctx);
  registerDeck(program, ctx);
  registerWatch(program, ctx);
  registerPresence(program, ctx);
  registerUpdate(program, ctx);
  const help = program.createCommand("help").argument("[command]").description("show help for a command").helpOption(false);
  program.addHelpCommand(help);
  for (const [heading, names] of GROUPS) {
    for (const name of names) [...program.commands, help].find((c) => c.name() === name)?.helpGroup(heading);
  }
  program.allowExcessArguments(true);
  return program;
}

export {
  createProgram
};
//# sourceMappingURL=chunk-UG4QL3VU.js.map