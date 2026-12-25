import {
  t
} from "./chunk-RRYWWZZB.js";
import {
  detectTheme,
  getGlyphs
} from "./chunk-IK4YS5DS.js";
import {
  exists,
  globalHome,
  resolveGlobals
} from "./chunk-HHKI664Y.js";
import {
  loadSessionProfile
} from "./chunk-D4XEW6AN.js";
import {
  initBrain
} from "./chunk-RRCOE44E.js";
import {
  registerProject
} from "./chunk-WWHJ2R3C.js";
import {
  packageRoot,
  packageTemplatesDir
} from "./chunk-NMJNTHQG.js";
import {
  CLI_IDS
} from "./chunk-IF4OMWY6.js";

// src/cli/kit.ts
function action(ctx, body) {
  return async (...args) => {
    const cmd = args.at(-1);
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    const positionals = args.slice(0, -2).map((a) => Array.isArray(a) ? a.join(" ") : a);
    try {
      await body({ ctx, g, opts: cmd.opts(), cmd }, ...positionals);
    } catch (error) {
      ctx.err(t(g.lang, "error.prefix", { message: error instanceof Error ? error.message : String(error) }));
      ctx.setExitCode(1);
    }
  };
}
function printJson(ctx, value) {
  ctx.out(JSON.stringify(value, null, 2));
}
function look(ctx) {
  return { glyphs: getGlyphs(ctx.env), theme: detectTheme(ctx.env, ctx.isTTY) };
}
function statusLine({ glyphs, theme }, level, text) {
  const mark = level === "ok" ? glyphs.ok : level === "warn" ? "!" : glyphs.fail;
  const tone = level === "ok" ? "success" : level === "warn" ? "accent" : "danger";
  return `${theme.paint(tone, mark, { bold: true })} ${text}`;
}
function parseIntOption(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${value}"`);
  return n;
}
function parsePositive(value, name) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number, got "${value}"`);
  return n;
}

// src/cli/commands/setup.ts
import { join } from "path";
var CLI_CHOICES = [...CLI_IDS];
function parseCli(value, options = {}) {
  const id = options.strict ? value : value.trim().toLowerCase();
  if (!CLI_CHOICES.includes(id)) throw new Error(`Unknown CLI "${value}" (expected ${CLI_CHOICES.join(", ")})`);
  return id;
}
function parseCliList(value) {
  if (value.trim().toLowerCase() === "all") return "all";
  const parts = value.split(",").map((v) => v.trim());
  if (!parts.length || parts.some((v) => !v)) throw new Error("--cli needs at least one CLI");
  return [...new Set(parts.map((v) => parseCli(v)))];
}
function parseScope(value) {
  if (value === void 0 || value === "project") return "project";
  if (value === "global") return "global";
  throw new Error(`--scope must be project or global, got "${value}"`);
}
function registerSetup(program, ctx) {
  program.command("init").description("create a brain: ./.edu (or ~/.edu with --global), config, roles and skills").option("--global", "initialize the global brain (EDU_HOME or ~/.edu)").option("--name <name>", "identity name", "Edu").option("--cli <cli>", "default CLI (claude, codex, pi, opencode, agy)").action(
    action(ctx, async ({ g, opts }) => {
      const root = opts.global ? globalHome(ctx) : join(g.cwd, ".edu");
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
      if (opts.cli !== void 0) clis = parseCliList(opts.cli);
      else {
        clis = await ctx.detectClis();
        if (!clis.length) throw new Error(t(g.lang, "install.noCli"));
      }
      const { planInstall, describePlan, applyInstall, getManifestPath } = await import("./adapters-NOLYEE5I.js");
      const plan = await planInstall({ clis, scope, root: g.cwd, home: ctx.home, templatesDir: packageTemplatesDir(), env: ctx.env });
      const json = g.json || opts.json;
      if (json && opts.dryRun) {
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
      const manifest = await applyInstall(plan);
      const manifestPath = getManifestPath(scope, plan.root, plan.home);
      const kept = plan.notes.slice(planned);
      if (json) printJson(ctx, { manifest: manifestPath, actions: manifest.actions.length, notes: kept });
      else {
        for (const note of kept) ctx.out(`! ${note}`);
        ctx.out(t(g.lang, "install.done", { count: manifest.actions.length, manifest: manifestPath }));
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
        const { assertPurgeableBrain } = await import("./uninstall-RV5TFEQU.js");
        if (await exists(join(brainRoot, "EDU.md"))) {
          await assertPurgeableBrain(brainRoot, ctx.home);
          const question = es ? `\xBFBorrar el cerebro ${brainRoot} con todas sus notas? Esto no se puede deshacer.` : `Delete the brain ${brainRoot} and all its notes? This cannot be undone.`;
          if (ctx.isTTY && ctx.stdinIsTTY) purgeBrain = await ctx.confirm(question);
          else if (opts.yes) purgeBrain = true;
          else throw new Error(es ? "--purge-brain sin terminal necesita tambi\xE9n --yes." : "--purge-brain without a terminal also needs --yes.");
          if (!purgeBrain) ctx.out(es ? "El cerebro se conserva." : "Keeping the brain.");
        }
      }
      const { uninstallEdu } = await import("./uninstall-RV5TFEQU.js");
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

// src/cli/commands/plugins.ts
function promptFor(cli, lang) {
  const command = cli === "claude" ? "/edu:brief" : cli === "pi" || cli === "opencode" ? "/edu-brief" : "edu-brief skill";
  return lang === "es" ? `Prueba: ${command}` : `Try: ${command}`;
}
async function runPluginSetup(ctx, g, options = {}) {
  const [{ applySetup, planSetup }, { formatHostTable, hostRows }, { binaryOnPath }] = await Promise.all([
    import("./setup-WZ3DIP7Q.js"),
    import("./report-72LHBOJ6.js"),
    import("./platform-S25BWZ6L.js")
  ]);
  const clis = options.clis ?? await ctx.detectClis();
  const plan = await planSetup({ clis, packageRoot: packageRoot(), home: ctx.home });
  if (g.json && options.dryRun) {
    ctx.out(JSON.stringify({ clis, commands: plan.commands, fallback: plan.fallback, alreadyInstalled: plan.alreadyInstalled }));
    return;
  }
  if (!g.json && (plan.commands.length || plan.fallback.length)) {
    ctx.out(g.lang === "es" ? "Plan de instalaci\xF3n de Edu:" : "Edu setup plan:");
    for (const cli of clis) {
      const state = plan.alreadyInstalled.includes(cli) ? "\u2713" : plan.fallback.includes(cli) ? "!" : plan.commands.some((command) => command.cli === cli) ? "\u2713" : "\u2717";
      ctx.out(`${state} ${cli}`);
    }
    for (const command of plan.commands) ctx.out(`  $ ${command.command} ${command.args.join(" ")}`);
    for (const cli of plan.fallback) ctx.out(`  ${cli}: ${g.lang === "es" ? "se usar\xE1n archivos administrados" : "managed files will be used"}`);
  }
  if (options.dryRun) {
    ctx.out(g.lang === "es" ? "Simulaci\xF3n: no se escribi\xF3 nada." : "Dry run: nothing was written.");
    return;
  }
  if (!g.json && (plan.commands.length || plan.fallback.length)) ctx.out("");
  if ((plan.commands.length || plan.fallback.length) && !options.yes) {
    if (!ctx.isTTY || !ctx.stdinIsTTY) throw new Error(g.lang === "es" ? "Use --yes para instalar sin confirmaci\xF3n interactiva." : "Use --yes to apply setup non-interactively.");
    const question = g.lang === "es" ? "\xBFAplicar esta configuraci\xF3n?" : "Apply this setup?";
    if (!await ctx.confirm(question)) {
      ctx.out(g.lang === "es" ? "Cancelado. No se realizaron cambios." : "Cancelled. Nothing was changed.");
      return;
    }
  }
  const report = await applySetup(plan, { templatesDir: packageTemplatesDir(), detected: clis, lang: g.lang, brainRoot: globalHome(ctx), addNew: options.clis !== void 0, env: ctx.env });
  const rows = hostRows(report, clis, { eduOnPath: await binaryOnPath("edu", ctx.env) });
  if (!g.json) {
    for (const note of report.notes ?? []) ctx.out(`! ${note}`);
    if (!clis.length) ctx.out(g.lang === "es" ? "No se detectaron CLI; instale uno y ejecute edu setup." : "No CLIs detected; install one and run edu setup.");
    else {
      ctx.out("");
      for (const line of formatHostTable(rows, g.lang)) ctx.out(line);
      ctx.out("");
      for (const row of rows) {
        ctx.out(`${row.host}: ${g.lang === "es" ? "brief v\xEDa" : "brief via"} ${row.via}. ${promptFor(row.host, g.lang)}`);
        if (row.note) ctx.out(`  ! ${row.note}`);
      }
      if (rows.some((row) => row.mcp === "edu-missing")) ctx.out(g.lang === "es" ? "! `edu` no est\xE1 en el PATH: los hosts no podr\xE1n iniciar `edu mcp`. Agregue el bin global de npm al PATH." : "! `edu` is not on PATH: hosts cannot start `edu mcp`. Add the npm global bin directory to PATH.");
      if (rows.some((row) => row.restart)) ctx.out(g.lang === "es" ? "Reinicie los hosts marcados para cargar Edu." : "Restart the marked hosts to load Edu.");
    }
  }
  if (g.json) ctx.out(JSON.stringify({ ...report, hosts: rows }));
}
function registerPluginSetup(program, ctx) {
  program.command("setup").description("install Edu plugins into your coding CLIs").option("--cli <list>", "comma-separated CLIs").option("--dry-run", "show the plan without writing").option("-y, --yes", "apply without asking").action(action(ctx, async ({ g, opts }) => {
    const parsed = opts.cli !== void 0 ? parseCliList(opts.cli) : void 0;
    const clis = parsed === "all" ? [...CLI_CHOICES] : parsed;
    await runPluginSetup(ctx, g, { clis, yes: Boolean(opts.yes), dryRun: Boolean(opts.dryRun) });
  }));
}
async function shouldRunFirstSetup(ctx) {
  const { needsFirstRunSetup } = await import("./setup-WZ3DIP7Q.js");
  return needsFirstRunSetup(globalHome(ctx));
}

export {
  action,
  printJson,
  look,
  statusLine,
  parseIntOption,
  parsePositive,
  parseCli,
  registerSetup,
  runPluginSetup,
  registerPluginSetup,
  shouldRunFirstSetup
};
//# sourceMappingURL=chunk-HTN6U55G.js.map