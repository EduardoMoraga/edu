import {
  brainPath
} from "./chunk-TN77SU3F.js";

// src/vault/link.ts
import { realpathSync } from "fs";
import { lstat, mkdir, readlink, symlink } from "fs/promises";
import { basename, dirname, join, resolve } from "path";
function linkName(location) {
  return location.scope === "global" ? "_global" : basename(dirname(location.root)) || "project";
}
function brainDir(location) {
  return brainPath(location);
}
function linkPath(vault, location) {
  return join(resolve(vault), "Edu", linkName(location));
}
function plainAbsolute(path) {
  if (/^\\\\\?\\UNC\\/i.test(path)) return `\\\\${path.slice(8)}`;
  if (/^\\\\\?\\[A-Za-z]:\\/.test(path)) return path.slice(4);
  return path;
}
async function canonicalPath(path) {
  return plainAbsolute(realpathSync.native(path));
}
async function samePath(a, b) {
  const left = await canonicalPath(a).catch(() => plainAbsolute(resolve(a)));
  const right = await canonicalPath(b).catch(() => plainAbsolute(resolve(b)));
  return left === right;
}
async function linkState(link, target) {
  let info;
  try {
    info = await lstat(link);
  } catch {
    return "missing";
  }
  if (!info.isSymbolicLink()) return "conflict";
  const pointsTo = resolve(dirname(link), await readlink(link));
  return await samePath(pointsTo, target) ? "ok" : "conflict";
}
async function createVaultLink(link, target, platform = process.platform) {
  const state = await linkState(link, target);
  if (state === "ok") return "exists";
  if (state === "conflict") throw Object.assign(new Error(`link conflict: ${link}`), { code: "ELINKCONFLICT" });
  await mkdir(dirname(link), { recursive: true });
  await mkdir(target, { recursive: true });
  await symlink(resolve(target), link, platform === "win32" ? "junction" : "dir");
  return "created";
}

export {
  linkName,
  brainDir,
  linkPath,
  canonicalPath,
  linkState,
  createVaultLink
};
//# sourceMappingURL=chunk-C6TYVVRY.js.map