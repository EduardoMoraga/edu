import type { Brain } from '../brain/index.js';
import { checksAccepted, loadChecks, runCheck } from './registry.js';

export interface CorrectionOutcome {
  checkId: string;
  note: string;
  /** Null when the note is not in this workspace's brain. */
  title: string | null;
  ok: boolean;
  /** Why it failed: the exit code and the start of its output. Empty when it passed. */
  detail: string;
}

export interface CorrectionReport {
  /** Checks in `checks.json` that carry a `correction`. */
  total: number;
  /** Whether a person accepted the whole check set on this machine. Nothing ran when it did not. */
  accepted: boolean;
  outcomes: CorrectionOutcome[];
  /** `checks.json` could not be read; the message says why. */
  unreadable?: string;
}

const DETAIL_CHARS = 200;

/**
 * Runs the checks that enforce a recorded correction, but only from a set a person accepted on this machine
 * (`edu checks accept`): `checks.json` ships with repositories, and doctor must not run what nobody reviewed.
 */
export async function checkCorrections(options: { globalRoot: string; workspace: string; brain: Pick<Brain, 'read'> }): Promise<CorrectionReport> {
  const { globalRoot, workspace, brain } = options;
  let checks;
  try { checks = await loadChecks(workspace); }
  catch (error) { return { total: 0, accepted: false, outcomes: [], unreadable: error instanceof Error ? error.message : String(error) }; }
  const corrections = checks.filter(check => check.correction !== undefined);
  if (!corrections.length) return { total: 0, accepted: true, outcomes: [] };
  if (!await checksAccepted(globalRoot, workspace, checks)) return { total: corrections.length, accepted: false, outcomes: [] };
  const outcomes: CorrectionOutcome[] = [];
  for (const check of corrections) {
    const note = check.correction!;
    const title = (await brain.read(note))?.meta.title ?? null;
    try {
      const result = await runCheck(check, workspace);
      const output = result.output.replace(/\s+/g, ' ').trim().slice(0, DETAIL_CHARS);
      const reason = result.timedOut ? `timed out after ${check.timeoutMs} ms` : `exit ${result.exitCode ?? 'none'}`;
      outcomes.push({ checkId: check.id, note, title, ok: result.ok, detail: result.ok ? '' : `${reason}${output ? `: ${output}` : ''}` });
    } catch (error) {
      outcomes.push({ checkId: check.id, note, title, ok: false, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return { total: corrections.length, accepted: true, outcomes };
}
