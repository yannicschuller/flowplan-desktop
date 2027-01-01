// Offline use in the desktop app (Settings → Data → Offline use): the window
// offers what the web app needs for it, and without a connection the stored
// app opens from the instance's service worker instead of the app's own
// offline page. A small stand-in instance with a service worker like
// Flowplan's (public/sw.js: navigations to "/" network first) is enough; no
// running Flowplan is needed. Usage: node test/offline.mjs (Linux: xvfb-run)
import { _electron as electron } from "playwright";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { fallbackFor, errorPageFallback } = require("../fallback.js");
// FLOWPLAN_APP: path of a packaged app executable instead of the dev build.
const packaged = process.env.FLOWPLAN_APP;
const executablePath = packaged || require("electron");

// Which page a failed load leads to.
{
  const origin = "https://flowplan.example.com";
  assert.equal(fallbackFor(`${origin}/`, origin), "offline-page");
  assert.equal(fallbackFor(`${origin}/?w=1#page=2`, origin), "offline-page");
  assert.equal(fallbackFor(`${origin}/share/abc`, origin), "start");
  assert.equal(fallbackFor(`${origin}/api/auth/callback`, origin), "start");
  assert.equal(fallbackFor("https://login.example.com/authorize", origin), "offline-page");
  assert.equal(fallbackFor(`${origin}/share/abc`, undefined), "offline-page");
  assert.equal(fallbackFor("not a url", origin), "offline-page");
  console.log("✔ Rückfall bei Ladefehlern");
}

// An error page of the reverse proxy instead of Flowplan (#373).
{
  const origin = "https://flowplan.example.com";
  const proxy = { flowplan: false, contentType: "text/plain; charset=utf-8" };
  const own = { flowplan: true, contentType: "text/html; charset=utf-8" };
  const fallback = (url, status, answer) => errorPageFallback({ url, origin, status, answer });
  // Traefik's "404 page not found" on the start page, after signing out.
  assert.equal(fallback(`${origin}/`, 404, proxy), "offline-page");
  assert.equal(fallback(`${origin}/?w=1`, 404, null), "offline-page");
  assert.equal(fallback(`${origin}/`, 502, { flowplan: false, contentType: "text/html" }), "offline-page");
  // Elsewhere on the instance: the start page first (the offline copy).
  assert.equal(fallback(`${origin}/share/abc`, 404, proxy), "start");
  assert.equal(fallback(`${origin}/share/abc`, 503, null), "start");
  // Flowplan's own pages stay, also those of instances without the build header.
  assert.equal(fallback(`${origin}/share/abc`, 404, own), null);
  assert.equal(fallback(`${origin}/`, 500, own), null);
  assert.equal(fallback(`${origin}/share/abc`, 404, { flowplan: false, contentType: "text/html" }), null);
  assert.equal(fallback(`${origin}/share/abc`, 404, null), null);
  // Answers that are fine, other sites, no profile.
  assert.equal(fallback(`${origin}/`, 200, proxy), null);
  assert.equal(fallback("https://login.example.com/", 404, proxy), null);
  assert.equal(errorPageFallback({ url: `${origin}/`, origin: undefined, status: 404, answer: proxy }), null);
  console.log("✔ Fehlerseite des Proxys führt zurück");
}

const worker = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.mode !== "navigate" || url.pathname !== "/") return;
  e.respondWith(
    fetch(e.request)
      .then(async (r) => ((await caches.open("app")).put("/", r.clone()), r))
      .catch(async () => (await (await caches.open("app")).match("/")) || Response.error()),
  );
});`;
function instance() {
  const server = createServer((req, res) => {
    if (req.url === "/sw.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(worker);
    }
    if (req.url === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ service: "flowplan" }));
    }
    res.setHeader("Content-Type", "text/html");
    res.end("<!doctype html><title>Flowplan</title><h1>Stored app</h1>");
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () =>
      done({
        origin: `http://localhost:${server.address().port}`,
        stop: () => new Promise((closed) => (server.close(closed), server.closeAllConnections())),
      }),
    ),
  );
}
const dir = mkdtempSync(join(tmpdir(), "flowplan-offline-"));
const launch = () =>
  electron.launch({
    executablePath,
    args: [...(packaged ? [] : ["."]), `--user-data-dir=${dir}`],
    cwd: new URL("..", import.meta.url).pathname,
  });
// The app's window – not the cover over it at the start (switch.html,
// flowplan#851), which is a page of its own for a moment.
async function appWindow(app) {
  await app.firstWindow();
  for (let i = 0; i < 150; i++) {
    const page = app.windows().find((p) => !p.isClosed() && !p.url().includes("switch.html"));
    if (page) return page;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("no window of the app");
}
const offlinePage = (url) => url.startsWith("file:") && url.includes("offline.html");
const { origin, stop } = await instance();
writeFileSync(join(dir, "config.json"), JSON.stringify({ server: origin }));

// Online: the web app finds what its offline option needs (with
// contextIsolation and sandbox on) and stores itself.
{
  const app = await launch();
  const window = await appWindow(app);
  await window.waitForSelector("text=Stored app");
  const support = await window.evaluate(() => ({
    secure: window.isSecureContext,
    serviceWorker: "serviceWorker" in navigator,
    caches: "caches" in window,
  }));
  assert.deepEqual(support, { secure: true, serviceWorker: true, caches: true });
  // Persistent storage for the instance (#417): Chromium keeps the copy
  // when the disk runs low.
  const durable = await window.evaluate(async () => ({
    persist: await navigator.storage.persist(),
    persisted: await navigator.storage.persisted(),
    state: (await navigator.permissions.query({ name: "persistent-storage" })).state,
  }));
  assert.deepEqual(durable, { persist: true, persisted: true, state: "granted" });
  // The instance's pages have no bridge to the app (preload.js).
  assert.equal(await window.evaluate(() => typeof window.flowplanDesktop), "undefined");
  await window.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  await window.reload();
  await window.waitForSelector("text=Stored app");
  assert.equal(await window.evaluate(() => !!navigator.serviceWorker.controller), true);
  assert.equal(await window.evaluate(async () => !!(await (await caches.open("app")).match("/"))), true);
  await app.close();
  console.log("✔ Offline-Nutzung verfügbar");
}
await stop();

// Offline: the stored app opens, also after a failed page of the instance.
{
  const app = await launch();
  const window = await appWindow(app);
  await window.waitForSelector("text=Stored app", { timeout: 30000 });
  assert.equal(new URL(window.url()).origin, origin);
  console.log("✔ Start ohne Verbindung aus der Offline-Kopie");
  await window.evaluate(() => (window.before = true));
  await app.evaluate(({ BrowserWindow }, url) => {
    BrowserWindow.getAllWindows()[0].loadURL(url).catch(() => {});
  }, `${origin}/share/abc`);
  // A new document (not the one from before) that is the stored app.
  let shown = null;
  for (let i = 0; i < 60 && !shown; i++) {
    await new Promise((done) => setTimeout(done, 500));
    shown = await window
      .evaluate(() => (!window.before && document.readyState !== "loading" ? location.href : null))
      .catch(() => null);
  }
  assert.equal(shown, `${origin}/`);
  await window.waitForSelector("text=Stored app");
  await app.close();
  console.log("✔ Fehlgeschlagene Seite führt zur Offline-Kopie");
}

// Without a stored copy the app's own offline page appears.
{
  const fresh = mkdtempSync(join(tmpdir(), "flowplan-offline-"));
  writeFileSync(join(fresh, "config.json"), JSON.stringify({ server: origin }));
  const app = await electron.launch({
    executablePath,
    args: [...(packaged ? [] : ["."]), `--user-data-dir=${fresh}`],
    cwd: new URL("..", import.meta.url).pathname,
  });
  const window = await appWindow(app);
  await window.waitForSelector("#retry", { timeout: 30000 });
  assert.match(await window.textContent("h1"), /Keine Verbindung zu Flowplan|No connection to Flowplan|Pas de connexion à Flowplan/);
  assert.equal(offlinePage(window.url()), true);
  // The app's own page has the bridge, and in the system language.
  assert.equal(await window.evaluate(() => typeof window.flowplanDesktop.retry), "function");
  assert.match(await window.evaluate(() => document.documentElement.lang), /^(de|en|fr)$/);
  console.log("✔ Ohne Offline-Kopie die Offline-Seite");

  // "Try again" says that it is at work; still no answer, the page that comes
  // anew says so, with the focus on the button again.
  const words = JSON.parse(readFileSync(new URL(`../locales/${await window.evaluate(() => document.documentElement.lang)}.json`, import.meta.url), "utf8"));
  const line = () => window.textContent("#waiting[role=status]");
  assert.equal(await line(), words["offline.waiting"]);
  // The words while it is at work, kept over the page that comes anew.
  await window.evaluate(() => {
    const line = document.getElementById("waiting");
    new MutationObserver(() => sessionStorage.setItem("said", line.textContent)).observe(line, { childList: true, characterData: true, subtree: true });
  });
  await window.focus("#retry");
  await window.keyboard.press("Enter");
  await window.waitForFunction(() => new URLSearchParams(location.search).has("again") && document.activeElement?.id === "retry");
  assert.equal(await line(), `${words["offline.stillNot"]} ${words["offline.waiting"]}`);
  assert.equal(await window.evaluate(() => sessionStorage.getItem("said")), words["offline.retrying"]);
  // Asked by the page itself (the connection is back), it takes no focus.
  await window.evaluate(() => {
    document.activeElement.blur();
    window.dispatchEvent(new Event("online"));
  });
  await window.waitForFunction(() => location.pathname.endsWith("offline.html") && !new URLSearchParams(location.search).has("again") && document.readyState === "complete");
  assert.deepEqual([await line(), await window.evaluate(() => document.activeElement?.id || "")], [words["offline.waiting"], ""]);
  await app.close();
  console.log("✔ „Erneut versuchen“ sagt, was es tut und was daraus wurde");
}

// An outdated copy in the window's browser cache (#182): a script the
// instance serves as immutable stays in the cache across starts. Asked by
// the page (window.FlowplanDesktop.clearCache, the web app's self-heal) and
// once after an update of the app, the HTTP cache goes – the sign-in
// (cookies), local storage and the service worker's offline copy stay.
{
  let version = "1";
  const server = createServer((req, res) => {
    if (req.url === "/app.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      return res.end(`window.appVersion = ${JSON.stringify(version)};`);
    }
    if (req.url === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ service: "flowplan" }));
    }
    res.setHeader("Content-Type", "text/html");
    res.setHeader("Cache-Control", "private, no-cache, no-store, max-age=0, must-revalidate");
    res.end('<!doctype html><title>Flowplan</title><script src="/app.js"></script><h1>App</h1>');
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const site = `http://localhost:${server.address().port}`;
  const home = mkdtempSync(join(tmpdir(), "flowplan-cache-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({ server: site }));
  const start = async () => {
    const app = await electron.launch({ executablePath, args: [...(packaged ? [] : ["."]), `--user-data-dir=${home}`], cwd: new URL("..", import.meta.url).pathname });
    const window = await appWindow(app);
    await window.waitForSelector("text=App", { timeout: 30000 });
    return { app, window };
  };
  const config = () => JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
  const shown = (window) => window.evaluate(() => window.appVersion);
  let { app, window } = await start();
  assert.equal(await shown(window), "1");
  const appVersion = await app.evaluate(({ app }) => app.getVersion());
  assert.equal(config().webCacheVersion, appVersion, "the first start with it clears and remembers the version");
  await window.evaluate(() => {
    document.cookie = "session=kept; max-age=86400; path=/";
    localStorage.setItem("kept", "yes");
  });
  await window.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    await (await caches.open("flowplan-data-v1")).put("/offline", new Response("copy"));
  });
  await app.close();
  // The instance was updated; the window's cache still has the old file.
  version = "2";
  ({ app, window } = await start());
  assert.equal(await shown(window), "1", "the same app version: the cache is kept (and outdated)");
  // The page asks before loading itself again.
  assert.equal(await window.evaluate(() => window.FlowplanDesktop.clearCache()), true);
  assert.equal(await window.evaluate(() => window.FlowplanDesktop.clearCache()), false, "once a minute");
  await window.reload();
  await window.waitForSelector("text=App");
  assert.equal(await shown(window), "2");
  assert.deepEqual(
    await window.evaluate(async () => ({ cookie: document.cookie, stored: localStorage.getItem("kept"), copy: await (await (await caches.open("flowplan-data-v1")).match("/offline"))?.text() })),
    { cookie: "session=kept", stored: "yes", copy: "copy" },
    "sign-in, storage and the offline copy stay",
  );
  await app.close();
  // An update of the app clears it once at the start, before the page loads.
  version = "3";
  writeFileSync(join(home, "config.json"), JSON.stringify({ ...config(), webCacheVersion: "0.0.1" }));
  ({ app, window } = await start());
  assert.equal(await shown(window), "3");
  assert.equal(config().webCacheVersion, appVersion);
  assert.equal(await window.evaluate(() => localStorage.getItem("kept")), "yes");
  await app.close();
  await new Promise((closed) => (server.close(closed), server.closeAllConnections()));
  console.log("✔ Veralteter Zwischenspeicher nach Updates geleert");
}

// Signed out, and the reverse proxy answers the start page with its own
// "404 page not found" (#373): the app's offline page with "Try again" and
// "Profiles" instead of a dead end; Flowplan's own error pages stay.
{
  let proxied = false;
  let starts = 0; // how often the start page was asked for
  const until = async (check, what) => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`timed out: ${what}`);
  };
  const server = createServer((req, res) => {
    if (req.url === "/") starts++;
    if (proxied === 502) {
      res.writeHead(502, { "Content-Type": "text/html" });
      return res.end("<!doctype html><title>example.org | 502: Bad gateway</title><h1>Bad gateway</h1>");
    }
    if (req.url === "/api/health") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ service: "flowplan" }));
    }
    if (req.url === "/missing") {
      res.writeHead(404, { "Content-Type": "text/html", "X-Flowplan-Build": "b1" });
      return res.end("<!doctype html><title>Flowplan</title><h1>Flowplan 404</h1>");
    }
    if (proxied || req.url === "/gone") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("404 page not found\n");
    }
    res.writeHead(200, { "Content-Type": "text/html", "X-Flowplan-Build": "b1" });
    res.end("<!doctype html><title>Flowplan</title><h1>Signed out</h1>");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const site = `http://localhost:${server.address().port}`;
  const home = mkdtempSync(join(tmpdir(), "flowplan-proxy-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({ server: site }));
  const app = await electron.launch({ executablePath, args: [...(packaged ? [] : ["."]), `--user-data-dir=${home}`], cwd: new URL("..", import.meta.url).pathname });
  const window = await appWindow(app);
  await window.waitForSelector("text=Signed out", { timeout: 30000 });
  // Flowplan's own "not found" stays (it links back itself).
  await window.evaluate((url) => location.assign(url), `${site}/missing`);
  await window.waitForSelector("text=Flowplan 404");
  await new Promise((done) => setTimeout(done, 800));
  assert.equal(window.url(), `${site}/missing`);
  // The proxy's page elsewhere: back to the start page.
  await window.evaluate((url) => location.assign(url), `${site}/gone`);
  await window.waitForSelector("text=Signed out", { timeout: 15000 });
  assert.equal(window.url(), `${site}/`);
  // The proxy's page on the start page (as after signing out): the offline page.
  proxied = true;
  await window.evaluate(() => location.assign("/"));
  await window.waitForSelector("#retry", { timeout: 15000 });
  assert.equal(offlinePage(window.url()), true);
  assert.match(window.url(), /error=HTTP\+404|error=HTTP%20404/);
  assert.equal(await window.locator("#profiles").count(), 1);
  // "Reload" there asks the instance again, not the app's page alone.
  const asked = starts;
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.reload());
  await until(() => starts > asked, "reload asks the instance");
  await window.waitForSelector("#retry", { timeout: 15000 });
  // "Try again" once Flowplan answers again.
  proxied = false;
  await window.click("#retry");
  await window.waitForSelector("text=Signed out", { timeout: 15000 });
  // An update of the instance: the proxy says 502 (Cloudflare's page). The
  // app's own page says so and goes back by itself, to the page that was open.
  proxied = 502;
  await window.evaluate(() => location.assign("/?again#page=p1"));
  await window.waitForSelector("#waiting", { timeout: 15000 });
  assert.match(await window.textContent("#detail"), /HTTP 502/);
  assert.notEqual(await window.textContent("h1"), "Keine Verbindung zu Flowplan");
  if (process.env.SHOT_DIR) await window.screenshot({ path: `${process.env.SHOT_DIR}/waiting.png` });
  proxied = false;
  await window.waitForSelector("text=Signed out", { timeout: 20000 });
  assert.equal(window.url(), `${site}/?again#page=p1`);
  await app.close();
  await new Promise((closed) => (server.close(closed), server.closeAllConnections()));
  console.log("✔ 404 des Proxys nach dem Abmelden: Offline-Seite statt Sackgasse");
}
