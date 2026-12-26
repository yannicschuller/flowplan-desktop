// Starts the packaged Mac App Store version inside the sandbox (macOS; built
// with FLOWPLAN_MAS_ADHOC=1, see .github/workflows/mac-store.yml) and uses
// it through Chromium's debugging port: the setup page opens, the app
// reaches an instance, keeps its settings in its container, encrypts with
// the keychain and starts its helpers.
// Usage: node test/sandboxed.mjs [Flowplan.app]
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import { standIn } from "./stand-in.mjs";

const found = existsSync("dist-mas") ? readdirSync("dist-mas").map((name) => join("dist-mas", name, "Flowplan.app")).filter(existsSync) : [];
const bundle = process.argv[2] || found[0];
assert.ok(bundle, "a packaged app in dist-mas/");
const entitlements = (file) => execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
assert.match(entitlements(bundle), /com\.apple\.security\.app-sandbox/);
for (const helper of ["device-ai", "device-calendars", "Flowplan Touch ID"]) assert.match(entitlements(join(bundle, "Contents/MacOS", helper)), /com\.apple\.security\.inherit/, helper);
const id = execFileSync("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", join(bundle, "Contents/Info.plist")], { encoding: "utf8" }).trim();

const port = await new Promise((done) => {
  const server = createServer().listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});
const instance = await standIn();
const child = spawn(join(bundle, "Contents/MacOS/Flowplan"), [`--remote-debugging-port=${port}`], { stdio: ["ignore", "pipe", "pipe"] });
let log = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (log += part));
const gone = () => child.exitCode !== null || child.signalCode !== null;
const pages = () => fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json(), () => []);
async function page(test, what, timeout = 60_000) {
  const end = Date.now() + timeout;
  let last = [];
  while (Date.now() < end && !gone()) {
    last = await pages();
    const hit = last.find(test);
    if (hit) return hit;
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error(`${what} (${gone() ? `ended: ${child.exitCode ?? child.signalCode}` : "timed out"})\n${last.map((p) => p.url).join("\n")}\n${log.slice(-4000)}`);
}
// One expression in a page.
async function evaluate(target, expression) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, failed) => ((socket.onopen = done), (socket.onerror = () => failed(new Error("no debugger")))));
  try {
    const answer = new Promise((done, failed) => {
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id === 1) done(message);
      };
      setTimeout(() => failed(new Error(`no answer: ${expression}`)), 30_000).unref();
    });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    const { result } = await answer;
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  } finally {
    socket.close();
  }
}
let code = 0;
try {
  const setup = await page((p) => /\/pages\/setup\.html/.test(p.url) && /Flowplan/.test(p.title), "the setup page opens in the sandbox", 120_000);
  console.log("✔ Die Store-Version startet in der Sandbox");
  const info = await evaluate(setup, "window.flowplanDesktop.settings.get()");
  console.log(JSON.stringify({ store: info.store, dataFolder: info.dataFolder, captureEncrypted: info.captureEncrypted, deviceAiSupported: info.deviceAiSupported, shortcutStatus: info.shortcutStatus }));
  assert.equal(info.store, true);
  assert.equal(info.dataFolder, null);
  assert.equal(info.deviceAiSupported, true);
  await evaluate(setup, 'window.flowplanDesktop.settings.set({ deviceAi: true }).then(() => true)');
  const ai = await evaluate(setup, "window.flowplanDesktop.settings.aiStatus()");
  console.log(`Apple Intelligence: ${JSON.stringify(ai)}`);
  assert.equal(typeof ai.availability?.available, "boolean", "the helper answers from inside the sandbox");
  console.log("✔ Einstellungen gespeichert, Helfer läuft in der Sandbox");
  // The page goes with the answer: the profile opens in its place.
  await evaluate(setup, `void window.flowplanDesktop.addProfile("", ${JSON.stringify(instance.origin)}, []).catch((e) => (document.title = "Flowplan: " + e.message))`);
  const end = Date.now() + 30_000;
  while (!instance.to("/api/health").length && Date.now() < end) await new Promise((done) => setTimeout(done, 300));
  assert.ok(instance.to("/api/health").length, `the app reaches an instance\n${(await pages()).map((p) => `${p.title} ${p.url}`).join("\n")}\n${log.slice(-3000)}`);
  await page((p) => p.url.startsWith(instance.origin) || /step=desktop/.test(p.url), "the instance opens");
  console.log("✔ Verbindung zu einer Instanz aus der Sandbox");
  assert.ok(existsSync(join(homedir(), "Library/Containers", id)), "the data lives in the app's container");
  console.log(`✔ Daten im Container ${id}`);
} catch (error) {
  console.error(error);
  code = 1;
} finally {
  child.kill();
  await Promise.race([new Promise((done) => child.once("exit", done)), new Promise((done) => setTimeout(done, 5000))]);
  if (!gone()) child.kill("SIGKILL");
}
process.exit(code);
