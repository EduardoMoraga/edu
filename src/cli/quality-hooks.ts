import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnCli } from '../platform/index.js';
import { killTree, trackChild } from '../platform/process-tree.js';
import { git } from '../vault/git.js';
import type { CliContext } from './context.js';
import { blocksDestructiveDelete } from './quality-delete.js';
import type { QualityHost } from '../platform/quality-profile.js';
import { parseJsonObject } from './statusline.js';

type HookInput = Record<string, unknown>;

function record(value: unknown): HookInput {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as HookInput : {};
}

async function readInput(ctx: CliContext): Promise<HookInput> {
  return parseJsonObject(await ctx.readStdin(1_000)) ?? {};
}

function absolute(value: unknown): string | undefined {
  return typeof value === 'string' && isAbsolute(value) ? value : undefined;
}

function workspace(input: HookInput, fallback: string, host: QualityHost): string | undefined {
  const reported = absolute(input.cwd);
  if (host !== 'agy') return reported ?? fallback;
  // Antigravity may launch the hook from the plugin directory, including for workspace-free chats.
  const first = Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : undefined;
  return reported ?? absolute(first);
}

function repositoryRoot(cwd: string): string | undefined {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir; // Also matches linked worktrees, where .git is a file.
    if (dirname(dir) === dir) return undefined;
  }
}

export async function guardDelete(ctx: CliContext, fallback: string, host: QualityHost, platform = process.platform): Promise<void> {
  let blocked = false;
  try {
    const input = await readInput(ctx);
    const call = record(input.toolCall);
    const args = record(host === 'agy' ? call.args : input.tool_input);
    const command = host === 'agy' ? args.CommandLine : args.command;
    if (typeof command !== 'string') return;
    const base = workspace(input, fallback, host);
    const workdir = args.workdir ?? args.Cwd;
    const cwd = absolute(workdir) ?? (base && typeof workdir === 'string' ? resolve(base, workdir) : base);
    if (!cwd) return;
    const repo = repositoryRoot(cwd) ?? (base && repositoryRoot(base));
    const windows = platform === 'win32';
    const home = windows ? ctx.env.USERPROFILE || ctx.home : ctx.home;
    blocked = blocksDestructiveDelete(command, { cwd, home, repo, windows });
    if (blocked && host !== 'agy') ctx.out(JSON.stringify({ hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: DENY_REASON,
    } }));
  } finally {
    // Antigravity's allow delegates to host policy. Its auto_approve decision bypasses prompts.
    if (host === 'agy') ctx.out(JSON.stringify(blocked ? { decision: 'deny', reason: DENY_REASON } : { decision: 'allow' }));
  }
}

const DENY_REASON = 'Edu blocked a recursive delete targeting a filesystem root, home, repository root, their ancestors, or .git.';
const QUICK_SCRIPTS = [['format:check', 'format', 'fmt'], ['typecheck', 'type-check', 'type:check', 'check:types']] as const;

async function packageChecks(cwd: string): Promise<{ dir: string; scripts: string[] } | undefined> {
  const root = repositoryRoot(cwd) ?? cwd;
  for (let dir = cwd; ; dir = dirname(dir)) {
    const manifest = await readFile(join(dir, 'package.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    if (manifest !== undefined) {
      const scripts = record(parseJsonObject(manifest)?.scripts);
      const selected = QUICK_SCRIPTS
        .map(names => names.find(name => typeof scripts[name] === 'string' && scripts[name].trim()))
        .filter(name => name !== undefined);
      if (selected.length > 0) return { dir, scripts: selected };
    }
    if (dir === root || dir === dirname(dir)) return undefined;
  }
}

async function runScript(dir: string, name: string, env: NodeJS.ProcessEnv, timeoutMs: number): Promise<string | undefined> {
  const child = spawnCli('npm', ['run', name], {
    cwd: dir, env, stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true,
  });
  const untrack = trackChild(child);
  return new Promise<string | undefined>(resolve => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      const finish = () => {
        child.unref();
        resolve('timed out');
      };
      void killTree(child, 'SIGKILL', { taskkillTimeoutMs: 1_200 }).then(finish, finish);
    }, timeoutMs);
    child.once('exit', (code, signal) => {
      if (!clearRunTimer()) return;
      resolve(code === 0 ? undefined : signal ?? `exit ${code}`);
    });
    child.once('error', error => {
      if (clearRunTimer()) resolve((error as NodeJS.ErrnoException).code ?? 'could not start');
    });

    // Once the deadline fires, let process-tree cleanup finish before reporting the timeout.
    function clearRunTimer() {
      clearTimeout(timer);
      return !timedOut;
    }
  }).finally(untrack);
}

/**
 * A digest of the checkout as the scripts would see it: HEAD plus each uncommitted path with its size and mtime.
 * Undefined when Git cannot answer, so the caller runs the scripts as if nothing were known.
 */
async function checkoutState(root: string, env: NodeJS.ProcessEnv): Promise<{ digest: string; dirty: boolean } | undefined> {
  // Stay inside this checkout, and never take the index lock a person's own Git command may need.
  const gitEnv = { ...env, GIT_CEILING_DIRECTORIES: dirname(root) };
  const options = { timeoutMs: 2_000 };
  const [head, status] = await Promise.all([
    git(root, ['rev-parse', '-q', '--verify', 'HEAD'], gitEnv, options),
    git(root, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], gitEnv, options),
  ]);
  if (status.code !== 0) return undefined;
  const entries: Promise<string>[] = [];
  const fields = status.out.split('\0');
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index]!;
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    if (/[RC]/.test(code)) index++; // The rename or copy source follows as its own field.
    const path = field.slice(3);
    entries.push(stat(join(root, path)).then(s => `${s.size}:${s.mtimeMs}`, () => '-').then(seen => `${code} ${path} ${seen}`));
  }
  const lines = (await Promise.all(entries)).sort();
  const digest = createHash('sha256').update([head.out.trim(), ...lines].join('\n')).digest('hex');
  return { digest, dirty: lines.length > 0 };
}

/**
 * Where a session's last checked checkout state lives: outside the checkout, one small file per checkout and
 * session, in a per-user folder because Linux shares /tmp. A planted file can only make the scripts run.
 */
function statePath(root: string, input: HookInput): string {
  const session = typeof input.session_id === 'string' ? input.session_id : typeof input.conversationId === 'string' ? input.conversationId : '';
  const file = `${createHash('sha256').update(`${root}\0${session}`).digest('hex').slice(0, 32)}.txt`;
  return join(tmpdir(), `edu-quality-${process.getuid?.() ?? 'user'}`, file);
}

/** Best effort: a state that cannot be saved only means the next stop runs the scripts again. */
async function save(path: string, digest: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true }).then(() => writeFile(path, digest)).catch(() => undefined);
}

export async function formatTypecheck(ctx: CliContext, fallback: string, host: QualityHost): Promise<void> {
  const failures: string[] = [];
  try {
    const input = await readInput(ctx);
    if (input.stop_hook_active === true || input.continuationActive === true) return;
    if (host === 'agy' && (input.terminationReason === 'USER_CANCELED' || input.terminationReason === 'ERROR')) return;
    const cwd = workspace(input, fallback, host);
    const check = cwd && await packageChecks(cwd);
    if (!check) return;
    // Like ECC's Stop batch, check only what changed: skip a turn that left the checkout as last checked,
    // or as committed on a session's first stop. Outside Git, run every time.
    const root = repositoryRoot(check.dir);
    const state = root && await checkoutState(root, ctx.env);
    const saved = root && statePath(root, input);
    if (state && saved) {
      const previous = await readFile(saved, 'utf8').catch(() => undefined);
      if (previous === undefined ? !state.dirty : previous === state.digest) {
        await save(saved, state.digest);
        return;
      }
    }
    for (const name of check.scripts) {
      const failure = await runScript(check.dir, name, ctx.env, 7_000);
      if (failure) failures.push(`npm run ${name} (${failure})`);
    }
    // Record the state after the scripts, so a formatter's own edits do not count as a change next time.
    const after = root && await checkoutState(root, ctx.env);
    if (after && saved) await save(saved, after.digest);
  } finally {
    const message = failures.length ? `Edu quality checks: ${failures.join(', ')}. See the project's script output by running the command directly.` : undefined;
    if (host === 'agy') {
      // Antigravity's "continue" asks the model to resume, so leave the failure in the hook log.
      ctx.out(JSON.stringify({ decision: 'stop' }));
      if (message) ctx.err(message);
    } else if (message) {
      ctx.out(JSON.stringify({ systemMessage: message }));
    }
  }
}
