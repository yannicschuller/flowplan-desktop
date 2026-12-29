#!/usr/bin/env node
// Points the AUR package (aur/PKGBUILD, aur/.SRCINFO) at a release of this
// repository: writes its version and the SHA-256 checksums of the icon and
// Linux tarballs (flowplan#1881).
//
//   node scripts/update-aur.mjs            the latest release
//   node scripts/update-aur.mjs 1.6.2      that release (also "v1.6.2")
//
// GITHUB_TOKEN or GH_TOKEN, when set, is sent to the GitHub API only. In
// GitHub Actions the step output `changed` says whether aur/ changed,
// `version` which release.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = "yannicschuller/flowplan-desktop";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PKGBUILD_FILE = join(ROOT, "aur", "PKGBUILD");
export const SRCINFO_FILE = join(ROOT, "aur", ".SRCINFO");

export const TARGETS = {
  x86_64: { pattern: /^Flowplan-(.+)-linux-x64\.tar\.gz$/, archLabel: "x64" },
  aarch64: { pattern: /^Flowplan-(.+)-linux-arm64\.tar\.gz$/, archLabel: "arm64" },
};

export function cleanVersion(input) {
  const version = String(input ?? "").trim().replace(/^[vV]/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a version: ${JSON.stringify(input)}`);
  return version;
}

export function tarballs(release) {
  const version = cleanVersion(release.tag_name);
  const found = {};
  for (const [arch, { pattern, archLabel }] of Object.entries(TARGETS)) {
    const asset = (release.assets || []).find((a) => pattern.exec(a.name)?.[1] === version);
    if (!asset) continue;
    const digest = typeof asset.digest === "string" && asset.digest.startsWith("sha256:")
      ? asset.digest.slice("sha256:".length)
      : null;
    found[arch] = { name: asset.name, url: asset.browser_download_url, digest, archLabel };
  }
  return { version, found };
}

async function getJson(url) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": "flowplan-desktop-update-aur",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function sha256OfUrl(url) {
  const response = await fetch(url, { headers: { "user-agent": "flowplan-desktop-update-aur" } });
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`);
  const hash = createHash("sha256");
  for await (const chunk of response.body) hash.update(chunk);
  return hash.digest("hex");
}

function replaceOnce(text, pattern, replacement, label) {
  if (!pattern.test(text)) throw new Error(`could not find ${label}`);
  return text.replace(pattern, replacement);
}

export function updatePkgbuild(content, { version, iconHash, hashes }) {
  let next = content;
  next = replaceOnce(next, /^pkgver=.*/m, `pkgver=${version}`, "pkgver");
  next = replaceOnce(next, /^pkgrel=.*/m, "pkgrel=1", "pkgrel");
  next = replaceOnce(next, /^sha256sums=\([^)]*\)/m, `sha256sums=('${iconHash}')`, "sha256sums");
  next = replaceOnce(next, /^sha256sums_x86_64=\([^)]*\)/m, `sha256sums_x86_64=('${hashes.x86_64}')`, "sha256sums_x86_64");
  next = replaceOnce(next, /^sha256sums_aarch64=\([^)]*\)/m, `sha256sums_aarch64=('${hashes.aarch64}')`, "sha256sums_aarch64");
  return next;
}

export function updateSrcinfo(content, { version, iconHash, hashes }) {
  const iconUrl = `https://github.com/${REPO}/raw/v${version}/build/icon.png`;
  const x64Url = `https://github.com/${REPO}/releases/download/v${version}/Flowplan-${version}-linux-x64.tar.gz`;
  const arm64Url = `https://github.com/${REPO}/releases/download/v${version}/Flowplan-${version}-linux-arm64.tar.gz`;

  let next = content;
  next = replaceOnce(next, /^\tpkgver = .*/m, `\tpkgver = ${version}`, "pkgver");
  next = replaceOnce(next, /^\tpkgrel = .*/m, "\tpkgrel = 1", "pkgrel");
  next = replaceOnce(next, /^\tsource = flowplan-[^:]+::.*/m, `\tsource = flowplan-${version}.png::${iconUrl}`, "source");
  next = replaceOnce(next, /^\tsha256sums = .*/m, `\tsha256sums = ${iconHash}`, "sha256sums");
  next = replaceOnce(next, /^\tsource_x86_64 = .*/m, `\tsource_x86_64 = Flowplan-${version}-linux-x64.tar.gz::${x64Url}`, "source_x86_64");
  next = replaceOnce(next, /^\tsha256sums_x86_64 = .*/m, `\tsha256sums_x86_64 = ${hashes.x86_64}`, "sha256sums_x86_64");
  next = replaceOnce(next, /^\tsource_aarch64 = .*/m, `\tsource_aarch64 = Flowplan-${version}-linux-arm64.tar.gz::${arm64Url}`, "source_aarch64");
  next = replaceOnce(next, /^\tsha256sums_aarch64 = .*/m, `\tsha256sums_aarch64 = ${hashes.aarch64}`, "sha256sums_aarch64");
  return next;
}

export async function update(wanted, { log = console.log } = {}) {
  const release = wanted
    ? await getJson(`https://api.github.com/repos/${REPO}/releases/tags/v${cleanVersion(wanted)}`)
    : await getJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  if (release.draft || release.prerelease) throw new Error(`v${release.tag_name} is a draft or a pre-release`);

  const { version, found } = tarballs(release);
  if (!found.x86_64 || !found.aarch64) {
    log(`Release v${version} is missing Linux tarballs – aur/ stays as it is.`);
    return { version, changed: false };
  }

  const iconUrl = `https://github.com/${REPO}/raw/v${version}/build/icon.png`;
  const iconHash = await sha256OfUrl(iconUrl);
  log(`icon: ${iconHash}`);

  const hashes = {};
  for (const [arch, asset] of Object.entries(found)) {
    const hash = await sha256OfUrl(asset.url);
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error(`${asset.name}: unexpected sha256 ${hash}`);
    if (asset.digest && asset.digest !== hash) {
      throw new Error(`${asset.name}: sha256 mismatch (expected ${asset.digest}, got ${hash})`);
    }
    hashes[arch] = hash;
    log(`${arch}: ${asset.name} ${hash}`);
  }

  const pkgbuildBefore = readFileSync(PKGBUILD_FILE, "utf8");
  const srcinfoBefore = readFileSync(SRCINFO_FILE, "utf8");
  const pkgbuildNext = updatePkgbuild(pkgbuildBefore, { version, iconHash, hashes });
  const srcinfoNext = updateSrcinfo(srcinfoBefore, { version, iconHash, hashes });

  const changed = pkgbuildBefore !== pkgbuildNext || srcinfoBefore !== srcinfoNext;
  if (pkgbuildBefore !== pkgbuildNext) writeFileSync(PKGBUILD_FILE, pkgbuildNext);
  if (srcinfoBefore !== srcinfoNext) writeFileSync(SRCINFO_FILE, srcinfoNext);

  log(changed ? `aur/ now names v${version}.` : `aur/ already names v${version}.`);
  return { version, changed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const { version, changed } = await update(process.argv[2]);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nchanged=${changed}\n`);
  } catch (error) {
    console.error(`update-aur: ${error.message}`);
    process.exit(1);
  }
}
