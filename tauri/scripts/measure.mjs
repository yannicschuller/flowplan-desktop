// Tauri against Electron: time until the window shows the page, memory of
// every process of the app and CPU time while nothing happens. Same page,
// same window size, same computer, in turns; the first start of each app
// (empty caches) is listed apart from the others.
//
//   node scripts/measure.mjs --tauri=<executable> --electron=<executable of the released app>
//     [--page=http://127.0.0.1:3330] [--runs=3] [--settle=15] [--idle=20]
//     [--out=<file.json>] [--screenshots=<folder>] [--size=<label>=<file or folder> …]
//
// --page: a local Flowplan test build with the demo sign-in
// (flowplan/scripts/e2e-server.mjs). Both apps then see the signed-in start
// page through a small proxy that adds the session and one script reporting
// when the page was drawn. Without it a page made here is shown (a table of
// 1500 rows and scripts – NOT Flowplan, the numbers only compare the two
// apps on it).
import { execFileSync } from "node:child_process";
import { createServer, request } from "node:http";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { option, sleep, startElectron, startTauri, stop } from "./apps.mjs";
import { before, processesOf, sum } from "./processes.mjs";

const RUNS = Number(option("runs", 3));
const SETTLE = Number(option("settle", 15));
const IDLE = Number(option("idle", 20));
const page = option("page");
const shots = option("screenshots");
if (shots) mkdirSync(shots, { recursive: true });

// ---- the page ----

const REPORT = `(() => {
  const send = (what, extra) => navigator.sendBeacon("/__measure", JSON.stringify({ what, ...extra }));
  let painted = false;
  const paint = () => {
    const entry = performance.getEntriesByName("first-contentful-paint")[0];
    if (!entry || painted) return;
    painted = true;
    send("paint", { at: performance.timeOrigin + entry.startTime });
  };
  try { new PerformanceObserver(paint).observe({ type: "paint", buffered: true }); } catch {}
  addEventListener("load", () => {
    setTimeout(paint, 500);
    send("load", { at: performance.timeOrigin + performance.now(), width: innerWidth, height: innerHeight, scale: devicePixelRatio });
  });
})();`;
const OWN_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Measure</title><style>
body{margin:0;font:14px system-ui;display:grid;grid-template-columns:240px 1fr}aside{position:sticky;top:0;height:100vh;background:#f4f2ec}
td{padding:6px 10px;border-bottom:1px solid #ddd}i{display:inline-block;padding:2px 8px;border-radius:9px;background:#e7e0ff}</style></head><body><aside></aside><table id="t"></table><script>
const data = Array.from({ length: 1500 }, (_, i) => ({ id: i, name: "Record " + i, tags: ["one", "two", "three"].slice(i % 3), text: "word ".repeat(i % 30) }));
document.getElementById("t").innerHTML = data.map((d) => "<tr><td>" + d.id + "<td>" + d.name + "<td>" + d.tags.map((t) => "<i>" + t + "</i>").join(" ") + "<td>" + d.text).join("");
window.kept = Array.from({ length: 20 }, () => structuredClone(data));
</script></body></html>`;

let cookie = "";
if (page) {
  const answer = await fetch(`${page}/api/auth/demo`, { method: "POST", headers: { origin: page } });
  cookie = answer.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  if (!answer.ok || !cookie) throw new Error(`the demo sign-in answered ${answer.status}`);
  // A new account would see the introduction over the page.
  await fetch(`${page}/api/command`, { method: "POST", headers: { origin: page, cookie, "content-type": "application/json" }, body: '{"action":"profile.onboarded"}' });
}
let heard = {};
const server = createServer((req, res) => {
  if (req.url === "/__measure") {
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => {
      const { what, ...rest } = JSON.parse(body);
      heard[what] ??= rest;
      res.writeHead(204).end();
    });
    return;
  }
  if (req.url === "/__measure.js") return void res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-store" }).end(REPORT);
  const script = '<script src="/__measure.js"></script>';
  if (!page) {
    if (req.url === "/api/health") return void res.writeHead(200, { "Content-Type": "application/json" }).end('{"service":"flowplan","status":"ok"}');
    if (req.url === "/") return void res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(OWN_PAGE.replace("<head>", `<head>${script}`));
    return void res.writeHead(404).end();
  }
  const target = new URL(page);
  const headers = { ...req.headers, host: target.host, cookie: [req.headers.cookie, cookie].filter(Boolean).join("; "), "accept-encoding": "identity" };
  if (headers.origin) headers.origin = page;
  if (headers.referer) headers.referer = headers.referer.replace(/^https?:\/\/[^/]+/, page);
  const upstream = request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers }, (answer) => {
    const out = { ...answer.headers };
    delete out["set-cookie"];
    delete out["content-security-policy"];
    const html = /text\/html/.test(out["content-type"] || "");
    if (html) delete out["content-length"];
    res.writeHead(answer.statusCode, out);
    if (!html) return void answer.pipe(res);
    let first = true;
    answer.setEncoding("utf8");
    answer.on("data", (part) => {
      res.write(first ? part.replace(/<head([^>]*)>/, (head) => head + script) : part);
      first = false;
    });
    answer.on("end", () => res.end());
  });
  upstream.on("error", () => res.destroy());
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});
await new Promise((done) => server.listen(0, "localhost", done));
const url = `http://localhost:${server.address().port}/`;

// ---- one run ----

function screenshot(name) {
  if (!shots) return;
  const file = resolve(shots, `${name}.png`);
  try {
    if (process.platform === "darwin") execFileSync("screencapture", ["-x", file]);
    else if (process.platform === "win32")
      execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${file}')`]);
    else execFileSync("import", ["-window", "root", file]);
  } catch (error) {
    console.error(`no screenshot: ${String(error.message).split("\n")[0]}`);
  }
}
async function run(name, launch, number) {
  heard = {};
  const earlier = before();
  const started = Date.now();
  const app = launch();
  for (let i = 0; i < 600 && !(heard.paint && heard.load) && !app.ended; i++) await sleep(100);
  if (!heard.load) {
    await stop(app);
    throw new Error(`${name}: the page never loaded\n${app.log}`);
  }
  await sleep(SETTLE * 1000);
  screenshot(`${name}-${number}`);
  const one = processesOf(app.pid, earlier);
  const from = Date.now();
  await sleep(IDLE * 1000);
  const two = processesOf(app.pid, earlier);
  const seconds = (Date.now() - from) / 1000;
  const cpuBefore = new Map(one.map((p) => [p.pid, p.cpu]));
  const cpu = two.reduce((total, p) => total + Math.max(0, p.cpu - (cpuBefore.get(p.pid) ?? 0)), 0);
  await stop(app, two.map((p) => p.pid));
  return {
    app: name,
    run: number,
    cold: number === 0,
    paintMs: heard.paint ? Math.round(heard.paint.at - started) : null,
    loadMs: Math.round(heard.load.at - started),
    page: `${heard.load.width}x${heard.load.height}@${heard.load.scale}`,
    memoryMB: +(sum(two, "memory") / 1e6).toFixed(1),
    residentMB: +(sum(two, "resident") / 1e6).toFixed(1),
    idleCpuPercent: +((cpu / seconds) * 100).toFixed(2),
    processes: two.map((p) => ({ name: p.name, memoryMB: +(p.memory / 1e6).toFixed(1), ...(p.responsible ? { responsible: p.responsible, pid: p.pid } : {}) })),
  };
}

const apps = {
  ...(option("tauri") ? { tauri: (dir) => startTauri(resolve(option("tauri")), url, dir) } : {}),
  ...(option("electron") ? { electron: (dir) => startElectron(resolve(option("electron")), url, dir) } : {}),
};
const dirs = Object.fromEntries(Object.keys(apps).map((name) => [name, mkdtempSync(join(tmpdir(), `flowplan-${name}-`))]));
const runs = [];
for (let number = 0; number <= RUNS; number++)
  for (const [name, launch] of Object.entries(apps))
    try {
      runs.push(await run(name, () => launch(dirs[name]), number));
      const { processes, ...line } = runs.at(-1);
      console.error(JSON.stringify(line));
    } catch (error) {
      console.error(String(error.message));
      process.exitCode = 1;
    }
for (const dir of Object.values(dirs)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
server.closeAllConnections();
server.close();

// ---- the result ----

function bytes(path) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) return readdirSync(path).reduce((total, name) => total + bytes(join(path, name)), 0);
  return stat.size;
}
const sizes = process.argv
  .filter((a) => a.startsWith("--size="))
  .map((a) => /^--size=([^=]+)=(.+)$/.exec(a))
  .filter((m) => m && existsSync(m[2]))
  .map(([, label, path]) => ({ label, MB: +(bytes(path) / 1e6).toFixed(1) }));
const median = (list) => {
  const s = list.filter((v) => v !== null).sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : +((s[s.length / 2 - 1] + s[s.length / 2]) / 2).toFixed(2)) : null;
};
const summary = Object.keys(apps).map((name) => {
  const own = runs.filter((r) => r.app === name);
  const warm = own.filter((r) => !r.cold);
  const cell = (key) => (warm.length ? `${median(warm.map((r) => r[key]))} (${Math.min(...warm.map((r) => r[key]))} to ${Math.max(...warm.map((r) => r[key]))})` : "–");
  return { name, first: own.find((r) => r.cold)?.paintMs ?? "–", paint: cell("paintMs"), load: cell("loadMs"), memory: cell("memoryMB"), resident: cell("residentMB"), cpu: cell("idleCpuPercent"), processes: warm[0]?.processes.length ?? 0, page: warm[0]?.page };
});
const kind = { linux: "PSS", win32: "private working set", darwin: "physical footprint" }[process.platform];
const lines = [
  `### ${platform()} ${release()}, ${cpus().length} x ${cpus()[0]?.model}, ${Math.round(totalmem() / 1e9)} GB`,
  "",
  `Page: ${page ? "Flowplan's signed-in start page (local test build)" : "a made-up page, not Flowplan"}. Median (range) of ${RUNS} starts with filled caches; memory ${SETTLE + IDLE} s after loading.`,
  "",
  "| | " + summary.map((s) => s.name).join(" | ") + " |",
  "|---|" + summary.map(() => "---|").join(""),
  ...[["First start ever: first paint, ms", "first"], ["First paint, ms", "paint"], ["Page loaded, ms", "load"], [`Memory of all processes, MB (${kind})`, "memory"], ["The same as summed RSS, MB (counts shared pages several times)", "resident"], [`CPU of one core while idle for ${IDLE} s, %`, "cpu"], ["Processes", "processes"], ["Page size", "page"]].map(
    ([label, key]) => `| ${label} | ${summary.map((s) => s[key]).join(" | ")} |`,
  ),
  ...(sizes.length ? ["", "| Size | MB |", "|---|---|", ...sizes.map((s) => `| ${s.label} | ${s.MB} |`)] : []),
];
console.log(lines.join("\n"));
if (option("out")) writeFileSync(option("out"), JSON.stringify({ system: { platform: platform(), release: release(), cpu: cpus()[0]?.model, cores: cpus().length }, page: page ? "flowplan" : "made up", sizes, summary, runs }, null, 2));
process.exit();
