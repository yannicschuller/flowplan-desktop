// The instance rail (#12, rail.js) and "Available offline" (#14,
// offline-pages.js): the decisions, with Node alone.
// Usage: node test/instances.mjs
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const rail = require("../rail.js");
const offline = require("../offline-pages.js");
const appSettings = require("../settings.js");

const profile = (id, name, server = `https://${id}.example.org`) => ({ id, name, server });
const one = { profiles: [profile("a", "Work")], activeProfile: "a" };
const three = { profiles: [profile("a", "Work"), profile("b", "Privat"), profile("c", "Verein")], activeProfile: "b" };

// ---- When the rail shows ----
assert.equal(rail.railVisible(one, {}), false, "one profile: the window as always");
assert.equal(rail.railVisible({ profiles: [], activeProfile: null }, {}), false);
assert.equal(rail.railVisible(three, {}), true, "from the second profile on");
assert.equal(rail.railVisible(three, { instanceRail: false }), false, "switched off in the settings");
assert.equal(rail.railVisible(three, appSettings.settingsOf({})), true, "on by default");
assert.equal(appSettings.settingsOf({ settings: { instanceRail: "no" } }).instanceRail, true, "a wrong type falls back");
assert.equal(appSettings.settingsOf({ settings: { railUnloadMinutes: 60 } }).railUnloadMinutes, 60);
assert.equal(appSettings.settingsOf({ settings: { railUnloadMinutes: 7 } }).railUnloadMinutes, 30, "only the offered choices");
assert.equal(appSettings.settingsOf({ settings: { offlineLimitMb: 2000 } }).offlineLimitMb, 2000);
assert.equal(appSettings.settingsOf({ settings: { offlineLimitMb: 123 } }).offlineLimitMb, 500, "500 MB by default");
assert.equal(appSettings.applyPatch({}, { instanceRail: false, railUnloadMinutes: 0, offlineLimitMb: 1000 }).instanceRail, false);
assert.equal(appSettings.applyPatch({}, { railUnloadMinutes: 0 }).railUnloadMinutes, 0, "never unload");

// ---- The rail's layout ----
assert.deepEqual(rail.layout(1000, 700), { rail: { x: 0, y: 0, width: 64, height: 700 }, view: { x: 64, y: 0, width: 936, height: 700 } });
assert.deepEqual(rail.layout(1000, 700, false).view, { x: 0, y: 0, width: 1000, height: 700 });
assert.equal(rail.layout(40, 10).view.width, 0, "never negative");

// ---- The unload timer ----
const MIN = 60_000;
const now = 10_000 * MIN;
const views = [
  { id: "a", lastActive: now - 45 * MIN, memoryMb: 300 },
  { id: "b", lastActive: now - 50 * MIN, memoryMb: 400 }, // in front: never
  { id: "c", lastActive: now - 5 * MIN, memoryMb: 250 },
];
assert.deepEqual(rail.viewsToUnload({ views, active: "b", now, minutes: 30 }), ["a"], "idle past 30 minutes");
assert.deepEqual(rail.viewsToUnload({ views, active: "b", now, minutes: 60 }), [], "not yet");
assert.deepEqual(rail.viewsToUnload({ views, active: "b", now, minutes: 0 }), [], "0: kept loaded");
assert.deepEqual(rail.viewsToUnload({ views, active: "b", now, minutes: 0, budgetMb: 400 }), ["a"], "over the memory budget: the longest unused goes first");
assert.deepEqual(rail.viewsToUnload({ views, active: "b", now, minutes: 0, budgetMb: 100 }).sort(), ["a", "c"], "until the background fits");
assert.equal(rail.unloadMinutes(undefined), 30);
assert.equal(rail.unloadMinutes(240), 240);
assert.equal(rail.nextUnloadCheck({ views, active: "b", now, minutes: 30 }), MIN, "overdue: checked in a minute");
assert.equal(rail.nextUnloadCheck({ views: [{ id: "c", lastActive: now - 5 * MIN }], active: "b", now, minutes: 30 }), 10 * MIN, "at most ten minutes (memory)");
assert.equal(rail.nextUnloadCheck({ views: [{ id: "c", lastActive: now - 25 * MIN }], active: "b", now, minutes: 30 }), 5 * MIN);
assert.equal(rail.timeScale({ FLOWPLAN_RAIL_TIME_SCALE: "0.01" }), 0.01);
assert.equal(rail.timeScale({ FLOWPLAN_RAIL_TIME_SCALE: "5" }), 1, "never longer");
assert.equal(rail.timeScale({}), 1);

// ---- Memory per view ----
const metrics = [
  { pid: 11, memory: { workingSetSize: 204800, privateBytes: 153600 } },
  { pid: 12, memory: { workingSetSize: 102400 } },
  { pid: 13, memory: { workingSetSize: 999999 } },
];
assert.deepEqual(rail.memoryOf(metrics, { a: 11, b: 12, c: 99 }), { perView: { a: 150, b: 100, c: 0 }, total: 250 });

// ---- Shortcuts ----
assert.equal(rail.shortcutAccelerator(0), "CmdOrCtrl+Alt+1");
assert.equal(rail.shortcutAccelerator(8), "CmdOrCtrl+Alt+9");
assert.equal(rail.shortcutAccelerator(9), null, "1–9 only");
const key = (extra) => ({ type: "keyDown", shift: false, isAutoRepeat: false, control: false, alt: false, meta: false, ...extra });
// macOS: ⌘⌥ and the key's place (⌥1 types ¡).
assert.equal(rail.shortcutIndex(key({ meta: true, alt: true, key: "¡", code: "Digit1" }), "darwin"), 0);
assert.equal(rail.shortcutIndex(key({ meta: true, alt: true, key: "™", code: "Digit2" }), "darwin"), 1);
assert.equal(rail.shortcutIndex(key({ meta: true, key: "1", code: "Digit1" }), "darwin"), null, "⌘1 alone is the page's");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "1", code: "Digit1" }), "darwin"), null);
// Windows and Linux: Ctrl+Alt and the character typed.
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "3", code: "Digit3" }), "win32"), 2);
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "9", code: "Digit9" }), "linux"), 8);
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "{", code: "Digit7" }), "win32"), null, "AltGr+7 types { on German keyboards");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "²", code: "Digit2" }), "win32"), null, "AltGr+2 types ²");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "&", code: "Digit1" }), "win32"), 0, "AZERTY: the unshifted digit key");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "~", code: "Digit2" }), "win32"), null, "AZERTY AltGr+é types ~");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, shift: true, key: "1", code: "Digit1" }), "win32"), null);
assert.equal(rail.shortcutIndex(key({ control: true, key: "1", code: "Digit1" }), "win32"), null, "Ctrl+1 stays the page's");
assert.equal(rail.shortcutIndex(key({ control: true, alt: true, key: "0", code: "Digit0" }), "win32"), null);
assert.equal(rail.shortcutIndex({ ...key({ control: true, alt: true, key: "1" }), type: "keyUp" }, "win32"), null);
assert.equal(rail.profileForShortcut(three, 2).id, "c");
assert.equal(rail.profileForShortcut(three, 3), null, "no fourth profile");

// ---- Drag to reorder ----
const ids = (state) => state.profiles.map((p) => p.id).join("");
assert.equal(ids(rail.moveProfile(three, "c", 0)), "cab");
assert.equal(ids(rail.moveProfile(three, "a", 2)), "bca");
assert.equal(ids(rail.moveProfile(three, "a", 99)), "bca", "past the end: last");
assert.equal(rail.moveProfile(three, "a", 0), three, "same place: unchanged");
assert.equal(rail.moveProfile(three, "x", 0), three, "unknown id: unchanged");
assert.equal(rail.moveProfile(three, "c", 0).activeProfile, "b", "the active profile stays");

// ---- What the rail draws ----
assert.equal(rail.initials("Work"), "W");
assert.equal(rail.initials("Flowplan Team"), "FT");
assert.equal(rail.initials("flowplan.company.com"), "F");
assert.equal(rail.initials("notes.me"), "N");
assert.equal(rail.initials("élan vital"), "ÉV");
assert.equal(rail.initials(""), "?");
assert.equal(rail.unreadLabel(0), "");
assert.equal(rail.unreadLabel(7), "7");
assert.equal(rail.unreadLabel(250), "99+");
assert.equal(rail.hueOf("a"), rail.hueOf("a"), "stable");
const items = rail.railItems(three, { unread: new Map([["a", 3], ["c", 120]]), loaded: new Set(["a"]), signedOut: new Set(["c"]), platform: "darwin" });
assert.deepEqual(
  items.map((i) => [i.id, i.initials, i.unread, i.active, i.loaded, i.signedOut, i.shortcut]),
  [
    ["a", "W", "3", false, true, false, "⌘⌥1"],
    ["b", "P", "", true, true, false, "⌘⌥2"],
    ["c", "V", "", false, false, true, "⌘⌥3"],
  ],
);
assert.equal(rail.railItems(three, { platform: "win32" })[0].shortcut, "Ctrl+Alt+1");
assert.equal(rail.railItems(three, { unread: new Map([["c", 120]]) })[2].unread, "99+");
assert.equal(items[0].host, "a.example.org");
assert.deepEqual(rail.cleanItems([{ id: "x".repeat(50), hue: 12, count: -1, active: "yes" }])[0], {
  id: "x".repeat(32),
  name: "",
  host: "",
  initials: "?",
  hue: 0,
  unread: "",
  count: 0,
  active: false,
  loaded: false,
  signedOut: false,
  shortcut: "",
});

// ---- Available offline: the pages opened ----
const origin = "https://work.example.org";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const P3 = "33333333-3333-4333-8333-333333333333";
assert.equal(offline.pageIdOf(`${origin}/#page=${P1}`, origin), P1);
assert.equal(offline.pageIdOf(`${origin}/#page=${P1.toUpperCase()}&row=${P2}`, origin), P1, "a record's page");
assert.equal(offline.pageIdOf(`https://evil.example/#page=${P1}`, origin), null, "another site");
assert.equal(offline.pageIdOf(`${origin}/settings#page=${P1}`, origin), null, "only the workspace");
assert.equal(offline.pageIdOf(`${origin}/#page=nope`, origin), null);
assert.equal(offline.startableUrl(`${origin}/#page=${P1}&row=${P2}&block=x`, origin), `${origin}/#page=${P1}`);
let entry = {};
entry = offline.visited(entry, `${origin}/#page=${P1}`, origin);
entry = offline.visited(entry, `${origin}/#page=${P2}`, origin);
entry = offline.visited(entry, `${origin}/#page=${P1}`, origin);
assert.deepEqual(entry.recent, [P1, P2], "newest first, no repeats");
assert.equal(entry.last, `${origin}/#page=${P1}`);
assert.equal(offline.visited(entry, `${origin}/api/x`, origin), entry, "not a page: unchanged");
let many = {};
for (let i = 0; i < 25; i++) many = offline.visited(many, `${origin}/#page=${String(i).padStart(8, "0")}-1111-4111-8111-111111111111`, origin);
assert.equal(many.recent.length, 20, "the 20 most recently used");
assert.ok(many.recent[0].startsWith("00000024"));
const saved = offline.stateOf({ offlinePages: { a: { last: `${origin}/#page=${P1}`, recent: [P1, "junk", P1, P2], copy: true }, "../x": { recent: [P1] } } });
assert.deepEqual(Object.keys(saved), ["a"], "only valid profile ids");
assert.deepEqual(saved.a.recent, [P1, P2]);
assert.equal(saved.a.copy, true);

// ---- Within the size limit ----
const MB = offline.MB;
const sizes = { [P1]: 300 * MB, [P2]: 250 * MB, [P3]: 100 * MB };
assert.deepEqual(offline.selectOffline({ pinned: [], recent: [P1, P2, P3], sizes, limit: 500 * MB }), { pages: [P1, P3], left: [P2], bytes: 400 * MB }, "one that does not fit is left out, a smaller one still fits");
assert.deepEqual(offline.selectOffline({ pinned: [P2], recent: [P1, P2, P3], sizes, limit: 500 * MB }).pages, [P2, P3], "pinned pages come first");
assert.deepEqual(offline.selectOffline({ recent: [P1, P2], sizes: {}, limit: 1 }).pages, [P1, P2], "unknown sizes count 0 (the web app's own budget still holds)");
assert.equal(offline.selectOffline({ recent: many.recent.concat([P1]), limit: 500 * MB }).pages.length, 20, "never more than 20 recent");
assert.equal(offline.limitMb(undefined), 500);
assert.equal(offline.limitMb(5000), 5000);

// ---- The start offline ----
const last = { last: `${origin}/#page=${P1}`, recent: [P1], copy: true };
assert.equal(offline.startUrl({ origin, online: true, entry: last }), origin, "online: the start page as always");
assert.equal(offline.startUrl({ origin, online: false, entry: last }), `${origin}/#page=${P1}`, "offline: the last page from the copy");
assert.equal(offline.startUrl({ origin, online: false, entry: { ...last, copy: null } }), `${origin}/#page=${P1}`, "copy unknown (older instance): tried, the offline page follows when it fails");
assert.equal(offline.startUrl({ origin, online: false, entry: { ...last, copy: false } }), origin, "offline use off: no last page");
assert.equal(offline.startUrl({ origin, online: false, entry: { last: "https://evil.example/#page=" + P1 } }), origin, "only the instance's own page");
assert.equal(offline.startUrl({ origin, online: false, entry: null }), origin, "nothing opened yet");
assert.equal(offline.startUrl({ origin, online: false, entry: last, target: `${origin}/#inbox` }), `${origin}/#inbox`, "an address asked for wins");
assert.equal(offline.startUrl({ origin: null }), null);

// ---- The page's report ----
const report = offline.cleanReport({ enabled: true, keep: [{ kind: "page", id: P1.toUpperCase() }, { kind: "space", id: P2 }, { kind: "row", id: P3 }, { kind: "page", id: "x" }], sizes: { [P1]: 5.4, nope: 3, [P2]: -1 } });
assert.deepEqual(report, { enabled: true, keep: [{ kind: "page", id: P1 }, { kind: "space", id: P2 }], sizes: { [P1]: 5 } });
assert.deepEqual(offline.cleanReport(null), { enabled: false, keep: [], sizes: {} });

console.log("instance rail and offline pages: ok");
