import { readWorkspaceSettings } from '../brain/location.js';

/**
 * Sized on a brain of about 28 decisions and 56 lessons (identity core 400 tokens, four accepted profile notes):
 * 1500 listed 2 decisions and 2 lessons, 2400 lists 6 and 6, 5 and 5 being the least a session start should see.
 * It is a ceiling, so a smaller brain pays only for what it has.
 */
export const DEFAULT_BRIEF_TOKENS = 2400;
export const BRIEF_TOKENS_ENV = 'EDU_BRIEF_TOKENS';

const positiveInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * The size of the session brief, from one place for the hook, `edu brief` and `edu_brief`: the caller's request
 * (`--budget`, `maxTokens`), then `EDU_BRIEF_TOKENS`, then `brief.budgetTokens` in `<eduRoot>/config.json`, then
 * 2400. A value that is not a positive integer is skipped, so a typo never blocks a session from starting.
 */
export async function resolveBriefBudget(eduRoot: string, env: NodeJS.ProcessEnv, requested?: number): Promise<number> {
  const text = env[BRIEF_TOKENS_ENV]?.trim();
  const fromEnv = text && /^\d+$/.test(text) ? positiveInt(Number(text)) : undefined;
  return positiveInt(requested) ?? fromEnv ?? (await readWorkspaceSettings(eduRoot)).briefBudgetTokens ?? DEFAULT_BRIEF_TOKENS;
}
