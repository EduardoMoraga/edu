/**
 * `edu mcp` options: serve one workspace's brain over stdio (default) or Streamable HTTP (`--http`).
 *
 * The `mcp` command itself is declared with the other integrations; this module adds its options and takes over
 * its action. `--project` pins a workspace for hosts outside any project (Hermes on Telegram, launchd services);
 * `--home` and `--profile personal|cheil` pin the Edu home and profile for hosts that strip the environment
 * (Codex). EDU_PROJECT, EDU_HOME and EDU_MCP_PROFILE do the same for hosts that pass environment.
 */
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { action } from '../kit.js';
import { assertExpectedProfile, collectProfile, resolveMcpLaunch, type McpFlags } from '../../mcp/launch.js';
import { loadSessionProfile, pathBelongsToOtherProfile, type Profile } from '../../profile/profile.js';

/**
 * The HTTP server's path guard: a physical path that belongs to another profile (e.g. `C:\Cheil` for personal).
 * The server checks paths as spelled and as the file system resolves them (Windows short names such as RUNNER~1,
 * junctions, symlinks), so the profile's own home and brain are recognized in both forms too. They name the same
 * folders, so the guard admits nothing new: a path is foreign only when it is foreign to both forms.
 */
export async function profilePathGuard(profile: Profile, physical?: (path: string) => Promise<string>): Promise<(physicalPath: string) => boolean> {
  const resolvePhysical = physical ?? (await import('../../mcp/http.js')).physicalPath;
  const resolved = { ...profile, home: await resolvePhysical(profile.home), brain: await resolvePhysical(profile.brain) } as Profile;
  return physicalPath => pathBelongsToOtherProfile(profile, physicalPath) && pathBelongsToOtherProfile(resolved, physicalPath);
}

export function registerMcpProject(program: Command, ctx: CliContext): void {
  const mcp = program.commands.find((c) => c.name() === 'mcp');
  if (!mcp) throw new Error('The mcp command must be registered before its --project option');
  mcp
    .description('serve the brain over MCP: stdio (default) or Streamable HTTP (--http)')
    .option('--project <name|path>', 'serve this workspace: registry name, agent name, path, or "global" (env EDU_PROJECT)')
    .option('--profile <value>', 'repeatable: tool surface full|memory (env EDU_MCP_PROFILE) and/or session profile personal|cheil, which must match the home', collectProfile)
    .option('--home <path>', 'Edu home to serve (sets EDU_HOME for this server; for hosts that strip the environment)')
    .option('--http', 'serve Streamable HTTP instead of stdio (read-only by default)')
    .option('--host <ip>', 'HTTP bind address (default 127.0.0.1; non-loopback needs --allow-remote and a token)')
    .option('--port <n>', 'HTTP port (default 8787)')
    .option('--allow-remote', 'allow a non-loopback bind; requires EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE')
    .option('--readonly', 'block every tool that changes memory or starts agents (default with --http)')
    .option('--readwrite', 'allow memory writes over --http')
    .option('--write-folders <csv>', 'with --readwrite: brain-relative folders writes must stay in, e.g. 2-episodic,3-transitive (env EDU_MCP_WRITE_FOLDERS)')
    .option('--allow-cheil-http', 'allow --http on a cheil profile (refused by default)')
    .option('--cors-origin <origin>', 'with --http: let one browser origin call the server, e.g. https://app.example (never *)')
    .option('--instructions <path>', 'MCP server instructions file (default with --http: the workspace EDU.md)')
    .action(
      action<McpFlags>(ctx, async ({ g, opts }) => {
        const launch = resolveMcpLaunch(opts, { cwd: g.cwd, env: { ...ctx.env, HOME: ctx.env.HOME ?? ctx.home } });
        // HTTP always knows its profile (the cheil guard needs it); stdio reads it only to check --profile.
        const profile = launch.transport === 'http' || launch.expectedProfile ? await loadSessionProfile({ env: launch.env }) : undefined;
        if (profile) assertExpectedProfile(profile, launch.expectedProfile);
        if (launch.transport === 'stdio') {
          const { loadInstructions } = await import('../../mcp/instructions.js');
          const instructions = launch.instructionsPath ? await loadInstructions({ explicit: launch.instructionsPath }) : undefined;
          const { runStdioServer } = await import('../../mcp/stdio.js');
          await runStdioServer({ ...launch.options, ...(instructions ? { instructions } : {}) });
          return;
        }
        const { startHttpServer } = await import('../../mcp/http.js');
        if (!profile) throw new Error('HTTP MCP needs the session profile of the served home');
        const running = await startHttpServer({ ...launch.options, profile, isForeignPath: await profilePathGuard(profile) });
        const policy = launch.options.policy;
        const access = policy.readonly ? 'read-only' : policy.writeFolders?.length ? `read-write (${policy.writeFolders.join(', ')})` : 'read-write';
        ctx.err(`Edu MCP over HTTP: ${running.url} · ${access} · profile ${running.profile.id}`);
        const stop = () => { void running.close(); };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      }),
    );
}
