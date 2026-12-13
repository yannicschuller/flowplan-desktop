// Checks the updater of a packaged app: a local update source offers a newer
// version, "Nach Updates suchen …" finds it and the app answers in the pill
// at the button's place – never in a dialog, no system notification. Without the right to replace itself
// (macOS without signature, Linux outside an AppImage) the green button in
// the window's corner points to the download. On Linux a second run pretends
// to be an AppImage: the update downloads silently in the background with
// its progress on the taskbar and in the pill, and the download that does
// not match its checksum ends in the pill, not a dialog.
// Usage: FLOWPLAN_APP=<path to the app's executable> node test/update.mjs
import { _electron as electron } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const executablePath = process.env.FLOWPLAN_APP;
if (!executablePath) throw new Error("FLOWPLAN_APP (packaged app) is required.");
const feed = { mac: "latest-mac.yml", win: "latest.yml", linux: "latest-linux.yml" }[process.platform === "darwin" ? "mac" : process.platform === "win32" ? "win" : "linux"];
const file = process.platform === "linux" ? "Flowplan-9.9.9.AppImage" : "Flowplan-9.9.9.zip";
// A download big and slow enough to report progress (about 3 seconds).
const SIZE = 3 * 1024 * 1024;
const yml = `version: 9.9.9
files:
  - url: ${file}
    sha512: AAAA
    size: ${SIZE}
path: ${file}
sha512: AAAA
releaseDate: '2026-10-14T00:00:00.000Z'
`;
const requests = [];
const server = createServer((req, res) => {
  requests.push(req.url);
  const path = new URL(req.url, "http://x").pathname;
  if (path.endsWith(feed)) {
    res.writeHead(200, { "content-type": "text/yaml" });
    res.end(yml);
  } else if (path.endsWith(file)) {
    res.writeHead(200, { "content-type": "application/octet-stream", "content-length": SIZE });
    const chunk = Buffer.alloc(64 * 1024, 1);
    let sent = 0;
    const timer = setInterval(() => {
      if (res.destroyed) return clearInterval(timer);
      res.write(chunk);
      sent += chunk.length;
      if (sent >= SIZE) {
        clearInterval(timer);
        res.end();
      }
    }, 60);
  } else {
    res.writeHead(404);
    res.end();
  }
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(env = {}) {
  const app = await electron.launch({
    executablePath,
    args: [`--user-data-dir=${mkdtempSync(join(tmpdir(), "flowplan-update-"))}`],
    env: { ...process.env, FLOWPLAN_UPDATE_URL: url, FLOWPLAN_SERVER: "http://127.0.0.1:1", ...env },
  });
  const log = [];
  app.process().stdout.on("data", (d) => log.push(String(d)));
  app.process().stderr.on("data", (d) => log.push(String(d)));
  await app.firstWindow();
  // Dialogs are recorded – none may appear; the states and notifications too.
  await app.evaluate(({ app, dialog, BrowserWindow }) => {
    globalThis.dialogs = [];
    globalThis.states = [];
    globalThis.progress = [];
    globalThis.notices = [];
    app.on("flowplan-notice", (notice) => globalThis.notices.push(notice));
    dialog.showMessageBox = async (_win, options) => (globalThis.dialogs.push(options?.message), { response: 1 });
    dialog.showErrorBox = (title, content) => globalThis.dialogs.push(`${title}: ${content}`);
    app.on("flowplan-update", (state) => globalThis.states.push(state));
    const original = BrowserWindow.prototype.setProgressBar;
    BrowserWindow.prototype.setProgressBar = function (value, ...rest) {
      globalThis.progress.push(value);
      return original.call(this, value, ...rest);
    };
  });
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("check-updates").click());
  return { app, log };
}
const states = (app) => app.evaluate(() => globalThis.states);
async function until(app, test, what, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const list = await states(app);
    if (test(list)) return list;
    await sleep(200);
  }
  throw new Error(`timed out: ${what} – ${JSON.stringify((await states(app)).map((s) => s.phase))}`);
}
const buttonTooltip = (app) =>
  app.evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL().includes("update-button.html"))?.executeJavaScript("document.getElementById('update').title"));

// Run 1: found and offered.
{
  // Linux: as the unpacked app or the .tar.gz, without APPIMAGE.
  const env = {};
  const { app, log } = await run(env);
  let list;
  try {
    list = await until(app, (l) => l.some((s) => s.version === "9.9.9" && (s.phase === "manual-download" || s.phase === "downloading" || s.phase === "ready")), "9.9.9 offered");
  } catch (e) {
    if (process.env.DEBUG_UPDATE) console.log(log.join(""), requests);
    throw e;
  }
  const offered = list.find((s) => s.version === "9.9.9" && s.pill);
  assert.match(offered.pill.text, /9\.9\.9/, "the newer version is named");
  assert.ok(list.some((s) => s.pill?.kind === "checking"), "checking, said in the pill first");
  assert.ok(list.every((s) => !s.notice), "no notification");
  assert.deepEqual(await app.evaluate(() => globalThis.notices), [], "none at all");
  if (offered.phase === "manual-download") {
    assert.equal(offered.button.action, "download");
    await sleep(800);
    assert.match((await buttonTooltip(app)) || "", /9\.9\.9/, "the button in the corner names it");
  }
  assert.deepEqual(await app.evaluate(() => globalThis.dialogs), [], "no dialog");
  await app.close();
  assert.ok(requests.some((r) => new URL(r, "http://x").pathname.endsWith(feed)), `the app asked for ${feed}`);
  console.log(`✔ Update gefunden: ${offered.pill.text}`);
}

// Run 2 (Linux): as an AppImage it downloads silently with progress on the
// taskbar; a download that does not match its checksum is said in a
// notification (the check came from the menu).
if (process.platform === "linux") {
  const appImage = join(mkdtempSync(join(tmpdir(), "flowplan-appimage-")), "Flowplan.AppImage");
  writeFileSync(appImage, "not really an AppImage");
  const { app, log } = await run({ APPIMAGE: appImage });
  let list;
  try {
    list = await until(app, (l) => l.some((s) => s.phase === "downloading"), "downloading", 45000);
    list = await until(app, (l) => l.some((s) => s.phase === "error"), "the failed check", 45000);
  } catch (e) {
    if (process.env.DEBUG_UPDATE) console.log(log.join(""), requests);
    throw e;
  }
  assert.ok(list.filter((s) => s.phase === "downloading").every((s) => s.button === null), "no button while downloading");
  const bars = await app.evaluate(() => globalThis.progress);
  assert.ok(bars.some((v) => v > 0 && v <= 1), "progress on the taskbar");
  assert.equal(bars.at(-1), -1, "and gone afterwards");
  const failed = list.find((s) => s.phase === "error");
  assert.ok(list.some((s) => s.phase === "downloading" && s.pill?.kind === "downloading"), "the download in the pill");
  assert.match(failed.pill.text, /Checking for updates did not work|Nach Updates suchen hat nicht geklappt|La recherche/);
  assert.equal(failed.pill.action.id, "retry");
  assert.ok(list.every((s) => !s.notice), "no notification");
  assert.deepEqual(await app.evaluate(() => globalThis.dialogs), [], "no dialog");
  await app.close();
  console.log(`✔ Download still im Hintergrund, Fortschritt in der Taskleiste (${bars.filter((v) => v > 0).length} Schritte)`);
}
server.close();
