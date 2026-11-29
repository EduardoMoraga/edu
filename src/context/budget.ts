import { readWorkspaceSettings } from '../brain/location.js';

export const DEFAULT_BRIEF_TOKENS = 1500;
export const BRIEF_TOKENS_ENV = 'EDU_BRIEF_TOKENS';

const positiveInt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;

/**
 * The size of the session brief, from one place for the hook, `edu brief` and `edu_brief`: the caller's request
 * (`--budget`, `maxTokens`), then `EDU_BRIEF_TOKENS`, then `brief.budgetTokens` in `<eduRoot>/config.json`, then
 * 1500. A value that is not a positive integer is skipped, so a typo never blocks a session from starting.
 */
export async function resolveBriefBudget(eduRoot: string, env: NodeJS.ProcessEnv, requested?: number): Promise<number> {
  const text = env[BRIEF_TOKENS_ENV]?.trim();
  const fromEnv = text && /^\d+$/.test(text) ? positiveInt(Number(text)) : undefined;
  return positiveInt(requested) ?? fromEnv ?? (await readWorkspaceSettings(eduRoot)).briefBudgetTokens ?? DEFAULT_BRIEF_TOKENS;
}
