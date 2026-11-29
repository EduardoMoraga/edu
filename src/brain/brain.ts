/**
 * `openBrain`: one brain over its locations (project first, then global). The methods come in cohesive groups built
 * on a shared core (brain-core.ts): writes and the note lifecycle (brain-write.ts), recall and lookup
 * (brain-recall.ts), learning and maintenance (brain-maintain.ts) and canonical review (brain-canonical.ts).
 * Every method that mutates the brain runs inside its agent's turn (note-lock.ts).
 */
import type { AgentId } from '../core/agent.js';
import type { BrainLocation } from '../core/contracts.js';
import { canonicalMethods } from './brain-canonical.js';
import { createBrainCore, pathExists } from './brain-core.js';
import { maintainMethods } from './brain-maintain.js';
import { recallMethods } from './brain-recall.js';
import type { Brain } from './brain-types.js';
import { writeMethods } from './brain-write.js';
import { brainPath } from './location.js';
import { withTurns } from './note-lock.js';
import type { ViewOptions } from './views.js';

export type { Brain, BrainStats, MaintenanceReport, NewNote, NoteProvenance, RecallOptions, RememberResult, UpdateOptions } from './brain-types.js';
export { REJECT_SOURCE } from './brain-core.js';

export interface BrainOptions extends ViewOptions {
  /**
   * Who writes through this brain, or a function that says so at each write: an MCP server learns its client's
   * name only after it starts. Defaults to `cli`, a person at a terminal.
   */
  agent?: AgentId | (() => AgentId);
}

/** Exposure recorded by `recall` and `recordUse` is machine-local and not part of this list: it never takes the turn. */
const MUTATIONS = ['init', 'write', 'remember', 'update', 'feedback', 'openSession', 'closeSession', 'proposeCanonical', 'acceptCanonical', 'rejectCanonical', 'maintain', 'discardEmptySession', 'rebuildIndex', 'batch', 'move'] as const satisfies readonly (keyof Brain)[];

export function openBrain(locations: BrainLocation[], { agent = 'cli', ...viewOptions }: BrainOptions = {}): Brain {
  if (!locations.length) throw new Error('openBrain requires at least one location');
  const writer = typeof agent === 'function' ? agent : () => agent;
  const core = createBrainCore(locations, viewOptions, writer);
  // Methods that call other methods (remember → write, closeSession → update, maintain → proposeCanonical, …) go
  // through the assembled brain, so a wrapped or replaced method is honoured as it was with `this`.
  const self = (): Brain => brain;
  const maintain = maintainMethods(core, self);
  const writes = writeMethods(core, self, maintain.retireSuperseded);
  const methods: Brain = {
    ...writes.methods,
    ...recallMethods(core),
    ...maintain.methods,
    ...canonicalMethods(core, self, writes.applyUpdate),
  };
  // The primary location always takes its turn (init creates it); the others only once they exist.
  const turnDirs = async () => (await Promise.all(locations.map(async (loc, index) => {
    const dir = brainPath(loc);
    return index === 0 || await pathExists(dir) ? dir : undefined;
  }))).filter((dir): dir is string => dir !== undefined);
  const inTurn = Object.fromEntries(MUTATIONS.map(name => {
    const method = methods[name] as (...args: unknown[]) => Promise<unknown>;
    return [name, async (...args: unknown[]) => withTurns(await turnDirs(), writer(), () => method(...args))];
  })) as Pick<Brain, typeof MUTATIONS[number]>;
  const brain: Brain = { ...methods, ...inTurn };
  return brain;
}
