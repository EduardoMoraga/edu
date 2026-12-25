// src/platform/file-lock.ts
import { createHash, randomUUID } from "crypto";
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from "fs/promises";
import { join } from "path";
var LOCK_WAIT_MS = 5e3;
var LOCK_STALE_MS = 3e4;
var RECLAIM_STALE_MS = 1e4;
var pause = (ms) => new Promise((resolve2) => setTimeout(resolve2, ms));
var TRANSIENT = /* @__PURE__ */ new Set(["EPERM", "EBUSY", "EACCES"]);
var TRANSIENT_RETRY_MS = [10, 20, 40, 80, 160, 320, 400];
async function whileBusy(op) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op();
    } catch (error) {
      const delay = TRANSIENT_RETRY_MS[attempt];
      if (!TRANSIENT.has(String(error.code)) || delay === void 0) throw error;
      await pause(delay);
    }
  }
}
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
    const pid = Number(await readOwnerText(dir));
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false;
  }
}
async function readOwnerText(dir) {
  try {
    return (await readFile(join(dir, "owner"), "utf8")).trim();
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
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
  let created;
  try {
    created = await whileBusy(() => dirId(marker));
  } catch {
    await whileBusy(() => rmdir(marker)).catch(() => {
    });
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
    const seen = await identity(dir).catch(() => void 0);
    if (!seen) return false;
    if (!await holdsLock(marker, mine) || !await isStale(dir)) return false;
    if (!await holdsLock(marker, mine)) return false;
    await reclaimSeams.afterStaleCheck?.(dir);
    return await removeIfSame(dir, seen, seen.token);
  } finally {
    if (mine) await removeIfSame(marker, await whileBusy(() => identity(marker)).catch(() => void 0), mine).catch(() => false);
    else await removeIfCreated(marker, created).catch(() => false);
  }
}
async function dirId(path) {
  const { dev, ino } = await stat(path, { bigint: true });
  return { dev, ino };
}
async function identity(path) {
  const { ino } = await stat(path, { bigint: true });
  try {
    return { ino, token: (await readFile(join(path, "token"), "utf8")).trim() };
  } catch (error) {
    if (error.code === "ENOENT") return { ino, token: "" };
    throw error;
  }
}
async function clearAbandonedMarker(marker) {
  let seen;
  try {
    seen = await identity(marker);
    if (!await abandoned(marker, seen.ino)) return;
  } catch {
    return;
  }
  await reclaimSeams.afterAbandonedCheck?.(marker);
  await removeIfSame(marker, seen, seen.token);
}
async function removeIfSame(path, seen, token) {
  if (!seen || seen.token !== token) return false;
  return removeVerified(path, async (claimed) => {
    const got = await whileBusy(() => identity(claimed));
    return got.ino === seen.ino && got.token === token;
  });
}
async function removeIfCreated(path, created) {
  return removeVerified(path, async (claimed) => {
    const got = await whileBusy(() => dirId(claimed));
    return got.dev === created.dev && got.ino === created.ino;
  });
}
async function removeVerified(path, same) {
  const claimed = `${path}.stale-${process.pid}-${randomUUID()}`;
  try {
    await whileBusy(() => rename(path, claimed));
  } catch {
    return false;
  }
  if (!await same(claimed).catch(() => false)) {
    await whileBusy(() => rename(claimed, path)).catch(() => {
    });
    return false;
  }
  await rm(claimed, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }).catch(() => {
  });
  return true;
}
async function abandoned(marker, ino) {
  try {
    const info = await stat(marker, { bigint: true });
    if (info.ino !== ino || Date.now() - Number(info.mtimeMs) < RECLAIM_STALE_MS) return false;
    const pid = Number(await readOwnerText(marker));
    if ((await stat(marker, { bigint: true })).ino !== ino) return false;
    return !(Number.isInteger(pid) && pid > 0 && alive(pid));
  } catch {
    return false;
  }
}

// src/brain/safe-path.ts
import { lstat, realpath } from "fs/promises";
import { isAbsolute, join as join2, relative, resolve, sep } from "path";
var UnsafeBrainPathError = class extends Error {
  code = "unsafe-brain-path";
  constructor(message) {
    super(message);
    this.name = "UnsafeBrainPathError";
  }
};
var isUnsafeBrainPath = (error) => error instanceof UnsafeBrainPathError;
var below = (base, path) => {
  const rel = relative(base, path);
  return rel === "" || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`) ? void 0 : rel;
};
var canonicalRoots = /* @__PURE__ */ new Map();
async function canonicalRoot(root, fresh = false) {
  const key = resolve(root);
  if (!fresh && canonicalRoots.has(key)) return canonicalRoots.get(key);
  try {
    const real = await realpath(key);
    canonicalRoots.set(key, real);
    return real;
  } catch {
    return void 0;
  }
}
async function assertInsideBrain(root, path) {
  const target = resolve(path);
  let base = resolve(root);
  let rel = below(base, target);
  if (rel === void 0) {
    for (const fresh of [false, true]) {
      const real = await canonicalRoot(root, fresh);
      if (real && (rel = below(real, target)) !== void 0) {
        base = real;
        break;
      }
    }
  }
  if (rel === void 0) {
    const real = await canonicalRoot(root, true);
    for (let dir = resolve(target, ".."); real && rel === void 0; dir = resolve(dir, "..")) {
      if (await realpath(dir).catch(() => void 0) === real) {
        base = dir;
        rel = below(dir, target);
      }
      if (resolve(dir, "..") === dir) break;
    }
  }
  if (rel === void 0) throw new UnsafeBrainPathError(`refusing to write ${path}: it is outside the brain ${root}`);
  const parts = rel.split(sep);
  let current = base;
  for (const [i, part] of parts.entries()) {
    current = join2(current, part);
    const stat2 = await lstat(current).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
      throw error;
    });
    if (!stat2) return;
    if (stat2.isSymbolicLink()) {
      throw new UnsafeBrainPathError(`refusing to write ${parts.join("/")}: ${parts.slice(0, i + 1).join("/")} is a symbolic link inside the brain ${root}`);
    }
  }
}

export {
  withHostLock,
  readOwnerText,
  writeLockToken,
  holdsLock,
  releaseLock,
  reclaimStaleLock,
  isUnsafeBrainPath,
  assertInsideBrain
};
//# sourceMappingURL=chunk-WHSMF2EZ.js.map