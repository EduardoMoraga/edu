/**
 * `edu sync`: one Git sync for the shared brain on every machine (laptops, desktops, cloud sandboxes).
 *
 * Contract: never force-push, never lose a change, never block future syncs.
 * - Files Edu regenerates (indexes, panels, its own Obsidian bases in `0-index/`) never stop a sync: on conflict the
 *   upstream copy wins and Edu rewrites it on the next brain write. A `.base` view a person made is a real file.
 * - Counter-only conflicts merge the largest exposure counters and newest dates; feedback counters add both
 *   sides' increments since the common version, minus events both sides recorded (counted once), and feedback
 *   event ids are the union of both sides.
 * - A rebase in progress is aborted only when it is provably the one Edu started: its marker names the same
 *   `onto`, `orig-head` and `head-name`, and the rebase's own state folder carries the nonce that rebase's
 *   sequence editor wrote when Git started it. Any other rebase makes the sync report busy and is never stamped,
 *   settled or aborted, even one a person starts on the same branch and commits while Edu syncs.
 * - A sync reports success only when the upstream commit is an ancestor of the result.
 * - Conflicting files are copied as raw bytes (binary files stay intact); a failed Git read or staging step stops
 *   the sync instead of writing a partial result.
 * - Other note conflicts keep upstream at the original path and publish a distinct local copy beside it.
 *   The original local commits also remain on a `sync-conflict/*` backup branch.
 * - Append-only files (`0-index/log.md`, `0-index/journal/*.md`) merge as the union of both sides, in chronological order.
 * - Cloud mode keeps exposure counters and Edu's bases local and never publishes empty session notes. A change
 *   that carries feedback (wins, losses, verified outcomes, event ids) is published.
 * - The local exposure ledger (`.edu-local/`) is always ignored and never published.
 * - A profile never pushes the other profile's remote, or a path that resolves into the other profile.
 */
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { parseMarkdownLenient, serializeMarkdown, splitFrontmatter } from '../brain/frontmatter.js';
import { DASHBOARD_PATHS, LEGACY_BASE_FILES, baseFileNames } from '../brain/bases.js';
import { outcomesOf } from '../brain/learning.js';
import { isInside } from '../brain/location.js';
import { withLogLock, withUsageLock } from '../brain/note-lock.js';
import { withHostLock } from '../platform/file-lock.js';
import { git, gitBuffer, gitLines as lines, redact } from './git.js';
import { keepBothCopy } from './keep-both.js';
import { loadSessionProfile, pathBelongsToOtherProfile, ProfileError, remoteBelongsToOtherProfile, type Profile } from '../profile/profile.js';
import { assertSafeTarget } from './safe-path.js';

export type SyncState = 'ok' | 'conflict' | 'offline' | 'busy' | 'error';

export interface SyncResult {
  state: SyncState;
  vault?: string;
  head?: string;
  /** Branch holding this machine's commits after a real conflict. */
  branch?: string;
  /** Generated files resolved automatically (upstream kept). */
  resolved: string[];
  /** Original paths and visible local copies created for real file conflicts. */
  conflictCopies?: { path: string; local: string }[];
  /** Append-only files resolved as the union of both sides. */
  merged?: string[];
  message: string;
  reason: string;
  at: string;
}

export interface SyncOptions {
  /** Global Edu home (~/.edu); its `brain` link locates the vault. */
  eduHome: string;
  /** Vault repository; default: the Git repository that contains `<eduHome>/brain`. */
  vault?: string;
  /** Commit label; default the short hostname (`cloud-<hostname>` in cloud mode). */
  host?: string;
  /** Keep usage counters and Obsidian bases local; publish only real edits. */
  cloud?: boolean;
  /** What triggered the sync (timer, start, stop, manual...). */
  reason?: string;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** Session profile. When omitted, sync reads `<eduHome>/profile.json` (missing file means personal). */
  profile?: Profile;
  resolvePath?: (file: string) => Promise<string>;
  hooks?: SyncHooks;
}

export interface SyncHooks {
  /** Runs inside the brain lock, right before an append-only file's merge result is read and written. */
  beforeAppendOnlyWrite?: (path: string) => Promise<void>;
  /** Runs right after each fetch, outside the brain lock: where a person can start a rebase or switch branch. */
  afterFetch?: () => Promise<void>;
  /** Test seam: right before Edu runs `git rebase`, after the vault was checked and the rebase identity captured. */
  beforeRebase?: () => Promise<void>;
  /** Test seam: right after a `git rebase` that did not finish, before Edu decides whether the stopped rebase is its own. */
  afterRebase?: () => Promise<void>;
}

/** Runs a body under the locks brain writers use, so no note or log write lands while sync rewrites the working tree. */
type Critical = <T>(body: () => Promise<T>) => Promise<T>;

const COUNTER = /^(usage|uses|wins|losses|lastUsed|updated):/;

/** Dashboards Edu writes, in every language (`00-INICIO/Panel.md`, `00-START/Dashboard.md`). */
const DASHBOARDS = Object.values(DASHBOARD_PATHS);

/** Append-only files: a conflict keeps every entry from both sides. */
export function isAppendOnly(path: string): boolean {
  return /(^|\/)0-index\/(log\.md|journal\/[^/]+\.md)$/.test(path);
}

/** Base file names Edu writes into `0-index/`, in every language and from older versions. */
const EDU_BASE_NAMES = new Set<string>([...LEGACY_BASE_FILES, ...baseFileNames('es'), ...baseFileNames('en')]);

/** An Obsidian base Edu writes (`<brain>/0-index/<known name>.base`). Any other `.base` is a view a person made. */
export function isEduBase(path: string): boolean {
  return /(^|\/)0-index\/[^/]+\.base$/.test(path) && EDU_BASE_NAMES.has(basename(path));
}

/**
 * Paths Edu rewrites on every brain write (indexes, catalog, dashboards, its bases); their conflicts never need a
 * person. A `.base` counts only when it is one of Edu's own view names in `0-index/`: any other view, in `0-index/`
 * or elsewhere, is a person's file and is merged or kept both, never discarded.
 */
export function isGenerated(path: string): boolean {
  if (isAppendOnly(path)) return false;
  if (path.endsWith('.base')) return isEduBase(path);
  return /(^|\/)0-index\//.test(path) || DASHBOARDS.some(dash => path === dash || path.endsWith(`/${dash}`));
}

const LOG_ENTRY = /^## \[(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\]/;

/**
 * Union of two versions of an append-only log: the preamble of the first, then every `## [YYYY-MM-DD HH:MM]`
 * entry (with its body lines) from both sides, exact duplicates once, in chronological order. Entries with
 * the same timestamp keep upstream's order, then the local ones.
 */
export function mergeAppendOnly(upstream: string, local: string): string {
  const parse = (text: string) => {
    const preamble: string[] = [];
    const entries: string[][] = [];
    for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
      if (LOG_ENTRY.test(line)) entries.push([line]);
      else if (entries.length) entries.at(-1)!.push(line);
      else preamble.push(line);
    }
    // Blank line between entries: the style of this file, kept in the result.
    const spaced = entries.slice(0, -1).some(entry => !entry.at(-1)!.trim());
    return { preamble: preamble.join('\n').trimEnd(), entries: entries.map(entry => entry.join('\n').trimEnd()), spaced, many: entries.length > 1 };
  };
  const a = parse(upstream);
  const b = parse(local);
  const seen = new Set<string>();
  const entries = [...a.entries, ...b.entries].filter(entry => !seen.has(entry) && Boolean(seen.add(entry)));
  const stamp = (entry: string) => { const m = LOG_ENTRY.exec(entry)!; return `${m[1]} ${m[2]}`; };
  entries.sort((x, y) => stamp(x) < stamp(y) ? -1 : stamp(x) > stamp(y) ? 1 : 0);
  const spaced = a.many ? a.spaced : b.spaced;
  const preamble = a.preamble || b.preamble;
  const body = entries.join(spaced ? '\n\n' : '\n');
  return `${preamble}${preamble && body ? '\n\n' : ''}${body}\n`;
}

/** Ignore rules every brain repository needs; added once, never duplicated. */
// Leftovers of an interrupted write (`atomicWrite`/`exclusiveWrite` temp files and claims) are never published.
export const REPO_IGNORES = ['.edu-local/', '*.md.*.tmp', '*.md.claim', '*.md.claim.*'];

const LOCAL_PATHSPEC = ':(glob)**/.edu-local/**';

/**
 * Makes the repository ignore (and stop tracking) the local exposure ledger. Returns what it changed.
 * Throws, writing nothing, when `.gitignore` is a symbolic link (a repository must not redirect Edu's writes).
 */
export async function ensureRepoFiles(vault: string, env?: NodeJS.ProcessEnv): Promise<string[]> {
  const changed: string[] = [];
  const file = join(vault, '.gitignore');
  await assertSafeTarget(vault, file);
  const text = await readFile(file, 'utf8').catch(() => '');
  const present = new Set(text.split(/\r?\n/).map(line => line.trim().replace(/^\//, '').replace(/\/$/, '')));
  const missing = REPO_IGNORES.filter(rule => !present.has(rule.replace(/\/$/, '')));
  if (missing.length) {
    await writeFile(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
    changed.push('.gitignore');
  }
  // Cheap check first: `git rm` takes the index lock and rewrites the index even when nothing matches.
  if ((await git(vault, ['ls-files', '--', LOCAL_PATHSPEC], env)).out.trim()) {
    const tracked = await git(vault, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', LOCAL_PATHSPEC], env);
    if (tracked.code === 0) changed.push('.edu-local/ (no longer tracked)');
  }
  return changed;
}

/** `sync-conflict/*` branches known here (local or fetched from origin), without contacting the remote. */
export async function conflictBranches(vault: string, env?: NodeJS.ProcessEnv): Promise<string[]> {
  const refs = await git(vault, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/sync-conflict', 'refs/remotes/origin/sync-conflict'], env);
  return [...new Set(lines(refs.out).map(ref => ref.replace(/^origin\//, '')))].sort();
}

/** Conflict copies still tracked in the shared vault, including copies from older syncs. */
export async function trackedConflictCopies(vault: string, env?: NodeJS.ProcessEnv): Promise<{ path: string; local: string }[]> {
  const result = await git(vault, ['-c', 'core.quotepath=off', 'ls-files'], env);
  if (result.code !== 0) return [];
  return lines(result.out).flatMap(local => {
    const path = local.replace(/\.conflict-[^/]+-[0-9a-f]{7,}(?:-\d+)?(?=\.[^./]+$|$)/, '');
    return path === local ? [] : [{ path, local }];
  });
}

/** The vault's `origin` URL with any credentials redacted; undefined when there is none. */
export async function remoteUrl(vault: string, env?: NodeJS.ProcessEnv): Promise<string | undefined> {
  const url = (await git(vault, ['remote', 'get-url', 'origin'], env)).out.trim();
  return url ? redact(url, env) : undefined;
}

/** Note text with its frontmatter usage counters removed, to compare real content. */
export function withoutCounters(text: string): string {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml === undefined) return body;
  let usage = false;
  const kept = yaml.split('\n').filter(line => {
    if (/^usage:/.test(line)) { usage = true; return false; }
    if (usage && /^\s+/.test(line)) return false;
    usage = false;
    return !COUNTER.test(line);
  });
  return ['---', ...kept, '---', body].join('\n');
}

const larger = (a: unknown, b: unknown): unknown => typeof a === 'number' && typeof b === 'number' ? Math.max(a, b) : b ?? a;
const newer = (a: unknown, b: unknown): unknown => {
  const left = typeof a === 'string' ? Date.parse(a) : NaN;
  const right = typeof b === 'string' ? Date.parse(b) : NaN;
  return Number.isNaN(left) ? b ?? a : Number.isNaN(right) || left >= right ? a : b;
};

/** Feedback counters: each increment is a distinct feedback event, so concurrent increments add up. */
const FEEDBACK_COUNTERS = ['wins', 'losses', 'verifiedWins', 'verifiedLosses'] as const;

const usageOf = (meta: Record<string, unknown>): Record<string, unknown> =>
  typeof meta.usage === 'object' && meta.usage !== null && !Array.isArray(meta.usage) ? meta.usage as Record<string, unknown> : {};
const eventsOf = (usage: Record<string, unknown>): string[] =>
  Array.isArray(usage.events) ? usage.events.filter((key): key is string => typeof key === 'string') : [];
const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

/**
 * A feedback counter after both sides moved it. With the common version, each side's increment since then is
 * kept (two machines recording different outcomes both count). Without one (both added the note), the larger.
 */
function feedbackCount(up: unknown, mine: unknown, base: unknown, known: boolean): unknown {
  if (typeof up !== 'number' && typeof mine !== 'number') return up ?? mine;
  if (!known) return larger(up, mine);
  return count(up) + Math.max(0, count(mine) - count(base));
}

/** The event id of a feedback key (`v:<id>` verified, `a:<id>` advisory). */
const eventId = (key: string): string => key.replace(/^[av]:/, '');

/**
 * Removes the double count of feedback events both sides recorded since the common version (the same event id on
 * both machines). Each such event raised one counter of the pair on each side; it is taken back once, from the
 * counter both sides raised, so two distinct events can never add up to three.
 */
function withoutSharedEvents(usage: Record<string, unknown>, pair: readonly [string, string], shared: number,
  first: Record<string, unknown>, second: Record<string, unknown>, origin: Record<string, unknown>): void {
  let left = shared;
  for (const key of pair) {
    if (!left || typeof usage[key] !== 'number') continue;
    const both = Math.min(left, Math.max(0, count(first[key]) - count(origin[key])), Math.max(0, count(second[key]) - count(origin[key])));
    usage[key] = count(usage[key]) - both;
    left -= both;
  }
}

/**
 * Both versions have the same content; combine their usage signals without reducing either side. Exposure
 * counters (`uses`) take the larger value and dates the newest. Feedback counters add both sides' increments
 * since `base` (the common version, when known), and the feedback event ids are the union of both sides, so a
 * verified outcome recorded on either machine is never dropped and is never counted twice by a later replay.
 */
export function mergeCounters(upstream: string, local: string, base?: string): string {
  const up = parseMarkdownLenient(upstream);
  const mine = parseMarkdownLenient(local);
  const known = base !== undefined;
  const common = known ? parseMarkdownLenient(base).meta : {};
  const meta = { ...up.meta };
  if ('uses' in up.meta || 'uses' in mine.meta) meta.uses = larger(up.meta.uses, mine.meta.uses);
  for (const key of ['wins', 'losses']) if (key in up.meta || key in mine.meta) meta[key] = feedbackCount(up.meta[key], mine.meta[key], common[key], known);
  for (const key of ['lastUsed', 'updated']) if (key in up.meta || key in mine.meta) meta[key] = newer(up.meta[key], mine.meta[key]);
  const first = usageOf(up.meta);
  const second = usageOf(mine.meta);
  const origin = usageOf(common);
  if ('usage' in up.meta || 'usage' in mine.meta) {
    const usage = { ...first, ...second };
    if ('uses' in first || 'uses' in second) usage.uses = larger(first.uses, second.uses);
    for (const key of FEEDBACK_COUNTERS) if (key in first || key in second) usage[key] = feedbackCount(first[key], second[key], origin[key], known);
    for (const key of ['lastUsed', 'updated', 'lastVerified']) if (key in first || key in second) usage[key] = newer(first[key], second[key]);
    const outcomes = { ...outcomesOf(first.outcomes), ...outcomesOf(second.outcomes) };
    if ('outcomes' in first || 'outcomes' in second) usage.outcomes = outcomes;
    if ('events' in first || 'events' in second) {
      usage.events = [...new Set([...eventsOf(first), ...eventsOf(second)])];
      if (known) {
        // Events new on both sides since the common version were counted on both: count each distinct event once,
        // taken back from the counter its recorded outcome raised. Events from before outcomes were recorded fall
        // back to the counter both sides raised.
        // Overall totals (`wins`/`losses`) count an event once, advisory or verified: an event whose id the common
        // version already had raised them there, so verifying it later on both sides adds nothing to take back.
        // Verified totals count `v:` keys: only a verification new on both sides was counted twice.
        const before = new Set(eventsOf(origin));
        const baseIds = new Set([...before].map(eventId));
        const upNew = eventsOf(first).filter(key => !before.has(key));
        const mineNew = eventsOf(second).filter(key => !before.has(key));
        const upVerified = new Set(upNew.filter(key => key.startsWith('v:')));
        const upIds = new Set(upNew.map(eventId).filter(id => !baseIds.has(id)));
        const sharedVerified = [...new Set(mineNew.filter(key => upVerified.has(key)).map(eventId))];
        const sharedAny = [...new Set(mineNew.map(eventId).filter(id => upIds.has(id)))];
        const takeBack = (ids: string[], pair: readonly [string, string]) => {
          let unknown = 0;
          for (const id of ids) {
            const outcome = outcomes[id];
            if (!outcome) { unknown++; continue; }
            const key = outcome === 'win' ? pair[0] : pair[1];
            if (typeof usage[key] === 'number') usage[key] = Math.max(0, count(usage[key]) - 1);
          }
          withoutSharedEvents(usage, pair, unknown, first, second, origin);
        };
        takeBack(sharedVerified, ['verifiedWins', 'verifiedLosses']);
        takeBack(sharedAny, ['wins', 'losses']);
      }
    }
    meta.usage = usage;
  }
  return serializeMarkdown(meta, up.body);
}

/** The feedback a note carries (counters, verified outcomes, event ids), to tell feedback from exposure. */
export function feedbackOf(text: string): string {
  const { meta } = parseMarkdownLenient(text);
  const usage = usageOf(meta);
  const pick = (source: Record<string, unknown>, keys: readonly string[]) => keys.map(key => source[key] ?? null);
  return JSON.stringify([pick(meta, ['wins', 'losses']), pick(usage, [...FEEDBACK_COUNTERS, 'lastVerified']), eventsOf(usage)]);
}

/** A new session note with nothing but the automatic end line and transcript path. */
export function isEmptySession(text: string): boolean {
  const { yaml, body } = splitFrontmatter(text);
  if (yaml === undefined) return false;
  return body.split('\n').every(line =>
    !line.trim() || /^Transcript: /.test(line) || / session .* ended \(.*\)\.$/.test(line));
}

export async function findVault(eduHome: string, env?: NodeJS.ProcessEnv): Promise<string> {
  const brain = await realpath(join(eduHome, 'brain')).catch(() => join(eduHome, 'brain'));
  const top = await git(brain, ['rev-parse', '--show-toplevel'], env);
  if (top.code !== 0) throw new Error(`the brain (${brain}) is not inside a Git repository`);
  return top.out.trim();
}

export function statePath(eduHome: string): string {
  return join(eduHome, 'state', 'sync.json');
}

export async function readSyncState(eduHome: string): Promise<SyncResult | undefined> {
  try { return JSON.parse(await readFile(statePath(eduHome), 'utf8')) as SyncResult; } catch { return undefined; }
}

export async function syncBrain(options: SyncOptions): Promise<SyncResult> {
  const env = options.env ?? process.env;
  const at = (options.now ?? (() => new Date()))().toISOString();
  const reason = options.reason ?? 'manual';
  const base: Base = { resolved: [], merged: [], conflictCopies: [], reason, at };
  let vault: string;
  try {
    vault = options.vault ?? await findVault(options.eduHome, env);
  } catch (error) {
    return { ...base, state: 'error', message: redact((error as Error).message, env) };
  }
  const host = options.host ?? `${options.cloud ? 'cloud-' : ''}${hostname().split('.')[0]}`;
  try {
    // Lock order: this host lock first, then the brain's usage lock, then its log lock. Brain writers take the
    // usage lock and then the log lock, and never the host lock, so the order is the same everywhere.
    let profile = options.profile;
    if (!profile) {
      try {
        profile = await loadSessionProfile({ env: { ...env, EDU_HOME: options.eduHome } });
      } catch (error) {
        if (error instanceof ProfileError) return { ...base, vault, state: 'error', message: error.message };
        throw error;
      }
    }
    return await withHostLock(options.eduHome, 'sync', vault, async () =>
      run(vault, host, Boolean(options.cloud), env, base, await brainLock(options.eduHome, vault), options.hooks ?? {}, profile, options.resolvePath), 3000);
  } catch (error) {
    const message = (error as Error).message;
    const brainBusy = /timed out waiting for the brain (usage|log) lock/.test(message);
    const busy = brainBusy || /timed out waiting/.test(message);
    return {
      ...base, vault, state: busy ? 'busy' : 'error',
      message: brainBusy ? 'the brain is being written; try again' : busy ? 'another sync is running' : redact(message, env),
    };
  }
}

/**
 * The locks brain writers hold, for the global brain that lives in this vault: the usage lock of its `.edu`
 * root (note writes) and the log lock of its folder (`0-index/journal/*.md` appends). When the brain is not in the
 * vault (or cannot be found) there is nothing to coordinate with and the body runs as is.
 */
async function brainLock(eduHome: string, vault: string): Promise<Critical> {
  const home = await realpath(eduHome).catch(() => undefined);
  const brain = await realpath(join(eduHome, 'brain')).catch(() => undefined);
  const repo = await realpath(vault).catch(() => resolve(vault));
  if (!home || !brain || !isInside(repo, brain)) return body => body();
  return body => withUsageLock(home, () => withLogLock(brain, body));
}

type Base = Pick<SyncResult, 'resolved' | 'reason' | 'at'> & { merged: string[]; conflictCopies: { path: string; local: string }[] };

type Step = { error: string } | { busy: string } | { ok: true };

function porcelainPaths(text: string): string[] {
  const parts = text.split('\0').filter(part => part !== '');
  const paths: string[] = [];
  for (let index = 0; index < parts.length; index++) {
    const entry = parts[index]!;
    const path = entry.slice(3);
    if (path) paths.push(path);
    const kind = entry.slice(0, 2);
    if (kind.includes('R') || kind.includes('C')) {
      const renamed = parts[++index];
      if (renamed) paths.push(renamed);
    }
  }
  return paths;
}

async function foreignSync(profile: Profile, vault: string, env: NodeJS.ProcessEnv, resolvePath?: (file: string) => Promise<string>): Promise<string | undefined> {
  const url = (await git(vault, ['remote', 'get-url', 'origin'], env)).out.trim();
  if (url && remoteBelongsToOtherProfile(profile, url)) {
    const other = profile.id === 'personal' ? 'cheil' : 'personal';
    return `refusing to sync: origin belongs to the ${other} profile`;
  }
  const status = await git(vault, ['status', '--porcelain=v1', '-z'], env);
  if (status.code !== 0) return 'refusing to sync: cannot read vault status';
  for (const rel of porcelainPaths(status.out)) {
    const absolute = resolve(vault, rel);
    const resolved = resolvePath ? await resolvePath(absolute) : await realpath(absolute).catch(() => absolute);
    if (pathBelongsToOtherProfile(profile, resolved, { vault })) return `refusing to sync: ${rel} resolves inside the other profile`;
  }
  return undefined;
}

async function run(vault: string, host: string, cloud: boolean, env: NodeJS.ProcessEnv, base: Base, critical: Critical, hooks: SyncHooks, profile: Profile, resolvePath?: (file: string) => Promise<string>): Promise<SyncResult> {
  const g = (...args: string[]) => git(vault, args, env);
  const done = async (state: SyncState, message: string, extra: Partial<SyncResult> = {}): Promise<SyncResult> =>
    ({ ...base, vault, state, message: redact(message, env), head: (await g('rev-parse', '--short', 'HEAD')).out.trim() || undefined, ...extra });

  if (await rebasing(vault)) {
    // Abort only Edu's own interrupted rebase; a rebase a person (or another tool) is in the middle of is theirs.
    if (!await startedByEdu(vault, env)) {
      // A marker that does not prove this rebase is stale: it can never prove a later one either.
      await clearRebaseMark(vault, env);
      return done('busy', 'a rebase that Edu did not start is in progress in the vault; finish it or run git rebase --abort');
    }
    if ((await g('rebase', '--abort')).code !== 0) return done('error', 'cannot abort the interrupted Edu rebase');
  }
  await clearRebaseMark(vault, env);
  const blocked = await foreignSync(profile, vault, env, resolvePath);
  if (blocked) return done('error', blocked);
  const branch = (await g('symbolic-ref', '--short', 'HEAD')).out.trim();
  if (!branch) return done('error', 'the vault is not on a branch');
  /**
   * Whether the vault is still as this invocation left it: on `branch` with no rebase in progress. Everything
   * outside the brain lock (the fetch above all) lets a person start a rebase or switch branch; their work is
   * never staged, committed, stamped, settled or aborted. Asked first in every critical section.
   */
  const disturbed = async (): Promise<string | undefined> => {
    if (await rebasing(vault)) return 'a rebase that Edu did not start is in progress in the vault; finish it or run git rebase --abort';
    if ((await g('symbolic-ref', '--short', 'HEAD')).out.trim() !== branch) return `the vault left branch ${branch} during sync; nothing was changed`;
    return undefined;
  };

  const commitLocal = async (): Promise<string | undefined> => {
    const blockedNow = await foreignSync(profile, vault, env, resolvePath);
    if (blockedNow) return blockedNow;
    if (cloud) {
      await excludeEduBases(vault, env);
      // Only Edu's own bases go back to the published copy; a view a person made or edited is real work.
      const bases = lines((await g('-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=MD', 'HEAD', '--', ':(glob)**/0-index/*.base')).out).filter(isEduBase);
      if (bases.length) await g('restore', '--source=HEAD', '--staged', '--worktree', '--', ...bases);
      for (const file of lines((await g('-c', 'core.quotepath=off', 'diff', '--name-only', '--', '*.md')).out)) {
        const before = (await g('show', `HEAD:${file}`)).out;
        const now = await readFile(join(vault, file), 'utf8').catch(() => undefined);
        // Exposure counters stay local; a change that carries feedback is published with them.
        if (now !== undefined && withoutCounters(before) === withoutCounters(now) && feedbackOf(before) === feedbackOf(now)) await g('restore', '--', file);
      }
    }
    await ensureRepoFiles(vault, env);
    const staged = await g('add', '-A');
    if (staged.code !== 0) return `staging failed: ${staged.err.trim()}`;
    for (const file of lines((await g('-c', 'core.quotepath=off', 'diff', '--cached', '--name-only', '--diff-filter=A')).out)) {
      if (!/(^|\/)2-episodic\/[^/]+\.md$/.test(file)) continue;
      const text = await readFile(join(vault, file), 'utf8').catch(() => '');
      if (isEmptySession(text)) await g('reset', '-q', '--', file);
    }
    if ((await g('diff', '--cached', '--quiet')).code !== 0) {
      const commit = await g('commit', '-q', '--no-verify', '-m', `chore: auto-sync from ${host} ${base.at.slice(0, 19).replace('T', ' ')}`);
      if (commit.code !== 0) return `commit failed: ${commit.err.trim()}`;
    }
    return undefined;
  };

  const first = await critical(async (): Promise<Step> => {
    const busy = await disturbed();
    if (busy) return { busy };
    const error = await commitLocal();
    return error ? { error } : { ok: true };
  });
  if ('busy' in first) return done('busy', first.busy);
  if ('error' in first) return done('error', first.error);

  const originalHead = (await g('rev-parse', '--short', 'HEAD')).out.trim();
  const saved = `sync-conflict/${host.replace(/[^\w.-]+/g, '-')}-${originalHead}`;
  let backedUp = false;

  for (let attempt = 1; attempt <= 3; attempt++) {
    // The network stays outside the brain lock: writers only wait for local Git work.
    const fetch = await g('fetch', '-q', 'origin', branch);
    if (fetch.code !== 0) return done('offline', `cannot reach origin: ${fetch.err.trim().split('\n').pop() ?? ''}`);
    await hooks.afterFetch?.();
    const upstream = `origin/${branch}`;
    // One critical section from committing what was written meanwhile to the last merged file written.
    const step = await critical(async (): Promise<Step> => {
      const busy = await disturbed();
      if (busy) return { busy };
      if ((await g('status', '--porcelain')).out.trim()) {
        const again = await commitLocal();
        if (again) return { error: again };
      }
      const diverged = (await g('rev-list', '--count', `${upstream}..HEAD`)).out.trim() !== '0';
      if (diverged && !backedUp) {
        const branchResult = await g('branch', '-f', saved, 'HEAD');
        if (branchResult.code !== 0) return { error: `cannot save local commits: ${branchResult.err.trim()}` };
        backedUp = true;
      }
      const identity: RebaseIdentity = {
        onto: (await g('rev-parse', upstream)).out.trim(),
        origHead: (await g('rev-parse', 'HEAD')).out.trim(),
        headName: (await g('symbolic-ref', 'HEAD')).out.trim(),
      };
      const nonce = await markRebase(vault, env, identity);
      const foreign = 'a rebase that Edu did not start is in progress in the vault; finish it or run git rebase --abort';
      // Proof comes from the rebase itself: the `git rebase` below writes the nonce into its own state folder before
      // it applies anything (see `rebaseOwnedBy`). A rebase a person starts (before, during or after this one) never has it.
      const owned = () => rebaseOwnedBy(vault, env, identity, nonce);
      const abortOwn = async () => { if (await owned()) await g('rebase', '--abort'); };
      try {
        await hooks.beforeRebase?.();
        if ((await git(vault, ownedRebaseArgs(upstream), { ...env, EDU_SYNC_NONCE: nonce }, { sequenceEditor: ownedSequenceEditor() })).code === 0) return { ok: true };
        await hooks.afterRebase?.();
        if (!await owned()) return await rebasing(vault) ? { busy: foreign } : { error: 'rebase failed' };
        let outcome: Awaited<ReturnType<typeof settle>>;
        try { outcome = await settle(vault, env, host, originalHead, base, hooks, owned); }
        catch (error) { await abortOwn(); throw error; }
        if (outcome === 'foreign') return { busy: foreign };
        if (outcome === 'error') { await abortOwn(); return { error: 'rebase failed' }; }
        return { ok: true };
      } finally {
        // The marker outlives only a rebase that is still stopped (a crash): the next sync may abort that one.
        if (!await rebasing(vault)) await clearRebaseMark(vault, env);
      }
    });
    if ('busy' in step) return done('busy', step.busy);
    if ('error' in step) return done('error', step.error);
    // Success means the result contains upstream; anything else (a hook rewrote HEAD, a skipped base) is not a sync.
    if ((await g('merge-base', '--is-ancestor', upstream, 'HEAD')).code !== 0) {
      return done('error', `the rebased branch does not contain ${upstream}; nothing was pushed`, backedUp ? { branch: saved } : {});
    }
    const beforePush = await foreignSync(profile, vault, env, resolvePath);
    if (beforePush) return done('error', beforePush);
    if (base.conflictCopies.length && (await g('push', '-q', 'origin', `${saved}:refs/heads/${saved}`)).code !== 0)
      return done('error', `conflict copies are in the vault, but pushing backup ${saved} failed`, { branch: saved });
    if ((await g('rev-list', '--count', `${upstream}..HEAD`)).out.trim() === '0') {
      if (backedUp && !base.conflictCopies.length) await g('branch', '-D', saved);
      return done('ok', 'up to date');
    }
    if ((await g('push', '-q', 'origin', `HEAD:${branch}`)).code === 0) {
      if (!base.conflictCopies.length && backedUp) await g('branch', '-D', saved);
      return base.conflictCopies.length
        ? done('conflict', `pushed ${base.conflictCopies.length} visible conflict ${base.conflictCopies.length === 1 ? 'copy' : 'copies'}; backup ${saved}`, { branch: saved })
        : done('ok', 'pushed');
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 500));
  }
  return done('error', 'push rejected three times');
}

/**
 * Git-dir file naming the rebase Edu started: `{ nonce, onto, origHead, headName, pid, host, at }`. Never in the
 * working tree. The rebase's own sequence editor writes the same nonce into its state folder (`ownedSequenceEditor`),
 * which only that rebase has: a person's rebase, or a stale marker naming the same commits, can never match.
 */
export const REBASE_MARKER = 'edu-sync-rebase';
/** File the sequence editor of Edu's own rebase writes inside its `rebase-merge/` folder. */
export const REBASE_NONCE = 'edu-sync-nonce';

interface RebaseIdentity { onto: string; origHead: string; headName: string }

async function gitPath(vault: string, name: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const path = (await git(vault, ['rev-parse', '--git-path', name], env)).out.trim();
  return path ? resolve(vault, path) : undefined;
}

async function markRebase(vault: string, env: NodeJS.ProcessEnv, identity: RebaseIdentity): Promise<string> {
  const nonce = randomUUID();
  const file = await gitPath(vault, REBASE_MARKER, env);
  if (file) await writeFile(file, `${JSON.stringify({ nonce, ...identity, pid: process.pid, host: hostname(), at: new Date().toISOString() })}\n`);
  return nonce;
}

/** The state folder of the rebase in progress (`rebase-merge` or `rebase-apply`), if any. */
async function rebaseDir(vault: string, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const dir = await gitPath(vault, name, env);
    if (dir && await access(dir).then(() => true, () => false)) return dir;
  }
  return undefined;
}

async function clearRebaseMark(vault: string, env: NodeJS.ProcessEnv): Promise<void> {
  const file = await gitPath(vault, REBASE_MARKER, env);
  if (file) await rm(file, { force: true });
}

/**
 * `git rebase` run so that the rebase proves it is Edu's. It is an interactive rebase whose todo list is left as
 * it is, so it applies exactly what `git rebase --autostash` would (`--empty=drop` and `--no-autosquash` keep the
 * non-interactive defaults). Its sequence editor, which Git runs once inside that very rebase after creating its
 * state folder and before applying any commit, writes the nonce there (`ownedSequenceEditor`).
 */
function ownedRebaseArgs(upstream: string): string[] {
  return ['rebase', '-q', '-i', '--autostash', '--empty=drop', '--no-autosquash', upstream];
}

/**
 * Sequence editor for `ownedRebaseArgs`, set as `GIT_SEQUENCE_EDITOR` (it wins over any configured editor). It runs
 * this Node (`process.execPath`, forward slashes so Git's shell on Windows reads it) on the todo file Git passes and
 * writes `EDU_SYNC_NONCE` beside it, leaving the todo list untouched. The script has no `$`, backquote or backslash,
 * so the shell passes it through as is.
 */
function ownedSequenceEditor(): string {
  const node = process.execPath.replace(/\\/g, '/');
  const script = `const p=require('path');require('fs').writeFileSync(p.join(p.dirname(p.resolve(process.argv[1])),'${REBASE_NONCE}'),process.env.EDU_SYNC_NONCE)`;
  return `"${node}" -e "${script}"`;
}

/**
 * The rebase in progress is the one this invocation ran: its state folder carries the nonce its own sequence
 * editor wrote and names exactly these commits (`onto`, `orig-head`, `head-name`). A rebase a person started,
 * even on the same branch and commits, has no nonce or another one.
 */
async function rebaseOwnedBy(vault: string, env: NodeJS.ProcessEnv, identity: RebaseIdentity, nonce: string): Promise<boolean> {
  const dir = await rebaseDir(vault, env);
  if (!dir) return false;
  const state = async (name: string) => (await readFile(join(dir, name), 'utf8').catch(() => '')).trim();
  return await state(REBASE_NONCE) === nonce
    && await state('onto') === identity.onto && await state('orig-head') === identity.origHead && await state('head-name') === identity.headName;
}

/**
 * The rebase in progress is the one Edu recorded: the marker names the same `onto`, `orig-head` and `head-name`
 * as the rebase's state folder, and that folder carries the marker's nonce. Anything missing or different: not Edu's.
 */
async function startedByEdu(vault: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const marker = await gitPath(vault, REBASE_MARKER, env);
  const dir = await rebaseDir(vault, env);
  if (!marker || !dir) return false;
  let recorded: Partial<RebaseIdentity> & { nonce?: unknown };
  try { recorded = JSON.parse(await readFile(marker, 'utf8')) as typeof recorded; } catch { return false; }
  const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
  const nonce = text(recorded.nonce), onto = text(recorded.onto), origHead = text(recorded.origHead), headName = text(recorded.headName);
  if (!nonce || !onto || !origHead || !headName) return false;
  const state = async (name: string) => (await readFile(join(dir, name), 'utf8').catch(() => '')).trim();
  return await state('onto') === onto && await state('orig-head') === origHead && await state('head-name') === headName
    && await state(REBASE_NONCE) === nonce;
}

/**
 * Keeps Edu's own bases out of a cloud sync through `info/exclude`. Older versions wrote `*.base`, which also hid
 * every view a person made; that rule is replaced by one line per Edu base name.
 */
async function excludeEduBases(vault: string, env: NodeJS.ProcessEnv): Promise<void> {
  const exclude = await gitPath(vault, 'info/exclude', env);
  if (!exclude) return;
  const rules = await readFile(exclude, 'utf8').catch(() => '');
  const kept = rules.split('\n').filter(line => line.trim() !== '*.base');
  const wanted = [...EDU_BASE_NAMES].map(name => `**/0-index/${name}`);
  const missing = wanted.filter(rule => !kept.includes(rule));
  if (!missing.length && kept.length === rules.split('\n').length) return;
  const text = kept.join('\n');
  await mkdir(resolve(exclude, '..'), { recursive: true });
  await writeFile(exclude, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.map(rule => `${rule}\n`).join('')}`);
}

async function rebasing(vault: string): Promise<boolean> {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const path = (await git(vault, ['rev-parse', '--git-path', name])).out.trim();
    if (path && await access(resolve(vault, path)).then(() => true, () => false)) return true;
  }
  return false;
}

/** Log entries (header line plus body) in `current` whose header is in neither `known` text. Conflict markers are dropped. */
function newEntries(current: string, ...known: string[]): string {
  const seen = new Set(known.flatMap(text => text.replace(/\r\n/g, '\n').split('\n').filter(line => LOG_ENTRY.test(line))));
  const out: string[] = [];
  let keep = false;
  for (const line of current.replace(/\r\n/g, '\n').split('\n')) {
    if (/^(<{7}|={7}|>{7}|\|{7})( |$)/.test(line)) { keep = false; continue; }
    if (LOG_ENTRY.test(line)) keep = !seen.has(line);
    if (keep) out.push(line);
  }
  return out.join('\n').trim();
}

/** The bytes of each conflict stage (1 common, 2 upstream, 3 this machine) of `file`, read without a text round trip. */
async function stages(vault: string, env: NodeJS.ProcessEnv, file: string): Promise<Map<number, Buffer>> {
  const listed = await gitBuffer(vault, ['ls-files', '-u', '-z', '--', file], env);
  if (listed.code !== 0) throw new Error(`cannot list the conflict stages of ${file}: ${listed.err.trim()}`);
  const found = new Map<number, Buffer>();
  for (const entry of listed.out.toString('utf8').split('\0')) {
    // `<mode> <sha> <stage>\t<path>`
    const match = /^\d+ ([0-9a-f]+) ([123])\t/.exec(entry);
    if (!match) continue;
    const blob = await gitBuffer(vault, ['cat-file', 'blob', match[1]!], env);
    if (blob.code !== 0) throw new Error(`cannot read stage ${match[2]} of ${file}: ${blob.err.trim()}`);
    found.set(Number(match[2]), blob.out);
  }
  return found;
}

/** Thrown inside `settle` when the rebase in progress is no longer Edu's: nothing more is written. */
class ForeignRebase extends Error {}

/**
 * Resolves Edu's stopped rebase step by step, preserving both sides of real conflicts. Must run under the brain
 * lock. The rebase must still be `owned` right before every working-tree write, every index change (`git add`,
 * `checkout`, `rm`) and every `--continue` or `--skip`, after any read that awaited: one a person swapped in
 * (aborting Edu's and starting their own) is `foreign` and left exactly as it is.
 */
async function settle(vault: string, env: NodeJS.ProcessEnv, host: string, sha: string, base: Base, hooks: SyncHooks, owned: () => Promise<boolean>): Promise<'done' | 'error' | 'foreign'> {
  try { return await settleOwned(vault, env, host, sha, base, hooks, owned); }
  catch (error) { if (error instanceof ForeignRebase) return 'foreign'; throw error; }
}

async function settleOwned(vault: string, env: NodeJS.ProcessEnv, host: string, sha: string, base: Base, hooks: SyncHooks, owned: () => Promise<boolean>): Promise<'done' | 'error'> {
  const g = (...args: string[]) => git(vault, args, env);
  /** Stops settling unless the rebase is still Edu's. Asked immediately before each change. */
  const stillOwned = async () => { if (!await owned()) throw new ForeignRebase(); };
  const write = async (target: string, text: string) => { await stillOwned(); await writeFile(target, text); };
  // A staging step that fails would leave a half-resolved rebase: stop, and the caller aborts it.
  const must = async (...args: string[]) => {
    await stillOwned();
    const result = await g(...args);
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.err.trim()}`);
  };
  for (let step = 0; step < 500 && await rebasing(vault); step++) {
    await stillOwned();
    const listed = await g('-c', 'core.quotepath=off', 'diff', '--name-only', '--diff-filter=U');
    if (listed.code !== 0) return 'error';
    const conflicted = lines(listed.out);
    if (!conflicted.length) return 'error';
    for (const file of conflicted) {
      // During a rebase stage 2 ("ours") is upstream and stage 3 is this machine's commit; stage 1 is the common version.
      const blobs = await stages(vault, env, file);
      const upstream = blobs.get(2), local = blobs.get(3), common = blobs.get(1);
      if (isAppendOnly(file)) {
        const target = join(vault, file);
        await hooks.beforeAppendOnlyWrite?.(file);
        await assertSafeTarget(vault, target);
        const up = upstream?.toString('utf8') ?? '';
        const mine = local?.toString('utf8') ?? '';
        let text = mergeAppendOnly(up, mine);
        // Belt and braces: an entry that reached the working tree some other way (in neither side) is kept too.
        const extra = newEntries(await readFile(target, 'utf8').catch(() => ''), up, mine);
        if (extra) text = mergeAppendOnly(text, extra);
        await write(target, text);
        await must('add', '--', file);
        if (!base.merged.includes(file)) base.merged.push(file);
        continue;
      }
      const markdown = file.endsWith('.md');
      const upText = markdown ? upstream?.toString('utf8') : undefined;
      const localText = markdown ? local?.toString('utf8') : undefined;
      const counterOnly = upText !== undefined && localText !== undefined && withoutCounters(upText) === withoutCounters(localText);
      if (!isGenerated(file) && counterOnly) {
        const target = join(vault, file);
        await assertSafeTarget(vault, target);
        // Feedback increments since the common version come from both sides.
        await write(target, mergeCounters(upText, localText, common?.toString('utf8')));
        await must('add', '--', file);
        if (!base.merged.includes(file)) base.merged.push(file);
        continue;
      }
      if (!isGenerated(file) && local) {
        const ext = extname(file);
        const stem = ext ? file.slice(0, -ext.length) : file;
        const parsed = localText !== undefined ? parseMarkdownLenient(localText) : undefined;
        const original = parsed ? parseMarkdownLenient(upText ?? localText ?? '').meta.id : undefined;
        const idText = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
        const originalId = idText(original) || idText(parsed?.meta.id) || stem;
        // Anything that is not a note is copied byte for byte: binary attachments survive a conflict intact.
        const copy = await keepBothCopy(vault, file, `${host.replace(/[^\w.-]+/g, '-')}-${sha}`,
          (path, suffix) => `${ext ? path.slice(0, -ext.length) : path}.conflict-${suffix}${ext}`,
          suffix => parsed
            ? Buffer.from(serializeMarkdown({ ...parsed.meta, id: `${originalId}-conflict-${suffix}`, conflict_of: originalId }, parsed.body))
            : local,
          stillOwned);
        await must('add', '--', copy);
        base.conflictCopies.push({ path: file, local: copy });
      }
      if (upstream) {
        await must('checkout', '--ours', '--', file);
        await must('add', '--', file);
      } else {
        // Upstream deleted the file: the deletion stands (a local edit was kept as a copy above).
        await must('rm', '-q', '--', file);
      }
      if (isGenerated(file) && !base.resolved.includes(file)) base.resolved.push(file);
    }
    await stillOwned();
    const next = await g('-c', 'core.editor=true', 'rebase', '--continue');
    if (next.code !== 0 && !await rebasing(vault)) return 'error';
    if (next.code !== 0 && /nothing to commit|no changes/i.test(next.out + next.err)) { await stillOwned(); await g('rebase', '--skip'); }
  }
  return await rebasing(vault) ? 'error' : 'done';
}

export async function writeSyncState(eduHome: string, result: SyncResult): Promise<SyncResult | undefined> {
  const previous = await readSyncState(eduHome);
  await mkdir(join(eduHome, 'state'), { recursive: true });
  await writeFile(statePath(eduHome), `${JSON.stringify(result, null, 2)}\n`);
  return previous;
}
