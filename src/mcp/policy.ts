/**
 * What an MCP client may change. `edu mcp --http` starts read-only: only tools annotated read-only run, and every
 * other call fails with a clear message. With `--readwrite`, `--write-folders` confines note writes to folders
 * relative to the brain folder (`2-episodic`, `3-transitive`, `1-canonical/standard`, …). A tool whose writes cannot
 * be confined there (crew, orchestration) is refused while an allowlist is set: the policy fails closed.
 *
 * The allowlist governs note files. Edu's own bookkeeping inside the brain (catalog, log, index, usage ledger) is
 * written as before.
 *
 * Read-only means no side effects at all: two tools annotated read-only refresh crew jobs as they read (an expired
 * job is marked failed and its pane closed), so they are refused too, as they are under an allowlist.
 */
import { join } from 'node:path';
import { slugify, type Brain } from '../brain/index.js';
import { brainPath, isInside } from '../brain/location.js';
import { TIER_DIRS, type BrainLocation } from '../core/contracts.js';
import { TOOL_ANNOTATIONS } from './tools/annotations.js';

export interface ToolPolicy {
  /** Only tools annotated read-only may run. */
  readonly readonly: boolean;
  /** With `readonly` off: brain-relative folders that note writes must stay inside. Undefined: no folder limit. */
  readonly writeFolders?: readonly string[];
}

/** The brain the guard checks targets against: read at call time, since edu_project_use can switch it. */
export interface PolicyScope {
  brain(): Pick<Brain, 'read'>;
  locations(): readonly BrainLocation[];
}

export type PolicyGuard = (tool: string, input: Record<string, unknown>) => Promise<void>;

/** Read tools that update crew job records (and may close panes) while they read. */
export const REFRESHING_READS: ReadonlySet<string> = new Set(['edu_crew_status', 'edu_crew_result']);

/** The tools a read-only server still runs, in registration order of the annotations table. */
export const READ_ONLY_TOOLS: readonly string[] = Object.entries(TOOL_ANNOTATIONS)
  .filter(([name, annotations]) => annotations.readOnlyHint && !REFRESHING_READS.has(name)).map(([name]) => name);

/**
 * Parses `--write-folders a,b` (or EDU_MCP_WRITE_FOLDERS). Each entry is a folder relative to the brain folder;
 * absolute paths, drive letters, `~`, `..` segments and the brain folder itself are refused.
 */
export function parseWriteFolders(value: string | readonly string[]): string[] {
  const items = (typeof value === 'string' ? value.split(',') : value).map(item => item.trim()).filter(Boolean);
  if (!items.length) throw new Error('--write-folders needs at least one folder relative to the brain folder, e.g. 2-episodic,3-transitive');
  return [...new Set(items.map(normalizeFolder))];
}

function normalizeFolder(raw: string): string {
  if (raw.includes('\0')) throw new Error('Write folder must not contain a NUL byte');
  const slashed = raw.replace(/\\/g, '/');
  if (slashed.startsWith('/') || slashed.startsWith('~') || /^[a-zA-Z]:/.test(slashed)) throw new Error(`Write folder must be relative to the brain folder: ${raw}`);
  const parts = slashed.split('/').filter(part => part !== '' && part !== '.');
  if (parts.includes('..')) throw new Error(`Write folder must not contain "..": ${raw}`);
  if (!parts.length) throw new Error(`Write folder must name a folder inside the brain, not the brain itself: ${raw}. Omit --write-folders to allow the whole brain.`);
  return parts.join('/');
}

/** True when `target` lies inside one of the allowed folders of the brain that holds it. */
export function isWritable(target: string, locations: readonly BrainLocation[], folders: readonly string[]): boolean {
  return locations.some(location => {
    const base = brainPath(location);
    return isInside(base, target) && folders.some(folder => isInside(join(base, folder), target));
  });
}

function readOnlyError(tool: string): Error {
  return new Error(`${tool} is blocked: this Edu MCP server is read-only (the default for edu mcp --http). Read tools: ${READ_ONLY_TOOLS.join(', ')}. Restart the server with --readwrite to allow memory writes.`);
}

/**
 * Where a mutating tool writes, as brain paths (folders or note files); `[]` when it writes no note, `undefined`
 * when its effects cannot be confined to folders (it starts or stops agents, or is not known here).
 */
async function writeTargets(tool: string, input: Record<string, unknown>, scope: PolicyScope): Promise<string[] | undefined> {
  const brain = brainPath(scope.locations()[0]!);
  const tier = (name: keyof typeof TIER_DIRS) => join(brain, TIER_DIRS[name]);
  const noteFile = async (id: unknown) => {
    const note = typeof id === 'string' ? await scope.brain().read(id) : undefined;
    // A target the guard cannot see is a target it cannot vouch for.
    if (!note) throw new Error(`${tool} is blocked: note ${String(id)} was not found, so its folder cannot be checked against --write-folders`);
    return note.path;
  };
  switch (tool) {
    case 'edu_project_use': return [];
    case 'edu_session_open': return [tier('episodic')];
    // Closing may store lessons and runs maintenance, which can promote or retire notes in every tier.
    case 'edu_session_close': return [tier('episodic'), tier('transitive'), tier('canonical')];
    case 'edu_remember': {
      const own = tier(input.tier === 'episodic' ? 'episodic' : 'transitive');
      return input.supersedes === undefined ? [own] : [own, await noteFile(input.supersedes)];
    }
    case 'edu_propose_canonical': return [join(tier('canonical'), slugify(typeof input.kind === 'string' ? input.kind : 'domain'))];
    case 'edu_feedback': return [await noteFile(input.id)];
    default: return undefined;
  }
}

/** The check every tool call passes before it runs. Without a policy the server behaves as before. */
export function createPolicyGuard(policy: ToolPolicy, scope: PolicyScope): PolicyGuard {
  const folders = policy.writeFolders?.length ? policy.writeFolders : undefined;
  return async (tool, input) => {
    if (REFRESHING_READS.has(tool) && (policy.readonly || folders)) {
      throw new Error(`${tool} is blocked: it refreshes crew jobs as it reads (an expired job is marked failed and its pane closed), which ${policy.readonly ? 'a read-only' : 'a --write-folders'} server never does. Use edu_crew_artifact to read a job's output.`);
    }
    if (TOOL_ANNOTATIONS[tool]?.readOnlyHint === true) return;
    if (policy.readonly) throw readOnlyError(tool);
    if (!folders) return;
    const targets = await writeTargets(tool, input, scope);
    if (!targets) throw new Error(`${tool} is blocked: its effects cannot be confined to --write-folders (${folders.join(', ')}). Restart without --write-folders to allow it.`);
    const outside = targets.find(target => !isWritable(target, scope.locations(), folders));
    if (outside !== undefined) throw new Error(`${tool} is blocked: it would write outside --write-folders (${folders.join(', ')})`);
  };
}
