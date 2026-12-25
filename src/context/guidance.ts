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

/** A guidance path that is a symbolic link, or a different file than the one just checked. Names the link, never the target. */
export class InstructionsLinkError extends Error {
  readonly code = 'guidance-symlink' as const;
  constructor(file: string) {
    super(`Refusing to read instructions through a symbolic link: ${file}`);
    this.name = 'InstructionsLinkError';
  }
}

/** Same refusal `identityCore` catches. One class, so either name matches `instanceof`. */
export const GuidanceLinkError = InstructionsLinkError;

export const isGuidanceLinkError = (error: unknown): error is InstructionsLinkError => error instanceof InstructionsLinkError;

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
 * The first `maxBytes` of a regular file, or undefined when the path is missing or not a regular file.
 * A symbolic link throws `InstructionsLinkError` (the same object as `GuidanceLinkError`).
 * `lstat` refuses a link. `O_NOFOLLOW` is POSIX and refuses one swapped in before the open; it is absent on
 * Windows (`?? 0`). `O_NONBLOCK` (POSIX, also `?? 0` on Windows) makes a FIFO or device swapped in after the
 * lstat open at once instead of blocking startup until a writer connects; the `fstat` then refuses it.
 * Regular-file reads ignore that flag. The `fstat` also requires the opened file to be the same device and
 * inode `lstat` saw, so a swap between the check and the open is refused there too.
 */
export async function readGuidanceFile(file: string, maxBytes = GUIDANCE_BYTE_CAP, seams: { afterCheck?: () => Promise<void> } = {}): Promise<string | undefined> {
  let info;
  try { info = await lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw error;
  }
  if (info.isSymbolicLink()) throw new InstructionsLinkError(file);
  if (!info.isFile()) return undefined;
  await seams.afterCheck?.();
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    // O_NONBLOCK: a FIFO swapped in after lstat must not block startup. fstat refuses it. Regular files ignore it.
    fh = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await fh.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw new InstructionsLinkError(file);
    const size = Math.max(0, Math.min(maxBytes, opened.size));
    const buf = Buffer.alloc(size);
    const { bytesRead } = size ? await fh.read(buf, 0, size, 0) : { bytesRead: 0 };
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    if (error instanceof InstructionsLinkError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new InstructionsLinkError(file);
    throw error;
  } finally {
    await fh?.close();
  }
}
