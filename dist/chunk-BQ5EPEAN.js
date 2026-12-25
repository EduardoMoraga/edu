// src/vault/git.ts
import { execFile } from "child_process";
var TOKEN_VARS = ["GH_TOKEN", "GITHUB_TOKEN"];
function gitEnv(env = process.env) {
  const next = {
    ...env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_EDITOR: "true",
    GIT_SEQUENCE_EDITOR: "true",
    GIT_MERGE_AUTOEDIT: "no",
    // Git Credential Manager (the default helper of Git for Windows) fails instead of opening a prompt.
    GCM_INTERACTIVE: "never"
  };
  if (TOKEN_VARS.some((name) => env[name])) {
    const count = Number(env.GIT_CONFIG_COUNT) || 0;
    next.GIT_CONFIG_COUNT = String(count + 1);
    next[`GIT_CONFIG_KEY_${count}`] = "credential.https://github.com.helper";
    next[`GIT_CONFIG_VALUE_${count}`] = '!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=${GH_TOKEN:-$GITHUB_TOKEN}"; }; f';
  }
  return next;
}
var GIT_TIMEOUT_MS = 6e4;
var GIT_TIMED_OUT = 124;
function git(cwd, args, env, options = {}) {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return new Promise((done) => {
    let settled = false;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(result);
    };
    const childEnv = gitEnv(env ?? process.env);
    if (options.sequenceEditor !== void 0) childEnv.GIT_SEQUENCE_EDITOR = options.sequenceEditor;
    const child = execFile("git", args, { cwd, maxBuffer: 64 * 1024 * 1024, env: childEnv, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? typeof error.code === "number" ? error.code : 1 : 0;
      finish({ code, out: String(stdout), err: String(stderr) });
    });
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish({ code: GIT_TIMED_OUT, out: "", err: `git ${args.filter((arg) => !arg.startsWith("-")).slice(0, 1).join("")} timed out after ${timeoutMs} ms` });
    }, timeoutMs);
    child.stdin?.on("error", () => void 0);
    child.stdin?.end();
  });
}
function gitBuffer(cwd, args, env, options = {}) {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  return new Promise((done) => {
    let settled = false;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(result);
    };
    const child = execFile("git", args, { cwd, maxBuffer: 256 * 1024 * 1024, env: gitEnv(env ?? process.env), windowsHide: true, encoding: "buffer" }, (error, stdout, stderr) => {
      const code = error ? typeof error.code === "number" ? error.code : 1 : 0;
      finish({ code, out: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), err: stderr.toString("utf8") });
    });
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      child.stdout?.destroy();
      child.stderr?.destroy();
      finish({ code: GIT_TIMED_OUT, out: Buffer.alloc(0), err: `git ${args.filter((arg) => !arg.startsWith("-")).slice(0, 1).join("")} timed out after ${timeoutMs} ms` });
    }, timeoutMs);
    child.stdin?.on("error", () => void 0);
    child.stdin?.end();
  });
}
var SECRET_NAMES = /* @__PURE__ */ new Set(["token", "pass", "passwd", "pwd", "key", "secret", "sig", "signature", "auth", "session", "sessionid", "jwt", "bearer"]);
var SECRET_PARTS = /token|secret|passw|apikey|signature|credential|auth/;
var SECRET_ENDS = /(?:key|sig|pwd)$/;
function paramName(raw) {
  try {
    return [...new URLSearchParams(`${raw}=`).keys()][0] ?? raw;
  } catch {
    return raw;
  }
}
function isSecretParam(raw) {
  const name = paramName(raw).toLowerCase().replace(/[^a-z0-9]/g, "");
  return Boolean(name) && (SECRET_NAMES.has(name) || SECRET_PARTS.test(name) || SECRET_ENDS.test(name));
}
function keepParams(list) {
  if (!list.includes("=")) return list;
  return list.split(/[&;]/).filter((part) => part && !isSecretParam(part.split("=")[0])).join("&");
}
function withoutCredentials(url) {
  const original = url.trim();
  let password;
  let clean = original.replace(/^(https?:\/\/)([^/\s@]+)@/i, (_all, scheme, info) => {
    const colon = info.indexOf(":");
    const secret = colon >= 0 ? info.slice(colon + 1) : info;
    try {
      password = decodeURIComponent(secret);
    } catch {
      password = secret;
    }
    return scheme;
  });
  let fragment = "";
  const hash = clean.indexOf("#");
  if (hash >= 0) {
    const kept = keepParams(clean.slice(hash + 1));
    fragment = kept ? `#${kept}` : "";
    clean = clean.slice(0, hash);
  }
  const query = clean.indexOf("?");
  if (query >= 0) {
    const kept = keepParams(clean.slice(query + 1));
    clean = `${clean.slice(0, query)}${kept ? `?${kept}` : ""}`;
  }
  clean += fragment;
  return { url: clean, ...password ? { password } : {}, stripped: clean !== original };
}
var PARAM = /([?&;#])([^=&;#?\s'"]+)=([^&;#\s'"]+)/g;
function redact(text, env = process.env) {
  let result = text.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, "$1***@").replace(PARAM, (all, sep, name) => isSecretParam(name) ? `${sep}${name}=***` : all);
  for (const name of TOKEN_VARS) {
    const value = env[name];
    if (value && value.length >= 8) result = result.split(value).join("***");
  }
  return result;
}
function remoteKey(url) {
  const trimmed = url.trim().replace(/\/+$/, "").replace(/\.git$/, "");
  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)(.+)$/.exec(trimmed);
  if (scp && !/^[a-z]:$/i.test(`${scp[1]}:`)) return `${scp[1].toLowerCase()}/${scp[2]}`;
  const parsed = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\/(.*)$/i.exec(trimmed);
  if (parsed) return `${parsed[1].toLowerCase()}/${parsed[2]}`;
  return trimmed.replace(/\\/g, "/");
}
function sameRemote(a, b) {
  return remoteKey(a) === remoteKey(b);
}
var gitLines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export {
  git,
  gitBuffer,
  withoutCredentials,
  redact,
  sameRemote,
  gitLines
};
//# sourceMappingURL=chunk-BQ5EPEAN.js.map