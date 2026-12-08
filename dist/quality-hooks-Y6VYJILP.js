import {
  parseJsonObject
} from "./chunk-G73JSHMH.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-BMG2C2EJ.js";
import "./chunk-NVF65BIM.js";
import "./chunk-WZMNRJB2.js";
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
} from "./chunk-YUBPDETH.js";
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
import { existsSync } from "fs";
import { readFile } from "fs/promises";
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
  const resolved = path.resolve(scope.cwd, expanded);
  return scope.windows ? resolved.toLowerCase() : resolved;
}
function protectedTarget(word, scope, glob) {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope);
  const wildcard = ["*", "*.*", ".*"].includes(path.basename(target)) && (scope.windows || !/['"]\s*$/.test(word));
  const directory = glob && wildcard ? path.dirname(target) : target;
  return directory === path.parse(directory).root || directory === resolveTarget(scope.home, scope) || scope.repo !== void 0 && directory === resolveTarget(scope.repo, scope) || directory.split(path.sep).includes(".git");
}
function unquote(word) {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}
function deleteTargets(exe, args) {
  const end = exe === "rm" ? args.indexOf("--") : -1;
  const options = end < 0 ? args : args.slice(0, end);
  if (options.some((arg) => /^(?:--help|--version|-\?|\/\?|-whatif(?::\$true)?)$/i.test(arg))) return void 0;
  if (REMOVE_ITEM.has(exe) && args.some((arg) => /^-recurse(?::\$true)?$/i.test(arg)) && args.some((arg) => /^-force(?::\$true)?$/i.test(arg))) {
    const targets2 = args.filter((arg) => !arg.startsWith("-")).flatMap((arg) => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []);
    return { targets: targets2, glob: !args.some((arg) => /^-literalpath$/i.test(arg)) };
  }
  const cmdArgs = args.flatMap((arg) => /^\/(?:[sqf])+$/i.test(arg) ? [...arg.slice(1).toLowerCase()].map((flag) => `/${flag}`) : [arg]);
  if (["del", "erase", "rd", "rmdir"].includes(exe) && cmdArgs.includes("/s") && cmdArgs.includes("/q")) {
    return { targets: cmdArgs.filter((arg) => !/^\/[a-z]$/i.test(arg)), glob: exe === "del" || exe === "erase" };
  }
  if (exe !== "rm") return void 0;
  const recursive = options.some((option) => option === "--recursive" || /^-[^-]*[rR]/.test(option));
  const forced = options.some((option) => option === "--force" || /^-[^-]*f/.test(option));
  if (!recursive || !forced) return void 0;
  const targets = args.filter((arg, index) => index !== end && (!arg.startsWith("-") || end >= 0 && index > end));
  return { targets, glob: true };
}
function blocksDestructiveDelete(command, initialScope, depth = 0) {
  if (command.length > 128e3 || depth > 2) return false;
  let scope = initialScope;
  const lexer = initialScope.windows ? /(?<!\S)#[^\r\n]*|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|[^\s"';&|])+/g : /(?<!\S)#[^\r\n]*|<<|[;&|\r\n]+|(?:"[^"]*"|'[^']*'|\\[ \t;&|]|[^\s"';&|<])+|</g;
  const tokens = command.match(lexer) ?? [];
  let segment = [];
  for (const token of [...tokens, ";"]) {
    const heredoc = token === "<<";
    if (token.startsWith("#")) continue;
    if (!heredoc && !/^[;&|\r\n]+$/.test(token)) {
      segment.push(token);
      continue;
    }
    const [prefix, operand] = segment;
    const wrapped = prefix && ["sudo", "command"].includes(executable(prefix)) && operand && !operand.startsWith("-");
    const [head, ...words] = wrapped ? segment.slice(1) : segment;
    segment = [];
    if (!head && heredoc) return false;
    if (!head) continue;
    const exe = executable(head);
    const args = words.map(unquote);
    const unixShell = ["sh", "bash", "zsh"].includes(exe);
    if (unixShell || ["cmd", "pwsh", "powershell"].includes(exe)) {
      const wrapper = exe === "cmd" ? /^\/[ck]$/i : /^(?:-command|-[il]*c)$/i;
      const index = args.findIndex((arg) => wrapper.test(arg));
      const rest = words.slice(index + 1);
      if (index >= 0 && rest.length) {
        const nested = unixShell || rest.length === 1 ? unquote(rest[0]) : rest.join(" ");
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
async function guardDelete(ctx, fallback, host) {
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
    blocked = blocksDestructiveDelete(command, { cwd, home: ctx.home, repo, windows: process.platform === "win32" });
    if (blocked && host !== "agy") ctx.out(JSON.stringify({ hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: DENY_REASON
    } }));
  } finally {
    if (host === "agy") ctx.out(JSON.stringify(blocked ? { decision: "deny", reason: DENY_REASON } : { decision: "allow" }));
  }
}
var DENY_REASON = "Edu blocked a recursive delete targeting a filesystem root, home, repository root, or .git.";
var QUICK_SCRIPTS = [["format", "fmt", "format:check"], ["typecheck", "type-check", "type:check", "check:types"]];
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
async function formatTypecheck(ctx, fallback, host) {
  const failures = [];
  try {
    const input = await readInput(ctx);
    if (input.stop_hook_active === true || input.continuationActive === true) return;
    const cwd = workspace(input, fallback, host);
    const check = cwd && await packageChecks(cwd);
    if (!check) return;
    for (const name of check.scripts) {
      const failure = await runScript(check.dir, name, ctx.env, 7e3);
      if (failure) failures.push(`npm run ${name} (${failure})`);
    }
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
//# sourceMappingURL=quality-hooks-Y6VYJILP.js.map