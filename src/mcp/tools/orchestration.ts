/**
 * Multi-agent workflow tools: start a detached orchestration, decide its approval gates, and have a different CLI
 * review the work.
 */
import { z } from 'zod';
import { isTerminalCrewJobStatus } from '../../crew/index.js';
import { packageTemplatesDir } from '../../platform/package.js';
import { buildCatalog, routeReport } from '../../route/index.js';
import { detectCallerCli } from '../caller.js';
import { eduHomeOf } from '../projects.js';
import type { ToolContext } from './context.js';
import { cliIds, optionalInt, reviewClis, tokenLimit } from './schema.js';

/** A review reply carries the ranked findings and every reviewer's own list, so it gets more room than the usual 800 tokens. */
const REVIEW_REPLY_TOKENS = 6000;

export function registerOrchestrationTools(ctx: ToolContext): void {
  const { register, env } = ctx;

  register('edu_route', 'Which playbook and skill fit a task, and why; no model runs', {
    task: z.string().min(1), maxTokens: tokenLimit,
  }, async ({ task }) => {
    const catalog = await buildCatalog({ projectRoot: ctx.brainRoot, globalRoot: eduHomeOf(env), templatesDir: packageTemplatesDir() });
    return JSON.stringify(routeReport(task, catalog));
  });

  register('edu_orchestrate', 'Start a detached orchestration (visible spec and crew job)', {
    goal: z.string().min(1), playbook: z.string().optional(), mode: z.enum(['solo', 'crew']).optional(), maxTokens: tokenLimit,
  }, async ({ goal, playbook, mode }) => {
    // No auto-approval from MCP: every gate waits for a decision naming its requestId.
    const job = await ctx.crew.orchestrate({ goal, playbook, mode });
    const deadline = Date.now() + 60_000;
    let current = job;
    while (!current.specPath && !isTerminalCrewJobStatus(current.status) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250));
      current = await ctx.crew.status(job.id) as typeof job;
    }
    return JSON.stringify({ jobId: job.id, status: current.status, specPath: current.specPath, ...(current.approval ? { requestId: current.approval.requestId } : {}), outcome: current.outcome, verificationSummary: current.verificationSummary });
  });

  register('edu_crew_approve', 'Approve or reject the approval gate a crew job is waiting on (recorded as the host LLM\'s decision)', {
    jobId: z.string().min(1), requestId: z.string().min(1).describe('The requestId of the open gate (edu_orchestrate or edu_crew_status)'), approve: z.boolean(), maxTokens: tokenLimit,
  }, async ({ jobId, requestId, approve }) => JSON.stringify(await ctx.crew.approve(jobId, approve, { by: 'host-llm', requestId, env })));

  register('edu_crew_review', 'Read-only review of a diff or plan by independent CLIs; one merged findings list saying who raised each', {
    base: z.string().optional().describe('Git ref to diff against (default HEAD)'), plan: z.string().optional().describe('A plan or spec file in the workspace, instead of a diff'),
    reviewers: optionalInt(1, 5, 'Panel size (default 2)'), clis: reviewClis, cli: cliIds.optional(), maxTokens: tokenLimit,
  }, async ({ cli, clis, reviewers, base, plan }) => {
    const { summary, ...report } = await ctx.crew.review({ cli, clis, reviewers, base, plan, callerCli: detectCallerCli(process.env, ctx.server.server.getClientVersion()?.name) });
    // The summary leads: a reply cut at maxTokens still starts with the ranked list.
    return JSON.stringify({ summary, ...report });
  }, async () => REVIEW_REPLY_TOKENS);
}
