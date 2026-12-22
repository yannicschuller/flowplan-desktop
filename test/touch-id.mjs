// Touch ID for the mail vault (touch-id.js) with Node alone, against the
// stand-in helper test/fake-touch-id.mjs: sealing and opening a secret, what
// is kept per profile, cancelled and changed fingers, one prompt at a time,
// the helper's command, and that only the instance's own frame reaches it.
//
// Usage: node test/touch-id.mjs
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { createTouchId, helperCommand } = createRequire(import.meta.url)("../touch-id.js");
const dir = mkdtempSync(join(tmpdir(), "flowplan-touch-id-"));
const state = join(dir, "state.json");
const log = join(dir, "log");
const set = (value) => writeFileSync(state, JSON.stringify(value));
const code = (wanted) => (error) => error.code === wanted;
const helper = { command: process.execPath, args: [join(root, "test", "fake-touch-id.mjs")], env: { FAKE_TOUCH_ID: state, FAKE_TOUCH_ID_LOG: log } };
const secret = randomBytes(32).toString("base64url");

try {
  {
    set({});
    const touch = createTouchId({ helper, dir: join(dir, "keep") });
    assert.deepEqual(await touch.status("p1"), { available: true, kind: "fingerprint", slots: [] });
    await assert.rejects(touch.read("p1", "mail"), code("missing"));
    await touch.save("p1", "mail", secret);
    assert.deepEqual((await touch.status("p1")).slots, ["mail"]);
    assert.deepEqual((await touch.status("p2")).slots, [], "each profile its own");
    assert.equal(await touch.read("p1", "mail"), secret);
    const file = join(dir, "keep", "p1.json");
    const kept = readFileSync(file, "utf8");
    assert.ok(!kept.includes(secret) && !kept.includes(Buffer.from(secret, "base64url").toString("base64")), "only the sealed form is kept");
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.ok(!readFileSync(log, "utf8").includes(Buffer.from(secret, "base64url").toString("base64")), "never in the arguments");
    console.log("✔ Geheimnis versiegeln, öffnen und je Profil behalten");

    set({ answer: "cancelled" });
    await assert.rejects(touch.read("p1", "mail"), code("cancelled"));
    assert.equal(existsSync(file), true, "a cancelled prompt keeps it");
    await assert.rejects(touch.save("p2", "mail", secret), code("cancelled"));
    assert.equal(existsSync(join(dir, "keep", "p2.json")), false, "set up only after the finger worked");
    set({ answer: "missing" });
    await assert.rejects(touch.read("p1", "mail"), code("missing"));
    assert.equal(existsSync(file), false, "changed fingers: forgotten");
    console.log("✔ Abgebrochen und geänderte Finger");

    set({ delay: 300 });
    const first = touch.save("p1", "mail", secret);
    await assert.rejects(touch.save("p1", "mail", secret), code("busy"));
    await first;
    for (const [slot, value] of [["unlock", secret], ["__proto__", secret], ["mail", "short"], ["mail", null]]) await assert.rejects(touch.save("p1", slot, value), code("refused"));
    await assert.rejects(touch.save("../p1", "mail", secret), code("refused"));
    touch.remove("p1", "mail");
    assert.equal(existsSync(file), false);
    await touch.save("p1", "mail", secret);
    touch.forget("p1");
    assert.equal(existsSync(file), false);
    set({ available: false });
    assert.deepEqual(await touch.status("p1"), { available: false, kind: null, slots: [] });
    const none = createTouchId({ helper: null, dir });
    assert.equal(none.present, false);
    assert.equal((await none.status("p1")).available, false);
    const broken = createTouchId({ helper: { command: join(dir, "nothing-here"), args: [], env: {} }, dir });
    assert.equal((await broken.status("p1")).available, false);
    console.log("✔ Eine Abfrage zur Zeit, falsche Angaben, Entfernen, kein Helfer");
  }
  {
    const exists = () => true;
    assert.deepEqual(helperCommand({ platform: "darwin", packaged: true, execPath: "/A/Flowplan.app/Contents/MacOS/Flowplan", exists, env: { FLOWPLAN_TOUCH_ID_HELPER: "x.mjs" } }), { command: "/A/Flowplan.app/Contents/MacOS/Flowplan Touch ID", args: [], env: {} });
    for (const platform of ["win32", "linux"]) assert.equal(helperCommand({ platform, packaged: true, execPath: "/a/flowplan", exists }), null);
    assert.equal(helperCommand({ platform: "darwin", packaged: false, appDir: root, env: { FLOWPLAN_TOUCH_ID_HELPER: "off" }, exists }), null);
    assert.equal(helperCommand({ platform: "linux", packaged: false, appDir: root, exists }), null);
    console.log("✔ Befehl des Helfers");
  }
  {
    const main = readFileSync(join(root, "main.js"), "utf8");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const workflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    const swift = readFileSync(join(root, "native", "touch-id", "Sources", "touch-id", "TouchID.swift"), "utf8");
    const channels = [...main.matchAll(/handle\("flowplan:(touch-id-[a-z]+)",[^\n]*/g)];
    assert.deepEqual(channels.map((m) => m[1]).sort(), ["touch-id-read", "touch-id-remove", "touch-id-save", "touch-id-status"]);
    for (const [line] of channels) assert.match(line, /\{ instance: true \}\);$/, line);
    assert.match(main, /returnValue = fromOwnInstance\(event\) && app\.isReady\(\) && touchId\(\)\.present/);
    assert.match(main, /touchId\(\)\.forget\(id\)/);
    assert.ok(pkg.build.files.includes("touch-id.js"));
    assert.ok(pkg.build.mac.extraFiles.some((f) => f.from === "native/touch-id/dist/Flowplan Touch ID" && f.to === "MacOS/Flowplan Touch ID"));
    assert.match(workflow, /cp "\$bin\/touch-id" "dist\/Flowplan Touch ID"/);
    assert.match(workflow, /Flowplan Touch ID lacks the hardened runtime/);
    // Touch ID itself, never the Mac's password; no network, no files.
    assert.match(swift, /\[\.privateKeyUsage, \.biometryCurrentSet\]/);
    assert.doesNotMatch(swift, /devicePasscode|userPresence|URLSession|\.write\(to/);
    console.log("✔ Eingebunden: nur die eigene Instanz, Paket, Release");
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
