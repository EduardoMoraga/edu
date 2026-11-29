import type { Brain } from '../brain/index.js';
import { DEFAULT_BRIEF_TOKENS } from './budget.js';
import { buildBriefContext, type ContextOptions } from './pack.js';

/** Session-start digest with identity, current work, lessons, episodes, and a recall pointer. */
export async function brief(brain: Brain, budgetTokens = DEFAULT_BRIEF_TOKENS, opts: ContextOptions = {}): Promise<string> {
  return (await buildBriefContext(brain, budgetTokens, { ...opts, trackUsage: opts.trackUsage ?? false })).text;
}
