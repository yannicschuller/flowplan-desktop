// Device calendars in the running app, with the stand-in helper
// (test/fake-device-calendars.mjs) in place of native/device-calendars and
// the stand-in instance of test/stand-in.mjs: the settings list the Mac's
// calendars by account, switching one on syncs it into the profile's
// workspace with the profile's session, "Sync Now" against an older
// instance says so, and without a helper only the note shows.
// FLOWPLAN_SCREENSHOTS=<dir> saves the settings page there.
// Usage: node test/device-calendars-app.mjs (Linux without a display: xvfb-run)
import { _electron as electron } from "playwright";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { standIn, WORKSPACE } from "./stand-in.mjs";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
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
const DATABASE = "abababab-abab-4bab-8bab-abababababab";
const SPACE = "44444444-4444-4444-8444-444444444444";
const instance = await standIn({ deviceCalendars: DATABASE, deviceCalendarSpaces: [{ id: SPACE, name: "Events", private: false }, { id: WORKSPACE, name: "Private", private: true }] });
const dir = mkdtempSync(join(tmpdir(), "flowplan-device-calendars-"));
const helperState = join(dir, "helper.json");
const at = (days, hour) => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).toISOString();
};
writeFileSync(
  helperState,
  JSON.stringify({
    access: "granted",
    calendars: [
      { id: "work", title: "Work", color: "#2f80ed", account: "iCloud", accountType: "icloud", kind: "calendar" },
      { id: "family", title: "Family", color: "#eb5757", account: "iCloud", accountType: "icloud", kind: "calendar" },
      { id: "local", title: "Notes", color: "#27ae60", account: "On My Mac", accountType: "local", kind: "calendar" },
    ],
    events: [
      { calendarId: "work", id: "W1", occurrence: at(1, 9), title: "Planning", allDay: false, start: at(1, 9), end: at(1, 10) },
      { calendarId: "work", id: "W2", occurrence: at(2, 9), title: "Review", allDay: false, start: at(2, 9), end: at(2, 10) },
      { calendarId: "family", id: "F1", occurrence: at(3, 18), title: "Dinner", allDay: false, start: at(3, 18), end: at(3, 20) },
    ],
  }),
);
const config = () => JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
writeFileSync(join(dir, "config.json"), JSON.stringify({ profiles: [{ id: "a1", name: "Work", server: instance.origin }], activeProfile: "a1", settings: { captureShortcut: null } }));
const launch = (helper) =>
  electron.launch({
    executablePath: require("electron"),
    args: [".", `--user-data-dir=${dir}`],
    cwd: root,
    env: { ...process.env, LANG: "en_US.UTF-8", FLOWPLAN_DEVICE_CALENDARS_HELPER: helper, FAKE_CALENDARS: helperState },
  });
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

let app = await launch("test/fake-device-calendars.mjs");
await windowWith(app, () => !!document.getElementById("editor"));
{
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("calendars-list"));
  await settings.click('#nav button[data-section="device-calendars"]');
  assert.equal(await settings.isVisible("#device-calendars"), true);
  await settings.waitForSelector("#calendars-list .setting");
  assert.deepEqual(await settings.$$eval("#calendars-list .calendar-account", (nodes) => nodes.map((n) => n.textContent)), ["iCloud", "On My Mac"], "by account");
  assert.deepEqual(await settings.$$eval("#calendars-list .calendar-name", (nodes) => nodes.map((n) => n.textContent)), ["Work", "Family", "Notes"]);
  assert.match(await settings.textContent("#calendars-access"), /^Allowed/);
  assert.equal(await settings.isHidden("#calendars-allow"), true);
  assert.equal(await settings.isHidden("#calendars-unsupported"), true);
  assert.equal(await settings.$eval("#calendars-workspace", (s) => s.options[s.selectedIndex]?.textContent), "Team");
  assert.equal(await settings.textContent("#calendars-last"), "Never");
  assert.equal(await settings.isDisabled("#calendars-sync"), true, "nothing chosen yet");

  // The space for new calendars.
  assert.deepEqual(await settings.$$eval("#calendars-space option", (nodes) => nodes.map((n) => n.textContent)), ["Your private space", "Events", "Private"]);
  assert.equal(await settings.isVisible("#calendars-space"), true);
  await settings.selectOption("#calendars-space", SPACE);
  await until(() => config().deviceCalendars.spaceId === SPACE, "the space is kept");

  // Switched on: synced into the workspace, with the instance's own origin.
  await settings.check("#calendars-list .setting:first-of-type input");
  await until(() => instance.to("/api/device-calendars/sync").length === 1, "the first sync");
  const sent = instance.to("/api/device-calendars/sync")[0];
  assert.equal(sent.method, "POST");
  assert.equal(sent.headers.origin, instance.origin);
  const body = JSON.parse(sent.body.toString());
  assert.equal(body.workspaceId, WORKSPACE);
  assert.equal(body.spaceId, SPACE);
  assert.equal(body.restart, true);
  assert.equal(body.source.calendarId, "work");
  assert.equal(body.source.platform, "macos");
  assert.equal(body.source.deviceId, config().deviceCalendars.deviceId);
  assert.deepEqual(body.events.map((e) => e.title), ["Planning", "Review"]);
  await settings.waitForFunction(() => document.querySelector("#calendars-list .setting .hint")?.textContent === "2 events synced");
  assert.deepEqual(config().deviceCalendars.calendars, ["work"]);
  assert.equal(config().deviceCalendars.results.work.databaseId, DATABASE);
  assert.notEqual(await settings.textContent("#calendars-last"), "Never");
  if (process.env.FLOWPLAN_SCREENSHOTS) {
    await settings.setViewportSize({ width: 720, height: 900 });
    await settings.screenshot({ path: join(process.env.FLOWPLAN_SCREENSHOTS, "settings-device-calendars.png"), fullPage: true });
  }

  // An older instance: "Sync Now" says it cannot do this yet.
  instance.state.deviceCalendars = null;
  await settings.click("#calendars-sync");
  await settings.waitForFunction(() => /0\.16\.0/.test(document.querySelector("#calendars-list .setting .hint")?.textContent || ""));
  assert.equal(await settings.textContent("#calendars-list .setting .hint"), "This instance can't do this yet (Flowplan 0.16.0 or later).");
  if (process.env.FLOWPLAN_SCREENSHOTS) await settings.screenshot({ path: join(process.env.FLOWPLAN_SCREENSHOTS, "settings-device-calendars-old.png"), fullPage: true });
  console.log("✔ Gerätekalender: nach Konto, Abgleich in den Arbeitsbereich, ältere Instanz");
}
await app.close();

// Without a helper (Windows, Linux): only the note.
app = await launch("off");
await windowWith(app, () => !!document.getElementById("editor"));
{
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("calendars-list"));
  await settings.click('#nav button[data-section="device-calendars"]');
  await settings.waitForSelector("#calendars-unsupported:not([hidden])");
  assert.match((await settings.textContent("#calendars-unsupported")).trim(), /^Only in the app for Mac/);
  assert.equal(await settings.isHidden("#calendars-body"), true);
  if (process.env.FLOWPLAN_SCREENSHOTS) await settings.screenshot({ path: join(process.env.FLOWPLAN_SCREENSHOTS, "settings-device-calendars-other.png"), fullPage: true });
  console.log("✔ Gerätekalender ohne Helfer: nur der Hinweis");
}
await app.close();
await instance.stop();
