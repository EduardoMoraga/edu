/**
 * MCP_INSTRUCTIONS: the working rules a client receives in `initialize` (the server `instructions` field), so a
 * remote host knows how to use the brain before its first tool call. They come from `--instructions <file>` or the
 * workspace's `.edu/EDU.md`, bounded to a token budget and cut at a line boundary.
 */
import { isGuidanceLinkError, readGuidanceFile, stripHiddenInstructionChars } from '../context/guidance.js';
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
}

/** The bounded instructions, or undefined when there is no file or it is empty. A missing explicit file throws. */
export async function loadInstructions(source: InstructionsSource): Promise<string | undefined> {
  const file = source.explicit ?? source.fallback;
  if (!file) return undefined;
  let text: string | undefined;
  try { text = await readGuidanceFile(file); }
  catch (error) {
    if (isGuidanceLinkError(error)) throw error;
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  if (text === undefined) {
    if (source.explicit) throw new Error(`--instructions file cannot be read: ${source.explicit}`);
    return undefined;
  }
  const clean = stripHiddenInstructionChars(text).replace(/\r\n/g, '\n').trim();
  return clean ? boundInstructions(clean, source.budget) : undefined;
}
