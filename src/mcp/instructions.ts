/**
 * MCP_INSTRUCTIONS: the working rules a client receives in `initialize` (the server `instructions` field), so a
 * remote host knows how to use the brain before its first tool call. They come from `--instructions <file>` or the
 * workspace's `.edu/EDU.md`, bounded to a token budget and cut at a line boundary.
 *
 * The file is opened once, without following a symlink in its last component, and read only if that very handle is
 * a regular file: a FIFO, device or directory placed there cannot hang or redirect the server. Where the platform has
 * no O_NOFOLLOW (Windows), the path is checked with lstat first (no symlink or junction, a regular file) and the
 * opened handle must be that same file.
 */
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { estimateTokens, truncateToTokens } from '../context/tokens.js';

/** Hosts put server instructions in the model's context on every turn; keep them short. */
export const INSTRUCTIONS_TOKEN_BUDGET = 1200;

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
  /** Tests: the platform's O_NOFOLLOW flag; null stands for a platform without one (Windows). */
  noFollowFlag?: number | null;
}

/** The bounded instructions, or undefined when there is no file or it is empty. A missing explicit file throws. */
export async function loadInstructions(source: InstructionsSource): Promise<string | undefined> {
  const file = source.explicit ?? source.fallback;
  if (!file) return undefined;
  const label = source.explicit ? '--instructions file' : 'EDU.md';
  const noFollow = source.noFollowFlag === undefined ? constants.O_NOFOLLOW : source.noFollowFlag ?? undefined;
  const unreadable = (error: unknown) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ELOOP') return new Error(`${label} must not be a symlink: ${file}`);
    if (source.explicit) return new Error(`--instructions file cannot be read: ${source.explicit}`);
    return code === 'ENOENT' ? undefined : error;
  };
  // Without O_NOFOLLOW the open would follow a link, so the path itself is checked first.
  let checked: Awaited<ReturnType<typeof lstat>> | undefined;
  if (noFollow === undefined) {
    try { checked = await lstat(file); }
    catch (error) { const refusal = unreadable(error); if (refusal === undefined) return undefined; throw refusal; }
    if (checked.isSymbolicLink()) throw new Error(`${label} must not be a symlink: ${file}`);
    if (!checked.isFile()) throw new Error(`${label} must be a regular file: ${file}`);
  }
  let handle: Awaited<ReturnType<typeof open>>;
  // O_NONBLOCK: opening a FIFO must not wait for a writer; the regular-file check below then refuses it.
  try { handle = await open(file, constants.O_RDONLY | (noFollow ?? 0) | (constants.O_NONBLOCK ?? 0)); }
  catch (error) { const refusal = unreadable(error); if (refusal === undefined) return undefined; throw refusal; }
  let text: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile()) throw new Error(`${label} must be a regular file: ${file}`);
    // The file checked by path must be the file opened: a swap in between is refused.
    if (checked && (opened.dev !== checked.dev || opened.ino !== checked.ino)) throw new Error(`${label} changed while it was opened: ${file}`);
    text = await handle.readFile({ encoding: 'utf8' });
  } finally { await handle.close().catch(() => undefined); }
  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  return clean ? boundInstructions(clean, source.budget) : undefined;
}
