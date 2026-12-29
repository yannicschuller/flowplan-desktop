// Device calendars (device-calendars.js) with Node alone: the helper's
// events → the instance's request (uid, all-day days with an exclusive end,
// timed events in UTC, what is dropped), the range of the sync and its split
// into parts of at most 5000 events, what config.json keeps, and the service
// against the stand-in helper test/fake-device-calendars.mjs and a stand-in
// instance: access, choosing calendars, the sync and its requests, an older
// instance (404), unlinking, the watch. Where it is wired up is read from
// main.js, preload.js, settings.html, package.json and the release workflow.
// Usage: node test/device-calendars.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
const dc = require("../device-calendars.js");
const { ApiError } = require("../instance-api.js");
const { eventOf, splitRange, syncRange, requestsFor, stateOf, errorCode, helperCommand, addDays, isoSeconds, createDeviceCalendars, MAX_EVENTS } = dc;
const fake = join(root, "test", "fake-device-calendars.mjs");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await test();
    if (value) return value;
    await sleep(20);
  }
  throw new Error(`timed out: ${what}`);
}
const WS = "11111111-1111-4111-8111-111111111111";
const WS2 = "22222222-2222-4222-8222-222222222222";
const DB = "33333333-3333-4333-8333-333333333333";

// ---- One event ----
{
  // A timed event: UTC to the second, uid = id @ the occurrence's start.
  const timed = eventOf({ calendarId: "c1", id: "E1", occurrence: "2026-12-21T09:00:00Z", title: "Standup", allDay: false, start: "2026-12-21T09:00:00Z", end: "2026-12-21T09:15:00.000Z", location: "Room 1", notes: "Line 1\r\nLine 2", url: "https://meet.example/x", timeZone: "Europe/Berlin" });
  assert.deepEqual(timed, { uid: "E1@2026-12-21T09:00:00Z", title: "Standup", start: "2026-12-21T09:00:00Z", end: "2026-12-21T09:15:00Z", allDay: false, location: "Room 1", notes: "Line 1\nLine 2", url: "https://meet.example/x", timeZone: "Europe/Berlin" });
  // A moved occurrence of a recurring event keeps its original start in the uid.
  const moved = eventOf({ id: "R1", occurrence: "2026-12-22T09:00:00Z", title: "Weekly", allDay: false, start: "2026-12-22T11:00:00Z", end: "2026-12-22T12:00:00Z" });
  assert.equal(moved.uid, "R1@2026-12-22T09:00:00Z");
  assert.equal(moved.start, "2026-12-22T11:00:00Z");
  const other = eventOf({ id: "R1", occurrence: "2026-12-29T09:00:00Z", title: "Weekly", allDay: false, start: "2026-12-29T09:00:00Z", end: "2026-12-29T10:00:00Z" });
  assert.notEqual(other.uid, moved.uid, "every occurrence its own uid");
  // Offsets become UTC.
  assert.equal(eventOf({ id: "E", occurrence: "2026-03-01T10:00:00+01:00", allDay: false, start: "2026-03-01T10:00:00+01:00", end: "2026-03-01T11:00:00+01:00" }).start, "2026-03-01T09:00:00Z");
  // All-day: days, the end exclusive (EventKit names the last day).
  const day = eventOf({ id: "A1", occurrence: "2026-12-24T23:00:00Z", title: "Holiday", allDay: true, startDay: "2026-12-25", lastDay: "2026-12-25" });
  assert.deepEqual(day, { uid: "A1@2026-12-24T23:00:00Z", title: "Holiday", start: "2026-12-25", end: "2026-12-26", allDay: true });
  const trip = eventOf({ id: "A2", occurrence: "2026-12-30T00:00:00Z", allDay: true, startDay: "2026-12-30", lastDay: "2027-01-02" });
  assert.equal(trip.start, "2026-12-30");
  assert.equal(trip.end, "2027-01-03", "across the year");
  assert.equal(eventOf({ id: "A3", occurrence: "x", allDay: true, startDay: "2028-02-28", lastDay: "2028-02-29" }).end, "2028-03-01", "a leap day");
  assert.equal(eventOf({ id: "A3", occurrence: "x", allDay: true, startDay: "2028-02-28", lastDay: "2028-02-29" }).uid, "A3@2028-02-28", "without an occurrence: the start");
  assert.equal(eventOf({ id: "A4", allDay: true, startDay: "2026-05-10", lastDay: "2026-05-01" }).end, "2026-05-11", "a last day before the first: one day");
  assert.equal(eventOf({ id: "A5", allDay: true, startDay: "2026-02-30" }), null, "no such day");
  // An end before the start becomes the start.
  assert.equal(eventOf({ id: "T", allDay: false, start: "2026-01-01T10:00:00Z", end: "2026-01-01T09:00:00Z" }).end, "2026-01-01T10:00:00Z");
  // Dropped: cancelled, without id or start, broken.
  assert.equal(eventOf({ id: "C", status: "canceled", allDay: false, start: "2026-01-01T10:00:00Z", end: "2026-01-01T11:00:00Z" }), null);
  assert.equal(eventOf({ id: "", allDay: false, start: "2026-01-01T10:00:00Z" }), null);
  assert.equal(eventOf({ id: "X", allDay: false, start: "soon" }), null);
  assert.equal(eventOf(null), null);
  assert.equal(eventOf({ id: "a\nb", allDay: false, start: "2026-01-01T10:00:00Z" }), null);
  // Only web links, a valid time zone, one-line titles, limits.
  const odd = eventOf({ id: "O", allDay: false, start: "2026-01-01T10:00:00Z", end: "2026-01-01T11:00:00Z", title: "a\tb\u0000c  ", url: "javascript:alert(1)", timeZone: "Europe/Berlin; rm", notes: "x".repeat(20_000), location: "" });
  assert.equal(odd.title, "a b c");
  assert.equal(odd.url, undefined);
  assert.equal(odd.timeZone, undefined);
  assert.equal(odd.notes.length, dc.LIMITS.notes);
  assert.equal(odd.location, undefined);
  assert.equal(eventOf({ id: "U", allDay: false, start: "2026-01-01T10:00:00Z", url: "facetime://x" }).url, undefined);
  assert.equal(eventOf({ id: "T2", allDay: false, start: "2026-01-01T10:00:00Z" }).title, "", "an event without a title keeps an empty one");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  console.log("✔ Ein Termin: uid, ganztägig mit exklusivem Ende, UTC, Bereinigung");
}

// ---- The range and its parts ----
{
  const now = new Date(2026, 11, 20, 15, 30).getTime();
  const range = syncRange(now);
  assert.equal(range.start, isoSeconds(new Date(2026, 10, 20)), "30 days back, local midnight");
  assert.equal(range.end, isoSeconds(new Date(2027, 11, 21)), "a year ahead, to the end of that day");
  assert.match(range.start, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

  // Up to the limit: one part, the whole range.
  const few = [eventOf({ id: "a", allDay: false, start: "2026-12-21T10:00:00Z", end: "2026-12-21T11:00:00Z" })];
  assert.deepEqual(splitRange(range, few), [{ range, events: few }]);
  assert.deepEqual(splitRange(range, []), [{ range, events: [] }], "none: one empty part (the instance removes what is gone)");
  assert.equal(MAX_EVENTS, 5000);

  // More: parts of at most `max`, back to back, each event in the part its start is in.
  const events = [];
  for (let i = 0; i < 23; i++) {
    const at = new Date(Date.UTC(2026, 11, 21 + Math.floor(i / 2), 9)).toISOString();
    events.push(eventOf({ id: `e${i}`, occurrence: at, allDay: false, start: at, end: at }));
  }
  events.push(eventOf({ id: "allday", allDay: true, startDay: "2026-12-26", lastDay: "2026-12-26" }));
  const parts = splitRange(range, [...events].reverse(), 5);
  assert.ok(parts.length > 1);
  assert.equal(parts[0].range.start, range.start);
  assert.equal(parts.at(-1).range.end, range.end);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].range.start, parts[i - 1].range.end, "no gap, no overlap");
  assert.equal(parts.flatMap((p) => p.events).length, events.length, "every event once");
  for (const part of parts) {
    assert.ok(part.events.length <= 5);
    for (const event of part.events) {
      const at = event.allDay ? new Date(`${event.start}T00:00:00`).getTime() : Date.parse(event.start);
      assert.ok(at >= Date.parse(part.range.start) && at < Date.parse(part.range.end), `${event.uid} in its part`);
    }
  }
  // Two events with the same start stay together (pairs start at the same hour).
  for (const part of parts.slice(0, -1)) {
    const last = part.events.at(-1);
    const next = parts[parts.indexOf(part) + 1].events[0];
    assert.notEqual(last.start, next.start);
  }
  // More than `max` at one moment: the rest is left out, nothing breaks.
  const same = Array.from({ length: 4 }, (_, i) => eventOf({ id: `s${i}`, allDay: false, start: "2026-12-21T09:00:00Z" }));
  const crowded = splitRange(range, [...same, few[0]], 3);
  assert.equal(crowded[0].events.length, 3);
  assert.ok(crowded.every((p) => p.events.length <= 3));

  // The request: workspace, this Mac and the calendar, the part's range and events.
  const bodies = requestsFor({ workspaceId: WS, device: { deviceId: "dev", deviceName: "Yannics MacBook" }, calendar: { id: "c1", title: "Work", color: "#ff0000", account: "iCloud" }, range, events: few });
  assert.deepEqual(bodies, [{ workspaceId: WS, source: { deviceId: "dev", deviceName: "Yannics MacBook", platform: "macos", calendarId: "c1", title: "Work", color: "#ff0000", account: "iCloud" }, range, events: few }]);
  const plain = requestsFor({ workspaceId: WS, device: { deviceId: "dev", deviceName: "" }, calendar: { id: "c2", title: "Home", account: "" }, range, events: [] })[0];
  assert.deepEqual(plain.source, { deviceId: "dev", deviceName: "Mac", platform: "macos", calendarId: "c2", title: "Home" });
  console.log("✔ Zeitraum −30 … +365 Tage, Teile mit höchstens 5000 Terminen");
}

// ---- config.json, errors, the helper ----
{
  const made = stateOf(undefined, () => "44444444-4444-4444-8444-444444444444");
  assert.equal(made.deviceId, "44444444-4444-4444-8444-444444444444");
  assert.deepEqual(made.calendars, []);
  const kept = stateOf({ deviceId: "55555555-5555-4555-8555-555555555555", profileId: "p1", workspaceId: WS, calendars: ["a", "a", "", 3, "b\n"], results: { a: { at: 1, ok: true, databaseId: DB, events: 4 }, z: { ok: true } }, lastSync: 9 });
  assert.equal(kept.deviceId, "55555555-5555-4555-8555-555555555555");
  assert.deepEqual(kept.calendars, ["a"]);
  assert.deepEqual(kept.results, { a: { at: 1, ok: true, databaseId: DB, events: 4 } });
  assert.equal(stateOf({ profileId: "../x", workspaceId: "nope" }).profileId, null);
  assert.equal(stateOf({ workspaceId: "nope" }).workspaceId, null);
  assert.equal(errorCode(new ApiError("rejected", 404)), "old-server");
  assert.equal(errorCode(new ApiError("rejected", 400)), "rejected");
  assert.equal(errorCode(new ApiError("offline")), "offline");
  assert.equal(errorCode(new ApiError("signed-out", 401)), "signed-out");
  assert.equal(errorCode(new ApiError("too-large", 413)), "too-large");
  assert.equal(errorCode(new ApiError("server", 500)), "server");
  assert.equal(errorCode(new Error("x")), "error");
  // The helper: the Mac build's own, a stand-in for tests, never elsewhere.
  const exists = (file) => file.endsWith("device-calendars") || file.endsWith(".mjs");
  assert.deepEqual(helperCommand({ platform: "darwin", packaged: true, execPath: "/A/Flowplan.app/Contents/MacOS/Flowplan", exists }), { command: "/A/Flowplan.app/Contents/MacOS/device-calendars", args: [], env: {} });
  assert.equal(helperCommand({ platform: "win32", packaged: true, execPath: "C:\\F\\Flowplan.exe", exists }), null);
  assert.equal(helperCommand({ platform: "linux", packaged: true, execPath: "/opt/f/flowplan", exists }), null);
  assert.equal(helperCommand({ platform: "darwin", packaged: true, execPath: "/A/Flowplan.app/Contents/MacOS/Flowplan", exists: () => false }), null);
  assert.equal(helperCommand({ platform: "linux", packaged: false, appDir: root, env: {}, execPath: "node", exists }), null);
  assert.deepEqual(helperCommand({ platform: "linux", packaged: false, appDir: root, env: { FLOWPLAN_DEVICE_CALENDARS_HELPER: "test/fake-device-calendars.mjs" }, execPath: "node", exists }), { command: "node", args: [fake], env: { ELECTRON_RUN_AS_NODE: "1" } });
  assert.equal(helperCommand({ platform: "darwin", packaged: false, appDir: root, env: { FLOWPLAN_DEVICE_CALENDARS_HELPER: "off" }, execPath: "node", exists }), null);
  console.log("✔ config.json, Fehler und Helfer");
}

// ---- The service against the stand-ins ----
{
  const dir = mkdtempSync(join(tmpdir(), "flowplan-calendars-"));
  const helperState = join(dir, "helper.json");
  const helperLog = join(dir, "helper.log");
  const day = new Date();
  const iso = (d, h) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + d, h).toISOString().replace(/\.\d{3}Z$/, "Z");
  const pad = (n) => String(n).padStart(2, "0");
  const localDay = (d) => {
    const x = new Date(day.getFullYear(), day.getMonth(), day.getDate() + d);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  };
  const helperData = {
    access: "not-determined",
    afterRequest: "granted",
    calendars: [
      { id: "work", title: "Work", color: "#3366FF", account: "iCloud", accountType: "icloud", kind: "calendar" },
      { id: "home", title: "Home", account: "On My Mac", accountType: "local", kind: "calendar" },
      { id: "bad\u0000", title: "Broken" },
    ],
    events: [
      { calendarId: "work", id: "W1", occurrence: iso(1, 9), title: "Planning", allDay: false, start: iso(1, 9), end: iso(1, 10) },
      { calendarId: "work", id: "W1", occurrence: iso(1, 9), title: "Planning (again)", allDay: false, start: iso(1, 9), end: iso(1, 10) },
      { calendarId: "work", id: "W2", occurrence: iso(2, 0), title: "Offsite", allDay: true, startDay: localDay(2), lastDay: localDay(3) },
      { calendarId: "work", id: "W3", occurrence: iso(3, 9), title: "Cancelled", allDay: false, start: iso(3, 9), end: iso(3, 10), status: "canceled" },
      { calendarId: "home", id: "H1", occurrence: iso(1, 18), title: "Dinner", allDay: false, start: iso(1, 18), end: iso(1, 20) },
    ],
  };
  // Written next to it and renamed: the stand-in never reads half a file.
  const setHelper = (patch) => {
    writeFileSync(`${helperState}.tmp`, JSON.stringify({ ...JSON.parse(readFileSync(helperState, "utf8")), ...patch }));
    renameSync(`${helperState}.tmp`, helperState);
  };
  writeFileSync(helperState, JSON.stringify(helperData));
  let config = {};
  const requests = [];
  let instanceAnswer = () => ({ databaseId: DB, created: 1, updated: 0, removed: 0 });
  let spaces = null;
  const profileList = [
    { id: "p1", name: "Work", server: "https://work.example" },
    { id: "p2", name: "", server: "https://home.example" },
  ];
  const apis = new Map();
  const apiFor = (profile) => {
    if (!apis.has(profile.id))
      apis.set(profile.id, {
        bootstrap: async () => ({ workspace: profile.id === "p1" ? WS : WS2, workspaces: profile.id === "p1" ? [{ id: WS, name: "Team" }, { id: WS2, name: "Other" }] : [{ id: WS2, name: "Home" }] }),
        request: async (path, options) => {
          if (path.startsWith("/api/device-calendars/spaces?")) {
            if (!spaces) throw new ApiError("rejected", 404);
            return { spaces };
          }
          requests.push({ profile: profile.id, path, ...options });
          return instanceAnswer(path, options);
        },
      });
    return apis.get(profile.id);
  };
  let changes = 0;
  const service = createDeviceCalendars({
    helper: { command: process.execPath, args: [fake], env: { FAKE_CALENDARS: helperState, FAKE_CALENDARS_LOG: helperLog } },
    read: () => config.deviceCalendars,
    write: (value) => void (config = { ...config, deviceCalendars: value }),
    profiles: () => profileList,
    activeProfile: () => profileList[0],
    apiFor,
    label: (p) => p.name || new URL(p.server).host,
    deviceName: () => "Test Mac",
    timing: { startDelayMs: 30, changeDelayMs: 40 },
    onChange: () => changes++,
  });
  assert.equal(service.supported, true);

  // Before access: nothing to choose, a device id made and kept.
  let view = await service.view();
  assert.equal(view.access, "not-determined");
  assert.deepEqual(view.calendars, []);
  const deviceId = config.deviceCalendars.deviceId;
  assert.match(deviceId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(view.profiles, [{ id: "p1", name: "Work" }, { id: "p2", name: "home.example" }]);
  assert.equal(view.profileId, "p1");
  assert.equal(view.workspaceId, WS, "the profile's first workspace");

  // Access asked: the calendars of the Mac (a broken one dropped).
  view = await service.requestAccess();
  assert.equal(view.access, "granted");
  assert.deepEqual(view.calendars.map((c) => c.id), ["work", "home"]);
  assert.equal(view.calendars[0].color, "#3366ff");
  assert.equal(config.deviceCalendars.deviceId, deviceId, "the device id stays");

  // Choosing a calendar syncs it into the chosen workspace.
  view = await service.set({ workspaceId: WS2 });
  assert.equal(view.workspaceId, WS2);
  await service.set({ calendars: ["work"] });
  await until(() => requests.length >= 1 && !service.status().running, "the first sync");
  const first = requests.find((r) => r.path === "/api/device-calendars/sync");
  assert.equal(first.profile, "p1");
  assert.equal(first.method, "POST");
  assert.equal(first.json.workspaceId, WS2);
  assert.deepEqual(first.json.source, { deviceId, deviceName: "Test Mac", platform: "macos", calendarId: "work", title: "Work", color: "#3366ff", account: "iCloud" });
  assert.deepEqual(first.json.range, syncRange(Date.now()));
  assert.deepEqual(first.json.events.map((e) => e.uid).sort(), [`W1@${iso(1, 9)}`, `W2@${iso(2, 0)}`].sort(), "the same occurrence once, cancelled ones left out, only this calendar's");
  const offsite = first.json.events.find((e) => e.allDay);
  assert.deepEqual([offsite.start, offsite.end], [localDay(2), localDay(4)]);
  // The helper was asked for the range and the chosen calendars only.
  const asked = readFileSync(helperLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((a) => a[0] === "events").at(-1);
  assert.deepEqual(asked, ["events", "--start", first.json.range.start, "--end", first.json.range.end, "--calendar", "work"]);
  view = await service.view();
  assert.deepEqual(view.results.work, { at: view.results.work.at, ok: true, databaseId: DB, events: 2 });
  assert.equal(first.json.restart, true, "chosen just now: connected, also when it was disconnected before");
  assert.equal("spaceId" in first.json, false, "no space chosen: the private one");
  assert.deepEqual(view.spaces, [], "an older instance has no spaces to offer");
  await service.sync();
  assert.equal("restart" in requests.at(-1).json, false, "disconnected in Flowplan later on: it stays so");
  assert.ok(view.lastSync);
  assert.ok(changes >= 1, "the settings page hears about it");

  // An older instance: 404 → "old-server" for every calendar.
  await service.set({ calendars: ["work", "home"] });
  await until(() => !service.status().running, "the sync after choosing");
  instanceAnswer = () => {
    throw new ApiError("rejected", 404);
  };
  requests.length = 0;
  await service.sync();
  view = await service.view();
  assert.equal(view.results.work.error, "old-server");
  assert.equal(view.results.home.error, "old-server");
  assert.equal(requests.length, 1, "one try is enough");
  instanceAnswer = () => ({ databaseId: DB, created: 0, updated: 0, removed: 0 });

  // Two syncs at once are one.
  requests.length = 0;
  const [a, b] = [service.sync(), service.sync()];
  assert.equal(a, b);
  await a;
  assert.equal(requests.filter((r) => r.path === "/api/device-calendars/sync").length, 2, "one request per calendar");

  // A calendar switched off is unlinked on the instance.
  requests.length = 0;
  await service.set({ calendars: ["home"] });
  await until(() => !service.status().running, "settled");
  const unlink = requests.find((r) => r.method === "DELETE");
  assert.deepEqual(unlink, { profile: "p1", path: "/api/device-calendars", method: "DELETE", json: { deviceId, calendarId: "work" } });

  // A space for calendars chosen from now on; switched on again: connected anew.
  spaces = [{ id: DB, name: "Events" }, { id: WS, name: "Private" }, { id: "x", name: "broken" }];
  view = await service.set({ spaceId: DB });
  assert.equal(view.spaceId, DB);
  assert.deepEqual(view.spaces, [{ id: DB, name: "Events" }, { id: WS, name: "Private" }]);
  requests.length = 0;
  instanceAnswer = () => {
    throw new ApiError("offline");
  };
  await service.set({ calendars: ["work", "home"] });
  await until(() => requests.length && !service.status().running, "a try without a connection");
  instanceAnswer = () => ({ databaseId: DB, created: 0, updated: 0, removed: 0 });
  requests.length = 0;
  await service.sync();
  const sent = (id) => requests.find((r) => r.method === "POST" && r.json.source.calendarId === id).json;
  assert.equal(sent("work").restart, true, "still to be connected after a failed try");
  assert.equal(sent("work").spaceId, DB);
  assert.equal("restart" in sent("home") || "spaceId" in sent("home"), false);
  await service.set({ calendars: ["home"] });
  await until(() => !service.status().running, "settled");

  // Another profile: the old one's calendars are unlinked there, synced to the new.
  requests.length = 0;
  view = await service.set({ profileId: "p2" });
  assert.equal(view.profileId, "p2");
  assert.equal(view.spaceId, null, "the space belongs to the old workspace");
  assert.equal(view.workspaceId, WS2);
  await until(() => requests.some((r) => r.profile === "p2" && r.method === "POST") && !service.status().running, "synced to the new profile");
  assert.ok(requests.some((r) => r.profile === "p1" && r.method === "DELETE" && r.json.calendarId === "home"));

  // A calendar gone from the Mac: said so, nothing sent for it.
  await service.set({ calendars: ["home", "gone"] });
  await until(() => !service.status().running, "settled");
  await service.sync();
  view = await service.view();
  assert.equal(view.results.gone.error, "missing");
  assert.equal(view.results.home.ok, true);

  // Access taken away: every chosen calendar says so.
  setHelper({ access: "denied" });
  await service.sync();
  view = await service.view();
  assert.equal(view.access, "denied");
  assert.equal(view.results.home.error, "no-access");
  setHelper({ access: "granted" });

  // Started: a sync shortly after, the watch, and a sync after a change.
  requests.length = 0;
  service.start();
  await until(() => requests.some((r) => r.method === "POST"), "the sync at the start");
  await until(() => service.status().watching, "the watch runs");
  requests.length = 0;
  setHelper({ changed: 1 });
  await until(() => requests.some((r) => r.method === "POST"), "a sync after a change");
  assert.ok(service.status().interval, "every 15 minutes");
  // Nothing chosen: the watch and the timer stop.
  await service.set({ calendars: [] });
  await until(() => !service.status().watching && !service.status().interval, "stopped with nothing chosen");
  service.stop();

  // Without a helper (Windows, Linux): only the note.
  const none = createDeviceCalendars({ helper: null, read: () => ({}), write: () => {}, profiles: () => profileList, activeProfile: () => profileList[0], apiFor });
  view = await none.view();
  assert.equal(view.supported, false);
  assert.equal(view.access, "unsupported");
  none.start();
  assert.deepEqual(none.status(), { running: false, watching: false, interval: false });
  console.log("✔ Abgleich gegen Platzhalter: Zugriff, Auswahl, Anfragen, ältere Instanz, Entkoppeln, Beobachten");
}

// ---- Wired up ----
{
  const main = readFileSync(join(root, "main.js"), "utf8");
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  const html = readFileSync(join(root, "pages", "settings.html"), "utf8");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const workflow = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
  // Only the settings window asks; never the instance.
  const channels = [...main.matchAll(/handle\("flowplan:(calendars-[a-z]+)",[^\n]*/g)];
  assert.deepEqual(channels.map((m) => m[1]).sort(), ["calendars-access", "calendars-privacy", "calendars-set", "calendars-sync", "calendars-view"]);
  for (const [line] of channels) assert.match(line, /\{ window: \(\) => settingsWindow \}\);$/, line);
  assert.ok(preload.indexOf("flowplan:calendars-view") < preload.indexOf("else if (instance"), "the app's own pages' bridge only");
  // The settings page, the packaged files, the helper and its permission texts.
  assert.match(html, /<script src="settings-calendars\.js"><\/script>/);
  assert.ok(pkg.build.files.includes("device-calendars.js"));
  assert.ok(pkg.build.mac.extraFiles.some((f) => f.from === "native/device-calendars/dist/device-calendars" && f.to === "MacOS/device-calendars"));
  for (const key of ["NSCalendarsFullAccessUsageDescription", "NSCalendarsUsageDescription"]) {
    assert.match(pkg.build.mac.extendInfo[key], /calendars/);
    for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt_PT", "pt_BR", "ru", "zh_CN", "zh_TW"])
      assert.match(readFileSync(join(root, "build", "mac-locales", `${lang}.lproj`, "InfoPlist.strings"), "utf8"), new RegExp(`^"${key}" = "[^"]+";$`, "m"), `${lang}: ${key}`);
  }
  assert.match(readFileSync(join(root, "build", "entitlements.mac.plist"), "utf8"), /<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\/>/);
  assert.match(readFileSync(join(root, "native", "device-calendars", "entitlements.plist"), "utf8"), /<key>com\.apple\.security\.personal-information\.calendars<\/key>\s*<true\/>/);
  // Built, signed with its entitlement and checked in the release.
  assert.match(workflow, /cd native\/device-calendars\n\s+swift build -c release --arch arm64 --arch x86_64/);
  assert.match(workflow, /--entitlements native\/device-calendars\/entitlements\.plist "\$helper"/);
  assert.match(workflow, /device-calendars lacks the calendars entitlement/);
  // The Swift helper only reads: no saving, removing or committing.
  const swift = readFileSync(join(root, "native", "device-calendars", "Sources", "device-calendars", "DeviceCalendars.swift"), "utf8");
  assert.doesNotMatch(swift, /\.save\(|\.remove\(|\.commit\(|URLSession/, "read-only, no network");
  console.log("✔ Eingebunden: nur das Einstellungsfenster, Helfer, Berechtigungstexte, Release");
}
