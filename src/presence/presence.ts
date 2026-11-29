/**
 * Which agents are at work in a profile. Each agent keeps one record, `<session home>/state/presence/<agent>.json`,
 * refreshed by a heartbeat (the MCP server), by `edu presence touch` (hooks, copy-paste doors) and by brain-writing
 * commands. A record is a fact about that agent alone, so agents never share a file; readers list the folder.
 */
import { readFile, readdir } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { atomicWrite } from '../brain/index.js';
import { AGENT_IDS, type AgentId } from '../core/agent.js';
import { loadSessionProfile } from '../profile/profile.js';

/** A record is live while its `seenAt` is this recent. */
export const LIVE_MS = 120_000;
export const HEARTBEAT_MS = 60_000;

const Time = z.iso.datetime();
const PresenceSchema = z.object({
  agent: z.enum(AGENT_IDS),
  profile: z.enum(['personal', 'cheil']),
  host: z.string().min(1),
  pid: z.number().int().positive(),
  startedAt: Time,
  seenAt: Time,
});

export type PresenceRecord = z.infer<typeof PresenceSchema>;
export type PresenceEntry = PresenceRecord & { live: boolean };

const presenceDir = (home: string) => join(home, 'state', 'presence');

async function readRecord(file: string): Promise<PresenceRecord | undefined> {
  try { return PresenceSchema.parse(JSON.parse(await readFile(file, 'utf8'))); }
  catch { return undefined; }
}

/**
 * Registers the agent in the session's profile, or refreshes its record. `startedAt` survives a refresh by the
 * same process on the same host and restarts for any other.
 */
export async function touchPresence(env: NodeJS.ProcessEnv, agent: AgentId, now = new Date()): Promise<PresenceRecord> {
  const profile = await loadSessionProfile({ env });
  const file = join(presenceDir(profile.home), `${agent}.json`);
  const host = hostname();
  const previous = await readRecord(file);
  const seenAt = now.toISOString();
  const startedAt = previous?.host === host && previous.pid === process.pid ? previous.startedAt : seenAt;
  const record: PresenceRecord = { agent, profile: profile.id, host, pid: process.pid, startedAt, seenAt };
  await atomicWrite(file, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** Every agent that has registered in the session's profile, in `AGENT_IDS` order, with whether it is live. */
export async function listPresence(env: NodeJS.ProcessEnv, now = new Date()): Promise<PresenceEntry[]> {
  const dir = presenceDir((await loadSessionProfile({ env })).home);
  const names = (await readdir(dir).catch(() => [])).filter(name => name.endsWith('.json'));
  const records = (await Promise.all(names.map(name => readRecord(join(dir, name))))).filter((record): record is PresenceRecord => record !== undefined);
  return records
    .sort((a, b) => AGENT_IDS.indexOf(a.agent) - AGENT_IDS.indexOf(b.agent))
    .map(record => ({ ...record, live: now.getTime() - Date.parse(record.seenAt) <= LIVE_MS }));
}

/**
 * Registers now and then every `intervalMs` until the returned function is called. The timer never keeps the
 * process alive, and a failed refresh is skipped: presence is advisory and must not stop the server that reports it.
 */
export async function startHeartbeat(env: NodeJS.ProcessEnv, agent: AgentId, intervalMs = HEARTBEAT_MS): Promise<() => Promise<void>> {
  let stopped = false;
  let inFlight: Promise<void> = Promise.resolve();
  const beat = () => { inFlight = stopped ? inFlight : touchPresence(env, agent).then(() => undefined, () => undefined); return inFlight; };
  await beat();
  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref();
  // A refresh already running when the heartbeat stops finishes before stop resolves, so nothing writes afterward.
  return async () => { stopped = true; clearInterval(timer); await inFlight; };
}
