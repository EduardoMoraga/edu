import {
  git
} from "./chunk-WWXBONEQ.js";
import {
  parseJsonObject
} from "./chunk-EWO5MKGL.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-KGNCZQL7.js";
import "./chunk-NVF65BIM.js";
import "./chunk-TWOWKS6O.js";
import "./chunk-VIPPJNXT.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-PHVJBVSJ.js";
import "./chunk-T2BRGQ4L.js";
import {
  killTree,
  trackChild
} from "./chunk-CAQVQMTA.js";
import {
  spawnCli
} from "./chunk-I5GLGCYA.js";
import "./chunk-FU6F7SQ5.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-IHVZAXKJ.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-7K6TIRRF.js";
import "./chunk-IMWH6VU2.js";
import "./chunk-6TYFMJA3.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-T3A5HW6S.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/cli/quality-hooks.ts
import { createHash, randomBytes } from "crypto";
import { existsSync } from "fs";
import { chmod, lstat, mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { dirname, isAbsolute, join, resolve } from "path";

// src/cli/quality-delete.ts
import { posix, win32 } from "path";
var REMOVE_ITEM = /* @__PURE__ */ new Set(["remove-item", "ri", "rm", "rmdir", "del", "erase", "rd"]);
var HOME_VAR = /^(?:\$\{HOME\}|\$HOME|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%)(?=$|[/\\])/i;
function resolveTarget(word, scope) {
  const path = scope.windows ? win32 : posix;
  let expanded = unquote(word);
  if (!scope.windows) expanded = expanded.replace(/\\([ \t;&|])/g, "$1");
  if (scope.windows || !/^['"]/.test(word)) expanded = expanded.replace(/^~(?=$|[/\\])/, () => scope.home);
  if (scope.windows || !word.startsWith("'")) expanded = expanded.replace(HOME_VAR, () => scope.home);
  if (scope.windows) expanded = expanded.replace(/^\/([a-z])(?=\/|$)\/?/i, "$1:/");
  const resolved = path.resolve(scope.cwd, expanded);
  return scope.windows ? resolved.toLowerCase() : resolved;
}
function protectedTarget(word, scope, glob) {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope);
  const wildcard = ["*", "*.*", ".*"].includes(path.basename(target)) && (scope.windows || !/['"]\s*$/.test(word));
  const directory = glob && wildcard ? path.dirname(target) : target;
  if (directory === path.parse(directory).root || directory.split(path.sep).includes(".git")) return true;
  return [scope.home, scope.repo].some((protectedPath) => {
    if (!protectedPath) return false;
    const relative = path.relative(directory, resolveTarget(protectedPath, scope));
    if (relative === "") return true;
    const first = relative.split(path.sep)[0];
    if (first === ".." || path.isAbsolute(relative)) return false;
    if (!glob || !wildcard) return true;
    const pattern = path.basename(target);
    if (pattern === ".*") return first.startsWith(".");
    return scope.windows || !first.startsWith(".") && (pattern === "*" || first.includes("."));
  });
}
function unquote(word) {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}
var PS_VALUE_PARAMS = [
  "path",
  "literalpath",
  "filter",
  "include",
  "exclude",
  "credential",
  "erroraction",
  "warningaction",
  "informationaction",
  "progressaction",
  "errorvariable",
  "warningvariable",
  "informationvariable",
  "outvariable",
  "outbuffer",
  "pipelinevariable"
];
var PS_PARAMS = [...PS_VALUE_PARAMS, "recurse", "force", "whatif", "confirm", "debug", "verbose"];
function powerShellDelete(words) {
  const targets = [];
  let recurse = false;
  let force = false;
  let literal = false;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const flag = /^-([a-z]+)(?::(.*))?$/is.exec(word);
    if (!flag) {
      if (!word.startsWith("-")) targets.push(word);
      continue;
    }
    const prefix = flag[1].toLowerCase();
    const matches = PS_PARAMS.includes(prefix) ? [prefix] : PS_PARAMS.filter((name2) => name2.startsWith(prefix));
    const [name] = matches;
    if (matches.length !== 1 || name === void 0) continue;
    const enabled = flag[2] === void 0 || /^\$true$/i.test(flag[2]);
    if (name === "whatif" && enabled) return void 0;
    if (name === "recurse") recurse = enabled;
    if (name === "force") force = enabled;
    if (!PS_VALUE_PARAMS.includes(name)) continue;
    const value = flag[2] || words[index + 1];
    if (!flag[2] && value && !value.startsWith("-")) index++;
    if ((name === "path" || name === "literalpath") && value && !value.startsWith("-")) {
      targets.push(value);
      literal ||= name === "literalpath";
    }
  }
  if (!recurse || !force) return void 0;
  return {
    targets: targets.flatMap((arg) => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []),
    glob: !literal
  };
}
function deleteTargets(exe, words) {
  const args = words.map(unquote);
  const end = exe === "rm" ? args.indexOf("--") : -1;
  const options = end < 0 ? args : args.slice(0, end);
  if (options.some((arg) => /^(?:--help|--version|-\?|\/\?|-whatif(?::\$true)?)$/i.test(arg))) return void 0;
  const powerShell = REMOVE_ITEM.has(exe) && powerShellDelete(words);
  if (powerShell) return powerShell;
  if (["del", "erase", "rd", "rmdir"].includes(exe)) {
    const switches = args.map((arg) => /^(?:(?:\/[a-z])+|\/[sqf]+)$/i.test(arg) ? arg.toLowerCase().replaceAll("/", "") : "");
    const flags = switches.join("");
    if (flags.includes("s") && flags.includes("q")) {
      return { targets: words.filter((_, index) => !switches[index]), glob: exe === "del" || exe === "erase" };
    }
  }
  if (exe !== "rm") return void 0;
  const recursive = options.some((option) => option === "--recursive" || /^-[^-]*[rR]/.test(option));
  const forced = options.some((option) => option === "--force" || /^-[^-]*f/.test(option));
  if (!recursive || !forced) return void 0;
  const targets = words.filter((_, index) => index !== end && (!args[index].startsWith("-") || end >= 0 && index > end));
  return { targets, glob: true };
}
function blocksDestructiveDelete(command, initialScope, depth = 0) {
  if (command.length > 128e3 || depth > 2) return false;
  let scope = initialScope;
  const lexer = initialScope.windows ? /(?<!\S)#[^\r\n]*|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|[^\s"';&|])+/g : /(?<!\S)#[^\r\n]*|<<|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|\\[ \t;&|]|[^\s"';&|<])+|</g;
  const tokens = [...command.matchAll(lexer), { 0: ";", index: command.length }];
  let segment = [];
  for (const match of tokens) {
    const token = match[0];
    const heredoc = token === "<<";
    if (token.startsWith("#")) continue;
    if (!heredoc && !/^[;&|\r\n]+$/.test(token)) {
      segment.push(match);
      continue;
    }
    const [prefix, operand] = segment.map((item) => item[0]);
    const wrapped = prefix && ["sudo", "command"].includes(executable(prefix)) && operand && !operand.startsWith("-");
    const commandTokens = wrapped ? segment.slice(1) : segment;
    const [head, ...words] = commandTokens.map((item) => item[0]);
    segment = [];
    if (!head && heredoc) return false;
    if (!head) continue;
    const exe = executable(head);
    const args = words.map(unquote);
    const unixShell = ["sh", "bash", "zsh"].includes(exe);
    if (unixShell || ["cmd", "pwsh", "powershell"].includes(exe)) {
      const wrapper = exe === "cmd" ? /^\/[ck]$/i : unixShell ? /^-[a-z]*c$/i : /^(?:-command|-c)$/i;
      const index = args.findIndex((arg) => wrapper.test(arg));
      const rest = words.slice(index + 1);
      const passesScriptArgs = unixShell && args.slice(0, index).some((arg) => !arg.startsWith("-") || arg === "--");
      if (index >= 0 && rest.length && !passesScriptArgs) {
        let nested = unixShell || rest.length === 1 ? unquote(rest[0]) : rest.join(" ");
        if (exe === "cmd") {
          const raw = command.slice(commandTokens[index + 2].index, match.index).trim();
          nested = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
        }
        if (blocksDestructiveDelete(nested, scope, depth + 1)) return true;
      }
    }
    const deletion = deleteTargets(exe, words);
    if (deletion?.targets.some((target) => protectedTarget(target, scope, deletion.glob))) return true;
    if (heredoc) return false;
    if (["cd", "chdir", "set-location"].includes(exe) && !token.includes("|")) {
      const destination = words.find((arg) => !/^(?:\/d|-path)$/i.test(arg));
      if (destination) scope = { ...scope, cwd: resolveTarget(destination, scope) };
    }
  }
  return false;
}
function executable(word) {
  return win32.basename(unquote(word).replace(/^@/, "")).toLowerCase().replace(/\.exe$/, "");
}

// src/cli/quality-hooks.ts
function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
async function readInput(ctx) {
  return parseJsonObject(await ctx.readStdin(1e3)) ?? {};
}
function absolute(value) {
  return typeof value === "string" && isAbsolute(value) ? value : void 0;
}
function workspace(input, fallback, host) {
  const reported = absolute(input.cwd);
  if (host !== "agy") return reported ?? fallback;
  const first = Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : void 0;
  return reported ?? absolute(first);
}
function repositoryRoot(cwd) {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return void 0;
  }
}
async function guardDelete(ctx, fallback, host, platform = process.platform) {
  let blocked = false;
  try {
    const input = await readInput(ctx);
    const call = record(input.toolCall);
    const args = record(host === "agy" ? call.args : input.tool_input);
    const command = host === "agy" ? args.CommandLine : args.command;
    if (typeof command !== "string") return;
    const base = workspace(input, fallback, host);
    const workdir = args.workdir ?? args.Cwd;
    const cwd = absolute(workdir) ?? (base && typeof workdir === "string" ? resolve(base, workdir) : base);
    if (!cwd) return;
    const repo = repositoryRoot(cwd) ?? (base && repositoryRoot(base));
    const windows = platform === "win32";
    const home = windows ? ctx.env.USERPROFILE || ctx.home : ctx.home;
    blocked = blocksDestructiveDelete(command, { cwd, home, repo, windows });
    if (blocked && host !== "agy") ctx.out(JSON.stringify({ hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: DENY_REASON
    } }));
  } finally {
    if (host === "agy") ctx.out(JSON.stringify(blocked ? { decision: "deny", reason: DENY_REASON } : { decision: "allow" }));
  }
}
var DENY_REASON = "Edu blocked a recursive delete targeting a filesystem root, home, repository root, their ancestors, or .git.";
var QUICK_SCRIPTS = [["format:check", "format", "fmt"], ["typecheck", "type-check", "type:check", "check:types"]];
async function packageChecks(cwd) {
  const root = repositoryRoot(cwd) ?? cwd;
  for (let dir = cwd; ; dir = dirname(dir)) {
    const manifest = await readFile(join(dir, "package.json"), "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return void 0;
    });
    if (manifest !== void 0) {
      const scripts = record(parseJsonObject(manifest)?.scripts);
      const selected = QUICK_SCRIPTS.map((names) => names.find((name) => typeof scripts[name] === "string" && scripts[name].trim())).filter((name) => name !== void 0);
      if (selected.length > 0) return { dir, scripts: selected };
    }
    if (dir === root || dir === dirname(dir)) return void 0;
  }
}
async function runScript(dir, name, env, timeoutMs) {
  const child = spawnCli("npm", ["run", name], {
    cwd: dir,
    env,
    stdio: "ignore",
    detached: process.platform !== "win32",
    windowsHide: true
  });
  const untrack = trackChild(child);
  return new Promise((resolve2) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      const finish = () => {
        child.unref();
        resolve2("timed out");
      };
      void killTree(child, "SIGKILL", { taskkillTimeoutMs: 1200 }).then(finish, finish);
    }, timeoutMs);
    child.once("exit", (code, signal) => {
      if (!clearRunTimer()) return;
      resolve2(code === 0 ? void 0 : signal ?? `exit ${code}`);
    });
    child.once("error", (error) => {
      if (clearRunTimer()) resolve2(error.code ?? "could not start");
    });
    function clearRunTimer() {
      clearTimeout(timer);
      return !timedOut;
    }
  }).finally(untrack);
}
async function checkoutState(root, env) {
  const gitEnv = { ...env, GIT_CEILING_DIRECTORIES: dirname(root) };
  const options = { timeoutMs: 2e3 };
  const [head, status] = await Promise.all([
    git(root, ["rev-parse", "-q", "--verify", "HEAD"], gitEnv, options),
    git(root, ["--no-optional-locks", "status", "--porcelain=v1", "-z", "--untracked-files=all"], gitEnv, options)
  ]);
  if (status.code !== 0) return void 0;
  const entries = [];
  const fields = status.out.split("\0");
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    if (/[RC]/.test(code)) index++;
    const path = field.slice(3);
    entries.push(stat(join(root, path)).then((s) => `${s.size}:${s.mtimeMs}`, () => "-").then((seen) => `${code} ${path} ${seen}`));
  }
  const lines = (await Promise.all(entries)).sort();
  const digest = createHash("sha256").update([head.out.trim(), ...lines].join("\n")).digest("hex");
  return { digest, dirty: lines.length > 0 };
}
async function statePath(root, input) {
  const session = typeof input.session_id === "string" ? input.session_id : typeof input.conversationId === "string" ? input.conversationId : "";
  const uid = process.getuid?.();
  const dir = join(tmpdir(), `edu-quality-${uid ?? "user"}`);
  await mkdir(dir, { mode: 448 }).catch(() => void 0);
  const info = await lstat(dir).catch(() => void 0);
  if (!info?.isDirectory()) return void 0;
  if (uid !== void 0) {
    if (info.uid !== uid) return void 0;
    if (info.mode & 63 && !await chmod(dir, 448).then(() => true, () => false)) return void 0;
  }
  return join(dir, `${createHash("sha256").update(`${root}\0${session}`).digest("hex").slice(0, 32)}.txt`);
}
async function save(path, digest) {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}`;
  await writeFile(temp, digest, { flag: "wx", mode: 384 }).then(() => rename(temp, path)).catch(() => rm(temp, { force: true })).catch(() => void 0);
}
async function formatTypecheck(ctx, fallback, host) {
  const failures = [];
  try {
    const input = await readInput(ctx);
    if (input.stop_hook_active === true || input.continuationActive === true) return;
    if (host === "agy" && (input.terminationReason === "USER_CANCELED" || input.terminationReason === "ERROR")) return;
    const cwd = workspace(input, fallback, host);
    const check = cwd && await packageChecks(cwd);
    if (!check) return;
    const root = repositoryRoot(check.dir);
    const state = root && await checkoutState(root, ctx.env);
    const saved = root && await statePath(root, input);
    if (state && saved) {
      const previous = await readFile(saved, "utf8").catch(() => void 0);
      if (previous === void 0 ? !state.dirty : previous === state.digest) {
        await save(saved, state.digest);
        return;
      }
    }
    for (const name of check.scripts) {
      const failure = await runScript(check.dir, name, ctx.env, 7e3);
      if (failure) failures.push(`npm run ${name} (${failure})`);
    }
    const after = root && await checkoutState(root, ctx.env);
    if (after && saved) await save(saved, after.digest);
  } finally {
    const message = failures.length ? `Edu quality checks: ${failures.join(", ")}. See the project's script output by running the command directly.` : void 0;
    if (host === "agy") {
      ctx.out(JSON.stringify({ decision: "stop" }));
      if (message) ctx.err(message);
    } else if (message) {
      ctx.out(JSON.stringify({ systemMessage: message }));
    }
  }
}
export {
  formatTypecheck,
  guardDelete
};
//# sourceMappingURL=quality-hooks-6RFQL4HV.js.map