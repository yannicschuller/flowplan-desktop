// Where the app keeps its data (#7, data-folder.js) in the running app: a
// move written for the next start is copied before `ready` and the app uses
// the new folder (userData, sessionData, its profiles, Chromium's own files –
// nothing lands in the old folder); the old copy goes after the start from
// the new folder, the file with the choice stays. The settings show the
// folder and ask before a move (the system's folder picker stubbed); a
// chosen folder that is missing at start is asked about (retry, default
// folder, quit) instead of starting empty.
// Usage: node test/data-folder-app.mjs (Linux without a display: xvfb-run)
import { _electron as electron } from "playwright";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { standIn } from "./stand-in.mjs";

const require = createRequire(import.meta.url);
const packaged = process.env.FLOWPLAN_APP;
const executablePath = packaged || require("electron");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    await sleep(150);
  }
  throw new Error(`timed out: ${what}`);
}
async function windowWith(app, test, timeout = 15000) {
  return until(async () => {
    for (const page of app.windows()) {
      if (page.isClosed()) continue;
      if (await page.evaluate(test).catch(() => false)) return page;
    }
    return null;
  }, String(test), timeout);
}
const clickMenu = (app, id) => app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id);

const base = mkdtempSync(join(tmpdir(), "flowplan-data-app-"));
process.on("exit", () => rmSync(base, { recursive: true, force: true }));
const instance = await standIn();
// The default folder (as --user-data-dir) and the one the person chooses.
const home = join(base, "default");
const chosen = join(base, "Data on D");
mkdirSync(home);
mkdirSync(chosen);
const locationFile = join(home, "data-location.json");
const saved = () => JSON.parse(readFileSync(locationFile, "utf8"));
const dialogLog = join(base, "dialogs.jsonl");
const launch = ({ answers } = {}) =>
  electron.launch({
    executablePath,
    // The dialog stub only for the development build (electron -r).
    args: [...(answers && !packaged ? ["-r", join(import.meta.dirname, "answer-dialogs.cjs")] : []), ...(packaged ? [] : ["."]), `--user-data-dir=${home}`],
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      XDG_CONFIG_HOME: join(base, "xdg"),
      FLOWPLAN_DATA_CLEANUP_DELAY: "1",
      FLOWPLAN_TEST_DIALOG_ANSWERS: answers || "",
      FLOWPLAN_TEST_DIALOG_LOG: dialogLog,
      ...(packaged ? { FLOWPLAN_UPDATE_URL: `${instance.origin}/api/no-updates/` } : {}),
    },
  });
const paths = (app) => app.evaluate(({ app }) => ({ userData: app.getPath("userData"), sessionData: app.getPath("sessionData") }));

// The default folder as an earlier start left it, and a move the settings
// asked for.
writeFileSync(join(home, "config.json"), JSON.stringify({ profiles: [{ id: "a1", name: "Work", server: instance.origin }], activeProfile: "a1" }));
mkdirSync(join(home, "Partitions", "profile-a1", "Service Worker", "CacheStorage"), { recursive: true });
writeFileSync(join(home, "Partitions", "profile-a1", "Service Worker", "CacheStorage", "offline-copy"), "x".repeat(20000));
mkdirSync(join(home, "Code Cache"), { recursive: true });
writeFileSync(join(home, "Code Cache", "index"), "cache");
writeFileSync(locationFile, JSON.stringify({ pending: { mode: "move", from: home, to: chosen } }));

// The move at start, before `ready`.
{
  const app = await launch();
  assert.deepEqual(await paths(app), { userData: chosen, sessionData: chosen });
  const main = await windowWith(app, () => location.protocol === "http:");
  assert.equal(new URL(main.url()).origin, instance.origin, "the profile from the moved config.json");
  assert.equal(readFileSync(join(chosen, "Partitions", "profile-a1", "Service Worker", "CacheStorage", "offline-copy"), "utf8").length, 20000, "the offline copy moved");
  assert.ok(!existsSync(join(chosen, "Code Cache", "index")), "Chromium's caches are not copied");
  assert.equal(saved().path, chosen);
  assert.equal(saved().pending, null);
  // The old copy goes after the start from the new folder; the choice stays.
  await until(() => !existsSync(join(home, "config.json")) && !saved().cleanup, "the old copy removed");
  assert.deepEqual(readdirSync(home), ["data-location.json"]);
  // The settings show the folder.
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("data-folder-path")?.textContent);
  assert.equal(await settings.textContent("#data-folder-path"), chosen);
  assert.equal(await settings.isVisible("#data-folder-default"), true);
  const info = (await settings.evaluate(() => window.flowplanDesktop.settings.get())).dataFolder;
  assert.deepEqual(info, { current: chosen, defaultDir: home, isDefault: false, missing: null, pending: false });
  // Back to the default folder: asked, written for the next start, restarted
  // (the restart stubbed: the next launch below plays it).
  await app.evaluate(({ app, dialog }) => {
    globalThis.asked = [];
    dialog.showMessageBox = async (...args) => {
      globalThis.asked.push((args.length > 1 ? args[1] : args[0]).message);
      return { response: 0 };
    };
    app.relaunch = () => (globalThis.relaunched = true);
  });
  const closed = new Promise((done) => app.process().once("exit", done));
  await settings.evaluate(() => window.flowplanDesktop.settings.defaultDataFolder()).catch(() => {});
  await closed;
  assert.deepEqual(saved().pending, { mode: "move", from: chosen, to: home, toDefault: true });
  assert.ok(readdirSync(home).length === 1, "Chromium wrote nothing into the default folder");
  console.log("✔ Daten beim Start verschoben, alte Kopie danach entfernt");
}

// Back in the default folder; the chosen folder goes after the start.
{
  const app = await launch();
  assert.deepEqual(await paths(app), { userData: home, sessionData: home });
  await windowWith(app, () => location.protocol === "http:");
  assert.ok(existsSync(join(home, "config.json")));
  await until(() => !existsSync(chosen) && !existsSync(locationFile), "the emptied chosen folder removed, and with it the file with the choice");
  console.log("✔ Zurück in den Standardordner");
  // "Anderen Ordner wählen …": the system's picker (stubbed), then checked
  // and asked before anything is written.
  const busy = join(base, "busy");
  const empty = join(base, "empty");
  mkdirSync(busy);
  writeFileSync(join(busy, "holiday.jpg"), "photo");
  mkdirSync(empty);
  await app.evaluate(({ app, dialog }) => {
    globalThis.asked = [];
    globalThis.picked = [];
    globalThis.answer = 1;
    dialog.showOpenDialog = async (...args) => ({ canceled: false, filePaths: [globalThis.picked.shift()] });
    dialog.showMessageBox = async (...args) => {
      const options = args.length > 1 ? args[1] : args[0];
      globalThis.asked.push({ message: options.message, detail: options.detail });
      return { response: options.buttons.length > 1 ? globalThis.answer : 0 };
    };
    app.relaunch = () => (globalThis.relaunched = true);
  });
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("data-folder-path")?.textContent);
  assert.equal(await settings.textContent("#data-folder-path"), home);
  assert.equal(await settings.isVisible("#data-folder-default"), false, "already the default folder");
  const pick = async (folder) => {
    await app.evaluate((_e, folder) => globalThis.picked.push(folder), folder);
    await settings.click("#data-folder-choose");
    await settings.waitForFunction(() => !document.getElementById("data-folder-choose").disabled);
    return app.evaluate(() => globalThis.asked.at(-1));
  };
  let asked = await pick(busy);
  assert.ok(asked.message.includes(busy) && /not empty/.test(asked.detail), JSON.stringify(asked));
  asked = await pick(empty);
  assert.ok(asked.message.includes(empty) && /about .* free there/.test(asked.detail), "the space needed and free");
  assert.ok(!existsSync(locationFile), "cancelled: nothing written");
  await app.evaluate(() => (globalThis.answer = 0));
  const closed = new Promise((done) => app.process().once("exit", done));
  await pick(empty).catch(() => {});
  await closed;
  assert.deepEqual(saved().pending, { mode: "move", from: home, to: empty, toDefault: false });
  writeFileSync(locationFile, "{}");
  console.log("✔ Anderen Ordner wählen: geprüft und gefragt");
}

// A chosen folder that is missing at start (a drive unplugged): asked.
if (!packaged) {
  const unplugged = join(base, "unplugged", "Flowplan");
  writeFileSync(locationFile, JSON.stringify({ path: unplugged }));
  // "Erneut versuchen" (still missing, asked again), then "Standardordner nutzen".
  rmSync(dialogLog, { force: true });
  let app = await launch({ answers: "0,1" });
  await windowWith(app, () => location.protocol === "http:");
  const asked = readFileSync(dialogLog, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(asked.length, 2, "asked again after a retry that found nothing");
  assert.ok(asked[0].message.includes(unplugged));
  assert.ok(asked[0].detail.includes(home));
  assert.equal(asked[0].buttons.length, 3);
  assert.deepEqual(await paths(app), { userData: home, sessionData: home });
  assert.equal(saved().path, unplugged, "the choice stays for the next start");
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("data-folder-path")?.textContent);
  assert.ok((await settings.textContent("#data-folder-status")).includes(unplugged));
  // "Standardordner" there: only the choice goes, no restart.
  const info = (await settings.evaluate(() => window.flowplanDesktop.settings.defaultDataFolder())).dataFolder;
  assert.deepEqual(info, { current: home, defaultDir: home, isDefault: true, missing: null, pending: false });
  assert.ok(!existsSync(locationFile), "no choice left");
  await app.close();
  // "Beenden": the app quits at once (often before Playwright is connected,
  // which then reports the launch as failed).
  writeFileSync(locationFile, JSON.stringify({ path: unplugged }));
  rmSync(dialogLog, { force: true });
  const exited = await launch({ answers: "2" }).then(
    (quitting) => Promise.race([new Promise((done) => quitting.process().once("exit", () => done(true))), sleep(15000).then(() => false)]),
    () => true,
  );
  assert.ok(exited, "quit");
  const quitAsked = readFileSync(dialogLog, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(quitAsked.map((d) => d.response), [2], "asked once, answered with Beenden");
  assert.equal(saved().path, unplugged, "the choice stays");
  console.log("✔ Fehlender Ordner: erneut versuchen, Standardordner, beenden");
}

await instance.stop();
console.log("data folder app: ok");
process.exit(0);
