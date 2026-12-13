// How fast the app starts (flowplan-desktop#15): starts it a few times
// against a small instance on this computer that answers like one far away
// (every request waits a round trip, the start page also the time the
// server takes to render it, a large image a few round trips more) and
// prints the marks of startup-marks.js – in milliseconds since the process
// started – as the median of the runs:
//
//   ready           Electron is ready (app.whenReady)
//   window          the main window is made
//   shown           the main window is on screen (with the start cover)
//   instance-paint  the instance's first contentful paint in the window
//   cover-out       the start cover goes: the instance is what one sees
//
// Usage: node scripts/startup-time.mjs [--runs=5] [--rtt=80] [--render=250] [--warm]
// (Linux without a display: xvfb-run -a node scripts/startup-time.mjs)
// --warm: the first run fills the window's caches and is not counted (a
// cold start of the app with its HTTP cache from the day before).
import { _electron as electron } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const option = (name, fallback) => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? Number(found.split("=")[1]) : fallback;
};
const RUNS = option("runs", 5);
const RTT = option("rtt", 80);
const RENDER = option("render", 250);
const WARM = process.argv.includes("--warm");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// The instance: an app shell with a style sheet and a script that are kept
// a year (hashed names, like Next.js' /_next/static/), a start page that is
// rendered per request, and an image that takes long.
const CSS = "body{margin:0;font:15px system-ui;background:#fcfbf8}.topbar{height:57px;border-bottom:1px solid #e4e0d6}aside{position:fixed;left:0;top:0;bottom:0;width:240px;background:#f4f2ec}";
const JS = "document.documentElement.dataset.hydrated='1';";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const html = () =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Start · Flowplan</title><link rel="stylesheet" href="/static/app.css"><script src="/static/app.js" defer></script></head><body><aside></aside><div class="topbar"></div><main><h1>Flowplan</h1><img src="/files/hero.png" width="1" height="1" alt=""></main></body></html>`;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  await sleep(RTT);
  if (url.pathname === "/") {
    await sleep(RENDER);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-cache", "X-Flowplan-Build": "startup" });
    return res.end(html());
  }
  if (url.pathname === "/static/app.css") {
    res.writeHead(200, { "Content-Type": "text/css", "Cache-Control": "public, max-age=31536000, immutable" });
    return res.end(CSS);
  }
  if (url.pathname === "/static/app.js") {
    res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=31536000, immutable" });
    return res.end(JS);
  }
  if (url.pathname === "/files/hero.png") {
    await sleep(RTT * 4);
    res.writeHead(200, { "Content-Type": "image/png" });
    return res.end(PNG);
  }
  res.writeHead(404, { "Content-Type": "application/json" });
  res.end('{"error":"not here"}');
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://localhost:${server.address().port}`;

const dir = mkdtempSync(join(tmpdir(), "flowplan-startup-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "config.json"), JSON.stringify({ profiles: [{ id: "s1", name: "Start", server: origin }], activeProfile: "s1", settings: { tray: false, captureShortcut: null }, onboarding: { hintShown: true, captureUsed: true, setupDone: true } }));

const KEYS = ["ready", "window", "shown", "instance-paint", "cover-out"];
const runs = [];
for (let i = 0; i < RUNS + (WARM ? 1 : 0); i++) {
  const app = await electron.launch({
    executablePath: process.env.FLOWPLAN_APP || require("electron"),
    args: [...(process.env.FLOWPLAN_APP ? [] : ["."]), `--user-data-dir=${dir}`],
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, FLOWPLAN_HINT_DELAY: "600000" },
  });
  let marks = {};
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    marks = await app.evaluate(() => (typeof globalThis.flowplanStartup === "function" ? globalThis.flowplanStartup() : {})).catch(() => ({}));
    if ("cover-out" in marks && "instance-paint" in marks) break;
    await sleep(100);
  }
  await app.close().catch(() => {});
  if (WARM && i === 0) continue;
  runs.push(marks);
}
server.close();

const median = (values) => {
  const list = values.filter(Number.isFinite).sort((a, b) => a - b);
  return list.length ? list[Math.floor(list.length / 2)] : NaN;
};
console.log(`Start of the app, ${runs.length} run(s)${WARM ? " with a warm cache" : ""}, round trip ${RTT} ms, render ${RENDER} ms – median ms since the process started:`);
for (const key of KEYS) console.log(`  ${key.padEnd(15)} ${String(median(runs.map((r) => r[key]))).padStart(6)}   (${runs.map((r) => r[key] ?? "–").join(", ")})`);
