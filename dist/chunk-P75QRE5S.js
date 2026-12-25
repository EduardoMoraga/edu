import {
  assertInsideBrain,
  holdsLock,
  isUnsafeBrainPath,
  readOwnerText,
  reclaimStaleLock,
  releaseLock,
  writeLockToken
} from "./chunk-F3P6U3FL.js";

// src/brain/note-lock.ts
import { AsyncLocalStorage } from "async_hooks";
import { realpathSync } from "fs";
import { mkdir, rm, stat, writeFile } from "fs/promises";
import { hostname } from "os";
import { basename, dirname, join } from "path";
var lockTiming = { waitMs: 15e3 };
var STALE_MS = 3e4;
var pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};
async function withUsageLock(root, body) {
  return withDirLock(join(root, "state", "locks"), "brain-usage.lock", body, { label: "usage lock" });
}
function logLockDir(brainDir) {
  return join(brainDir, ".edu-local", "locks", "log.lock");
}
async function withLogLock(brainDir, body) {
  const dir = logLockDir(brainDir);
  await assertInsideBrain(brainDir, join(dir, "owner"));
  return withDirLock(dirname(dir), basename(dir), body, { label: "log lock", recheck: () => assertInsideBrain(brainDir, join(dir, "owner")) });
}
function turnLockDir(brainDir) {
  return join(brainDir, ".edu-local", "locks", "turn.lock");
}
var heldTurns = new AsyncLocalStorage();
async function withTurn(brainDir, agent, body) {
  await mkdir(brainDir, { recursive: true });
  const key = realpathSync.native(brainDir);
  const held = heldTurns.getStore();
  if (held?.has(key)) return body();
  const dir = turnLockDir(key);
  const owner = { agent, pid: process.pid, host: hostname(), at: (/* @__PURE__ */ new Date()).toISOString() };
  const contained = () => assertInsideBrain(key, join(dir, "owner"));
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
  await Promise.all(brainDirs.map((dir) => mkdir(dir, { recursive: true })));
  const ordered = [...new Set(brainDirs.map((dir) => realpathSync.native(dir)))].sort();
  return ordered.reduceRight((inner, dir) => () => withTurn(dir, agent, inner), body)();
}
async function withDirLock(locks, name, body, { label, recheck, owner }) {
  const dir = join(locks, name);
  await mkdir(locks, { recursive: true });
  const deadline = Date.now() + lockTiming.waitMs;
  let token;
  for (; ; ) {
    let acquired = false;
    let contention;
    try {
      await mkdir(dir);
      acquired = true;
    } catch (error) {
      contention = error;
      if (error.code !== "EEXIST" && !transientDirectoryError(error)) throw error;
    }
    if (acquired) {
      try {
        await writeFile(join(dir, "owner"), owner ? JSON.stringify(owner) : String(process.pid));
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
    await pause(10);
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
      await rm(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      if (!transientDirectoryError(error) || Date.now() >= deadline) throw error;
      await pause(10);
    }
  }
}
async function readOwner(dir) {
  const text = await readOwnerText(dir);
  if (!text.startsWith("{")) return { pid: Number(text) };
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
async function heldBy(dir) {
  const { agent, pid, host, at } = await readOwner(dir).catch(() => ({}));
  return agent ? `, held by ${agent} (pid ${pid} on ${host} since ${at})` : "";
}
async function stale(dir) {
  try {
    if (Date.now() - (await stat(dir)).mtimeMs < STALE_MS) return false;
    const { pid } = await readOwner(dir);
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false;
  }
}

export {
  withUsageLock,
  withLogLock,
  withTurns
};
//# sourceMappingURL=chunk-P75QRE5S.js.map