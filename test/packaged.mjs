// Starts the PACKAGED app (electron-builder's output in dist/, or the paths
// given) and checks that its own pages open out of app.asar. All other tests
// start the unpacked sources, where the fuses and the archive play no part:
// 1.5.2-beta.5 was published with every page of its own blank.
// Usage: node test/packaged.mjs [executable …]
//
// The inspector is switched off in the packaged app (its fuses), so the
// pages are read through Chromium's debugging port, on this machine only.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import assert from "node:assert/strict";

const PATHS = { darwin: ["Contents", "MacOS", "Flowplan"], win32: ["Flowplan.exe"], linux: ["flowplan"] };
// dist/linux-unpacked/flowplan, dist/win-unpacked/Flowplan.exe,
// dist/mac-universal/Flowplan.app/Contents/MacOS/Flowplan …
function packagedApps(dist = "dist") {
  const wanted = { darwin: /^mac(-(arm64|universal|x64))?$/, win32: /^win-unpacked$/, linux: /^linux-unpacked$/ }[process.platform];
  return readdirSync(dist)
    .filter((name) => wanted.test(name))
    .map((name) => join(dist, name, ...(process.platform === "darwin" ? ["Flowplan.app"] : []), ...PATHS[process.platform]))
    .filter((file) => existsSync(file));
}
const freePort = () =>
  new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });

// The Intel app on an Apple silicon Mac (GitHub's runners): Rosetta translates
// all of it on the first start, which takes minutes.
const translated = (file) => process.platform === "darwin" && process.arch === "arm64" && !/mac-(arm64|universal)/.test(file);

const apps = process.argv.length > 2 ? process.argv.slice(2) : packagedApps();
assert.ok(apps.length, "a packaged app in dist/");
for (const file of apps) {
  const data = mkdtempSync(join(tmpdir(), "flowplan-packaged-"));
  const port = await freePort();
  const child = spawn(file, [`--user-data-dir=${data}`, `--remote-debugging-port=${port}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])], { stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (part) => (log += part));
  const ended = new Promise((done) => child.once("exit", done));
  try {
    // A first start: the setup page, with its words filled in by its script.
    let pages = [];
    const setup = () => pages.find((p) => /\/pages\/setup\.html\?/.test(p.url) && /Flowplan/.test(p.title));
    const started = Date.now();
    const limit = translated(file) ? 300_000 : 45_000;
    const gone = () => child.exitCode !== null || child.signalCode !== null;
    while (!setup() && !gone() && Date.now() - started < limit) {
      await new Promise((done) => setTimeout(done, 500));
      pages = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json(), () => pages);
    }
    const shown = pages.map((p) => `${p.title} <${p.url}>`).join("\n");
    assert.ok(setup(), `the setup page opens in ${file} (${gone() ? `ended: ${child.exitCode ?? child.signalCode}` : `still running after ${Math.round((Date.now() - started) / 1000)} s`})\n${shown}\n${log.slice(-3000)}`);
    assert.doesNotMatch(log, /ERR_FILE_NOT_FOUND/, "every page of the app is found");
    console.log(`✔ Gepackte App zeigt ihre eigenen Seiten (${Math.round((Date.now() - started) / 1000)} s): ${file}`);
  } finally {
    child.kill();
    await Promise.race([ended, new Promise((done) => setTimeout(done, 5000))]);
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    try {
      rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {}
  }
}
process.exit(0);
