/**
 * The Bearer token of `edu mcp --http`: EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, at least 32 characters, no whitespace.
 * Tokens are compared in constant time and never appear in an error message or a log line.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { assertOwnerOnlyAcl, type AclReader } from './acl.js';

export const MIN_TOKEN_LENGTH = 32;

/** An open file: what `readOwnerOnlyFile` needs from `fs.promises.FileHandle`. */
export interface SecretFileHandle {
  stat(): Promise<{ mode: number; uid: number; isFile(): boolean }>;
  readFile(options: { encoding: 'utf8' }): Promise<string>;
  close(): Promise<void>;
}

export interface SecretFileOptions {
  platform?: NodeJS.Platform;
  /** Opens the file (tests inject one); default `fs.promises.open` read-only. */
  open?: (file: string, noFollow: boolean) => Promise<SecretFileHandle>;
  /** The owner the file must have on POSIX; default the current user. */
  uid?: number;
  /** Refuse a symlink as the last path component (files Edu writes itself). */
  noFollow?: boolean;
  /** Windows: reads access control lists (tests inject one); default PowerShell Get-Acl. */
  acl?: AclReader;
}

const openReadOnly = (file: string, noFollow: boolean) => open(file, constants.O_RDONLY | (noFollow ? (constants.O_NOFOLLOW ?? 0) : 0));

/**
 * Reads a secret file through one handle: the type, owner and mode checked (fstat) are those of the very file that
 * is read, so swapping the path between check and read changes nothing. On POSIX the file must be a regular file
 * owned by this user and readable only by them. On Windows its access control list must grant access only to the
 * user, SYSTEM and Administrators (checked by path: Windows offers no handle-based check here); a list that cannot
 * be read refuses the file. Returns undefined when the file does not exist.
 */
export async function readOwnerOnlyFile(file: string, label: string, opts: SecretFileOptions = {}): Promise<string | undefined> {
  let handle: SecretFileHandle;
  try { handle = await (opts.open ?? openReadOnly)(file, Boolean(opts.noFollow)); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ELOOP') throw new Error(`${label} must not be a symlink`);
    throw new Error(`${label} cannot be read`);
  }
  try {
    let info: Awaited<ReturnType<SecretFileHandle['stat']>>;
    try { info = await handle.stat(); }
    catch { throw new Error(`${label} cannot be read`); }
    if (!info.isFile()) throw new Error(`${label} must be a regular file`);
    if ((opts.platform ?? process.platform) !== 'win32') {
      const uid = opts.uid ?? process.getuid?.();
      if (uid !== undefined && info.uid !== uid) throw new Error(`${label} must be owned by the user running edu`);
      if (info.mode & 0o077) throw new Error(`${label} must be readable only by its owner (chmod 600)`);
    } else await assertOwnerOnlyAcl([{ path: file, label, directory: false }], opts.acl);
    try { return await handle.readFile({ encoding: 'utf8' }); }
    catch { throw new Error(`${label} cannot be read`); }
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/** Where EDU_MCP_TOKEN_FILE is read from (tests inject the file system). */
export type TokenSource = Omit<SecretFileOptions, 'noFollow'>;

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
  // A token file may be a symlink (secret managers link them); its target is what gets checked and read.
  const text = await readOwnerOnlyFile(file, 'EDU_MCP_TOKEN_FILE', source);
  if (text === undefined) throw new Error('EDU_MCP_TOKEN_FILE cannot be read');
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
