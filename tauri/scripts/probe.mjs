// Runs ui/probe.html in the Tauri app and in Electron, served from
// http://localhost like an instance, and writes one JSON per app.
//
//   node scripts/probe.mjs --tauri=<executable> --electron=<electron> --out=<folder> [--name=<suffix>]
//
// --electron is the electron of the desktop app's node_modules, not the
// released app: its fuses leave no way to load another page.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { option, sleep, start, startTauri, stop } from "./apps.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(option("out", join(here, "../results")));
mkdirSync(out, { recursive: true });
const FILES = { "/probe.html": "text/html", "/probe.js": "text/javascript", "/sw.js": "text/javascript" };
let finished = () => {};

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  if (req.method === "POST" && pathname === "/result") {
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => (res.end("ok"), finished(body)));
  } else if (pathname === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write("data: hello\n\n");
  } else if (FILES[pathname]) {
    // The header an instance sends (flowplan's proxy.ts).
    res.writeHead(200, { "Content-Type": `${FILES[pathname]}; charset=utf-8`, "Cache-Control": "no-store", "Permissions-Policy": "camera=(self), microphone=(self), display-capture=(self)" });
    res.end(readFileSync(join(here, "../ui", pathname)));
  } else res.writeHead(404).end();
});
// A web socket that answers one short text with itself.
server.on("upgrade", (req, socket) => {
  const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on("error", () => {});
  socket.on("data", (data) => {
    if ((data[0] & 15) !== 1) return void socket.end();
    const length = data[1] & 127;
    const text = Buffer.from(data.subarray(6, 6 + length).map((byte, i) => byte ^ data[2 + (i % 4)]));
    socket.write(Buffer.concat([Buffer.from([0x81, length]), text]));
  });
});
await new Promise((done) => server.listen(0, "localhost", done));
const url = `http://localhost:${server.address().port}/probe.html`;

async function run(name, launch) {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-probe-"));
  const answer = new Promise((done) => (finished = done));
  const app = launch(dir);
  const json = await Promise.race([answer, sleep(300_000), app.end.then(() => sleep(1000))]);
  await stop(app);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  const file = join(out, `probe-${name}${option("name", "")}.json`);
  if (!json) {
    console.error(`${name}: no result (exit ${app.code})\n${app.log}`);
    writeFileSync(file, JSON.stringify({ failure: `no result (exit ${app.code})`, log: app.log.slice(-4000), results: {} }, null, 2));
    process.exitCode = 1;
    return;
  }
  writeFileSync(file, json);
  const { results, engine } = JSON.parse(json);
  const failed = Object.entries(results).filter(([, r]) => r.worked === false);
  console.log(`${name} (${engine}): ${Object.keys(results).length} tried, ${failed.length} without success`);
  for (const [what, r] of failed) console.log(`  ${what}: ${r.exists ? "there, but" : "missing"} ${r.detail}`);
  if (app.log.trim()) console.log(app.log.trim().split("\n").slice(-15).map((line) => `  | ${line}`).join("\n"));
}

// WebView2 takes Chromium's test devices from the environment; the pickers
// and questions answer themselves (the desktop is chosen).
const WEBVIEW2 = { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--use-fake-device-for-media-stream --auto-select-desktop-capture-source="Entire screen"' };
if (option("tauri")) await run("tauri", (dir) => startTauri(resolve(option("tauri")), url, dir, ["--probe-help"], process.platform === "win32" ? WEBVIEW2 : {}));
if (option("electron"))
  await run("electron", (dir) => start(resolve(option("electron")), [...(process.platform === "linux" ? ["--no-sandbox"] : []), join(here, "probe-electron.cjs"), `--url=${url}`, `--data-dir=${dir}`]));
process.exit();
