/**
 * Turns `edu mcp` flags into a stdio or HTTP launch. Kept apart from Commander so every rule is testable:
 *
 * - `--home <path>` pins EDU_HOME for the server, for hosts that strip the environment (Codex);
 * - `--profile` takes a tool surface (`full|memory`) and/or a session profile (`personal|cheil`), repeatable;
 *   a session profile must match the home's `profile.json`, or the server refuses to start;
 * - `--http` defaults to read-only; `--readwrite` opts in to writes, `--write-folders` confines them;
 * - HTTP-only flags without `--http` are refused rather than ignored.
 */
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { HttpServerOptions, ServedProfile } from './http.js';
import { parseWriteFolders, type ToolPolicy } from './policy.js';
import type { StdioOptions } from './stdio.js';

export interface McpFlags {
  project?: string;
  /** Every `--profile` value, in order. */
  profile?: string[];
  home?: string;
  http?: boolean;
  /** Shorthand for `--http --host <host> --allow-remote` (still `--readonly`, still needs a token off loopback). */
  remote?: string;
  host?: string;
  port?: string;
  allowRemote?: boolean;
  readonly?: boolean;
  readwrite?: boolean;
  writeFolders?: string;
  allowCheilHttp?: boolean;
  instructions?: string;
  corsOrigin?: string;
}

export type ProfileId = ServedProfile['id'];

export type McpLaunch =
  | { transport: 'stdio'; env: NodeJS.ProcessEnv; expectedProfile?: ProfileId; options: StdioOptions; instructionsPath?: string }
  | { transport: 'http'; env: NodeJS.ProcessEnv; expectedProfile?: ProfileId; options: Omit<HttpServerOptions, 'profile' | 'isForeignPath'> };

/** Throws when `--profile personal|cheil` names another profile than the home's own. */
export function assertExpectedProfile(profile: ServedProfile, expected: ProfileId | undefined): void {
  if (expected && profile.id !== expected) throw new Error(`--profile ${expected} does not match the ${profile.id} profile of ${profile.home}; refusing to serve another profile's brain`);
}

/** Commander collector for a repeatable `--profile`. */
export const collectProfile = (value: string, previous: string[] | undefined): string[] => [...(previous ?? []), value];

/** Splits `--profile` values into the tool surface and the session profile; conflicting values are refused. */
export function parseProfileFlags(values: readonly string[] = []): { toolProfile?: 'full' | 'memory'; sessionProfile?: ProfileId } {
  let toolProfile: 'full' | 'memory' | undefined;
  let sessionProfile: ProfileId | undefined;
  for (const raw of values) {
    const value = raw.trim();
    if (value === 'full' || value === 'memory') {
      if (toolProfile && toolProfile !== value) throw new Error(`--profile ${toolProfile} and --profile ${value} conflict; pick one tool surface`);
      toolProfile = value;
    } else if (value === 'personal' || value === 'cheil') {
      const id: ProfileId = value;
      if (sessionProfile && sessionProfile !== id) throw new Error(`--profile ${sessionProfile} and --profile ${id} conflict; one server serves one profile`);
      sessionProfile = id;
    } else {
      throw new Error(`Unknown --profile value "${raw}": use full|memory (tool surface) or personal|cheil (session profile)`);
    }
  }
  return { ...(toolProfile ? { toolProfile } : {}), ...(sessionProfile ? { sessionProfile } : {}) };
}

/** The environment with EDU_HOME pinned to `--home` (`~/` expands; relative paths resolve from `cwd`). */
export function pinHome(env: NodeJS.ProcessEnv, home: string | undefined, cwd: string): NodeJS.ProcessEnv {
  const wanted = home?.trim();
  if (home !== undefined && !wanted) throw new Error('--home needs a path');
  if (!wanted) return env;
  const user = env.HOME || env.USERPROFILE || homedir();
  const path = wanted === '~' ? user : wanted.startsWith('~/') || wanted.startsWith('~\\') ? join(user, wanted.slice(2)) : isAbsolute(wanted) ? wanted : resolve(cwd, wanted);
  return { ...env, EDU_HOME: resolve(path) };
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`--port must be an integer from 1 to 65535, got "${value}"`);
  return port;
}

/**
 * The tool policy: `--http` is read-only unless `--readwrite`; stdio keeps every tool unless a flag asks otherwise.
 * EDU_MCP_WRITE_FOLDERS applies only to a read-write server.
 */
export function resolvePolicy(flags: Pick<McpFlags, 'http' | 'remote' | 'readonly' | 'readwrite' | 'writeFolders'>, env: NodeJS.ProcessEnv): ToolPolicy | undefined {
  if (flags.readonly && flags.readwrite) throw new Error('Pass --readonly or --readwrite, not both');
  const http = Boolean(flags.http || flags.remote !== undefined);
  const readonly = flags.readwrite ? false : flags.readonly ? true : http;
  if (flags.writeFolders !== undefined && readonly) throw new Error('--write-folders needs --readwrite: a read-only server writes nothing');
  const rawFolders = flags.writeFolders ?? (readonly ? undefined : env.EDU_MCP_WRITE_FOLDERS?.trim() || undefined);
  const writeFolders = rawFolders === undefined ? undefined : parseWriteFolders(rawFolders);
  if (!http && !flags.readonly && !flags.readwrite && !writeFolders) return undefined;
  return { readonly, ...(writeFolders ? { writeFolders } : {}) };
}

/** Characters no plain hostname or IP literal has: credentials, path, query, fragment, whitespace, control. */
const NOT_AN_AUTHORITY = /[@/\\?#\s\p{Cc}]/u;

function splitScopedIpv6(value: string): { addr: string; zone?: string } | undefined {
  if (isIP(value) !== 6) return undefined;
  const parts = value.split('%');
  if (parts.length > 2) return undefined;
  const addr = parts[0]!;
  if (isIP(addr) !== 6) return undefined;
  if (parts.length === 1) return { addr };
  const zone = parts[1]!;
  if (!zone || /[:%[\]]/.test(zone)) return undefined;
  return { addr, zone };
}

function hasEmbeddedPort(host: string): boolean {
  const bracketPort = /^\[([^[\]]+)\]:(.+)$/.exec(host);
  if (bracketPort) return splitScopedIpv6(bracketPort[1]!) !== undefined;
  if (host.includes('[') || host.includes(']') || host.includes('%')) return false;
  return isIP(host) !== 6 && host.includes(':');
}

function isInvalidRemoteHost(host: string): boolean {
  if (NOT_AN_AUTHORITY.test(host)) return true;
  if (host.includes('[') || host.includes(']')) {
    const bracketed = /^\[([^[\]]+)\]$/.exec(host);
    return !bracketed || splitScopedIpv6(bracketed[1]!) === undefined;
  }
  if (host.includes('%')) return splitScopedIpv6(host) === undefined;
  return false;
}

function isWildcardHost(host: string): boolean {
  const bare = host.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  const addr = bare.includes('%') ? bare.slice(0, bare.indexOf('%')) : bare;
  if (addr === '0.0.0.0' || addr === '::') return true;
  try {
    const normalized = new URL(isIP(addr) === 6 ? `http://[${addr}]` : `http://${addr}`).hostname;
    return normalized === '0.0.0.0' || normalized === '[::]' || normalized === '[::ffff:0:0]';
  } catch {
    return false;
  }
}

export function resolveMcpLaunch(flags: McpFlags, base: { cwd: string; env: NodeJS.ProcessEnv }): McpLaunch {
  const { toolProfile, sessionProfile } = parseProfileFlags(flags.profile);
  const env = pinHome(base.env, flags.home, base.cwd);
  let remoteHost: string | undefined;
  if (flags.remote !== undefined) {
    remoteHost = flags.remote.trim();
    if (!remoteHost) throw new Error('--remote needs a host address, e.g. your Tailscale IP');
    if (flags.host !== undefined) throw new Error('Pass --remote <host> or --host <ip>, not both');
    if (NOT_AN_AUTHORITY.test(remoteHost)) throw new Error(`--remote takes a plain host or IP address (got "${remoteHost}")`);
    if (hasEmbeddedPort(remoteHost)) throw new Error(`--remote takes a host without a port (got "${remoteHost}"); pass --port <n> separately`);
    if (isInvalidRemoteHost(remoteHost)) throw new Error(`--remote takes a plain host or IP address (got "${remoteHost}")`);
    if (isWildcardHost(remoteHost)) throw new Error(`--remote refuses wildcard address "${remoteHost}"; bind a specific address (e.g. your Tailscale IP), or pass --http --host ${remoteHost} --allow-remote explicitly`);
    if (remoteHost.startsWith('[') && remoteHost.endsWith(']')) remoteHost = remoteHost.slice(1, -1);
  }
  const http = Boolean(flags.http || remoteHost);
  const host = remoteHost ?? flags.host;
  const allowRemote = Boolean(flags.allowRemote || remoteHost);
  const policy = resolvePolicy({ ...flags, http }, env);
  if (!http) {
    const httpOnly = ([['--host', flags.host], ['--port', flags.port], ['--allow-remote', flags.allowRemote], ['--allow-cheil-http', flags.allowCheilHttp], ['--cors-origin', flags.corsOrigin]] as const)
      .filter(([, value]) => value !== undefined && value !== false).map(([name]) => name);
    if (httpOnly.length) throw new Error(`${httpOnly.join(', ')} ${httpOnly.length === 1 ? 'needs' : 'need'} --http`);
    return {
      transport: 'stdio', env,
      ...(sessionProfile ? { expectedProfile: sessionProfile } : {}),
      ...(flags.instructions ? { instructionsPath: resolve(base.cwd, flags.instructions) } : {}),
      options: { cwd: base.cwd, env, project: flags.project, toolProfile, ...(policy ? { policy } : {}) },
    };
  }
  return {
    transport: 'http', env,
    ...(sessionProfile ? { expectedProfile: sessionProfile } : {}),
    options: {
      cwd: base.cwd, env, project: flags.project, toolProfile, policy: policy!,
      ...(host !== undefined ? { host } : {}),
      ...(flags.port !== undefined ? { port: parsePort(flags.port) } : {}),
      allowRemote, allowCheilHttp: Boolean(flags.allowCheilHttp),
      ...(remoteHost ? { remoteFlag: '--remote' as const } : {}),
      ...(flags.instructions ? { instructionsPath: resolve(base.cwd, flags.instructions) } : {}),
      ...(flags.corsOrigin !== undefined ? { corsOrigin: flags.corsOrigin } : {}),
    },
  };
}
