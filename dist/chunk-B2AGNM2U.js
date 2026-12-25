import {
  assertInsideBrain,
  isUnsafeBrainPath
} from "./chunk-VH4IHCUM.js";

// src/platform/file-lock.ts
import { createHash, randomUUID } from "crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { join } from "path";
var LOCK_WAIT_MS = 5e3;
var LOCK_STALE_MS = 3e4;
var RECLAIM_STALE_MS = 1e4;
var pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
async function withHostLock(root, source, key, body, waitMs = LOCK_WAIT_MS) {
  const dir = join(root, "state", "locks", `${createHash("sha256").update(`${source}\0${key}`).digest("hex").slice(0, 32)}.lock`);
  await mkdir(join(root, "state", "locks"), { recursive: true });
  const deadline = Date.now() + waitMs;
  let token;
  for (; ; ) {
    let created = false;
    try {
      await mkdir(dir);
      created = true;
      await writeFile(join(dir, "owner"), String(process.pid));
      token = await writeLockToken(dir);
    } catch (error) {
      if (created) {
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
      if (error.code !== "EEXIST") throw error;
    }
    if (token) {
      if (await holdsLock(dir, token)) break;
      token = void 0;
      continue;
    }
    if (await staleLock(dir) && await reclaimStaleLock(dir, staleLock)) continue;
    if (Date.now() > deadline) throw new Error(`timed out waiting for the ${source} session lock`);
    await pause(25);
  }
  try {
    return await body();
  } finally {
    await releaseLock(dir, token, () => rm(dir, { recursive: true, force: true }));
  }
}
async function staleLock(dir) {
  try {
    const age = Date.now() - (await stat(dir)).mtimeMs;
    if (age < LOCK_STALE_MS) return false;
    const pid = Number((await readFile(join(dir, "owner"), "utf8").catch(() => "")).trim());
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false;
  }
}
async function writeLockToken(dir) {
  const token = randomUUID();
  await writeFile(join(dir, "token"), token);
  return token;
}
async function holdsLock(dir, token) {
  return (await readFile(join(dir, "token"), "utf8").catch(() => "")).trim() === token;
}
async function releaseLock(dir, token, remove) {
  if (await holdsLock(dir, token)) {
    await remove();
    return;
  }
  process.emitWarning(`lock ${dir} is no longer held by this process; left in place`, "EduWarning");
}
var reclaimSeams = {};
async function reclaimStaleLock(dir, isStale) {
  const marker = `${dir}.reclaim`;
  try {
    await mkdir(marker);
  } catch (error) {
    if (error.code === "EEXIST") await clearAbandonedMarker(marker);
    return false;
  }
  let mine;
  try {
    try {
      await writeFile(join(marker, "owner"), String(process.pid));
      mine = await writeLockToken(marker);
    } catch {
      return false;
    }
    if (!await holdsLock(marker, mine) || !await isStale(dir)) return false;
    if (!await holdsLock(marker, mine)) return false;
    return await removeByRename(dir);
  } finally {
    if (mine) await removeIfSame(marker, await identity(marker).catch(() => void 0), mine).catch(() => false);
  }
}
async function identity(path) {
  const { ino } = await stat(path, { bigint: true });
  return { ino, token: (await readFile(join(path, "token"), "utf8").catch(() => "")).trim() };
}
async function clearAbandonedMarker(marker) {
  let seen;
  try {
    if (!await abandoned(marker)) return;
    seen = await identity(marker);
  } catch {
    return;
  }
  await reclaimSeams.afterAbandonedCheck?.(marker);
  await removeIfSame(marker, seen, seen.token);
}
async function removeIfSame(path, seen, token) {
  if (!seen || seen.token !== token) return false;
  const claimed = `${path}.stale-${process.pid}-${randomUUID()}`;
  try {
    await rename(path, claimed);
  } catch {
    return false;
  }
  const got = await identity(claimed).catch(() => void 0);
  if (!got || got.ino !== seen.ino || got.token !== token) {
    await rename(claimed, path).catch(() => {
    });
    return false;
  }
  await rm(claimed, { recursive: true, force: true }).catch(() => {
  });
  return true;
}
async function abandoned(marker) {
  try {
    if (Date.now() - (await stat(marker)).mtimeMs < RECLAIM_STALE_MS) return false;
    const pid = Number((await readFile(join(marker, "owner"), "utf8").catch(() => "")).trim());
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false;
  }
}
async function removeByRename(path) {
  const claimed = `${path}.stale-${process.pid}-${randomUUID()}`;
  try {
    await rename(path, claimed);
  } catch {
    return false;
  }
  await rm(claimed, { recursive: true, force: true }).catch(() => {
  });
  return true;
}

// src/brain/note-lock.ts
import { AsyncLocalStorage } from "async_hooks";
import { realpathSync } from "fs";
import { mkdir as mkdir2, readFile as readFile2, rm as rm2, stat as stat2, writeFile as writeFile2 } from "fs/promises";
import { hostname } from "os";
import { basename, dirname, join as join2 } from "path";
var lockTiming = { waitMs: 15e3 };
var STALE_MS = 3e4;
var pause2 = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var alive2 = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
async function withUsageLock(root, body) {
  return withDirLock(join2(root, "state", "locks"), "brain-usage.lock", body, { label: "usage lock" });
}
function logLockDir(brainDir) {
  return join2(brainDir, ".edu-local", "locks", "log.lock");
}
async function withLogLock(brainDir, body) {
  const dir = logLockDir(brainDir);
  await assertInsideBrain(brainDir, join2(dir, "owner"));
  return withDirLock(dirname(dir), basename(dir), body, { label: "log lock", recheck: () => assertInsideBrain(brainDir, join2(dir, "owner")) });
}
function turnLockDir(brainDir) {
  return join2(brainDir, ".edu-local", "locks", "turn.lock");
}
var heldTurns = new AsyncLocalStorage();
async function withTurn(brainDir, agent, body) {
  await mkdir2(brainDir, { recursive: true });
  const key = realpathSync.native(brainDir);
  const held = heldTurns.getStore();
  if (held?.has(key)) return body();
  const dir = turnLockDir(key);
  const owner = { agent, pid: process.pid, host: hostname(), at: (/* @__PURE__ */ new Date()).toISOString() };
  const contained = () => assertInsideBrain(key, join2(dir, "owner"));
  let entered = false;
  try {
    await contained();
    return await withDirLock(dirname(dir), basename(dir), () => {
      entered = true;
      return heldTurns.run(new Set(held).add(key), body);
    }, { label: "turn", recheck: contained, owner });
  } catch (error) {
    if (entered || !isUnsafeBrainPath(error)) throw error;
    process.emitWarning(`${error.message}; skipped`, "EduWarning");
    return body();
  }
}
async function withTurns(brainDirs, agent, body) {
  await Promise.all(brainDirs.map((dir) => mkdir2(dir, { recursive: true })));
  const ordered = [...new Set(brainDirs.map((dir) => realpathSync.native(dir)))].sort();
  return ordered.reduceRight((inner, dir) => () => withTurn(dir, agent, inner), body)();
}
async function withDirLock(locks, name, body, { label, recheck, owner }) {
  const dir = join2(locks, name);
  await mkdir2(locks, { recursive: true });
  const deadline = Date.now() + lockTiming.waitMs;
  let token;
  for (; ; ) {
    let acquired = false;
    let contention;
    try {
      await mkdir2(dir);
      acquired = true;
    } catch (error) {
      contention = error;
      if (error.code !== "EEXIST" && !transientDirectoryError(error)) throw error;
    }
    if (acquired) {
      try {
        await writeFile2(join2(dir, "owner"), owner ? JSON.stringify(owner) : String(process.pid));
        token = await writeLockToken(dir);
      } catch (error) {
        await removeOwnedLock(dir);
        throw error;
      }
      if (await holdsLock(dir, token)) break;
      token = void 0;
      continue;
    }
    if (contention?.code === "EEXIST" && await stale(dir) && await reclaimStaleLock(dir, async (candidate) => {
      await recheck?.();
      return stale(candidate);
    })) continue;
    if (Date.now() > deadline) throw new Error(`timed out waiting for the brain ${label}${await heldBy(dir)}`);
    await pause2(10);
  }
  try {
    return await body();
  } finally {
    await releaseLock(dir, token, () => removeOwnedLock(dir));
  }
}
function transientDirectoryError(error) {
  return ["EPERM", "EBUSY", "ENOTEMPTY"].includes(error.code ?? "");
}
async function removeOwnedLock(dir) {
  const deadline = Date.now() + 1e3;
  for (; ; ) {
    try {
      await rm2(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!transientDirectoryError(error) || Date.now() >= deadline) throw error;
      await pause2(10);
    }
  }
}
async function readOwner(dir) {
  const text = (await readFile2(join2(dir, "owner"), "utf8").catch(() => "")).trim();
  if (!text.startsWith("{")) return { pid: Number(text) };
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
async function heldBy(dir) {
  const { agent, pid, host, at } = await readOwner(dir);
  return agent ? `, held by ${agent} (pid ${pid} on ${host} since ${at})` : "";
}
async function stale(dir) {
  try {
    if (Date.now() - (await stat2(dir)).mtimeMs < STALE_MS) return false;
    const { pid } = await readOwner(dir);
    return !(Number.isInteger(pid) && pid > 0 && alive2(pid));
  } catch {
    return false;
  }
}

export {
  withHostLock,
  withUsageLock,
  withLogLock,
  withTurns
};
//# sourceMappingURL=chunk-B2AGNM2U.js.map