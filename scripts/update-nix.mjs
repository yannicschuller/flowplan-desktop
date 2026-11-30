#!/usr/bin/env node
// Points the Nix flake (flake.nix, nix/package.nix) at a release of this
// repository: writes its version and the URL and SRI hash of every Linux
// AppImage into nix/release.json (flowplan#783).
//
//   node scripts/update-nix.mjs            the latest release
//   node scripts/update-nix.mjs 1.3.17     that release (also "v1.3.17")
//
// The hash comes from `nix store prefetch-file` when Nix is installed,
// otherwise Node downloads the AppImage and computes the SHA-256 itself.
// Either way the file must match the SHA-512 the release feed
// (latest-linux*.yml, what the updater checks) names for it. A release
// without an AppImage changes nothing. GITHUB_TOKEN or GH_TOKEN, when set,
// is sent to the GitHub API only. In GitHub Actions the step output
// `changed` says whether nix/release.json changed, `version` which release.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, createReadStream, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "yannicschuller/flowplan-desktop";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RELEASE_FILE = join(ROOT, "nix", "release.json");
// Nix system → the AppImage electron-builder names for it, and its feed.
export const SYSTEMS = {
  "x86_64-linux": { appImage: /^Flowplan-(.+)-linux-x86_64\.AppImage$/, feed: "latest-linux.yml" },
  "aarch64-linux": { appImage: /^Flowplan-(.+)-linux-arm64\.AppImage$/, feed: "latest-linux-arm64.yml" },
};

// "v1.2.3", " 1.2.3 " → "1.2.3"; anything else is refused.
export function cleanVersion(input) {
  const version = String(input ?? "").trim().replace(/^[vV]/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${JSON.stringify(input)}`);
  return version;
}
// SRI ("sha256-…") of a hex or raw digest.
export const sri = (algorithm, digest) => `${algorithm}-${Buffer.from(digest, typeof digest === "string" ? "hex" : undefined).toString("base64")}`;
// The AppImages of a release (GitHub API JSON), per Nix system.
export function appImages(release) {
  const version = cleanVersion(release.tag_name);
  const found = {};
  for (const [system, { appImage, feed }] of Object.entries(SYSTEMS)) {
    const asset = (release.assets || []).find((a) => appImage.exec(a.name)?.[1] === version);
    if (!asset) continue;
    const feedAsset = (release.assets || []).find((a) => a.name === feed);
    found[system] = { name: asset.name, url: asset.browser_download_url, feed: feedAsset?.browser_download_url || null };
  }
  return { version, found };
}
// The SHA-512 (base64) the release feed names for a file, or null.
export function feedSha512(yml, name) {
  const lines = String(yml).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*-?\s*url:\s*/.test(lines[i]) || lines[i].replace(/^\s*-?\s*url:\s*/, "").trim() !== name) continue;
    for (let j = i + 1; j < lines.length && !/^\s*-\s|^\S/.test(lines[j]); j++) {
      const m = /^\s*sha512:\s*(\S+)\s*$/.exec(lines[j]);
      if (m) return m[1];
    }
  }
  return null;
}
// nix/release.json: assets in the order of SYSTEMS, two-space JSON.
export function releaseJson(version, assets) {
  const ordered = {};
  for (const system of Object.keys(SYSTEMS)) if (assets[system]) ordered[system] = { url: assets[system].url, hash: assets[system].hash };
  return `${JSON.stringify({ version, assets: ordered }, null, 2)}\n`;
}

async function getJson(url) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const response = await fetch(url, { headers: { accept: "application/vnd.github+json", "user-agent": "flowplan-desktop-update-nix", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}
async function getText(url) {
  const response = await fetch(url, { headers: { "user-agent": "flowplan-desktop-update-nix" } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.text();
}
function hasNix() {
  try {
    execFileSync("nix", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
async function digestsOfFile(file) {
  const sha256 = createHash("sha256");
  const sha512 = createHash("sha512");
  for await (const chunk of createReadStream(file)) {
    sha256.update(chunk);
    sha512.update(chunk);
  }
  return { sha256: sha256.digest(), sha512: sha512.digest() };
}
// Nix: the file lands in the store, which a build needs anyway.
function prefetchWithNix(url) {
  const out = execFileSync("nix", ["--extra-experimental-features", "nix-command", "store", "prefetch-file", "--json", "--hash-type", "sha256", url], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const { hash, storePath } = JSON.parse(out);
  return { hash, file: storePath };
}
// Without Nix: download and hash in Node.
async function hashWithNode(url) {
  const response = await fetch(url, { headers: { "user-agent": "flowplan-desktop-update-nix" } });
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`);
  const sha256 = createHash("sha256");
  const sha512 = createHash("sha512");
  for await (const chunk of response.body) {
    sha256.update(chunk);
    sha512.update(chunk);
  }
  return { hash: sri("sha256", sha256.digest()), sha512: sha512.digest("base64") };
}

export async function update(wanted, { log = console.log, useNix = hasNix() } = {}) {
  const release = wanted ? await getJson(`https://api.github.com/repos/${REPO}/releases/tags/v${cleanVersion(wanted)}`) : await getJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  if (release.draft || release.prerelease) throw new Error(`v${release.tag_name} is a draft or a pre-release`);
  const { version, found } = appImages(release);
  if (!Object.keys(found).length) {
    log(`Release v${version} has no Linux AppImage – nix/release.json stays as it is.`);
    return { version, changed: false };
  }
  const assets = {};
  for (const [system, asset] of Object.entries(found)) {
    let hash;
    let sha512;
    if (useNix) {
      const fetched = prefetchWithNix(asset.url);
      hash = fetched.hash;
      sha512 = (await digestsOfFile(fetched.file)).sha512.toString("base64");
    } else ({ hash, sha512 } = await hashWithNode(asset.url));
    if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(hash)) throw new Error(`${asset.name}: unexpected hash ${hash}`);
    if (asset.feed) {
      const expected = feedSha512(await getText(asset.feed), asset.name);
      if (!expected) throw new Error(`${asset.name} is missing from the release feed`);
      if (expected !== sha512) throw new Error(`${asset.name} does not match the SHA-512 in the release feed`);
    } else log(`::warning::${asset.name}: the release has no feed to check it against`);
    assets[system] = { url: asset.url, hash };
    log(`${system}: ${asset.name} ${hash}`);
  }
  const next = releaseJson(version, assets);
  let before = "";
  try {
    before = readFileSync(RELEASE_FILE, "utf8");
  } catch {}
  if (before !== next) writeFileSync(RELEASE_FILE, next);
  log(before === next ? `nix/release.json already names v${version}.` : `nix/release.json now names v${version}.`);
  return { version, changed: before !== next };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { version, changed } = await update(process.argv[2]);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nchanged=${changed}\n`);
  } catch (error) {
    console.error(`update-nix: ${error.message}`);
    process.exit(1);
  }
}
