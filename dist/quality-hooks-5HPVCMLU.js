import {
  git
} from "./chunk-JX43EA7O.js";
import {
  parseJsonObject
} from "./chunk-RRC4P7OB.js";
import "./chunk-5MOU67HI.js";
import "./chunk-ASHCDRZ2.js";
import "./chunk-IK4YS5DS.js";
import "./chunk-TWOWKS6O.js";
import "./chunk-SNL4WPY5.js";
import "./chunk-D4XEW6AN.js";
import "./chunk-H7MNQKTR.js";
import "./chunk-T2BRGQ4L.js";
import {
  killTree,
  trackChild
} from "./chunk-CAQVQMTA.js";
import {
  spawnCli
} from "./chunk-I5GLGCYA.js";
import "./chunk-GPDYNAGC.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-GX375K6N.js";
import "./chunk-OYME2TO2.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-4TWQU37N.js";
import "./chunk-BJ2FMJLF.js";
import "./chunk-TN77SU3F.js";
import "./chunk-4WUGZPWF.js";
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
var HOME_VAR = /^(?:\$\{HOME\}|\$HOME|\$\{env:(?:USERPROFILE|HOME)\}|\$env:(?:USERPROFILE|HOME)|%USERPROFILE%|%HOMEDRIVE%%HOMEPATH%)(?=$|[/\\])/i;
var PWD_VAR = /^(?:\$\{PWD\}|\$PWD|\$\(pwd\)|%CD%)(?=$|[/\\])/i;
var DRIVE_VAR = /^(?:\$\{env:(?:SystemDrive|HOMEDRIVE)\}|\$env:(?:SystemDrive|HOMEDRIVE)|%(?:SystemDrive|HOMEDRIVE)%)(?=$|[/\\])/i;
var PS_PARAMETER = /^[-\u2013\u2014\u2015]([a-z]+)(?::(.*))?$/is;
var PS_OPTION = /^[-\u2013\u2014\u2015]/;
var PS_HELP = /^[-\u2013\u2014\u2015]\?$/;
function resolveTarget(word, scope, posixShell) {
  const path = scope.windows ? win32 : posix;
  let expanded = unquote(word);
  if (posixShell) expanded = expanded.replace(/\\([ \t;&|<>(){}])/g, "$1");
  if (scope.windows || !/^['"]/.test(word)) {
    expanded = expanded.replace(/^~([^/\\]*)(?=$|[/\\])/, (_, user) => user ? path.join(path.dirname(scope.home), user) : scope.home);
  }
  if (scope.windows || !word.startsWith("'")) expanded = expanded.replace(HOME_VAR, () => scope.home).replace(PWD_VAR, () => scope.cwd);
  if (scope.windows) {
    expanded = expanded.replace(/^\\\\[?.]\\(?=[a-z]:)/i, "").replace(DRIVE_VAR, () => win32.parse(scope.home).root.slice(0, 2));
    expanded = expanded.replace(/^\/([a-z])(?=\/|$)\/?/i, "$1:/");
  }
  const resolved = path.resolve(scope.cwd, expanded);
  return scope.foldCase ?? scope.windows ? resolved.toLowerCase() : resolved;
}
function globMatcher(pattern, windows) {
  if (!/[*?[]/.test(pattern)) return void 0;
  const patterns = windows && pattern.endsWith(".*") ? [pattern, pattern.slice(0, -2) || "*"] : [pattern];
  const tests = patterns.map((glob) => {
    let source = windows || glob.startsWith(".") ? "" : String.raw`(?!\.)`;
    for (let index = 0; index < glob.length; index++) {
      const char = glob[index];
      const end = char === "[" ? glob.indexOf("]", index + 2) : -1;
      if (char === "*") source += ".*";
      else if (char === "?") source += ".";
      else if (end > 0) {
        source += `[${glob.slice(index + 1, end).replace(/^[!^]/, "^").replace(/[\\\]]/g, "\\$&")}]`;
        index = end;
      } else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    try {
      return new RegExp(`^${source}$`, "s");
    } catch {
      return void 0;
    }
  });
  return (name) => tests.some((test) => test?.test(name));
}
function protectedTarget(word, scope, glob, posixShell) {
  const path = scope.windows ? win32 : posix;
  const target = resolveTarget(word, scope, posixShell);
  const pattern = path.basename(target);
  const matches = glob && (scope.windows || !/['"]\s*$/.test(word)) ? globMatcher(pattern, scope.windows) : void 0;
  const directory = matches ? path.dirname(target) : target;
  if (directory.split(path.sep).some((part) => part.toLowerCase() === ".git")) return true;
  const root = directory === path.parse(directory).root;
  const broad = pattern.replace(/\[[^\]]*\]|[*?.]/g, "") === "";
  if (root && (!matches || broad)) return true;
  const repo = scope.repo && resolveTarget(scope.repo, scope, false);
  if (matches && directory === repo && matches(".git")) return true;
  return [scope.home, repo].some((protectedPath) => {
    if (!protectedPath) return false;
    const relative = path.relative(directory, resolveTarget(protectedPath, scope, false));
    if (relative === "") return !matches || broad;
    const first = relative.split(path.sep)[0];
    if (first === ".." || path.isAbsolute(relative)) return false;
    return !matches || matches(first);
  });
}
function unquote(word) {
  return word.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single);
}
function expandBraces(word) {
  const match = /^(.*?)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(word);
  return match ? match[2].split(",").map((part) => `${match[1]}${part}${match[3]}`) : [word];
}
function listedPaths(exe, words) {
  const paths = [];
  let pattern = "*";
  for (let index = 0; index < words.length; index++) {
    const word = unquote(words[index]);
    const named = /^-(?:path|literalpath|lp)(?::(.+))?$/i.exec(word);
    if (named) {
      const value = named[1] ?? words[++index];
      if (value) paths.push(value);
    } else if (/^-(?:filter|include)$/i.test(word)) {
      pattern = unquote(words[++index] ?? "*");
    } else if (word.startsWith("-")) {
      if (/^-(?:exclude|depth|attributes)$/i.test(word)) index++;
    } else {
      paths.push(words[index]);
    }
  }
  const items = (paths.length ? paths : ["."]).flatMap((path) => path.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []);
  return ["gi", "get-item"].includes(exe) ? items : items.map((path) => `${unquote(path).replace(/[/\\]$/, "")}/${pattern}`);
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
var PS_ALIASES = {
  ea: "erroraction",
  ev: "errorvariable",
  wa: "warningaction",
  wv: "warningvariable",
  infa: "informationaction",
  iv: "informationvariable",
  ov: "outvariable",
  ob: "outbuffer",
  pv: "pipelinevariable",
  proga: "progressaction",
  cf: "confirm",
  wi: "whatif",
  db: "debug",
  vb: "verbose"
};
function powerShellDelete(words) {
  const targets = [];
  let recurse = false;
  let literal = false;
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (PS_HELP.test(word)) return void 0;
    const flag = PS_PARAMETER.exec(word);
    if (!flag) {
      if (!PS_OPTION.test(word)) targets.push(word);
      continue;
    }
    const prefix = flag[1].toLowerCase();
    const alias = PS_ALIASES[prefix];
    const matches = alias ? [alias] : PS_PARAMS.includes(prefix) ? [prefix] : PS_PARAMS.filter((name2) => name2.startsWith(prefix));
    if (matches.length > 1) return void 0;
    const [name] = matches;
    if (name === void 0) continue;
    const enabled = flag[2] === void 0 || /^\$true$/i.test(flag[2]);
    if (name === "whatif" && enabled) return void 0;
    if (name === "recurse") recurse = enabled;
    if (!PS_VALUE_PARAMS.includes(name)) continue;
    const value = flag[2] || words[index + 1];
    if (!flag[2] && value && !PS_OPTION.test(value)) index++;
    if ((name === "path" || name === "literalpath") && value && !PS_OPTION.test(value)) {
      targets.push(value);
      literal ||= name === "literalpath";
    }
  }
  if (!recurse) return void 0;
  return {
    targets: targets.flatMap((arg) => arg.match(/(?:"[^"]*"|'[^']*'|[^,'"])+/g) ?? []),
    glob: !literal,
    piped: targets.length === 0
  };
}
function deleteTargets(exe, words) {
  const args = words.map(unquote);
  const powerShell = REMOVE_ITEM.has(exe) && powerShellDelete(words);
  if (powerShell) return powerShell;
  if (["del", "erase", "rd", "rmdir"].includes(exe) && !args.includes("/?")) {
    const switches = args.map((arg) => /^(?:(?:\/[a-z])+|\/[sqf]+)$/i.test(arg) ? arg.toLowerCase().replaceAll("/", "") : "");
    if (switches.join("").includes("s")) {
      return { targets: words.filter((_, index) => !switches[index]), glob: exe === "del" || exe === "erase" };
    }
  }
  if (exe !== "rm") return void 0;
  const targets = [];
  let recursive = false;
  let operands = false;
  for (let index = 0, end = false; index < args.length; index++) {
    const arg = args[index];
    if (end || !arg.startsWith("-") || arg === "-") {
      targets.push(...expandBraces(words[index]));
      operands = true;
      continue;
    }
    if (arg === "--") {
      end = true;
      continue;
    }
    const long = /^--([a-z-]+)/.exec(arg)?.[1];
    if (long !== void 0) {
      if ("recursive".startsWith(long)) recursive = true;
      if (!operands && ("help".startsWith(long) || long.length >= 4 && "version".startsWith(long))) return void 0;
    } else if (/^-[dfiIPRrvWx]+$/.test(arg)) {
      recursive ||= /[rR]/.test(arg);
    } else if (!operands) {
      return void 0;
    }
  }
  return recursive ? { targets, glob: true } : void 0;
}
var PREFIX_OPTIONS = { sudo: "ugpChUrtTDR", doas: "uC", nice: "n", env: "uCS", time: "fo", exec: "a" };
var PREFIXES = /* @__PURE__ */ new Set(["!", "{", "if", "then", "elif", "else", "do", "while", "until", "builtin", "command", "nohup", ...Object.keys(PREFIX_OPTIONS)]);
function commandStart(words) {
  let index = 0;
  while (index < words.length) {
    const word = unquote(words[index]);
    if (/^[A-Za-z_]\w*=/.test(word)) {
      index++;
      continue;
    }
    const name = executable(word);
    if (!PREFIXES.has(name)) break;
    index++;
    if (name === "if") index = cmdCondition(words, index);
    const valued = PREFIX_OPTIONS[name];
    while (index < words.length && /^-./.test(words[index])) {
      const option = words[index++];
      if (option === "--") break;
      if (valued && option.length === 2 && valued.includes(option[1])) index++;
    }
  }
  return index;
}
function cmdCondition(words, start) {
  const word = (index2) => unquote(words[index2] ?? "").toLowerCase();
  let index = start;
  if (word(index) === "/i") index++;
  if (word(index) === "not") index++;
  if (["exist", "defined", "errorlevel", "cmdextversion"].includes(word(index))) return index + 2;
  if (word(index).includes("==")) return word(index).endsWith("==") ? index + 2 : index + 1;
  if (["==", "equ", "neq", "lss", "leq", "gtr", "geq"].includes(word(index + 1))) return index + 3;
  return index;
}
function nestedCommand(exe, words, raw) {
  const args = words.map(unquote);
  if (["sh", "bash", "zsh", "dash", "ksh"].includes(exe)) {
    let inline = false;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (/^[-+][oO]$/.test(arg) || arg === "--rcfile" || arg === "--init-file") index++;
      else if (/^-[a-zA-Z]+$/.test(arg)) inline ||= arg.includes("c");
      else if (arg !== "--" && /^[-+]/.test(arg)) continue;
      else {
        const script = arg === "--" ? args[index + 1] : arg;
        return inline && script !== void 0 ? { text: script, dialect: { posixShell: true, comments: true } } : void 0;
      }
    }
    return void 0;
  }
  if (exe === "cmd") {
    return args.some((arg) => /^\/[ckr]$/i.test(arg)) ? { text: raw(), dialect: { posixShell: false, comments: false } } : void 0;
  }
  if (exe === "pwsh" || exe === "powershell") {
    for (let index = 0; index < args.length; index++) {
      const name = /^[-/](\w+)$/.exec(args[index])?.[1]?.toLowerCase();
      if (name === void 0) {
        const rest = words.slice(index);
        return { text: rest.length === 1 ? args[index] : rest.join(" "), dialect: { posixShell: false, comments: true } };
      }
      if (name === "c" || name.length >= 3 && "command".startsWith(name)) {
        const rest = words.slice(index + 1);
        return rest.length ? { text: rest.length === 1 ? unquote(rest[0]) : rest.join(" "), dialect: { posixShell: false, comments: true } } : void 0;
      }
      if (/^(?:ex|ep|w|v|inp|if|o|config|settings|custompipename|psconsolefile)/.test(name)) index++;
      else if (name === "f" || name === "file" || name.startsWith("e")) return void 0;
    }
  }
  return void 0;
}
var LISTING = /* @__PURE__ */ new Set(["get-childitem", "gci", "ls", "dir", "get-item", "gi"]);
var CHANGE_DIRECTORY = /* @__PURE__ */ new Set(["cd", "chdir", "pushd", "set-location", "sl", "push-location"]);
var RETURN_DIRECTORY = /* @__PURE__ */ new Set(["popd", "pop-location"]);
function lexer({ posixShell, comments }) {
  const comment = comments ? String.raw`(?<comment>(?<!\S)#[^\r\n]*)|` : "";
  const separators = posixShell ? ";&|()" : ";&|(){}";
  const escape = posixShell ? String.raw`\\[^\r\n]|` : "";
  const redirect = String.raw`(?:\d+|\*)?(?:>>|>&|>\||<&|<>|>|<<<|<<-?|<)`;
  return new RegExp(
    String.raw`${comment}(?<separator>[${separators}\r\n]+)|(?<redirect>${redirect})|(?:"[^"]*"|'[^']*'|\$\{[^{}$\r\n]*\}|${escape}[^\s"'<>${separators}])+`,
    "g"
  );
}
function skipHereDocuments(command, start, bodies) {
  let position = start;
  for (const { delimiter, tabs } of bodies) {
    const lines = /[^\n]*(?:\n|$)/gy;
    lines.lastIndex = position;
    let found = false;
    for (let line = lines.exec(command); line?.[0]; line = lines.exec(command)) {
      const text = line[0].replace(/\r?\n$/, "");
      if ((tabs ? text.replace(/^\t+/, "") : text) === delimiter) {
        position = lines.lastIndex;
        found = true;
        break;
      }
    }
    if (!found) return start;
  }
  return position;
}
var MAX_DIRECTORIES = 16;
function limit(directories) {
  const unique = [...new Set(directories)];
  return unique.length > MAX_DIRECTORIES ? [unique[0], ...unique.slice(1 - MAX_DIRECTORIES)] : unique;
}
function scan(command, scope, dialect, depth, start = [scope.cwd]) {
  if (depth > 3) return false;
  let cwds = start;
  let seen = start;
  const subshells = [];
  const bodies = [];
  let segment = [];
  let redirect;
  let piped;
  const tokens = lexer(dialect);
  const evaluate = (items, separator) => {
    const words = items.slice(commandStart(items.map((item) => item[0])));
    const [head, ...rest] = words.map((item) => item[0]);
    const input = piped;
    piped = void 0;
    if (!head) return false;
    const exe = executable(head);
    if (separator === "|" && LISTING.has(exe)) piped = listedPaths(exe, rest);
    const raw = () => {
      const index = rest.findIndex((arg) => /^\/[ckr]$/i.test(unquote(arg)));
      const first = words[index + 2];
      const last = words.at(-1);
      const text = first ? command.slice(first.index, last.index + last[0].length).trim() : "";
      return text.length > 1 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
    };
    const nested = nestedCommand(exe, rest, raw);
    if (nested && scan(nested.text, scope, nested.dialect, depth + 1, cwds)) return true;
    const deletion = deleteTargets(exe, rest);
    if (deletion) {
      const targets = deletion.piped ? input ?? [] : deletion.targets;
      if (cwds.some((cwd) => targets.some((target) => protectedTarget(target, { ...scope, cwd }, deletion.glob, dialect.posixShell)))) return true;
    }
    const back = RETURN_DIRECTORY.has(exe);
    if (back || CHANGE_DIRECTORY.has(exe)) {
      const destination = back ? void 0 : directoryArgument(rest);
      const next = back || destination === "-" ? seen : destination === void 0 ? [...cwds, scope.home] : cwds.map((cwd) => resolveTarget(destination, { ...scope, cwd }, dialect.posixShell));
      if (separator.startsWith("&&")) cwds = limit(next);
      else if (!separator.startsWith("||")) cwds = limit([...cwds, ...next]);
      seen = limit([...seen, ...cwds]);
    }
    return false;
  };
  for (; ; ) {
    const match = tokens.exec(command);
    if (match?.groups?.comment !== void 0) continue;
    const token = match?.[0] ?? ";";
    if (match && match.groups?.separator === void 0) {
      if (match.groups?.redirect !== void 0) {
        redirect = token;
        continue;
      }
      if (redirect === "<<" || redirect === "<<-") bodies.push({ delimiter: unquote(token).replace(/\\/g, ""), tabs: redirect === "<<-" });
      else if (!redirect) segment.push(match);
      redirect = void 0;
      continue;
    }
    redirect = void 0;
    if (evaluate(segment, token)) return true;
    segment = [];
    for (const char of token) {
      if (char === "(") subshells.push(cwds);
      else if (char === ")" && subshells.length) cwds = subshells.pop();
    }
    if (!match) return false;
    const newline = token.indexOf("\n");
    if (bodies.length && newline >= 0) tokens.lastIndex = skipHereDocuments(command, match.index + newline + 1, bodies.splice(0));
  }
}
function directoryArgument(words) {
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    const parameter = /^-(?:path|literalpath):(.+)$/is.exec(unquote(word));
    if (parameter) return parameter[1];
    if (word === "-" || !/^(?:-|\/d$)/i.test(unquote(word))) return word;
  }
  return void 0;
}
function blocksDestructiveDelete(command, scope) {
  if (command.length > 128e3) return false;
  const texts = /* @__PURE__ */ new Set([command, command.replace(/\\\r?\n|`\r?\n/g, "")]);
  const dialects = scope.windows ? [false, true] : [true];
  return [...texts].some((text) => dialects.some((posixShell) => scan(text, scope, { posixShell, comments: true }, 0)));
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
    blocked = blocksDestructiveDelete(command, { cwd, home, repo, windows, foldCase: windows || platform === "darwin" });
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
//# sourceMappingURL=quality-hooks-5HPVCMLU.js.map