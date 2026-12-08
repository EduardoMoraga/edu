// src/update/release.ts
import { createHash } from "crypto";
var RELEASES_API = "https://api.github.com/repos/EduardoMoraga/edu/releases";
var RELEASE_DOWNLOAD_PREFIX = "https://github.com/EduardoMoraga/edu/releases/download/";
var CHECKSUMS_ASSET = "SHA256SUMS";
var FIRST_VERIFIED_MAJOR = 6;
var RELEASE_TIMEOUT_MS = 1e4;
var UpdateError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "UpdateError";
  }
  code;
};
var normalizeVersion = (tag) => tag.trim().replace(/^v/i, "");
var releaseTag = (version) => `v${normalizeVersion(version)}`;
function compareVersions(a, b) {
  const parse = (v) => {
    const [core = "", pre] = normalizeVersion(v).split("-", 2);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === void 0) return 1;
  if (y.pre === void 0) return -1;
  return x.pre.localeCompare(y.pre, "en", { numeric: true });
}
function pickAsset(assets, version) {
  const list = (assets ?? []).filter((a) => Boolean(a.name && a.browser_download_url));
  const hit = list.find((a) => a.name === `edu-agent-${version}.tgz`) ?? list.find((a) => a.name === "edu-agent.tgz");
  return hit ? { name: hit.name, url: hit.browser_download_url } : void 0;
}
var TAG = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
function trustedAssetUrl(url, tag, name) {
  return TAG.test(tag) && /^[\w.-]+$/.test(name) && url === `${RELEASE_DOWNLOAD_PREFIX}${tag}/${name}`;
}
function parseChecksums(text) {
  const sums = /* @__PURE__ */ new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64}) [ *](\S.*)$/.exec(line.trimEnd());
    if (match) sums.set(match[2], match[1].toLowerCase());
  }
  return sums;
}
var sha256Hex = (data) => createHash("sha256").update(data).digest("hex");
var predatesChecksums = (version) => (Number.parseInt(normalizeVersion(version).split(".")[0] ?? "", 10) || 0) < FIRST_VERIFIED_MAJOR;
async function fetchRelease(opts) {
  const url = opts.tag ? `${RELEASES_API}/tags/${encodeURIComponent(releaseTag(opts.tag))}` : `${RELEASES_API}/latest`;
  const headers = { accept: "application/vnd.github+json", "user-agent": opts.userAgent ?? "edu-agent" };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  let response;
  try {
    response = await opts.fetch(url, { headers, signal: AbortSignal.timeout(opts.timeoutMs ?? RELEASE_TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new UpdateError("offline", timedOut ? `GitHub did not answer in ${Math.round((opts.timeoutMs ?? RELEASE_TIMEOUT_MS) / 1e3)} s` : `cannot reach GitHub (${error instanceof Error ? error.message : String(error)})`);
  }
  if (response.status === 404) throw new UpdateError("not-found", opts.tag ? `release ${releaseTag(opts.tag)} not found` : "no published release found");
  if (!response.ok) {
    const limited = response.status === 403 || response.status === 429;
    throw new UpdateError("http", limited ? `GitHub API rate limit reached (HTTP ${response.status}); try again later or set GITHUB_TOKEN` : `GitHub API answered HTTP ${response.status}`);
  }
  const data = await response.json();
  if (!data.tag_name) throw new UpdateError("http", "GitHub answered without a release tag");
  const version = normalizeVersion(data.tag_name);
  const asset = pickAsset(data.assets, version);
  if (!asset) throw new UpdateError("no-asset", `release ${data.tag_name} has no edu-agent .tgz asset`);
  const sums = (data.assets ?? []).find((a) => a.name === CHECKSUMS_ASSET && a.browser_download_url);
  for (const item of [asset, ...sums ? [{ name: CHECKSUMS_ASSET, url: sums.browser_download_url }] : []]) {
    if (!trustedAssetUrl(item.url, data.tag_name, item.name)) {
      throw new UpdateError("untrusted", `release ${data.tag_name} serves ${item.name} from ${item.url}, not from ${RELEASE_DOWNLOAD_PREFIX}${data.tag_name}/; refusing it`);
    }
  }
  return {
    tag: data.tag_name,
    version,
    name: data.name ?? data.tag_name,
    body: data.body ?? "",
    url: data.html_url ?? `https://github.com/EduardoMoraga/edu/releases/tag/${data.tag_name}`,
    assetUrl: asset.url,
    assetName: asset.name,
    ...sums ? { checksumsUrl: sums.browser_download_url } : {}
  };
}
function whatsNew(body, maxLines = 6, width = 160) {
  const lines = body.replace(/\r/g, "").split("\n").map((line) => line.replace(/^#{1,6}\s+/, "").replace(/^\s*[-*+]\s+/, "\u2022 ").replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim()).filter(Boolean).map((line) => line.length > width ? `${line.slice(0, width - 1)}\u2026` : line);
  return lines.length > maxLines ? [...lines.slice(0, maxLines), "\u2026"] : lines;
}

export {
  RELEASES_API,
  RELEASE_DOWNLOAD_PREFIX,
  CHECKSUMS_ASSET,
  FIRST_VERIFIED_MAJOR,
  RELEASE_TIMEOUT_MS,
  UpdateError,
  normalizeVersion,
  releaseTag,
  compareVersions,
  pickAsset,
  trustedAssetUrl,
  parseChecksums,
  sha256Hex,
  predatesChecksums,
  fetchRelease,
  whatsNew
};
//# sourceMappingURL=chunk-3VXEVLMB.js.map