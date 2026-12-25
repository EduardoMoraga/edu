// src/context/guidance.ts
import { constants } from "fs";
import { lstat, open } from "fs/promises";
var GUIDANCE_BYTE_CAP = 64 * 1024;
function isHiddenInstructionChar(code) {
  return code === 1564 || code === 8203 || code >= 8234 && code <= 8238 || code >= 8288 && code <= 8292 || code >= 8294 && code <= 8297 || code === 65279 || code >= 917504 && code <= 917631 || code >= 917760 && code <= 917999;
}
var GuidanceLinkError = class extends Error {
  code = "guidance-symlink";
  constructor(file) {
    super(`Refusing to read a symbolic link: ${file}`);
    this.name = "GuidanceLinkError";
  }
};
var isGuidanceLinkError = (error) => error instanceof GuidanceLinkError;
function stripHiddenInstructionChars(text) {
  let kept = "";
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === void 0 || !isHiddenInstructionChar(code)) kept += char;
  }
  return kept;
}
async function readGuidanceFile(file, maxBytes = GUIDANCE_BYTE_CAP) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return void 0;
    throw error;
  }
  if (info.isSymbolicLink()) throw new GuidanceLinkError(file);
  if (!info.isFile()) return void 0;
  const cap = Math.max(0, Math.min(maxBytes, info.size));
  let fh;
  try {
    fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    if (!cap) return "";
    const buf = Buffer.alloc(cap);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch (error) {
    if (error.code === "ELOOP") throw new GuidanceLinkError(file);
    throw error;
  } finally {
    await fh?.close();
  }
}

export {
  isGuidanceLinkError,
  stripHiddenInstructionChars,
  readGuidanceFile
};
//# sourceMappingURL=chunk-H72E5E7C.js.map