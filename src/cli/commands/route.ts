/** `edu route "<task>"`: the playbook and skill that fit a task, and why. It runs no model and changes nothing. */
import type { Command } from 'commander';
import { packageTemplatesDir } from '../../platform/package.js';
import type { Route, RouteReport } from '../../route/index.js';
import { globalHome, type CliContext } from '../context.js';
import { action, printJson } from '../kit.js';
import { openWorkspace } from '../workspace.js';

const describe = (route: Route) => `${route.candidate.name} (${route.candidate.source}, score ${route.score}), matched: ${route.matched.join(', ')}`;

export function formatRoute(report: RouteReport): string[] {
  const { playbook, skill } = report.picks;
  return [
    playbook ? `Playbook: ${describe(playbook)}` : 'Playbook: none matched; the fallback is default.',
    skill ? `Skill: ${describe(skill)}` : 'Skill: none matched.',
    ...(report.routes ? ['', 'Every scored candidate:', ...report.routes.map(route => `  ${String(route.score).padStart(3)}  ${route.candidate.kind.padEnd(8)} ${route.candidate.name} [${route.candidate.source}]: ${route.matched.join(', ')}`)] : []),
  ];
}

export function registerRoute(program: Command, ctx: CliContext): void {
  program.command('route')
    .description('show which playbook and skill fit a task, and why (no model runs)')
    .argument('<task...>', 'what you want done')
    .option('--all', 'list every scored candidate, not just the best of each kind')
    .option('--json', 'machine-readable output')
    .action(action<{ all?: boolean; json?: boolean }>(ctx, async ({ g, opts }, task) => {
      if (!task.trim()) throw new Error('Describe the task to route.');
      const { primary, locations } = await openWorkspace(ctx, g.cwd);
      const { buildCatalog, routeReport } = await import('../../route/index.js');
      const catalog = await buildCatalog({ projectRoot: primary.root, globalRoot: locations.find(location => location.scope === 'global')?.root ?? globalHome(ctx), templatesDir: packageTemplatesDir() });
      const report = routeReport(task, catalog, { all: opts.all });
      if (opts.json || g.json) return printJson(ctx, report);
      for (const line of formatRoute(report)) ctx.out(line);
    }));
}
