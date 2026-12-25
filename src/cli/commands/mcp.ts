/**
 * `edu mcp`: serve one workspace's brain over stdio (default) or Streamable HTTP (`--http` / `--remote`).
 *
 * `--project` pins a workspace for hosts outside any project (Hermes on Telegram, launchd services);
 * `--home` and `--profile personal|cheil` pin the Edu home and profile for hosts that strip the environment
 * (Codex). EDU_PROJECT, EDU_HOME and EDU_MCP_PROFILE do the same for hosts that pass environment.
 */
import { Option, type Command } from 'commander';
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
  const mcp = program.commands.find((c) => c.name() === 'mcp') ?? program.command('mcp');
  const group = (title: string, flags: string, description: string) => new Option(flags, description).helpGroup(title);
  mcp
    .description('serve the brain over MCP: stdio (default) or Streamable HTTP (--http)')
    .addOption(group('Workspace & profile:', '--project <name|path>', 'serve this workspace: registry name, agent name, path, or "global" (env EDU_PROJECT)'))
    .addOption(group('Workspace & profile:', '--profile <value>', 'repeatable: tool surface full|memory (env EDU_MCP_PROFILE) and/or session profile personal|cheil, which must match the home').argParser(collectProfile))
    .addOption(group('Workspace & profile:', '--home <path>', 'Edu home to serve (sets EDU_HOME for this server; for hosts that strip the environment)'))
    .addOption(group('Workspace & profile:', '--instructions <path>', 'MCP server instructions file (default with --http: the workspace EDU.md)'))
    .addOption(group('HTTP server:', '--http', 'serve Streamable HTTP instead of stdio (loopback, read-only by default)'))
    .addOption(group('HTTP server:', '--remote <host>', 'serve Streamable HTTP on <host> (shorthand for --http --host <host> --allow-remote; read-only by default, needs EDU_MCP_TOKEN/EDU_MCP_TOKEN_FILE or --oauth --oauth-issuer off loopback; refuses 0.0.0.0/::)'))
    .addOption(group('HTTP server:', '--host <ip>', 'HTTP bind address (default 127.0.0.1; non-loopback needs --allow-remote and EDU_MCP_TOKEN/EDU_MCP_TOKEN_FILE or --oauth --oauth-issuer)'))
    .addOption(group('HTTP server:', '--port <n>', 'HTTP port (default 8787)'))
    .addOption(group('HTTP server:', '--allow-remote', 'allow a non-loopback bind; needs EDU_MCP_TOKEN/EDU_MCP_TOKEN_FILE or --oauth --oauth-issuer'))
    .addOption(group('HTTP server:', '--allow-cheil-http', 'allow --http on a cheil profile (refused by default)'))
    .addOption(group('Access policy:', '--readonly', 'block every tool that changes memory or starts agents (default with --http)'))
    .addOption(group('Access policy:', '--readwrite', 'allow memory writes over --http'))
    .addOption(group('Access policy:', '--write-folders <csv>', 'with --readwrite: brain-relative folders writes must stay in, e.g. 2-episodic,3-transitive (env EDU_MCP_WRITE_FOLDERS)'))
    .addHelpText('after', [
      '',
      'Examples:',
      '  $ edu mcp                         local stdio (default)',
      '  $ edu mcp --http                  loopback HTTP, read-only (127.0.0.1:8787)',
      '  $ edu mcp --remote <tailscale-ip> remote HTTP, read-only (needs EDU_MCP_TOKEN/EDU_MCP_TOKEN_FILE or --oauth --oauth-issuer)',
    ].join('\n'))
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
