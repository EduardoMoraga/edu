import {
  loadSessionProfile
} from "./chunk-D4XEW6AN.js";
import {
  AGENT_IDS
} from "./chunk-PHVJBVSJ.js";
import {
  atomicWrite
} from "./chunk-T3A5HW6S.js";

// src/presence/presence.ts
import { readFile, readdir } from "fs/promises";
import { hostname } from "os";
import { join } from "path";
import { z } from "zod";
var LIVE_MS = 12e4;
var HEARTBEAT_MS = 6e4;
var Time = z.iso.datetime();
var PresenceSchema = z.object({
  agent: z.enum(AGENT_IDS),
  profile: z.enum(["personal", "cheil"]),
  host: z.string().min(1),
  pid: z.number().int().positive(),
  startedAt: Time,
  seenAt: Time
});
var presenceDir = (home) => join(home, "state", "presence");
async function readRecord(file) {
  try {
    return PresenceSchema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return void 0;
  }
}
async function touchPresence(env, agent, now = /* @__PURE__ */ new Date()) {
  const profile = await loadSessionProfile({ env });
  const file = join(presenceDir(profile.home), `${agent}.json`);
  const host = hostname();
  const previous = await readRecord(file);
  const seenAt = now.toISOString();
  const startedAt = previous?.host === host && previous.pid === process.pid ? previous.startedAt : seenAt;
  const record = { agent, profile: profile.id, host, pid: process.pid, startedAt, seenAt };
  await atomicWrite(file, `${JSON.stringify(record, null, 2)}
`);
  return record;
}
async function listPresence(env, now = /* @__PURE__ */ new Date()) {
  const dir = presenceDir((await loadSessionProfile({ env })).home);
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith(".json"));
  const records = (await Promise.all(names.map((name) => readRecord(join(dir, name))))).filter((record) => record !== void 0);
  return records.sort((a, b) => AGENT_IDS.indexOf(a.agent) - AGENT_IDS.indexOf(b.agent)).map((record) => ({ ...record, live: now.getTime() - Date.parse(record.seenAt) <= LIVE_MS }));
}
async function startHeartbeat(env, agent, intervalMs = HEARTBEAT_MS) {
  let stopped = false;
  let inFlight = Promise.resolve();
  const beat = () => {
    inFlight = stopped ? inFlight : touchPresence(env, agent).then(() => void 0, () => void 0);
    return inFlight;
  };
  await beat();
  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}

export {
  touchPresence,
  listPresence,
  startHeartbeat
};
//# sourceMappingURL=chunk-NVF65BIM.js.map