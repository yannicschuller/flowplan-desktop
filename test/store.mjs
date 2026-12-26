// The Mac App Store version (store-build.js, build/mas/): what the package
// and its entitlements say, and what the app leaves out. Node alone;
// test/store-app.mjs starts the app as that version, test/sandboxed.mjs the
// packaged one inside the sandbox (macOS).
// Usage: node test/store.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
const read = (file) => readFileSync(`${root}/${file}`, "utf8");
const { STORE, storeBuild } = require("../store-build.js");
const updates = require("../updates.js");
const about = require("../about.js");

{
  assert.equal(storeBuild({ mas: true, env: {} }), true);
  assert.equal(storeBuild({ mas: undefined, env: {} }), false);
  // The variable only counts in the unpackaged app.
  assert.equal(storeBuild({ mas: undefined, packaged: false, env: { FLOWPLAN_STORE_BUILD: "1" } }), true);
  assert.equal(storeBuild({ mas: undefined, packaged: true, env: { FLOWPLAN_STORE_BUILD: "1" } }), false);
  assert.equal(updates.managedBy({}, { mas: true }), STORE);
  assert.equal(updates.managedBy({ FLOWPLAN_STORE_BUILD: "1" }), null);
  assert.equal(about.packagingLabel({ kind: "mac-unsigned", managedBy: STORE }), "Mac App Store");
  console.log("✔ Store-Version erkannt, Updates nur über den App Store");
}

const configWith = (env) =>
  JSON.parse(execFileSync(process.execPath, ["-p", 'JSON.stringify(require("./build/mas/config.cjs"))'], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, ...env } }));
{
  const { build } = JSON.parse(read("package.json"));
  const c = configWith({ FLOWPLAN_STORE_BUILD_NUMBER: "42", FLOWPLAN_MAS_PROFILE: "/tmp/x.provisionprofile" });
  assert.equal(c.appId, "app.flowplan.mobile", "one App Store entry with the iPhone app");
  assert.equal(build.appId, "app.flowplan.desktop", "the download stays an app of its own");
  assert.equal(c.buildVersion, "42");
  assert.deepEqual(c.mac.target, [{ target: "mas", arch: ["universal"] }]);
  assert.match(c.mac.bundleShortVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(c.publish, null);
  assert.ok(c.files.includes("store-build.js") && c.files.includes("!node_modules/electron-updater/**"));
  assert.equal(c.mas.provisioningProfile, "/tmp/x.provisionprofile");
  assert.equal(c.mas.identity, undefined);
  assert.equal(c.mac.extendInfo.ITSAppUsesNonExemptEncryption, false);
  assert.equal(c.mac.extendInfo.NSMicrophoneUsageDescription, build.mac.extendInfo.NSMicrophoneUsageDescription);
  assert.equal(c.mac.extraFiles.length, 3, "the helpers come along");
  const adhoc = configWith({ FLOWPLAN_MAS_ADHOC: "1" });
  assert.equal(adhoc.mac.target[0].target, "mas-dev");
  assert.equal(adhoc.mas.identity, "-");
  assert.equal(adhoc.mac.extendInfo.ElectronTeamID, "FLOWPLANCI");
  assert.equal(c.mac.extendInfo.ElectronTeamID, undefined, "the real one comes from the certificate");
  assert.throws(() => execFileSync(process.execPath, ["build/mas/config.cjs"], { cwd: root, stdio: "ignore", env: { PATH: process.env.PATH, FLOWPLAN_STORE_BUILD_NUMBER: "1.2" } }));
  console.log("✔ Store-Build: Kennung, Versionsnummern, kein Updater im Paket");
}

const keys = (file) => [...read(file).matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
{
  const app = keys("build/mas/entitlements.plist");
  assert.equal(app[0], "com.apple.security.app-sandbox");
  // Refused by App Review or pointless in the sandbox.
  for (const key of ["com.apple.security.cs.disable-library-validation", "com.apple.security.cs.allow-unsigned-executable-memory"]) assert.ok(!app.includes(key), key);
  assert.ok(!app.some((key) => key.includes("temporary-exception")));
  // What the app asks for at runtime is allowed in the sandbox too.
  for (const key of keys("build/entitlements.mac.plist").filter((k) => /device|personal-information/.test(k))) assert.ok(app.includes(key), key);
  assert.deepEqual(keys("build/mas/entitlements.inherit.plist"), ["com.apple.security.app-sandbox", "com.apple.security.inherit"]);
  console.log("✔ Rechte der Sandbox: nur begründete, Helfer erben genau");
}
