/**
 * The Bearer token of `edu mcp --http`: EDU_MCP_TOKEN or EDU_MCP_TOKEN_FILE, at least 32 characters, no whitespace.
 * Tokens are compared in constant time and never appear in an error message or a log line.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { assertOwnerOnlyAcl, type AclReader } from './acl.js';

export const MIN_TOKEN_LENGTH = 32;

/** An open file: what `readOwnerOnlyFile` needs from `fs.promises.FileHandle`. */
export interface SecretFileHandle {
  stat(): Promise<{ mode: number; uid: number; dev: number; ino: number; isFile(): boolean }>;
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
  /** With `noFollow`: the path's own status, not following a link (tests inject one); default `fs.promises.lstat`. */
  lstat?: (file: string) => Promise<{ dev: number; ino: number; isSymbolicLink(): boolean }>;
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
 *
 * With `noFollow`, a symlink is refused on every platform: `lstat` refuses one at the path, and the opened file must
 * be the very file that `lstat` saw (same device and inode), which catches one swapped in before the open. O_NOFOLLOW
 * adds the same refusal at the open where it exists (POSIX; it is 0 on Windows).
 */
export async function readOwnerOnlyFile(file: string, label: string, opts: SecretFileOptions = {}): Promise<string | undefined> {
  let checked: { dev: number; ino: number } | undefined;
  if (opts.noFollow) {
    try {
      const info = await (opts.lstat ?? lstat)(file);
      if (info.isSymbolicLink()) throw new Error(`${label} must not be a symlink`);
      checked = info;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return undefined;
      if (code === undefined) throw error;
      throw new Error(`${label} cannot be read`);
    }
  }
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
    if (checked && (info.dev !== checked.dev || info.ino !== checked.ino)) throw new Error(`${label} changed while it was opened (a symlink swapped in?); refusing it`);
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

/**
 * A secret from `NAME` or `NAME_FILE`, or undefined when neither is set (both set is ambiguous and refused). A file
 * is read like a token file: owner-only, and it may be a symlink (secret managers link them); one trailing line
 * break is dropped. `validate` checks the value and names the source, never the value.
 */
export async function loadSecret(env: NodeJS.ProcessEnv, name: string, validate: (value: string, source: string) => string, source: TokenSource = {}): Promise<string | undefined> {
  const inline = env[name];
  const file = env[`${name}_FILE`]?.trim();
  const hasInline = inline !== undefined && inline !== '';
  if (hasInline && file) throw new Error(`Set ${name} or ${name}_FILE, not both`);
  if (hasInline) return validate(inline, name);
  if (!file) return undefined;
  const text = await readOwnerOnlyFile(file, `${name}_FILE`, source);
  if (text === undefined) throw new Error(`${name}_FILE cannot be read`);
  // One trailing line break is how editors and `echo` save a file; anything else is part of the secret.
  return validate(text.replace(/^\uFEFF/, '').replace(/\r?\n$/, ''), `${name}_FILE`);
}

/** The configured token, or undefined when neither variable is set. Both set is ambiguous and refused. */
export function loadToken(env: NodeJS.ProcessEnv, source: TokenSource = {}): Promise<string | undefined> {
  return loadSecret(env, 'EDU_MCP_TOKEN', validateToken, source);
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
