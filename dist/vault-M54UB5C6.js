import {
  createVaultLink,
  linkState
} from "./chunk-C6TYVVRY.js";
import {
  openBrain
} from "./chunk-67PYMK3A.js";
import "./chunk-ME3GZFT7.js";
import "./chunk-V7I6DJ65.js";
import {
  readProjects
} from "./chunk-WWHJ2R3C.js";
import "./chunk-S5O5S42O.js";
import "./chunk-NMJNTHQG.js";
import "./chunk-B5BEU2RO.js";
import "./chunk-7KOZJWQ3.js";
import "./chunk-VSMWTML3.js";
import "./chunk-DWHYWILE.js";
import "./chunk-YEX5NTPF.js";
import "./chunk-AURFVKEY.js";
import "./chunk-WHSMF2EZ.js";
import "./chunk-TN77SU3F.js";
import "./chunk-4WUGZPWF.js";
import "./chunk-U76EFX5G.js";

// src/vault/vault.ts
import { randomBytes } from "crypto";
import { access, copyFile, mkdir, readFile, readdir, realpath, writeFile } from "fs/promises";
import { basename, dirname, join, posix, resolve, win32 } from "path";
var START = "<!-- edu:projects -->";
var END = "<!-- /edu:projects -->";
var IGNORED = ["runs/", "crew/", "proposals/", "backups/"];
function pathParts(path, platform) {
  const api = platform === "win32" ? win32 : posix;
  return api.resolve(path).split(/[\\/]+/).filter(Boolean).map((part) => platform === "win32" ? part.toLowerCase() : part);
}
function unsafeVaultPathReason(path, home, platform) {
  const api = platform === "win32" ? win32 : posix;
  const vault = api.resolve(path);
  const userHome = api.resolve(home);
  const compare = (value) => platform === "win32" ? value.toLowerCase() : value;
  if (compare(vault) === compare(api.parse(vault).root)) return "a drive or filesystem root";
  const relative = api.relative(vault, userHome);
  if (relative === "" || relative !== ".." && !relative.startsWith(`..${api.sep}`) && !api.isAbsolute(relative)) {
    return "the home folder or one of its ancestors";
  }
  const segments = pathParts(vault, platform).map((part) => part.toLowerCase());
  if (segments.includes(".edu")) return "an application, system, or project-brain folder";
  const insideHome = relative === ".." || relative.split(api.sep).every((part) => part === "..");
  if (insideHome) {
    const fromHome = api.relative(userHome, vault).split(/[\\/]+/).filter(Boolean).map((part) => part.toLowerCase());
    if (fromHome[0] && (/* @__PURE__ */ new Set(["appdata", "library", ".config", ".local", ".cache"])).has(fromHome[0])) {
      return "an application, system, or project-brain folder";
    }
  }
  const top = platform === "win32" && segments[0]?.endsWith(":") ? segments[1] : segments[0];
  const system = platform === "win32" ? /* @__PURE__ */ new Set(["windows", "program files", "program files (x86)", "programdata"]) : /* @__PURE__ */ new Set(["etc", "usr", "bin", "sbin", "system", "library", "opt", "private", "var"]);
  if (top && system.has(top) && !(platform !== "win32" && isTempPath(vault))) return "an application, system, or project-brain folder";
  return void 0;
}
function isTempPath(path) {
  return /^\/(private\/)?(var\/folders|tmp)\//.test(path);
}
function isUnsafeVaultPath(path, home, platform) {
  return unsafeVaultPathReason(path, home, platform) !== void 0;
}
async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
async function physicalCandidate(path) {
  let ancestor = path;
  const suffix = [];
  while (true) {
    try {
      return resolve(await realpath(ancestor), ...suffix.reverse());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      suffix.push(basename(ancestor));
      ancestor = parent;
    }
  }
}
function segment(name) {
  if (!name || name === "." || name === ".." || name === "_global" || /[\\/\0-\x1f]/.test(name)) {
    throw new Error(`Invalid project link name: ${name}`);
  }
  return name;
}
function projectList(projects) {
  return projects.map((project) => `- [[Edu/${segment(project.name)}/0-index/INDEX]]`).join("\n");
}
function homePage(name, projects) {
  return `# ${name}

Edu links your project brains here; it does not copy them.
Open a project below to browse its memory.
Only Edu writes to the linked brains.
Keep personal drafts in Notes/.
Use edu remember or an Edu MCP tool to save memory.
Run edu vault again after initializing another project.

${START}
${projectList(projects)}
${END}
`;
}
function refreshProjects(text, projects) {
  const start = text.indexOf(START);
  const end = text.indexOf(END, start + START.length);
  if (start < 0 || end < 0) throw new Error("Home.md has no Edu project markers; refusing to overwrite user text");
  return `${text.slice(0, start + START.length)}
${projectList(projects)}
${text.slice(end)}`;
}
async function validatePath(path, home, platform) {
  const reason = unsafeVaultPathReason(path, home, platform);
  if (reason) throw new Error(`Unsafe vault path (${reason}): Obsidian walks the whole tree and can hit EPERM or become very slow`);
  const physical = await physicalCandidate(path);
  const physicalHome = await physicalCandidate(home).catch(() => home);
  const physicalReason = unsafeVaultPathReason(physical, physicalHome, platform);
  if (physicalReason) throw new Error(`Unsafe vault path (${physicalReason}): ${physical}`);
  if (await exists(path)) {
    if (await exists(join(path, ".edu"))) throw new Error("Unsafe vault path: this folder contains a project brain (.edu/)");
  }
}
async function createVault(options) {
  const platform = options.platform ?? process.platform;
  const path = resolve(options.path);
  await validatePath(path, options.home, platform);
  const projects = (await readProjects(options.eduHome)).projects;
  const current = await readdir(path).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const homeFile = join(path, "Home.md");
  if (current.length && !(await exists(homeFile) && (await readFile(homeFile, "utf8")).includes(START))) {
    throw new Error(`Folder is not empty and is not an Edu vault: ${path}`);
  }
  await mkdir(join(path, ".obsidian"), { recursive: true });
  await mkdir(join(path, "Edu"), { recursive: true });
  await mkdir(join(path, "Notes"), { recursive: true });
  const appFile = join(path, ".obsidian", "app.json");
  if (!await exists(appFile)) await writeFile(appFile, `${JSON.stringify({ userIgnoreFilters: IGNORED }, null, 2)}
`);
  const notesReadme = join(path, "Notes", "README.md");
  if (!await exists(notesReadme)) await writeFile(notesReadme, "# Notes\n\nKeep your own notes and drafts here. Edu does not write memory into this folder.\n");
  const name = options.name?.trim() || "Edu";
  const original = await readFile(homeFile, "utf8").catch((error) => {
    if (error.code === "ENOENT") return void 0;
    throw error;
  });
  const nextHome = original === void 0 ? homePage(name, projects) : refreshProjects(original, projects);
  if (nextHome !== original) await writeFile(homeFile, nextHome);
  const linked = [];
  const conflicts = [];
  const missingProjects = [];
  const entries = [
    ...projects.map((project) => ({ name: segment(project.name), target: project.brain, root: join(project.root, ".edu"), project: true })),
    { name: "_global", target: join(options.eduHome, "brain"), root: options.eduHome, project: false }
  ];
  for (const entry of entries) {
    if (entry.project && !await exists(entry.target)) {
      missingProjects.push(entry.name);
      continue;
    }
    const link = join(path, "Edu", entry.name);
    try {
      await createVaultLink(link, entry.target, platform);
      linked.push(entry.name);
      await openBrain([{ scope: entry.project ? "project" : "global", root: entry.root, ...entry.target === join(entry.root, "brain") ? {} : { brainDir: entry.target } }]).rebuildIndex().catch(() => void 0);
    } catch (error) {
      if (error.code !== "ELINKCONFLICT") throw error;
      conflicts.push(link);
    }
  }
  const registration = options.register === false ? "skipped (--no-register)" : await registerObsidianVault(path, { home: options.home, platform, env: options.env ?? process.env, now: options.now });
  return { path, name, linked, conflicts, missingProjects, registration };
}
async function registerObsidianVault(vault, options) {
  const config = options.platform === "win32" ? join(options.env.APPDATA || join(options.home, "AppData", "Roaming"), "obsidian") : options.platform === "darwin" ? join(options.home, "Library", "Application Support", "obsidian") : join(options.home, ".config", "obsidian");
  const configFile = join(config, "obsidian.json");
  if (!await exists(configFile)) return "skipped (Obsidian not installed)";
  const parsed = JSON.parse(await readFile(configFile, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid Obsidian obsidian.json");
  const data = parsed;
  if (data.vaults !== void 0 && (!data.vaults || typeof data.vaults !== "object" || Array.isArray(data.vaults))) throw new Error("Invalid Obsidian vault list");
  data.vaults ??= {};
  if (Object.values(data.vaults).some((entry) => resolve(entry.path ?? "") === resolve(vault))) return "already registered";
  const now = options.now ?? /* @__PURE__ */ new Date();
  const stamp = now.toISOString().replace(/:/g, "-").replace(/\.\d{3}Z$/, "Z");
  await copyFile(configFile, `${configFile}.${stamp}.${randomBytes(3).toString("hex")}.bak`);
  data.vaults[randomBytes(8).toString("hex")] = { path: resolve(vault), ts: now.getTime(), open: false };
  await writeFile(configFile, `${JSON.stringify(data, null, 2)}
`);
  return "registered";
}
async function countNotes(dir) {
  let count = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && entry.name === "0-index") continue;
    if (entry.isDirectory()) count += await countNotes(join(dir, entry.name));
    else if (entry.isFile() && entry.name.endsWith(".md")) count++;
  }
  return count;
}
async function checkVault(options) {
  const path = resolve(options.path);
  const platform = options.platform ?? process.platform;
  const physical = await physicalCandidate(path).catch(() => path);
  const unsafe = unsafeVaultPathReason(path, options.home, platform) ?? unsafeVaultPathReason(physical, await physicalCandidate(options.home).catch(() => options.home), platform) ?? (await exists(join(path, ".edu")) ? "contains a project brain" : void 0);
  const projects = (await readProjects(options.eduHome)).projects;
  const entries = [
    ...projects.map((project) => ({ name: segment(project.name), target: project.brain, project: true })),
    { name: "_global", target: join(options.eduHome, "brain"), project: false }
  ];
  const links = [];
  const missingProjects = [];
  for (const entry of entries) {
    const present = await exists(entry.target);
    if (!present && entry.project) missingProjects.push(entry.name);
    const state = await linkState(join(path, "Edu", entry.name), entry.target);
    links.push({
      name: entry.name,
      state: state === "conflict" ? "conflict" : state === "missing" || !present ? "broken" : "ok",
      notes: present ? await countNotes(entry.target) : 0
    });
  }
  const warnings = [];
  for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || ["Edu", "Notes", ".obsidian"].includes(entry.name)) continue;
    const notes = await countNotes(join(path, entry.name));
    if (notes >= 20) warnings.push(`${entry.name}/ contains ${notes} notes outside Edu/ and Notes/; another tool may be writing generated notes`);
  }
  return { path, unsafe, links, missingProjects, warnings };
}
export {
  checkVault,
  createVault,
  isUnsafeVaultPath,
  registerObsidianVault,
  unsafeVaultPathReason
};
//# sourceMappingURL=vault-M54UB5C6.js.map