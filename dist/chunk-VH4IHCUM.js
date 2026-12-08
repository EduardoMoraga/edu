// src/brain/safe-path.ts
import { lstat, realpath } from "fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "path";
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
    current = join(current, part);
    const stat = await lstat(current).catch((error) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
      throw error;
    });
    if (!stat) return;
    if (stat.isSymbolicLink()) {
      throw new UnsafeBrainPathError(`refusing to write ${parts.join("/")}: ${parts.slice(0, i + 1).join("/")} is a symbolic link inside the brain ${root}`);
    }
  }
}

export {
  isUnsafeBrainPath,
  assertInsideBrain
};
//# sourceMappingURL=chunk-VH4IHCUM.js.map