/** Crew-worker environment markers, free of imports so lazy CLI commands can check them without loading the crew. */

/** The brain root a dispatcher pins for its worker. */
export const CREW_BRAIN_ENV = 'EDU_CREW_BRAIN';

/** A crew worker (or any agent it starts) carries EDU_CREW_JOB or the legacy ALBERT_CREW_JOB; it may never approve anything. */
export function isCrewWorker(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.EDU_CREW_JOB?.trim() || env.ALBERT_CREW_JOB?.trim());
}
