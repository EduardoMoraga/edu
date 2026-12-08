import {
  killTree,
  trackChild
} from "./chunk-CAQVQMTA.js";
import {
  LOCAL_DIR,
  atomicWrite,
  ensureLocalIgnored,
  folderKey
} from "./chunk-T3A5HW6S.js";

// src/evidence/registry.ts
import { spawn } from "child_process";
import { createHash } from "crypto";
import { mkdir, readFile } from "fs/promises";
import { join, resolve } from "path";
import { z } from "zod";
var CHECK_OUTPUT_HEAD_CHARS = 4 * 1024;
var CHECK_OUTPUT_TAIL_CHARS = 12 * 1024;
var CappedText = class {
  head = "";
  tail = "";
  omitted = 0;
  push(text) {
    if (this.head.length < CHECK_OUTPUT_HEAD_CHARS) {
      const room = CHECK_OUTPUT_HEAD_CHARS - this.head.length;
      this.head += text.slice(0, room);
      text = text.slice(room);
    }
    if (!text) return;
    this.tail += text;
    if (this.tail.length > CHECK_OUTPUT_TAIL_CHARS) {
      this.omitted += this.tail.length - CHECK_OUTPUT_TAIL_CHARS;
      this.tail = this.tail.slice(-CHECK_OUTPUT_TAIL_CHARS);
    }
  }
  toString() {
    return this.omitted ? `${this.head}
[\u2026 ${this.omitted} characters omitted \u2026]
${this.tail}` : this.head + this.tail;
  }
};
function streamMatcher(needle) {
  let carry = "";
  let found = needle === void 0 || needle === "";
  return {
    push(text) {
      if (found) return;
      const window = carry + text;
      found = window.includes(needle);
      carry = window.slice(-(needle.length - 1) || window.length);
    },
    get found() {
      return found;
    }
  };
}
var ToolSchema = z.object({
  id: z.string().min(1),
  command: z.string().min(1),
  description: z.string().optional(),
  timeoutMs: z.number().int().positive().optional()
}).strict();
var CheckSchema = z.object({
  id: z.string().min(1),
  requirementIds: z.array(z.string()),
  command: z.string().min(1),
  expect: z.object({ exitCode: z.number().int().optional(), stdoutIncludes: z.string().optional() }).strict(),
  timeoutMs: z.number().int().positive(),
  correction: z.string().min(1).optional()
}).strict();
var ToolRegistrySchema = z.array(ToolSchema);
var CheckRegistrySchema = z.array(CheckSchema);
var registryPath = (root, file) => join(root, ".edu", "harness", file);
async function loadTools(root) {
  return readRegistry(registryPath(root, "tools.json"), ToolRegistrySchema, []);
}
async function loadChecks(root) {
  return readRegistry(registryPath(root, "checks.json"), CheckRegistrySchema, []);
}
async function saveChecks(root, checks) {
  await writeRegistry(registryPath(root, "checks.json"), CheckRegistrySchema, checks);
}
function checkSetHash(checks) {
  const canonical = checks.map((check) => {
    const row = [check.id, check.requirementIds, check.command, check.expect.exitCode ?? null, check.expect.stdoutIncludes ?? null, check.timeoutMs];
    return check.correction === void 0 ? row : [...row, check.correction];
  });
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
var acceptancePath = (globalRoot, workspace) => join(globalRoot, LOCAL_DIR, "checks", `${folderKey(workspace)}.json`);
async function checksAccepted(globalRoot, workspace, checks) {
  if (!checks.length) return true;
  try {
    const pinned = JSON.parse(await readFile(acceptancePath(globalRoot, workspace), "utf8"));
    return pinned?.hash === checkSetHash(checks);
  } catch {
    return false;
  }
}
async function acceptChecks(globalRoot, workspace, checks) {
  await mkdir(join(globalRoot, LOCAL_DIR, "checks"), { recursive: true });
  await ensureLocalIgnored(globalRoot);
  await atomicWrite(acceptancePath(globalRoot, workspace), `${JSON.stringify({ workspace: resolve(workspace), hash: checkSetHash(checks), acceptedAt: (/* @__PURE__ */ new Date()).toISOString() }, null, 2)}
`);
}
async function readRegistry(path, schema, fallback) {
  try {
    return schema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}
async function writeRegistry(path, schema, value) {
  const validated = schema.parse(value);
  await atomicWrite(path, `${JSON.stringify(validated, null, 2)}
`);
}
async function runCheck(check, cwd, signal) {
  const started = Date.now();
  return new Promise((resolve2, reject) => {
    if (signal?.aborted) {
      resolve2({ checkId: check.id, ok: false, exitCode: null, durationMs: 0, timedOut: false, output: "aborted", stdout: "", stderr: "" });
      return;
    }
    const child = spawn(check.command, { cwd, ...checkSpawnOptions(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const untrack = trackChild(child);
    const output = new CappedText();
    const stdout = new CappedText();
    const stderr = new CappedText();
    const expected = streamMatcher(check.expect?.stdoutIncludes);
    let timedOut = false;
    const stop = () => {
      void killTree(child, "SIGTERM");
      const forceKill = setTimeout(() => void killTree(child, "SIGKILL"), 250);
      forceKill.unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, check.timeoutMs);
    timer.unref();
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout.push(chunk);
      output.push(chunk);
      expected.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr.push(chunk);
      output.push(chunk);
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      untrack();
      signal?.removeEventListener("abort", stop);
      if (signal?.aborted) {
        resolve2({ checkId: check.id, ok: false, exitCode: null, durationMs: Date.now() - started, timedOut: false, output: `${output.toString()}${error.message}`, stdout: stdout.toString(), stderr: stderr.toString() });
      } else reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      untrack();
      signal?.removeEventListener("abort", stop);
      const exitCode = code;
      const expectedExit = check.expect?.exitCode ?? 0;
      const ok = !timedOut && !signal?.aborted && exitCode === expectedExit && expected.found;
      resolve2({ checkId: check.id, ok, exitCode, durationMs: Date.now() - started, timedOut, output: output.toString(), stdout: stdout.toString(), stderr: stderr.toString() });
    });
  });
}
function checkSpawnOptions(platform = process.platform) {
  return { shell: true, detached: platform !== "win32" };
}

export {
  CHECK_OUTPUT_HEAD_CHARS,
  CHECK_OUTPUT_TAIL_CHARS,
  ToolSchema,
  CheckSchema,
  ToolRegistrySchema,
  CheckRegistrySchema,
  loadTools,
  loadChecks,
  saveChecks,
  checkSetHash,
  checksAccepted,
  acceptChecks,
  runCheck,
  checkSpawnOptions
};
//# sourceMappingURL=chunk-FRSHCK5D.js.map