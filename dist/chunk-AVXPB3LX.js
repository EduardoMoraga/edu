// src/context/guidance.ts
import { constants } from "fs";
import { lstat, open } from "fs/promises";
var GUIDANCE_BYTE_CAP = 64 * 1024;
function isHiddenInstructionChar(code) {
  return code === 173 || code === 1564 || code === 4447 || code === 4448 || code === 8203 || code === 12644 || code === 65440 || code >= 8234 && code <= 8238 || code >= 8288 && code <= 8292 || code >= 8294 && code <= 8297 || code === 65279 || code >= 917504 && code <= 917631 || code >= 917760 && code <= 917999;
}
var isJoiner = (code) => code === 8204 || code === 8205;
var InstructionsLinkError = class extends Error {
  code = "guidance-symlink";
  constructor(file) {
    super(`Refusing to read instructions through a symbolic link: ${file}`);
    this.name = "InstructionsLinkError";
  }
};
var isGuidanceLinkError = (error) => error instanceof InstructionsLinkError;
function stripHiddenInstructionChars(text) {
  let kept = "";
  let pendingJoiner = "";
  let joinerRun = 0;
  const flushJoiners = () => {
    if (joinerRun === 1) kept += pendingJoiner;
    pendingJoiner = "";
    joinerRun = 0;
  };
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code === void 0 || isHiddenInstructionChar(code)) continue;
    if (isJoiner(code)) {
      if (joinerRun === 0) pendingJoiner = char;
      joinerRun += 1;
      continue;
    }
    flushJoiners();
    kept += char;
  }
  flushJoiners();
  return kept;
}
async function readGuidanceFile(file, maxBytes = GUIDANCE_BYTE_CAP, seams = {}) {
  let info;
  try {
    info = await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return void 0;
    throw error;
  }
  if (info.isSymbolicLink()) throw new InstructionsLinkError(file);
  if (!info.isFile()) return void 0;
  await seams.afterCheck?.();
  let fh;
  try {
    fh = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const opened = await fh.stat();
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino) throw new InstructionsLinkError(file);
    const size = Math.max(0, Math.min(maxBytes, opened.size));
    const buf = Buffer.alloc(size);
    const { bytesRead } = size ? await fh.read(buf, 0, size, 0) : { bytesRead: 0 };
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch (error) {
    if (error instanceof InstructionsLinkError) throw error;
    if (error.code === "ELOOP") throw new InstructionsLinkError(file);
    throw error;
  } finally {
    await fh?.close();
  }
}

export {
  GUIDANCE_BYTE_CAP,
  InstructionsLinkError,
  isGuidanceLinkError,
  stripHiddenInstructionChars,
  readGuidanceFile
};
//# sourceMappingURL=chunk-AVXPB3LX.js.map