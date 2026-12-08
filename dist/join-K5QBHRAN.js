import {
  assertSafeTarget,
  ensureRepoFiles,
  isAppendOnly,
  isGenerated,
  keepBothCopy,
  localCopyName,
  mergeAppendOnly,
  syncBrain
} from "./chunk-GT3XK2FR.js";
import {
  git,
  gitLines,
  redact,
  sameRemote,
  withoutCredentials
} from "./chunk-WWXBONEQ.js";
import {
  canonicalPath,
  createVaultLink
} from "./chunk-C6TYVVRY.js";
import "./chunk-UPSPAYW3.js";
import {
  ProfileError,
  assertProfileRemote,
  assertProfileVault,
  defaultVaultDir,
  profileJson,
  readHomeProfile,
  sameProfileHome
} from "./chunk-D4XEW6AN.js";
import "./chunk-IHVZAXKJ.js";
import "./chunk-IMWH6VU2.js";
import "./chunk-VH4IHCUM.js";
import "./chunk-TN77SU3F.js";
import "./chunk-IF4OMWY6.js";
import "./chunk-U76EFX5G.js";

// src/vault/join.ts
import { copyFile, lstat, mkdir, readdir, readFile, readlink, rename, symlink, writeFile } from "fs/promises";
import { hostname } from "os";
import { dirname, join, posix, relative, resolve, sep, win32 } from "path";
var exists = (path) => lstat(path).then(() => true, () => false);
var pathsFor = (platform) => platform === "win32" ? win32 : posix;
function plannedVault(eduHome, link, subdir, vaultPath, platform) {
  const paths = pathsFor(platform);
  const repo = paths.resolve(vaultPath ?? (subdir ? paths.join(eduHome, "vault") : link));
  return { repo, brain: subdir ? paths.join(repo, subdir) : repo };
}
function guardVault(binding, repo, brain, platform) {
  if (binding) assertProfileVault(binding, repo, brain, { platform });
}
async function saveProfile(binding, brain, platform) {
  const paths = pathsFor(platform);
  const resolvedBrain = await canonicalPath(brain).catch(() => paths.resolve(brain));
  const profile = binding.id === "personal" ? { ...binding, brain: resolvedBrain } : { ...binding, brain: resolvedBrain };
  const next = profileJson(profile, { platform });
  const file = paths.join(binding.home, "profile.json");
  const current = await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return void 0;
    throw error;
  });
  if (current === next) return;
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, next);
  await rename(tmp, file);
}
async function keepLocalCopy(root, path, content, host) {
  return keepBothCopy(root, path, host, localCopyName, () => content);
}
async function writeInside(root, path, content) {
  const target = join(root, path);
  await assertSafeTarget(root, target);
  await writeFile(target, content);
}
async function brainIn(repo, subdir) {
  if (!subdir) return repo;
  const brain = join(repo, subdir);
  await assertSafeTarget(repo, brain);
  await mkdir(brain, { recursive: true });
  return brain;
}
var isLineSet = (path) => /(^|\/)\.git(ignore|attributes)$/.test(path);
function unionLines(remote, local) {
  const seen = /* @__PURE__ */ new Set();
  const keep = [...remote.split(/\r?\n/), ...local.split(/\r?\n/)].filter((line) => line.trim() === "" ? false : !seen.has(line) && Boolean(seen.add(line)));
  return `${keep.join("\n")}
`;
}
function autoMerge(path, remote, local) {
  if (isAppendOnly(path)) return mergeAppendOnly(remote, local);
  if (isLineSet(path)) return unionLines(remote, local);
  if (isGenerated(path)) return remote;
  return void 0;
}
async function joinBrain(options) {
  const env = options.env ?? process.env;
  try {
    return await join_(options, env);
  } catch (error) {
    throw new Error(redact(error.message, env));
  }
}
async function join_(options, givenEnv) {
  const credentials = withoutCredentials(options.url);
  const url = credentials.url;
  let env = givenEnv;
  if (credentials.password && /^https:\/\/github\.com\//i.test(url) && !env.GH_TOKEN && !env.GITHUB_TOKEN) env = { ...env, GH_TOKEN: credentials.password };
  const note = credentials.stripped ? ["credentials removed from the remote URL: use GH_TOKEN or a Git credential helper"] : [];
  const host = (options.host ?? `${options.cloud ? "cloud-" : ""}${hostname().split(".")[0]}`).replace(/[^\w.-]+/g, "-");
  const branch = options.branch ?? "main";
  const subdir = options.subdir?.replace(/[\\/]+$/, "") || void 0;
  if (subdir && (subdir.split(/[\\/]/).includes("..") || resolve("/", subdir) === resolve("/"))) throw new Error(`invalid --subdir: ${subdir}`);
  const link = join(options.eduHome, "brain");
  const platform = options.platform ?? process.platform;
  const binding = options.binding;
  const vaultPath = options.path ?? (binding ? defaultVaultDir(binding, platform) : void 0);
  if (binding) {
    assertProfileRemote(binding, url);
    if (!sameProfileHome(binding.home, options.eduHome, platform)) {
      throw new ProfileError("home-mismatch", `profile home ${binding.home} does not match the session home ${options.eduHome}`);
    }
    const planned = plannedVault(options.eduHome, link, subdir, vaultPath, platform);
    guardVault(binding, planned.repo, planned.brain, platform);
    const existing = await readHomeProfile({ env: { EDU_HOME: binding.home }, platform });
    if (existing && existing.id !== binding.id) {
      throw new ProfileError("invalid", `this home is a ${existing.id} profile; refusing to join it as ${binding.id}`);
    }
  }
  const report = (action, repo, brain, extra = {}) => ({ action, remote: redact(url, env), branch, repo, brain, link, added: [], keptBoth: [], setup: [...note], ...extra });
  let result;
  if (await exists(link)) {
    const current = await canonicalPath(link).catch(() => {
      throw new Error(`${link} is a broken link; fix or remove it, then run edu join again`);
    });
    const top = await git(current, ["rev-parse", "--show-toplevel"], env);
    if (top.code === 0 && !await isInside(current, options.eduHome, top.out.trim())) {
      const repo = top.out.trim();
      const origin = (await git(repo, ["remote", "get-url", "origin"], env)).out.trim();
      if (origin && sameRemote(origin, url)) {
        guardVault(binding, repo, current, platform);
        result = report("already-joined", repo, current);
      } else if (origin) throw new Error(`the brain is already linked to ${redact(origin, env)}; refusing to change it`);
      else {
        guardVault(binding, repo, current, platform);
        result = report("merged", repo, current, await mergeRemote(repo, url, branch, host, env));
      }
    } else if (!subdir && (!vaultPath || await samePath(vaultPath, current))) {
      guardVault(binding, current, current, platform);
      result = report("merged", current, current, await mergeRemote(current, url, branch, host, env));
    } else {
      const repo = resolve(vaultPath ?? join(options.eduHome, "vault"));
      const brain = subdir ? join(repo, subdir) : repo;
      guardVault(binding, repo, brain, platform);
      const prepared = await prepareRepo(repo, url, branch, host, env);
      const placed = await brainIn(repo, subdir);
      const imported = await importInto(current, placed, host);
      await ensureRepoFiles(repo, env);
      await git(repo, ["add", "-A"], env);
      if ((await git(repo, ["diff", "--cached", "--quiet"], env)).code !== 0) {
        const commit = await git(repo, ["commit", "-q", "--no-verify", "-m", `chore: join ${host}: bring this machine's brain into the shared brain`], env);
        if (commit.code !== 0) throw new Error(`commit failed: ${commit.err.trim()}`);
      }
      const stamp = (options.now ?? (() => /* @__PURE__ */ new Date()))().toISOString().replace(/[:.]/g, "-");
      const backup = `${link}.pre-join-${stamp}`;
      await rename(link, backup);
      await createVaultLink(link, placed, platform);
      result = report("imported", repo, placed, {
        added: [...prepared.added, ...imported.added],
        keptBoth: [...prepared.keptBoth, ...imported.keptBoth],
        backup
      });
    }
  } else {
    const repo = resolve(vaultPath ?? (subdir ? join(options.eduHome, "vault") : link));
    const brain = subdir ? join(repo, subdir) : repo;
    guardVault(binding, repo, brain, platform);
    const prepared = await prepareRepo(repo, url, branch, host, env);
    const placed = await brainIn(repo, subdir);
    if (resolve(placed) !== resolve(link)) await createVaultLink(link, placed, platform);
    result = report(prepared.action, repo, placed, { added: prepared.added, keptBoth: prepared.keptBoth });
  }
  await ensureIdentity(result.repo, host, env);
  if ((await git(result.repo, ["config", "--local", "user.name"], env)).out.trim() === `Edu (${host})`) {
    result.setup.push(`Git identity for this repository: Edu (${host}) (no global identity was set)`);
  }
  result.setup.push(...await ensureRepoFiles(result.repo, env));
  if (binding) await saveProfile(binding, result.brain, platform);
  if (options.sync !== false) {
    result.sync = await syncBrain({ eduHome: options.eduHome, host, cloud: options.cloud, reason: "join", env, now: options.now });
  }
  return result;
}
async function isInside(path, eduHome, repo) {
  const [here, home, top] = await Promise.all([
    canonicalPath(path).catch(() => resolve(path)),
    canonicalPath(eduHome).catch(() => resolve(eduHome)),
    canonicalPath(repo).catch(() => resolve(repo))
  ]);
  const rel = relative(top, home);
  return rel !== "" && !rel.startsWith("..") && here.startsWith(home + sep);
}
async function samePath(a, b) {
  return await canonicalPath(a).catch(() => resolve(a)) === await canonicalPath(b).catch(() => resolve(b));
}
async function prepareRepo(repo, url, branch, host, env) {
  const entries = await readdir(repo).catch(() => []);
  if (entries.length) {
    const top = await git(repo, ["rev-parse", "--show-toplevel"], env);
    if (top.code === 0 && await samePath(top.out.trim(), repo)) {
      const origin = (await git(repo, ["remote", "get-url", "origin"], env)).out.trim();
      if (origin && sameRemote(origin, url)) return { action: "already-joined", added: [], keptBoth: [] };
      if (origin) throw new Error(`${repo} is a clone of ${redact(origin, env)}, not of ${redact(url, env)}`);
    }
    return { action: "merged", ...await mergeRemote(repo, url, branch, host, env) };
  }
  await mkdir(dirname(repo), { recursive: true });
  const heads = await git(dirname(repo), ["ls-remote", "--heads", url], env);
  if (heads.code !== 0) throw new Error(`cannot reach ${url}: ${heads.err.trim().split("\n").pop() ?? ""}`);
  if (!heads.out.trim()) {
    const clone2 = await git(dirname(repo), ["clone", "-q", url, repo], env);
    if (clone2.code !== 0) throw new Error(`clone failed: ${clone2.err.trim()}`);
    await git(repo, ["symbolic-ref", "HEAD", `refs/heads/${branch}`], env);
    await publishFirst(repo, branch, host, env);
    return { action: "cloned", added: [], keptBoth: [] };
  }
  if (!gitLines(heads.out).some((line) => line.endsWith(`refs/heads/${branch}`))) throw new Error(`branch ${branch} not found in ${url}`);
  const clone = await git(dirname(repo), ["clone", "-q", "--branch", branch, url, repo], env);
  if (clone.code !== 0) throw new Error(`clone failed: ${clone.err.trim()}`);
  return { action: "cloned", added: [], keptBoth: [] };
}
async function publishFirst(repo, branch, host, env) {
  await ensureIdentity(repo, host, env);
  await ensureRepoFiles(repo, env);
  await git(repo, ["add", "-A"], env);
  if ((await git(repo, ["diff", "--cached", "--quiet"], env)).code !== 0 || (await git(repo, ["rev-parse", "-q", "--verify", "HEAD"], env)).code !== 0) {
    const commit = await git(repo, ["commit", "-q", "--no-verify", "--allow-empty", "-m", `chore: start the shared brain from ${host}`], env);
    if (commit.code !== 0) throw new Error(`commit failed: ${commit.err.trim()}`);
  }
  const push = await git(repo, ["push", "-q", "-u", "origin", `HEAD:${branch}`], env);
  if (push.code !== 0) throw new Error(`push failed: ${push.err.trim()}`);
}
async function mergeRemote(dir, url, branch, host, env) {
  const g = (...args) => git(dir, args, env);
  if ((await g("rev-parse", "--show-toplevel")).code !== 0 || !await samePath((await g("rev-parse", "--show-toplevel")).out.trim(), dir)) {
    const init = await g("init", "-q", "-b", branch);
    if (init.code !== 0) throw new Error(`git init failed: ${init.err.trim()}`);
  }
  await ensureIdentity(dir, host, env);
  const exclude = resolve(dir, (await g("rev-parse", "--git-path", "info/exclude")).out.trim());
  const rules = await readFile(exclude, "utf8").catch(() => "");
  if (!rules.split(/\r?\n/).includes(".edu-local/")) {
    await mkdir(dirname(exclude), { recursive: true });
    await writeFile(exclude, `${rules}${rules && !rules.endsWith("\n") ? "\n" : ""}.edu-local/
`);
  }
  await g("add", "-A");
  if ((await g("diff", "--cached", "--quiet")).code !== 0) {
    const commit = await g("commit", "-q", "--no-verify", "-m", `chore: brain of ${host} before join`);
    if (commit.code !== 0) throw new Error(`commit failed: ${commit.err.trim()}`);
  }
  const hasHead = (await g("rev-parse", "-q", "--verify", "HEAD")).code === 0;
  if (hasHead) await g("branch", "-M", branch);
  else await g("symbolic-ref", "HEAD", `refs/heads/${branch}`);
  if ((await g("remote", "add", "origin", url)).code !== 0) await g("remote", "set-url", "origin", url);
  const heads = await g("ls-remote", "--heads", "origin");
  if (heads.code !== 0) throw new Error(`cannot reach ${url}: ${heads.err.trim().split("\n").pop() ?? ""}`);
  if (!heads.out.trim()) {
    await publishFirst(dir, branch, host, env);
    return { added: gitLines((await g("-c", "core.quotepath=off", "ls-files")).out), keptBoth: [] };
  }
  const upstream = `origin/${branch}`;
  const fetch = async () => {
    const fetched = await g("fetch", "-q", "origin", branch);
    if (fetched.code !== 0) throw new Error(`cannot fetch ${branch}: ${fetched.err.trim().split("\n").pop() ?? ""}`);
    await g("update-ref", `refs/remotes/${upstream}`, "FETCH_HEAD");
  };
  await fetch();
  if (!hasHead) {
    await g("reset", "-q", "--hard", upstream);
    await g("branch", "-q", "-u", upstream);
    return { added: [], keptBoth: [] };
  }
  const remoteFiles = new Set(gitLines((await g("-c", "core.quotepath=off", "ls-tree", "-r", "--name-only", upstream)).out));
  const added = gitLines((await g("-c", "core.quotepath=off", "ls-tree", "-r", "--name-only", "HEAD")).out).filter((file) => !remoteFiles.has(file));
  const keptBoth = [];
  for (let attempt = 1; ; attempt++) {
    await mergeUpstream(dir, upstream, host, env, keptBoth);
    if ((await g("push", "-q", "origin", `HEAD:${branch}`)).code === 0) break;
    if (attempt === 3) throw new Error(`push to ${branch} rejected three times; the merge is committed locally, run edu join again`);
    await fetch();
  }
  await g("branch", "-q", "-u", upstream);
  return { added, keptBoth };
}
async function mergeUpstream(dir, upstream, host, env, keptBoth) {
  const g = (...args) => git(dir, args, env);
  const merge = await g("merge", "-q", "--no-edit", "--allow-unrelated-histories", upstream);
  if (merge.code !== 0) {
    const conflicted = gitLines((await g("-c", "core.quotepath=off", "diff", "--name-only", "--diff-filter=U")).out);
    if (!conflicted.length) {
      await g("merge", "--abort");
      throw new Error(`merge failed: ${merge.err.trim() || merge.out.trim()}`);
    }
    for (const file of conflicted) {
      const local = await g("show", `:2:${file}`);
      const remote = await g("show", `:3:${file}`);
      const merged = remote.code === 0 && local.code === 0 ? autoMerge(file, remote.out, local.out) : void 0;
      if (merged !== void 0) {
        await writeInside(dir, file, merged);
      } else if (remote.code !== 0) {
        if (local.code === 0) await writeInside(dir, file, local.out);
      } else {
        if (local.code === 0) {
          const name = await keepLocalCopy(dir, file, Buffer.from(local.out), host);
          await g("add", "--", name);
          keptBoth.push({ path: file, local: name });
        }
        await g("checkout", "--theirs", "--", file);
      }
      await g("add", "--", file);
    }
    const commit = await g("commit", "-q", "--no-verify", "-m", `chore: join ${host}: merge the shared brain, keeping both versions of ${keptBoth.length} file(s)`);
    if (commit.code !== 0) throw new Error(`merge commit failed: ${commit.err.trim()}`);
  }
}
async function importInto(src, dest, host, rel = "") {
  const out = { added: [], keptBoth: [] };
  for (const entry of await readdir(join(src, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.name === ".git") continue;
    const from = join(src, path);
    const to = join(dest, path);
    if (entry.isDirectory()) {
      const nested = await importInto(src, dest, host, path);
      out.added.push(...nested.added);
      out.keptBoth.push(...nested.keptBoth);
      continue;
    }
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    await assertSafeTarget(dest, to);
    if (!await exists(to)) {
      await mkdir(dirname(to), { recursive: true });
      if (entry.isSymbolicLink()) await symlink(await readlink(from), to);
      else await copyFile(from, to);
      out.added.push(path);
      continue;
    }
    if (entry.isSymbolicLink()) continue;
    const [mine, theirs] = await Promise.all([readFile(from), readFile(to).catch(() => void 0)]);
    if (theirs && mine.equals(theirs)) continue;
    const merged = theirs ? autoMerge(path, theirs.toString("utf8"), mine.toString("utf8")) : void 0;
    if (merged !== void 0) {
      if (merged !== theirs.toString("utf8")) await writeFile(to, merged);
      continue;
    }
    out.keptBoth.push({ path, local: await keepLocalCopy(dest, path, mine, host) });
  }
  return out;
}
async function ensureIdentity(repo, host, env) {
  if ((await git(repo, ["var", "GIT_COMMITTER_IDENT"], env)).code === 0 && (await git(repo, ["var", "GIT_AUTHOR_IDENT"], env)).code === 0) return [];
  await git(repo, ["config", "user.name", `Edu (${host})`], env);
  await git(repo, ["config", "user.email", `edu@${host}.invalid`], env);
  return [`git identity for this repository: Edu (${host})`];
}
export {
  joinBrain,
  localCopyName
};
//# sourceMappingURL=join-K5QBHRAN.js.map