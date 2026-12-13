// The version the Release workflow builds (.github/workflows/release.yml):
//   node scripts/next-version.mjs <patch|minor|major> <beta: true|false>
//   node scripts/next-version.mjs --rebuild <version>
// prints `version=…` and `prerelease=true|false` (and appends them to
// $GITHUB_OUTPUT in the workflow). The installed version comes from
// package.json, the released ones from the tags (`git tag --list "v*"`).
//
// Versions are 1.2.3 or, for the beta channel, 1.2.3-beta.N – a GitHub
// pre-release that only apps with "Beta-Versionen erhalten" switched on get
// (updates.js); flowplan.org/download and every other app keep the latest
// release. The bump works the way npm's does, so a beta and the release
// after it line up:
//   1.4.6 (tagged)          patch 1.4.7 · minor 1.5.0 · major 2.0.0
//   1.4.6 + beta            minor 1.5.0-beta.1 (patch 1.4.7-beta.1, …)
//   1.5.0-beta.1 + beta     patch or minor 1.5.0-beta.2 · major 2.0.0-beta.1
//   1.5.0-beta.2            patch or minor 1.5.0 · major 2.0.0
// A version on main that was never tagged (a run whose tag push failed) is
// built as it is – for a beta run a stable one becomes its first beta. The
// beta number counts on from the highest tag of that release, and a version
// whose tag exists already, or a beta of a release that is out, stops the
// run.
//
// --rebuild: 1.0.1, v1.0.1, " V1.5.0-beta.2 " – the version to build again,
// cleaned; whether it is a pre-release follows from the version itself.
// Plain Node.js without dependencies; test/features.mjs runs the functions.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.([1-9]\d*))?$/;
export const BUMPS = ["patch", "minor", "major"];

// "1.5.0-beta.2" → { major: 1, minor: 5, patch: 0, beta: 2 }; null for
// anything else (other pre-releases included).
export function parseVersion(text) {
  const m = VERSION.exec(String(text ?? ""));
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], beta: m[4] ? +m[4] : null } : null;
}
const core = (v) => `${v.major}.${v.minor}.${v.patch}`;

// npm's / semver's increment: a beta becomes the release it leads to when
// the bump does not go further (1.5.0-beta.2 + patch or minor → 1.5.0).
export function increment(version, bump) {
  const v = parseVersion(version);
  if (!v) throw new Error(`not a version: ${JSON.stringify(version)}`);
  if (!BUMPS.includes(bump)) throw new Error(`bump is patch, minor or major (got ${JSON.stringify(bump)})`);
  const pre = v.beta !== null;
  if (bump === "major") return pre && v.minor === 0 && v.patch === 0 ? core(v) : `${v.major + 1}.0.0`;
  if (bump === "minor") return pre && v.patch === 0 ? core(v) : `${v.major}.${v.minor + 1}.0`;
  return pre ? core(v) : `${v.major}.${v.minor}.${v.patch + 1}`;
}

// The next version from package.json's (`current`), the bump, whether it is
// a beta, and the tags there are ("v1.4.6", "v1.5.0-beta.1", …).
export function nextVersion({ current, bump = "patch", beta = false, tags = [] }) {
  const now = parseVersion(current);
  if (!now) throw new Error(`package.json has no version like 1.2.3 or 1.2.3-beta.1 (got ${JSON.stringify(current)})`);
  if (!BUMPS.includes(bump)) throw new Error(`bump is patch, minor or major (got ${JSON.stringify(bump)})`);
  const tagged = new Set([...tags].map((t) => String(t).trim()).filter(Boolean));
  const has = (version) => tagged.has(`v${version}`);
  let next;
  if (!beta) {
    // Raised on main and never tagged: released as it is.
    next = now.beta === null && !has(current) ? current : increment(current, bump);
  } else if (now.beta !== null && !has(current)) {
    next = current;
  } else {
    const target = now.beta === null && !has(current) ? current : increment(current, bump);
    if (has(target)) throw new Error(`v${target} is released already – a beta has to lead to a later version (bump minor or major).`);
    let n = 0;
    for (const tag of tagged) {
      const v = parseVersion(tag.replace(/^v/, ""));
      if (v && v.beta !== null && core(v) === target) n = Math.max(n, v.beta);
    }
    if (now.beta !== null && core(now) === target) n = Math.max(n, now.beta);
    next = `${target}-beta.${n + 1}`;
  }
  if (has(next)) throw new Error(`v${next} is tagged already.`);
  return { version: next, prerelease: parseVersion(next).beta !== null };
}

// The "rebuild" input: the version to build again, or an error.
export function rebuildVersion(input) {
  const version = String(input ?? "").replace(/\s+/g, "").replace(/^[vV]/, "");
  if (!parseVersion(version)) throw new Error(`rebuild needs a version like 1.0.1 or 1.5.0-beta.2 (got '${input}')`);
  return { version, prerelease: parseVersion(version).beta !== null };
}

function main() {
  const args = process.argv.slice(2);
  let result;
  try {
    if (args[0] === "--rebuild") result = rebuildVersion(args[1]);
    else {
      const [bump, beta] = args;
      if (!["true", "false", undefined].includes(beta)) throw new Error("Usage: node scripts/next-version.mjs <patch|minor|major> <true|false>");
      const current = JSON.parse(readFileSync("package.json", "utf8")).version;
      const tags = execFileSync("git", ["tag", "--list", "v*"], { encoding: "utf8" }).split("\n");
      result = nextVersion({ current, bump, beta: beta === "true", tags });
    }
  } catch (e) {
    console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message);
    process.exit(1);
  }
  const lines = `version=${result.version}\nprerelease=${result.prerelease}\n`;
  process.stdout.write(lines);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
