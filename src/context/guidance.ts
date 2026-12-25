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
 * Characters that can hide text from a person reading EDU.md.
 * Kept: LRM and RLM, and one ZWNJ (U+200C, Persian and Indic) or ZWJ (U+200D, emoji sequences).
 * A run of two or more ZWNJ/ZWJ characters is removed; a single one between letters or emoji stays.
 * Stripped: soft hyphen (U+00AD), Hangul fillers (U+115F, U+1160, U+3164, U+FFA0), bidi overrides
 * and isolates, the Arabic letter mark, word joiner and invisible operators (U+2060–U+2064), BOM,
 * zero-width space, Unicode tags (U+E0000–U+E007F), and supplementary variation selectors
 * (U+E0100–U+E01EF).
 */
function isHiddenInstructionChar(code: number): boolean {
  return code === 0x00ad
    || code === 0x061c
    || code === 0x115f
    || code === 0x1160
    || code === 0x200b
    || code === 0x3164
    || code === 0xffa0
    || (code >= 0x202a && code <= 0x202e)
    || (code >= 0x2060 && code <= 0x2064)
    || (code >= 0x2066 && code <= 0x2069)
    || code === 0xfeff
    || (code >= 0xe0000 && code <= 0xe007f)
    || (code >= 0xe0100 && code <= 0xe01ef);
}

const isJoiner = (code: number) => code === 0x200c || code === 0x200d;

export class GuidanceLinkError extends Error {
  readonly code = 'guidance-symlink' as const;
  constructor(file: string) {
    super(`Refusing to read a symbolic link: ${file}`);
    this.name = 'GuidanceLinkError';
  }
}

export const isGuidanceLinkError = (error: unknown): error is GuidanceLinkError => error instanceof GuidanceLinkError;

export function stripHiddenInstructionChars(text: string): string {
  let kept = '';
  let pendingJoiner = '';
  let joinerRun = 0;
  const flushJoiners = () => {
    if (joinerRun === 1) kept += pendingJoiner;
    pendingJoiner = '';
    joinerRun = 0;
  };
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === undefined || isHiddenInstructionChar(code)) continue;
    if (isJoiner(code)) {
      if (joinerRun === 0) pendingJoiner = char;
      joinerRun += 1;
      continue;
    }
    flushJoiners();
    kept += char;
  }
  flushJoiners();
  return kept;
}

/**
 * The first `maxBytes` of a regular file, or undefined when the path is missing or not a file.
 * A symbolic link throws. `O_NOFOLLOW` is a POSIX open flag: it stops a swap-to-symlink between
 * the check and the read from being followed. Windows has no such flag; the `lstat` above is the check there.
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
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    if (!cap) return '';
    const buf = Buffer.alloc(cap);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new GuidanceLinkError(file);
    throw error;
  } finally {
    await fh?.close();
  }
}
