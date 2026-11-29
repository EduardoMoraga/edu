/**
 * The `edu` command tree. `createProgram()` is pure wiring: pass a partial
 * CliContext to drive it from tests (with `exitOverride()`), or nothing to
 * use the real process.
 */
import { Command } from 'commander';
import { detectTheme, getGlyphs, renderBanner } from '../identity/index.js';
import { registerBench } from './commands/bench.js';
import { registerBrain } from './commands/brain.js';
import { registerCapabilities } from './commands/capabilities.js';
import { registerCreate } from './commands/create.js';
import { registerConnect } from './commands/connect.js';
import { registerCrew } from './commands/crew.js';
import { registerDeck } from './commands/deck.js';
import { registerDoctor } from './commands/doctor.js';
import { registerDream } from './commands/dream.js';
import { registerDetach } from './commands/detach.js';
import { registerEvidence } from './commands/evidence.js';
import { registerExperiment } from './commands/experiment.js';
import { registerEvaluation } from './commands/eval.js';
import { registerIntegrations } from './commands/integrations.js';
import { registerLearn } from './commands/learn.js';
import { registerMcpProject } from './commands/mcp.js';
import { registerPluginSetup } from './commands/plugins.js';
import { registerRoute } from './commands/route.js';
import { registerPresence } from './commands/presence.js';
import { registerWatch } from './commands/watch.js';
import { openHome, registerLive } from './commands/live.js';
import { registerSetup } from './commands/setup.js';
import { registerJoin } from './commands/join.js';
import { registerSync } from './commands/sync.js';
import { registerUpdate } from './commands/update.js';
import { registerVault } from './commands/vault.js';
import { processContext, resolveGlobals, type CliContext } from './context.js';
import { t } from './i18n.js';
import { packageVersion } from '../platform/package.js';

const GROUPS: Array<[string, string[]]> = [
  ['Get started:', ['setup', 'create', 'init', 'vault', 'sync', 'join', 'install', 'uninstall', 'update', 'doctor', 'detach', 'capabilities', 'help']],
  ['Work:', ['run', 'route', 'ui', 'demo', 'deck', 'crew', 'watch', 'presence', 'experiment']],
  ['Brain:', ['brief', 'brain', 'context', 'reflect', 'dream', 'proposals', 'metrics', 'checks', 'eval', 'bench']],
  ['Integrations:', ['mcp', 'connect', 'statusline', 'hook']],
];

export interface ProgramOptions {
  /** Throw CommanderError instead of exiting the process (tests, embedding). */
  exitOverride?: boolean;
}

export function createProgram(overrides: Partial<CliContext> = {}, options: ProgramOptions = {}): Command {
  const ctx: CliContext = { ...processContext(), ...overrides };
  const program = new Command('edu');
  // Must be set before subcommands are created so they inherit it.
  if (options.exitOverride) program.exitOverride();
  program
    .description('an installable, LLM-agnostic agentic harness: a second brain that learns, a crew you can see')
    .version(packageVersion(), '-v, --version', 'print the version')
    .helpOption('-h, --help', 'show help')
    .option('--cwd <dir>', 'run as if started in <dir>')
    .option('--lang <lang>', 'message language: en | es')
    .configureOutput({ writeOut: (s) => ctx.out(s.replace(/\n$/, '')), writeErr: (s) => ctx.err(s.replace(/\n$/, '')) })
    .showSuggestionAfterError(true);

  program.addHelpText('before', () => {
    const glyphs = getGlyphs(ctx.env);
    return `${renderBanner({ unicode: glyphs.unicode, theme: detectTheme(ctx.env, ctx.isTTY), version: packageVersion() })}\n`;
  });

  program.action(async (_opts: unknown, cmd: Command) => {
    if (cmd.args.length) {
      (cmd as unknown as { unknownCommand(): never }).unknownCommand();
    }
    const g = resolveGlobals(ctx, cmd.optsWithGlobals());
    if (!ctx.isTTY) {
      program.outputHelp();
      return;
    }
    try {
      await openHome(ctx, g);
    } catch (error) {
      ctx.err(t(g.lang, 'error.prefix', { message: error instanceof Error ? error.message : String(error) }));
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

  // The root has an action (home/help), so commander adds no implicit `help` command; add it explicitly.
  const help = program.createCommand('help').argument('[command]').description('show help for a command').helpOption(false);
  program.addHelpCommand(help);
  for (const [heading, names] of GROUPS) {
    for (const name of names) [...program.commands, help].find((c) => c.name() === name)?.helpGroup(heading);
  }
  // The root has an action (home/help), so commander would report a typo as
  // "too many arguments"; the action routes it to the unknown-command error.
  // Set last: subcommands inherit this setting when created.
  program.allowExcessArguments(true);
  return program;
}
