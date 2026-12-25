/**
 * Text Edu places in a model's instructions: `.edu/EDU.md` and `--instructions`.
 * A brain is often a Git checkout, so this file may be a symlink planted upstream. Following it would copy
 * the target (a key, a password file) into every client's context. The read also stops at a byte cap so a
 * multi-gigabyte file cannot be slurped before the token budget cuts it.
 */
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';

/** Enough for the instruction token budget, and for the identity core at the top of EDU.md. */
export const GUIDANCE_BYTE_CAP = 64 * 1024;

/**
 * Bidi overrides and zero-width characters that hide text from a person reading EDU.md.
 * Marks used by real right-to-left writing (LRM, RLM) are left in place.
 */
const HIDDEN_INSTRUCTION_CHARS = /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]/gu;

export class GuidanceLinkError extends Error {
  readonly code = 'guidance-symlink' as const;
  constructor(file: string) {
    super(`Refusing to read a symbolic link: ${file}`);
    this.name = 'GuidanceLinkError';
  }
}

export const isGuidanceLinkError = (error: unknown): error is GuidanceLinkError => error instanceof GuidanceLinkError;

export function stripHiddenInstructionChars(text: string): string {
  return text.replace(HIDDEN_INSTRUCTION_CHARS, '');
}

/**
 * The first `maxBytes` of a regular file, or undefined when the path is missing or not a file.
 * A symbolic link throws. `O_NOFOLLOW` keeps a swap-to-symlink between the check and the read from being followed.
 */
export async function readGuidanceFile(file: string, maxBytes = GUIDANCE_BYTE_CAP): Promise<string | undefined> {
  let info;
  try { info = await lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (info.isSymbolicLink()) throw new GuidanceLinkError(file);
  if (!info.isFile()) return undefined;
  const cap = Math.max(0, Math.min(maxBytes, info.size));
  const fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!cap) return '';
    const buf = Buffer.alloc(cap);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new GuidanceLinkError(file);
    throw error;
  } finally {
    await fh.close();
  }
}
