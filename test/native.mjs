// The app's place in the system (flowplan-desktop#11, #15), the decisions
// without Electron: recent pages and the jump list, where handed-over files
// go, flowplan://share, the .md file association, the window's frame on each
// system, what the start restores, and that the start shows the window at
// once and the instance as soon as it has drawn.
// Usage: node test/native.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const recent = require("../recent-pages.js");
const chrome = require("../window-chrome.js");
const restore = require("../session-restore.js");
const files = require("../files.js");
const deepLinks = require("../deep-links.js");
const settings = require("../settings.js");
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const A = "https://work.example";
const B = "https://home.example";
const P1 = "44444444-4444-4444-8444-444444444444";
const P2 = "55555555-5555-4555-8555-555555555555";
const R1 = "66666666-6666-4666-8666-666666666666";
const state = { profiles: [{ id: "a", name: "Work", server: A }, { id: "b", name: "Home", server: B }] };
const t = (key, ...args) => `${key}(${args.join(",")})`;

// Recently opened pages: pages of the profile's own instance only, the
// page (and record) alone, one entry per page, newest first, at most MAX_KEPT.
{
  assert.deepEqual(recent.pageOf(`${A}/?split=${P2}#page=${P1}&thread=${R1}`, A), { page: P1, row: null });
  assert.deepEqual(recent.pageOf(`${A}/#page=${P1.toUpperCase()}&row=${R1}`, A), { page: P1, row: R1 });
  for (const url of [`${A}/`, `${A}/#inbox`, `${A}/#settings/account`, `${A}/#page=nope`, `${B}/#page=${P1}`, `${A}/api/pages/${P1}#page=${P1}`, `https://u:p@work.example/#page=${P1}`, "javascript:alert(1)", null])
    assert.equal(recent.pageOf(url, A), null, String(url));
  assert.equal(recent.cleanTitle("Projekt · Team"), "Projekt");
  assert.equal(recent.cleanTitle("A · B · Flowplan"), "A · B", "only the workspace goes");
  assert.equal(recent.cleanTitle("Flowplan"), "", "the start page's title is no page");
  assert.equal(recent.cleanTitle("Zeile\u2028eins\nzwei\u0000"), "Zeile eins zwei");
  assert.equal([...recent.cleanTitle("x".repeat(200))].length, 80);
  let config = {};
  const open = (profileId, url, title) => (config = { recentPages: recent.addRecent(config, state, { profileId, url, title, at: 1 }) });
  open("a", `${A}/?split=${P2}#page=${P1}`, "Projekt · Team");
  open("b", `${B}/#page=${P2}`, "Einkauf · Flowplan");
  open("a", `${A}/#inbox`, "Eingang · Team");
  open("a", `${B}/#page=${P2}`, "Fremd · Team");
  open("a", `${A}/#page=${P1}`, "");
  assert.deepEqual(
    config.recentPages.map((e) => [e.profile, e.url, e.title]),
    [
      ["b", `${B}/#page=${P2}`, "Einkauf"],
      ["a", `${A}/#page=${P1}`, "Projekt"],
    ],
    "a view, another instance and a page without a title do not count",
  );
  open("a", `${A}/#page=${P1}`, "Projekt neu · Team");
  assert.deepEqual(config.recentPages.map((e) => e.title), ["Projekt neu", "Einkauf"], "the same page once, at the front");
  for (let i = 0; i < 20; i++) open("a", `${A}/#page=${P1}&row=${`${i}`.padStart(2, "0")}${R1.slice(2)}`, `Zeile ${i}`);
  assert.equal(config.recentPages.length, recent.MAX_KEPT);
  assert.equal(recent.shownRecent(config, state).length, recent.MAX_SHOWN);
  // What comes back from the file is checked again; removed profiles fall away.
  const tampered = { recentPages: [{ profile: "a", url: `${B}/#page=${P1}`, title: "x" }, { profile: "gone", url: `${A}/#page=${P1}`, title: "x" }, "nonsense", { profile: "b", url: `${B}/#page=${P2}`, title: "Ok" }] };
  assert.deepEqual(recent.recentOf(tampered, state).map((e) => e.title), ["Ok"]);
  assert.deepEqual(recent.forgetProfile(tampered, state, "b"), []);
  // With more than one profile the label names it.
  config = { recentPages: recent.addRecent({}, state, { profileId: "a", url: `${A}/#page=${P1}`, title: "Projekt · Team" }) };
  assert.equal(recent.shownRecent(config, state)[0].label, "Projekt – Work");
  assert.equal(recent.shownRecent(config, { profiles: [state.profiles[0]] })[0].label, "Projekt");
  console.log("✔ Zuletzt geöffnete Seiten");
}

// The jump list (Windows): the recent pages as flowplan://open links the
// running app gets as second instance, the profiles as tasks; an item the
// person removed is not offered again.
{
  const shown = recent.shownRecent({ recentPages: [{ profile: "a", url: `${A}/#page=${P1}&row=${R1}`, title: "Projekt" }, { profile: "b", url: `${B}/#page=${P2}`, title: "Einkauf" }] }, state);
  const profiles = state.profiles.map((p) => ({ id: p.id, name: p.name, label: p.name }));
  const lists = recent.jumpList({ recent: shown, profiles, execPath: "C:\\Flowplan\\Flowplan.exe", t });
  assert.deepEqual(lists.map((c) => c.type), ["custom", "tasks"]);
  assert.equal(lists[0].name, "recent.title()");
  const [first, second] = lists[0].items;
  assert.equal(first.type, "task");
  assert.equal(first.program, "C:\\Flowplan\\Flowplan.exe");
  assert.equal(first.title, "Projekt – Work");
  assert.equal(first.description, "recent.openPage(Projekt)");
  // The link opens that very page (and record) again.
  const link = deepLinks.parseLink(first.args);
  assert.deepEqual(link, { kind: "open", origin: A, url: `${A}/#page=${P1}&row=${R1}` });
  assert.deepEqual(deepLinks.linkTarget(link, { ...state, activeProfile: "b" }), { profileId: "a", url: `${A}/#page=${P1}&row=${R1}` });
  assert.equal(deepLinks.parseLink(second.args).url, `${B}/#page=${P2}`);
  assert.deepEqual(lists[1].items.map((i) => i.args), ["--profile=a", "--profile=b"]);
  const without = recent.jumpList({ recent: shown, profiles, execPath: "x", t, removed: [{ args: first.args }] });
  assert.deepEqual(without[0].items.map((i) => i.title), ["Einkauf – Home"], "a removed item stays removed");
  assert.deepEqual(recent.jumpList({ recent: [], profiles: [], execPath: "x", t }), [], "nothing at all: an empty list");
  assert.deepEqual(recent.jumpList({ recent: [], profiles, execPath: "x", t }).map((c) => c.type), ["tasks"]);
  console.log("✔ Sprungliste und Dock-Menü");
}

// Files handed to the app: Markdown straight to the import, the rest into
// quick capture's window (its target choice, the inbox first).
{
  assert.deepEqual(files.routeFiles(["/u/Notiz.md", "/u/Scan.PDF", "/u/README.markdown", "/u/Foto.png", "/u/x.txt", "/u/y.docx", "", null]), {
    pages: ["/u/Notiz.md", "/u/README.markdown"],
    capture: ["/u/Scan.PDF", "/u/Foto.png", "/u/x.txt", "/u/y.docx"],
  });
  assert.deepEqual(files.routeFiles("nope"), { pages: [], capture: [] });
  assert.equal(files.isMarkdownPath("C:\\Users\\a\\Notiz.MD"), true);
  assert.equal(files.isMarkdownPath("/u/notes.md.png"), false);
  // Windows and Linux hand "Open with" files over as arguments (also file:// links).
  assert.deepEqual(files.routeFiles(files.filesFromArgs(["flowplan", "--hidden", "/u/Notiz.md", "file:///u/Bild%20eins.png", "flowplan://open?x"])), { pages: ["/u/Notiz.md"], capture: ["/u/Bild eins.png"] });
  // main.js: Markdown through importFiles without a question, the rest to capture.share.
  const main = read("main.js");
  assert.match(main, /const \{ pages, capture: attach \} = fileRules\.routeFiles\(list\);\s*if \(pages\.length\) void importFiles\(pages\);/);
  assert.match(main, /void capture\?\.share\(\{ paths: attach \}\);/);
  assert.doesNotMatch(main, /files\.toInbox|files\.asPages/, "no question any more");
  // The capture window opens on the inbox with them attached, not saved.
  const capture = read("capture.js");
  assert.match(capture, /async function share\(\{ paths = \[\], text = "", url = null, title = "" \} = \{\}\) \{/);
  assert.match(capture, /kind: "share",[\s\S]{0,200}target: "inbox",/);
  assert.match(read("pages/capture-page.js"), /if \(preset\.kind === "share"\) \{/);
  console.log("✔ Dateien aufs App-Symbol und „Öffnen mit“");
}

// flowplan://share: text and a link for quick capture, cleaned.
{
  assert.deepEqual(deepLinks.parseLink("flowplan://share?text=Hallo%0D%0AWelt%00%07&url=https%3A%2F%2Fexample.org%2Fa&title=Ein%0ATitel"), { kind: "share", text: "Hallo\nWelt", url: "https://example.org/a", title: "Ein Titel" });
  assert.deepEqual(deepLinks.parseLink("flowplan://share?url=https://example.org/"), { kind: "share", text: "", url: "https://example.org/", title: "" });
  assert.equal(deepLinks.parseLink("flowplan://share?url=javascript:alert(1)"), null, "a link must be http(s)");
  assert.equal(deepLinks.parseLink("flowplan://share?url=https://u:p@example.org/"), null, "no credentials");
  assert.equal(deepLinks.parseLink("flowplan://share"), null, "nothing to share");
  assert.equal(deepLinks.parseLink(`flowplan://share?text=${"x".repeat(3500)}`).text.length, deepLinks.MAX_SHARE_TEXT);
  assert.equal(deepLinks.parseLink(`flowplan://share?text=${"x".repeat(5000)}`), null, "too long a link");
  // main.js: only quick capture's window, filled in – nothing is saved.
  assert.match(read("main.js"), /if \(link\.kind === "share"\) \{[\s\S]{0,200}capture\?\.share\(\{ text: link\.text, url: link\.url, title: link\.title \}\);/);
  console.log("✔ flowplan://share");
}

// "Open with Flowplan" for Markdown: associated as a viewer, never the
// default app on macOS (rank Alternate); the Linux desktop file lists it.
{
  const pkg = JSON.parse(read("package.json"));
  assert.deepEqual(pkg.build.fileAssociations, [{ ext: ["md", "markdown"], name: "Markdown", description: "Markdown document", mimeType: "text/markdown", role: "Viewer", rank: "Alternate" }]);
  assert.ok(pkg.build.linux.mimeTypes.includes("text/markdown"));
  for (const file of ["native-shell.js", "window-chrome.js", "recent-pages.js", "session-restore.js", "startup-marks.js"]) {
    assert.ok(pkg.build.files.includes(file), `${file} is packaged`);
    assert.match(pkg.scripts.check, new RegExp(`node --check ${file.replace(".", "\\.")}`));
  }
  console.log("✔ Dateizuordnung für Markdown");
}

// The window's frame: macOS insets the traffic lights only once the
// instance opted in; Windows 11 22H2+ gets Mica only once it opted in;
// Linux and older Windows keep the system's frame.
{
  assert.equal(chrome.micaSupported("win32", "10.0.22621"), true);
  assert.equal(chrome.micaSupported("win32", "10.0.26100"), true);
  assert.equal(chrome.micaSupported("win32", "10.0.22000"), false, "Windows 11 21H2 has no system backdrop for apps");
  assert.equal(chrome.micaSupported("win32", "10.0.19045"), false, "Windows 10");
  assert.equal(chrome.micaSupported("darwin", "24.0.0"), false);
  assert.equal(chrome.micaSupported("win32", "garbage"), false);
  const both = { titleBar: true, material: true };
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", both), { titleBar: true, material: false });
  assert.deepEqual(chrome.frameOf("win32", "10.0.22631", both), { titleBar: false, material: true }, "Windows keeps its title bar (menu under Alt, snap layouts)");
  assert.deepEqual(chrome.frameOf("win32", "10.0.19045", both), { titleBar: false, material: false });
  assert.deepEqual(chrome.frameOf("linux", "6.8.0", both), { titleBar: false, material: false });
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", {}), { titleBar: false, material: false }, "nothing without the instance's opt-in");
  // The options: traffic lights in the middle of the 57 px top bar.
  const mac = chrome.windowOptions({ titleBar: true, material: false }, { dark: true });
  assert.equal(mac.titleBarStyle, "hiddenInset");
  assert.equal(mac.trafficLightPosition.y * 2 + 14, chrome.TOP_BAR_HEIGHT - 1);
  assert.equal(mac.backgroundColor, "#16151b");
  assert.deepEqual(chrome.windowOptions({ titleBar: false, material: true }), { backgroundMaterial: "mica", backgroundColor: "#00000000" });
  assert.deepEqual(chrome.windowOptions({ titleBar: false, material: false }), { backgroundColor: "#fcfbf8" });
  // What the page is told: no inset in full screen (no empty strip).
  assert.deepEqual(chrome.pageChrome({ titleBar: true, material: false }), { version: 1, titleBar: "inset", insetLeft: chrome.INSET_LEFT, insetRight: 0, height: 57, fullScreen: false, material: "none", restoreLayout: true });
  assert.deepEqual(chrome.pageChrome({ titleBar: true, material: false }, { fullScreen: true }), { version: 1, titleBar: "native", insetLeft: 0, insetRight: 0, height: 0, fullScreen: true, material: "none", restoreLayout: true });
  // The green update button's room at the right end of the top bar (updates.js
  // BUTTON_ROOM): on every system, in full screen too; never odd values.
  const updates = require("../updates.js");
  assert.equal(updates.BUTTON_ROOM, 48);
  assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: updates.BUTTON_ROOM }).insetRight, 48);
  assert.equal(chrome.pageChrome({ titleBar: true, material: false }, { fullScreen: true, insetRight: 48 }).insetRight, 48);
  for (const odd of [-5, NaN, Infinity, "48", null]) assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: odd }).insetRight, 0, String(odd));
  assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: 9999 }).insetRight, 400);
  assert.ok(chrome.INSET_LEFT >= chrome.TRAFFIC_LIGHTS.x + 52, "room for the three buttons");
  assert.equal(chrome.pageChrome({ titleBar: false, material: true }, { restoreLayout: false }).restoreLayout, false);
  // The opt-in per profile: cleaned, removed profiles fall away, nothing kept for "neither".
  let config = { windowChrome: { gone: { titleBar: true }, a: { titleBar: "yes", material: true } } };
  assert.deepEqual(chrome.chromeOf(config, "a"), { titleBar: false, material: true });
  config = { windowChrome: chrome.withChrome(config, state, "b", { titleBar: true }) };
  assert.deepEqual(config.windowChrome, { a: { titleBar: false, material: true }, b: { titleBar: true, material: false } });
  config = { windowChrome: chrome.withChrome(config, state, "a", { material: false }) };
  assert.deepEqual(config.windowChrome, { b: { titleBar: true, material: false } });
  assert.deepEqual(chrome.withChrome(config, state, "nobody", { titleBar: true }), config.windowChrome);
  // The bridge and the attributes the page reads (preload.js).
  const preload = read("preload.js");
  assert.match(preload, /bridge\.windowChrome = \{/);
  assert.match(preload, /root\.style\.setProperty\("--desktop-titlebar-inset-left"/);
  assert.match(preload, /set\("data-desktop-titlebar", chrome\.titleBar === "inset", "inset"\);/);
  console.log("✔ Fensterrahmen: Ampel, Mica, Vollbild");
}

// The start: the main window's last address (its page, record, split view)
// when the setting is on, the start page otherwise; only the profile's own
// instance.
{
  assert.equal(settings.settingsOf({}).restoreWindows, true, "on by default");
  assert.equal(settings.settingsOf({ settings: { restoreWindows: "no" } }).restoreWindows, true);
  assert.equal(settings.applyPatch({}, { restoreWindows: false }).restoreWindows, false);
  const last = `${A}/?split=${P2}#page=${P1}`;
  let config = { lastPage: restore.withLastPage({}, state, "a", last) };
  assert.equal(restore.startAddress(config, state.profiles[0]), last);
  assert.equal(restore.startAddress(config, state.profiles[0], { restore: false }), null, "switched off: the start page");
  assert.equal(restore.startAddress(config, state.profiles[1]), null);
  config = { lastPage: restore.withLastPage(config, state, "a", `${A}/`) };
  assert.equal(restore.startAddress(config, state.profiles[0]), null, "the start page needs no restoring");
  config = { lastPage: restore.withLastPage(config, state, "a", `${B}/#page=${P1}`) };
  assert.equal(config.lastPage.a, `${A}/`, "another instance's address is not kept");
  config = { lastPage: restore.withLastPage(config, state, "a", `${A}/api/export/x`) };
  assert.equal(config.lastPage.a, `${A}/`, "no endpoints");
  assert.equal(restore.startAddress({ lastPage: { a: "file:///etc/passwd" } }, state.profiles[0]), null);
  assert.deepEqual(restore.withLastPage({ lastPage: { gone: `${A}/#page=${P1}`, b: `${B}/#page=${P2}` } }, state, null, null), { b: `${B}/#page=${P2}` });
  const main = read("main.js");
  assert.match(main, /openServer\(target \|\| nativeShell\.startAddress\(profile\), \{ start: true \}\);\s*if \(settings\(\)\.restoreWindows\) restorePageWindows\(profileId\);/);
  assert.match(read("pages/settings.html"), /id="restoreWindows"/);
  console.log("✔ Fenster, Tabs und geteilte Ansichten beim Start");
}

// A faster start: the window at once, the cover gone at the instance's first
// paint, a connection opened early.
{
  const main = read("main.js");
  assert.match(main, /coverStart\(w, show\);\s*(\/\/.*\n\s*)*show\(\);/);
  assert.match(main, /app\.on\("flowplan-first-paint", painted\);/);
  assert.match(main, /nativeShell\.preconnect\(activeProfile\(\)\)/);
  assert.match(read("preload.js"), /paints\.observe\(\{ type: "paint", buffered: true \}\);/);
  console.log("✔ Schneller Start");
}
console.log("native: ok");
