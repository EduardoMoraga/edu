import type { ChildProcess } from 'node:child_process';
import { spawnCli } from '../platform/index.js';
import { childEnv, cliOf } from '../platform/child-env.js';
import { killTree, trackChild } from '../platform/process-tree.js';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { EduEvent } from '../core/contracts.js';
import type { ParseContext } from './parse.js';

export const MAX_LINE_BYTES = 1024 * 1024;
const STDERR_TAIL_BYTES = 8 * 1024;

/** `stdin`, when set, is written to the child and closed: prompts travel there, not on the command line. */
export interface CommandSpec { command: string; args: string[]; stdin?: string }
export type LineParser = (line: string, ctx: ParseContext) => EduEvent[];

export async function binaryAvailable(binary: string): Promise<boolean> {
  const pathValue = process.env.PATH ?? '';
  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';')
    : [''];
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      try {
        await access(join(dir, `${binary}${extension}`), process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        return true;
      } catch { /* try next PATH candidate */ }
    }
  }
  return false;
}

const UNPARSED_TAIL_LINES = 5;
const UNPARSED_LINE_CHARS = 300;

function errorEvent(agentId: string, message: string): EduEvent {
  return { type: 'error', agentId, message, at: new Date().toISOString() };
}

/** Spawn one headless CLI in its own process group and normalize its JSONL stdout. */
export async function* runJsonlProcess(
  spec: CommandSpec,
  cwd: string,
  agentId: string,
  parser: LineParser,
  signal?: AbortSignal,
  finalize?: (exitCode: number | null, ctx: ParseContext) => EduEvent[],
): AsyncIterable<EduEvent> {
  let child: ChildProcess;
  try {
    // The worker names itself: its Edu MCP server gets no host variable from Codex, Cursor, OpenCode or Antigravity,
    // and the dispatcher's EDU_AGENT is not forwarded (the allowlist drops it), so a worker never writes as its caller.
    child = spawnCli(spec.command, spec.args, { cwd, env: childEnv(spec.command, { EDU_CREW_JOB: agentId, EDU_AGENT: cliOf(spec.command) }), detached: process.platform !== 'win32', stdio: [spec.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    if (spec.stdin !== undefined) {
      child.stdin?.on('error', () => undefined); // a child that exits early must not crash Edu with EPIPE
      child.stdin?.end(spec.stdin);
    }
  } catch (error) {
    yield errorEvent(agentId, `Unable to start ${spec.command}: ${String(error)}`);
    return;
  }
  const untrack = trackChild(child);

  let stderrTail = '';
  let spawnFailure: Error | undefined;
  let closed = false;
  let terminationRequested = false;
  let escalationTimer: NodeJS.Timeout | undefined;
  let escalationPromise: Promise<void> | undefined;
  let resolveEscalation!: () => void;
  let resolveClose!: (code: number | null) => void;
  const closePromise = new Promise<number | null>((resolve) => { resolveClose = resolve; });
  child.once('close', (code) => {
    closed = true;
    if (!terminationRequested && escalationTimer) clearTimeout(escalationTimer);
    resolveClose(code);
  });
  child.once('error', (error) => { spawnFailure = error; });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_BYTES);
  });
  const abort = (): void => {
    terminationRequested = true;
    void killTree(child, 'SIGTERM');
    if (!escalationTimer) {
      escalationPromise = new Promise((resolve) => { resolveEscalation = resolve; });
      escalationTimer = setTimeout(() => {
        void killTree(child, 'SIGKILL').finally(resolveEscalation);
      }, 250);
    }
  };
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });

  try {
  const decoder = new StringDecoder('utf8');
  const parseContext: ParseContext = { agentId };
  // A CLI that exits 0 without its final record did not finish: say so instead of reporting success.
  let ended = false;
  const unparsed: string[] = [];
  const parse = (line: string): EduEvent[] => {
    const events = parser(line, parseContext);
    if (events.some(event => event.type === 'agent.end' || event.type === 'run.end')) ended = true;
    if (!events.length && !line.trimStart().startsWith('{')) {
      unparsed.push(line.trim().slice(0, UNPARSED_LINE_CHARS));
      if (unparsed.length > UNPARSED_TAIL_LINES) unparsed.shift();
    }
    return events;
  };
  let pending = '';
  let pendingBytes = 0;
  let dropping = false;
  try {
    if (child.stdout) {
      for await (const chunk of child.stdout) {
        const decoded = decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        for (const char of decoded) {
          if (char === '\n') {
            if (!dropping) {
              const line = pending.endsWith('\r') ? pending.slice(0, -1) : pending;
              if (line.length) yield* parse(line);
            }
            pending = '';
            pendingBytes = 0;
            dropping = false;
          } else if (!dropping) {
            pending += char;
            pendingBytes += Buffer.byteLength(char, 'utf8');
            if (pendingBytes > MAX_LINE_BYTES) {
              dropping = true;
              pending = '';
              yield errorEvent(agentId, `Dropped JSONL line exceeding ${MAX_LINE_BYTES} bytes`);
            }
          }
        }
      }
    }
    const final = decoder.end();
    if (!dropping && (pending || final)) {
      pending += final;
      pendingBytes += Buffer.byteLength(final, 'utf8');
      if (pendingBytes > MAX_LINE_BYTES) yield errorEvent(agentId, `Dropped JSONL line exceeding ${MAX_LINE_BYTES} bytes`);
      else if (pending.trim()) yield* parse(pending);
    }
  } catch (error) {
    yield errorEvent(agentId, `Failed reading ${spec.command} output: ${String(error)}`);
  }

  const exitCode = await closePromise;
  if (spawnFailure) yield errorEvent(agentId, `Unable to start ${spec.command}: ${spawnFailure.message}`);
  else if (signal?.aborted) yield errorEvent(agentId, 'Process cancelled');
  else if (exitCode !== 0) {
    yield errorEvent(agentId, `${spec.command} exited with code ${String(exitCode)}${stderrTail ? `: ${stderrTail.trim()}` : ''}`);
  } else if (finalize) {
    yield* finalize(exitCode, parseContext);
  } else if (!ended) {
    const detail = [parseContext.lastError, unparsed.join('\n'), stderrTail.trim()].filter(Boolean).join('\n');
    yield errorEvent(agentId, `${spec.command} exited without reporting a result${detail ? `: ${detail}` : ''}`);
  }
  } finally {
    signal?.removeEventListener('abort', abort);
    if (!closed) {
      abort();
      await Promise.race([closePromise, new Promise((resolve) => setTimeout(resolve, 1000))]);
    }
    if (terminationRequested && escalationPromise) await escalationPromise;
    else if (escalationTimer) clearTimeout(escalationTimer);
    untrack();
  }
}
