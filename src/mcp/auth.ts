/**
 * The Bearer token of `edu mcp --http`: EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, at least 32 characters, no whitespace.
 * Tokens are compared in constant time and never appear in an error message or a log line.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

export const MIN_TOKEN_LENGTH = 32;

export interface TokenSource {
  readFile?: (file: string) => Promise<string>;
  /** File mode bits; a token file others can read is refused on POSIX. */
  mode?: (file: string) => Promise<number>;
  platform?: NodeJS.Platform;
}

/** Throws when the token is too short or holds whitespace. The message names the source, never the value. */
export function validateToken(token: string, source: string): string {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`${source} must be at least ${MIN_TOKEN_LENGTH} characters`);
  if (/\s/.test(token)) throw new Error(`${source} must not contain whitespace`);
  return token;
}

/** The configured token, or undefined when neither variable is set. Both set is ambiguous and refused. */
export async function loadToken(env: NodeJS.ProcessEnv, source: TokenSource = {}): Promise<string | undefined> {
  const inline = env.EDU_MCP_TOKEN;
  const file = env.EDU_MCP_TOKEN_FILE?.trim();
  const hasInline = inline !== undefined && inline !== '';
  if (hasInline && file) throw new Error('Set EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, not both');
  if (hasInline) return validateToken(inline, 'EDU_MCP_TOKEN');
  if (!file) return undefined;
  const platform = source.platform ?? process.platform;
  if (platform !== 'win32') {
    const mode = await (source.mode ?? (async (path: string) => (await stat(path)).mode))(file).catch(() => undefined);
    if (mode === undefined) throw new Error('EDU_MCP_TOKEN_FILE cannot be read');
    if (mode & 0o077) throw new Error('EDU_MCP_TOKEN_FILE must be readable only by its owner (chmod 600)');
  }
  let text: string;
  try { text = await (source.readFile ?? (path => readFile(path, 'utf8')))(file); }
  catch { throw new Error('EDU_MCP_TOKEN_FILE cannot be read'); }
  // One trailing line break is how editors and `echo` save a file; anything else is part of the token.
  return validateToken(text.replace(/^\uFEFF/, '').replace(/\r?\n$/, ''), 'EDU_MCP_TOKEN_FILE');
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/** The token an `Authorization: Bearer <token>` header carries, or undefined for any other header. */
export function bearerToken(header: string | string[] | undefined): string | undefined {
  if (typeof header !== 'string') return undefined;
  return /^Bearer ([^\s]+)$/i.exec(header.trim())?.[1];
}

/** Whether two secrets are equal. Hashing first keeps the compare constant-time and length-blind. */
export function secretsMatch(presented: string, expected: string): boolean {
  return timingSafeEqual(digest(presented), digest(expected));
}

/** Whether an Authorization header carries exactly this Bearer token. */
export function bearerMatches(header: string | string[] | undefined, token: string): boolean {
  const presented = bearerToken(header);
  return presented !== undefined && secretsMatch(presented, token);
}
