/**
 * MCP_INSTRUCTIONS: the working rules a client receives in `initialize` (the server `instructions` field), so a
 * remote host knows how to use the brain before its first tool call. They come from `--instructions <file>` or the
 * workspace's `.edu/EDU.md`, bounded to a token budget and cut at a line boundary.
 */
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { estimateTokens, truncateToTokens } from '../context/tokens.js';

/** Hosts put server instructions in the model's context on every turn; keep them short. */
export const INSTRUCTIONS_TOKEN_BUDGET = 1200;
/** Read at most this much: the token budget cuts far sooner, and a huge file is never slurped. */
export const INSTRUCTIONS_BYTE_CAP = 64 * 1024;

const MARKER = '\n\n[Instructions truncated; read the rest with edu_brief.]';

/** The text cut at the last whole line that fits with the truncation marker; a single oversized line is cut inside. */
export function boundInstructions(text: string, budget = INSTRUCTIONS_TOKEN_BUDGET): string {
  if (estimateTokens(text) <= budget) return text;
  const room = budget - estimateTokens(MARKER);
  if (room <= 0) return truncateToTokens(text, budget);
  const lines = text.split('\n');
  let kept = 0;
  let spent = 0;
  for (const line of lines) {
    const cost = estimateTokens(`${line}\n`);
    if (spent + cost > room) break;
    spent += cost;
    kept++;
  }
  const head = kept ? lines.slice(0, kept).join('\n').trimEnd() : truncateToTokens(lines[0]!, room);
  return `${head}${MARKER}`;
}

export interface InstructionsSource {
  /** `--instructions <file>`: must exist. */
  explicit?: string;
  /** The workspace's EDU.md: optional. */
  fallback?: string;
  budget?: number;
}

/** An instructions path that is a symbolic link; it names the link, never the target or its contents. */
export class InstructionsLinkError extends Error {
  constructor(file: string) {
    super(`Refusing to read instructions through a symbolic link: ${file}`);
    this.name = 'InstructionsLinkError';
  }
}

/**
 * The first bytes of a regular file, never through a symbolic link: a brain is often a Git checkout, and an
 * `EDU.md` linked to a key or password file must not become server instructions. The `lstat` refuses a link;
 * `O_NOFOLLOW` (POSIX) also refuses one swapped in before the open. Undefined when missing or not a regular file.
 */
export async function readInstructionsFile(file: string, maxBytes = INSTRUCTIONS_BYTE_CAP, seams: { afterCheck?: () => Promise<void> } = {}): Promise<string | undefined> {
  let info;
  try { info = await lstat(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw error;
  }
  if (info.isSymbolicLink()) throw new InstructionsLinkError(file);
  if (!info.isFile()) return undefined;
  await seams.afterCheck?.();
  let handle;
  try {
    // O_NOFOLLOW is undefined on Windows; there the lstat above is the check, and the fstat below catches a file
    // swapped (for a link to elsewhere) between the lstat and the open: the opened file must be the one checked.
    // O_NONBLOCK (POSIX): a FIFO or device swapped in after the lstat opens at once instead of blocking startup
    // until a writer connects; the fstat below then refuses it. Regular-file reads ignore the flag.
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw new InstructionsLinkError(file);
    const size = Math.max(0, Math.min(maxBytes, opened.size));
    const buffer = Buffer.alloc(size);
    const { bytesRead } = size ? await handle.read(buffer, 0, size, 0) : { bytesRead: 0 };
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new InstructionsLinkError(file);
    throw error;
  } finally {
    await handle?.close();
  }
}

/**
 * The bounded instructions, or undefined when there is no file or it is empty. A missing or unreadable explicit
 * file throws; a symbolic link throws for either source, so HTTP startup fails closed.
 */
export async function loadInstructions(source: InstructionsSource): Promise<string | undefined> {
  const file = source.explicit ?? source.fallback;
  if (!file) return undefined;
  let text: string | undefined;
  try { text = await readInstructionsFile(file); }
  catch (error) {
    if (error instanceof InstructionsLinkError) throw error;
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    throw error;
  }
  if (text === undefined) {
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    return undefined;
  }
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  return clean ? boundInstructions(clean, source.budget) : undefined;
}
