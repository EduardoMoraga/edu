// src/context/guidance.ts
import { constants } from "fs";
import { lstat, open } from "fs/promises";
var GUIDANCE_BYTE_CAP = 64 * 1024;
var HIDDEN_INSTRUCTION_CHARS = /[\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]/gu;
var GuidanceLinkError = class extends Error {
  code = "guidance-symlink";
  constructor(file) {
    super(`Refusing to read a symbolic link: ${file}`);
    this.name = "GuidanceLinkError";
  }
};
var isGuidanceLinkError = (error) => error instanceof GuidanceLinkError;
function stripHiddenInstructionChars(text) {
  return text.replace(HIDDEN_INSTRUCTION_CHARS, "");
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
  const fh = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!cap) return "";
    const buf = Buffer.alloc(cap);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch (error) {
    if (error.code === "ELOOP") throw new GuidanceLinkError(file);
    throw error;
  } finally {
    await fh.close();
  }
}

export {
  isGuidanceLinkError,
  stripHiddenInstructionChars,
  readGuidanceFile
};
//# sourceMappingURL=chunk-HLGETWOG.js.map