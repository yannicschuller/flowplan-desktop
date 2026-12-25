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
// instance opted in; Windows and Linux put the system's window buttons over
// Flowplan's top bar (titleBarOverlay, flowplan#1374) only once it opted in
// to `overlay`; Windows 11 22H2+ gets Mica only once it opted in; the
// setting nativeTitleBar keeps the system's title bar everywhere.
{
  assert.equal(chrome.micaSupported("win32", "10.0.22621"), true);
  assert.equal(chrome.micaSupported("win32", "10.0.26100"), true);
  assert.equal(chrome.micaSupported("win32", "10.0.22000"), false, "Windows 11 21H2 has no system backdrop for apps");
  assert.equal(chrome.micaSupported("win32", "10.0.19045"), false, "Windows 10");
  assert.equal(chrome.micaSupported("darwin", "24.0.0"), false);
  assert.equal(chrome.micaSupported("win32", "garbage"), false);
  const both = { titleBar: true, material: true };
  const all = { titleBar: true, material: true, overlay: true };
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", both), { titleBar: true, overlay: false, material: false });
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", all), { titleBar: true, overlay: false, material: false }, "macOS: the traffic lights, never the overlay");
  assert.deepEqual(chrome.frameOf("win32", "10.0.22631", both), { titleBar: false, overlay: false, material: true }, "an instance from before the overlay: Windows keeps its title bar");
  assert.deepEqual(chrome.frameOf("win32", "10.0.22631", all), { titleBar: false, overlay: true, material: true });
  assert.deepEqual(chrome.frameOf("win32", "10.0.19045", all), { titleBar: false, overlay: true, material: false }, "Windows 10: the overlay without Mica");
  assert.deepEqual(chrome.frameOf("linux", "6.8.0", both), { titleBar: false, overlay: false, material: false });
  assert.deepEqual(chrome.frameOf("linux", "6.8.0", all), { titleBar: false, overlay: true, material: false });
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", {}), { titleBar: false, overlay: false, material: false }, "nothing without the instance's opt-in");
  // The setting: the system's title bar on every system; Mica stays.
  assert.deepEqual(chrome.frameOf("win32", "10.0.22631", all, { nativeTitleBar: true }), { titleBar: false, overlay: false, material: true });
  assert.deepEqual(chrome.frameOf("linux", "6.8.0", all, { nativeTitleBar: true }), { titleBar: false, overlay: false, material: false });
  assert.deepEqual(chrome.frameOf("darwin", "24.0.0", all, { nativeTitleBar: true }), { titleBar: false, overlay: false, material: false });
  assert.equal(settings.settingsOf({}).nativeTitleBar, false, "off by default");
  assert.equal(settings.settingsOf({ settings: { nativeTitleBar: "yes" } }).nativeTitleBar, false);
  assert.equal(settings.applyPatch({}, { nativeTitleBar: true }).nativeTitleBar, true);
  assert.match(read("pages/settings.html"), /id="nativeTitleBar"/);
  assert.match(read("pages/settings-page.js"), /"nativeTitleBar"/);
  assert.match(read("native-shell.js"), /nativeTitleBar: deps\.settings\(\)\.nativeTitleBar === true/);
  // The overlay: hidden title bar, the system's buttons as high as the top
  // bar above its border line, in the app's light or dark colours.
  const win = chrome.windowOptions({ titleBar: false, overlay: true, material: false }, { dark: true });
  assert.equal(win.titleBarStyle, "hidden");
  assert.deepEqual(win.titleBarOverlay, { color: "#16151b", symbolColor: "#ecebf1", height: chrome.TOP_BAR_HEIGHT - 1 });
  assert.deepEqual(chrome.windowOptions({ titleBar: false, overlay: true, material: true }).titleBarOverlay, { color: "#fcfbf8", symbolColor: "#1d1c22", height: 56 });
  assert.equal(chrome.windowOptions({ titleBar: false, overlay: true, material: true }).backgroundMaterial, "mica");
  // Colours the page names: only plain colours, else the app's own.
  assert.deepEqual(chrome.overlayColors({ dark: false, color: "rgb(22, 21, 27)", symbolColor: "#ecebf1" }), { color: "rgb(22, 21, 27)", symbolColor: "#ecebf1", height: 56 });
  for (const odd of ["url(https://evil.example/x.png)", "var(--bg)", "red; x: y", "#12", "", null, 5, "rgb(1,2,3,4,5)", "#" + "a".repeat(50)]) assert.equal(chrome.cleanColor(odd), null, String(odd));
  for (const ok of ["#fff", "#fcfbf8", "#16151bcc", "rgba(0, 0, 0, 0.5)", " rgb(252,251,248) "]) assert.ok(chrome.cleanColor(ok), ok);
  // The buttons' room at the right, from the title bar area the page measured.
  assert.equal(chrome.controlsRoom({ x: 0, width: 1182, height: 56, viewport: 1320 }), 138);
  assert.equal(chrome.controlsRoom({ x: 0, width: 1220, height: 56, viewport: 1320 }), 100, "Linux: Electron's own, narrower buttons");
  for (const odd of [null, {}, { x: 0, width: 2000, viewport: 1320 }, { x: -1, width: 10, viewport: 1320 }, { x: 0, width: 10, viewport: 1320 }, { x: "a", width: 1, viewport: 2 }]) assert.equal(chrome.controlsRoom(odd), chrome.OVERLAY_CONTROLS, JSON.stringify(odd));
  // The update button keeps clear of them (updates.js layoutButton).
  assert.match(read("updates.js"), /width - controls - view\.width - BUTTON\.right/);
  assert.match(read("main.js"), /controlsRoom: \(w\) => nativeShell\.controlsRoom\(w\)/);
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
  // The overlay: the page leaves the buttons' room itself (env(titlebar-area-*)).
  assert.deepEqual(chrome.pageChrome({ titleBar: false, overlay: true, material: true }), { version: 1, titleBar: "overlay", insetLeft: 0, insetRight: 0, height: 57, fullScreen: false, material: "mica", restoreLayout: true });
  assert.equal(chrome.pageChrome({ titleBar: false, overlay: true, material: false }, { fullScreen: true }).titleBar, "native", "no buttons in full screen");
  // The green update button's room at the right end of the top bar (updates.js
  // BUTTON_ROOM): on every system, in full screen too; never odd values.
  const updates = require("../updates.js");
  assert.equal(updates.BUTTON_ROOM, 48);
  assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: updates.BUTTON_ROOM }).insetRight, 48);
  assert.equal(chrome.pageChrome({ titleBar: true, material: false }, { fullScreen: true, insetRight: 48 }).insetRight, 48);
  for (const odd of [-5, NaN, Infinity, "48", null]) assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: odd }).insetRight, 0, String(odd));
  assert.equal(chrome.pageChrome({ titleBar: false, material: false }, { insetRight: 9999 }).insetRight, 400);
  // Where the page's top bar starts (a notice above it): only plain numbers, never far down.
  assert.deepEqual([36.4, 0, 9999].map(chrome.topBarOffset), [36, 0, chrome.TOP_BAR_MOST]);
  for (const odd of [-5, NaN, Infinity, "48", null, undefined, {}]) assert.equal(chrome.topBarOffset(odd), 0);
  assert.ok(chrome.INSET_LEFT >= chrome.TRAFFIC_LIGHTS.x + 52, "room for the three buttons");
  assert.equal(chrome.pageChrome({ titleBar: false, material: true }, { restoreLayout: false }).restoreLayout, false);
  // The opt-in per profile: cleaned, removed profiles fall away, nothing kept for "neither".
  let config = { windowChrome: { gone: { titleBar: true }, a: { titleBar: "yes", material: true } } };
  assert.deepEqual(chrome.chromeOf(config, "a"), { titleBar: false, material: true, overlay: false });
  config = { windowChrome: chrome.withChrome(config, state, "b", { titleBar: true }) };
  assert.deepEqual(config.windowChrome, { a: { titleBar: false, material: true, overlay: false }, b: { titleBar: true, material: false, overlay: false } });
  config = { windowChrome: chrome.withChrome(config, state, "a", { material: false }) };
  assert.deepEqual(config.windowChrome, { b: { titleBar: true, material: false, overlay: false } });
  config = { windowChrome: chrome.withChrome(config, state, "a", { overlay: true }) };
  assert.deepEqual(config.windowChrome.a, { titleBar: false, material: false, overlay: true }, "the overlay alone is kept");
  assert.deepEqual(chrome.withChrome(config, state, "nobody", { titleBar: true }), config.windowChrome);
  // The bridge and the attributes the page reads (preload.js).
  const preload = read("preload.js");
  assert.match(preload, /bridge\.windowChrome = \{/);
  assert.match(preload, /root\.style\.setProperty\("--desktop-titlebar-inset-left"/);
  assert.match(preload, /set\("data-desktop-titlebar", chrome\.titleBar === "inset" \|\| chrome\.titleBar === "overlay", chrome\.titleBar\);/);
  assert.match(preload, /overlay: features\?\.overlay === true/);
  assert.match(preload, /ipcRenderer\.send\("flowplan:titlebar-colors"/);
  assert.match(preload, /navigator\.windowControlsOverlay/);
  console.log("✔ Fensterrahmen: Ampel, Overlay, Mica, Vollbild, Systemtitelleiste");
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
// The corner's room on instances from before it (Flowplan ≤ 0.14.2): while
// the update button shows, the top frame of the instance's own pages in its
// window (and the rail's views in its frame) gets the top bar rule through
// insertCSS – one sheet per document, removed when it goes; never another
// origin, never another window.
{
  assert.equal(chrome.TOP_BAR_CSS, ".topbar { padding-right: max(27px, var(--desktop-titlebar-inset-right, 0px)) !important; }");
  assert.equal(chrome.insetsTopBar(`${A}/#page=x`, A), true);
  assert.equal(chrome.insetsTopBar(`${A}/login`, `${A}`), true);
  for (const other of [`${B}/`, "https://work.example.evil/", "http://work.example/", "file:///tmp/offline.html", "about:blank", "", null]) assert.equal(chrome.insetsTopBar(other, A), false, String(other));
  assert.equal(chrome.insetsTopBar(`${A}/`, null), false);
  // A stand-in Electron: webContents that record their sheets.
  const Module = require("node:module");
  const { EventEmitter } = require("node:events");
  const fakeElectron = { app: new EventEmitter(), ipcMain: new EventEmitter(), nativeTheme: { shouldUseDarkColors: false }, BrowserWindow: { fromWebContents: () => null } };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === "electron" ? fakeElectron : load.call(this, request, ...rest);
  };
  let shell;
  try {
    delete require.cache[require.resolve("../native-shell.js")];
    shell = require("../native-shell.js").setupNativeShell({ readConfig: () => ({}), writeConfig: () => {}, state: () => state, findProfile: (id) => state.profiles.find((p) => p.id === id) || null, t, settings: () => ({ restoreWindows: true }), sessionFor: () => null, open: () => {}, changed: () => {}, ownInstance: () => null });
  } finally {
    Module._load = load;
  }
  let nextKey = 0;
  const makeContents = (url) => {
    const c = new EventEmitter();
    Object.assign(c, { url, sheets: new Map(), inserted: [], removed: [], sent: [] });
    c.getURL = () => c.url;
    c.isDestroyed = () => false;
    c.send = (...args) => c.sent.push(args);
    c.insertCSS = async (css) => {
      const key = `k${++nextKey}`;
      c.sheets.set(key, css);
      c.inserted.push(css);
      return key;
    };
    c.removeInsertedCSS = async (key) => {
      c.sheets.delete(key);
      c.removed.push(key);
    };
    return c;
  };
  const makeWindow = (url, ownerWindow) => {
    const w = new EventEmitter();
    Object.assign(w, { webContents: makeContents(url), ownerWindow });
    w.isDestroyed = () => false;
    w.isFullScreen = () => false;
    return w;
  };
  const tick = () => new Promise((done) => setImmediate(done));
  const main = makeWindow(`${A}/`);
  const elsewhere = makeWindow("https://example.org/");
  const railView = makeWindow(`${B}/#page=1`, main);
  const otherWindow = makeWindow(`${A}/`);
  shell.track(main, "a", { primary: true });
  shell.track(elsewhere, "a", { primary: false });
  shell.track(railView, "b", { primary: false });
  shell.track(otherWindow, "a", { primary: false });
  elsewhere.ownerWindow = main;
  // Shown: the instance's own pages in that window and its rail, once.
  shell.setCornerInset(main, 48);
  shell.setCornerInset(main, 48);
  main.webContents.emit("dom-ready");
  await tick();
  assert.deepEqual(main.webContents.inserted, [chrome.TOP_BAR_CSS], "one sheet, however often it is asked");
  assert.deepEqual(railView.webContents.inserted, [chrome.TOP_BAR_CSS], "the rail's view of another instance: its own origin");
  assert.deepEqual(elsewhere.webContents.inserted, [], "never another origin");
  assert.deepEqual(otherWindow.webContents.inserted, [], "not a window without the button");
  // The pill grows: the same sheet (it reads the custom property).
  shell.setCornerInset(main, 200);
  await tick();
  assert.equal(main.webContents.inserted.length, 1);
  assert.equal(main.webContents.sent.at(-1)[1].insetRight, 200);
  // A new document in the window: a new sheet, the old key forgotten.
  main.webContents.emit("did-navigate");
  main.webContents.emit("dom-ready");
  await tick();
  assert.equal(main.webContents.inserted.length, 2);
  // Gone: removed everywhere.
  shell.setCornerInset(main, 0);
  await tick();
  await tick();
  assert.equal(main.webContents.sheets.size, 0, "removed when the corner goes");
  assert.equal(railView.webContents.sheets.size, 0);
  main.webContents.emit("dom-ready");
  await tick();
  assert.equal(main.webContents.inserted.length, 2, "nothing while it is gone");
  // Another window gets the button: only its pages.
  shell.setCornerInset(otherWindow, 48);
  await tick();
  assert.equal(otherWindow.webContents.sheets.size, 1);
  assert.equal(main.webContents.sheets.size, 0);
  console.log("✔ Platz für den Update-Knopf auf älteren Instanzen");
}
// The overlay's buttons (Windows and Linux, flowplan#1374): their colours
// from the instance's page in that window only, the system's look until
// then, their measured width for the update button – nothing from another
// page, a rail view or a window without the overlay.
if (process.platform === "linux" || process.platform === "win32") {
  const Module = require("node:module");
  const { EventEmitter } = require("node:events");
  const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: false });
  const fakeElectron = { app: new EventEmitter(), ipcMain: new EventEmitter(), nativeTheme, BrowserWindow: { fromWebContents: () => null } };
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === "electron" ? fakeElectron : load.call(this, request, ...rest);
  };
  let shell;
  const changed = [];
  let native = false;
  const config = { windowChrome: { a: { overlay: true, titleBar: true }, b: { titleBar: true } } };
  try {
    delete require.cache[require.resolve("../native-shell.js")];
    shell = require("../native-shell.js").setupNativeShell({
      readConfig: () => config,
      writeConfig: () => {},
      state: () => state,
      findProfile: (id) => state.profiles.find((p) => p.id === id) || null,
      t,
      settings: () => ({ restoreWindows: true, nativeTitleBar: native }),
      sessionFor: () => null,
      open: () => {},
      changed: () => {},
      ownInstance: (event) => (event.own ? state.profiles.find((p) => p.id === event.own) : null),
      overlayChanged: (w) => changed.push(w),
    });
  } finally {
    Module._load = load;
  }
  assert.equal(shell.windowOptions(state.profiles[0]).titleBarStyle, "hidden");
  assert.equal(shell.windowOptions(state.profiles[1]).titleBarStyle, undefined, "an instance that did not opt in to the overlay");
  native = true;
  assert.equal(shell.windowOptions(state.profiles[0]).titleBarStyle, undefined, "the setting: the system's title bar");
  native = false;
  const makeWindow = (ownerWindow) => {
    const w = new EventEmitter();
    const contents = new EventEmitter();
    Object.assign(contents, { getURL: () => `${A}/`, isDestroyed: () => false, send: () => {} });
    Object.assign(w, { webContents: contents, ownerWindow, painted: [] });
    w.isDestroyed = () => false;
    w.isFullScreen = () => false;
    w.setTitleBarOverlay = (options) => w.painted.push(options);
    return w;
  };
  const main = makeWindow();
  const plain = makeWindow();
  const view = makeWindow(main);
  shell.track(main, "a", { primary: true });
  shell.track(plain, "b", { primary: false });
  shell.track(view, "a", { primary: false });
  const send = (channel, w, value, own = "a") => fakeElectron.ipcMain.emit(channel, { sender: w.webContents, own }, value);
  send("flowplan:titlebar-colors", main, { color: "#16151b", symbolColor: "#ecebf1" });
  assert.deepEqual(main.painted.at(-1), { color: "#16151b", symbolColor: "#ecebf1", height: 56 });
  send("flowplan:titlebar-colors", main, { color: "url(x)", symbolColor: "#ecebf1" });
  assert.equal(main.painted.at(-1).color, "#fcfbf8", "an odd colour: the app's own");
  send("flowplan:titlebar-colors", main, { color: "#000000" }, null);
  send("flowplan:titlebar-colors", plain, { color: "#000000" }, "b");
  send("flowplan:titlebar-colors", view, { color: "#000000" });
  assert.equal(main.painted.length, 2, "only the instance's own page");
  assert.deepEqual([plain.painted, view.painted], [[], []], "no overlay there");
  // The system turns dark: a window whose page named no colour follows it.
  send("flowplan:titlebar-colors", main, {});
  nativeTheme.shouldUseDarkColors = true;
  nativeTheme.emit("updated");
  assert.deepEqual(main.painted.at(-1), { color: "#16151b", symbolColor: "#ecebf1", height: 56 });
  // The buttons' width for the update button.
  assert.equal(shell.controlsRoom(main), chrome.OVERLAY_CONTROLS, "the default until measured");
  send("flowplan:titlebar-area", main, { x: 0, width: 1220, height: 56, viewport: 1320 });
  assert.equal(shell.controlsRoom(main), 100);
  assert.deepEqual(changed, [main]);
  send("flowplan:titlebar-area", main, { x: 0, width: 1220, height: 56, viewport: 1320 });
  assert.equal(changed.length, 1, "unchanged: nothing moves");
  // Zoomed (flowplan#1775): as high as the top bar above its line, the room in the window's px.
  const before = main.painted.length;
  main.webContents.getZoomFactor = () => 0.9;
  send("flowplan:titlebar-area", main, { x: 0, width: 1313, height: 62, viewport: 1467 });
  assert.equal(main.painted.at(-1).height, 50);
  assert.equal(main.painted.length, before + 1);
  assert.equal(shell.controlsRoom(main), 139);
  send("flowplan:titlebar-area", main, { x: 0, width: 1313, height: 56, viewport: 1467 });
  assert.equal(main.painted.length, before + 1, "the same zoom: painted once");
  main.webContents.getZoomFactor = () => 1;
  send("flowplan:titlebar-area", main, { x: 0, width: 1220, height: 56, viewport: 1320 });
  assert.equal(main.painted.at(-1).height, 56);
  assert.deepEqual([0.25, 1.5, NaN, 0].map((z) => chrome.overlayHeight(z)), [24, 84, 56, 56]);
  assert.equal(shell.controlsRoom(plain), 0);
  assert.equal(shell.controlsRoom(view), 0);
  main.isFullScreen = () => true;
  assert.equal(shell.controlsRoom(main), 0, "full screen: no buttons");
  assert.equal(shell.chromeOf(main).titleBar, "native");
  main.isFullScreen = () => false;
  assert.equal(shell.chromeOf(main).titleBar, "overlay");
  console.log("✔ Overlay-Knöpfe: Farben, Breite, Vollbild");
}
{
  // #1267: the device's clock for quick capture's reminder chip.
  const clock = require("../clock.js");
  assert.equal(clock.hoursOf("da-DK"), true);
  assert.equal(clock.hoursOf("de_DE"), true);
  assert.equal(clock.hoursOf("en-US"), false);
  assert.equal(clock.hoursOf("en-GB"), true);
  assert.equal(clock.hoursOf(""), null);
  assert.equal(clock.hoursOf("!!"), null);
  assert.equal(clock.deviceHours24({ getSystemLocale: () => "da-DK" }), true);
  assert.equal(clock.deviceHours24({ getSystemLocale: () => "en-US" }), false);
  assert.equal(clock.deviceHours24({}), null);
  assert.equal(clock.deviceHours24({ getSystemLocale: () => { throw new Error("x"); } }), null);
  // Sent with the preview and handed to the page; its chips use it.
  const captureSource = read("capture.js");
  assert.match(captureSource, /typeof hours24 === "boolean" \? \{ hours24 \} : \{\}/);
  assert.match(captureSource, /clock: hours24 \? "24" : "12"/);
  // flowplan#1266: "in 30 min" counts from now in the device's time zone.
  assert.match(captureSource, /capturePreview\(\{[^}]*timeZone: Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone/);
  assert.match(read("main.js"), /const deviceClock = \(\) => deviceHours24\(app, \{ systemPreferences, platform: process\.platform \}\);/);
  assert.match(read("main.js"), /hours24: \(profile\) => personClock\.hours24For\(profile\)/);
  const page = read("pages/capture-page.js");
  assert.match(page, /clockParam === "24" \? true : clockParam === "12" \? false : null/);
  assert.match(page, /formatTime\(date, lang, hoursFor\(fieldOf\(fieldId\)\?\.timeFormat, hours24\)\)/, "a property's own format first");
  assert.doesNotMatch(page, /hourCycle:/, "only through clock.js");
  console.log("✔ Schnellerfassung: Uhrzeitformat des Geräts (#1267)");
}
{
  // flowplan#1276: macOS's own "24-Hour Time" switch before the region;
  // Windows and Linux keep the region.
  const clock = require("../clock.js");
  const prefs = (values) => ({ getUserDefault: (key, type) => (assert.equal(type, "boolean"), values[key] === true) });
  const us = { getSystemLocale: () => "en-US" };
  const de = { getSystemLocale: () => "de-DE" };
  const mac = (values) => ({ systemPreferences: prefs(values), platform: "darwin" });
  assert.equal(clock.deviceHours24(us, mac({ AppleICUForce24HourTime: true })), true, "the switch on, an American region");
  assert.equal(clock.deviceHours24(de, mac({ AppleICUForce12HourTime: true })), false, "12 hours forced, a German region");
  assert.equal(clock.deviceHours24(us, mac({})), false, "neither set: the region");
  assert.equal(clock.deviceHours24(de, mac({})), true);
  assert.equal(clock.deviceHours24(us, mac({ AppleICUForce24HourTime: true, AppleICUForce12HourTime: true })), true, "24 first");
  assert.equal(clock.deviceHours24(us, { systemPreferences: prefs({ AppleICUForce24HourTime: true }), platform: "win32" }), false, "Windows: the region only");
  assert.equal(clock.deviceHours24(de, { systemPreferences: prefs({ AppleICUForce12HourTime: true }), platform: "linux" }), true, "Linux: the region only");
  assert.equal(clock.deviceHours24(us, { systemPreferences: { getUserDefault: () => { throw new Error("x"); } }, platform: "darwin" }), false, "a failing read: the region");
  assert.equal(clock.deviceHours24(us, { platform: "darwin" }), false, "without systemPreferences");
  assert.equal(clock.macHours24(undefined), null);
  // Times of day: "15:00" in 24 hours, "3:00 PM" in 12 (never "03:00 PM"),
  // the language's without a clock; a property's own format wins.
  const at = new Date(2026, 11, 17, 15, 5);
  const early = new Date(2026, 11, 17, 9, 5);
  assert.equal(clock.formatTime(at, "en-US", true), "15:05");
  assert.equal(clock.formatTime(early, "en-US", true), "09:05");
  assert.match(clock.formatTime(early, "de-DE", false), /^9:05\s?(AM|vorm\.)$/);
  assert.match(clock.formatTime(early, "en-US", false), /^9:05\sAM$/);
  assert.match(clock.formatTime(at, "en-US", false), /^3:05\sPM$/);
  assert.equal(clock.formatTime(at, "de-DE", null), "15:05");
  assert.match(clock.formatTime(at, "en-US", null), /^3:05\sPM$/, "the language's clock, without a leading zero");
  assert.match(clock.formatTime(at, undefined, null), /\d:05/);
  assert.match(clock.formatTime(at, "en-US", true, { weekday: "short" }), /^Thu,? 15:05$/);
  assert.equal(clock.formatTime(at, "not a tag!", true), "15:05", "a broken tag: the default language");
  assert.equal(clock.hoursFor("12", true), false);
  assert.equal(clock.hoursFor("24", false), true);
  assert.equal(clock.hoursFor(undefined, false), false);
  assert.equal(clock.hoursFor("", null), null);
  // The pages load it before their own script.
  assert.match(read("pages/today.html"), /<script src="\.\.\/clock\.js"><\/script>\s*<script src="today-page\.js"><\/script>/);
  assert.match(read("pages/today-page.js"), /window\.flowplanClock\.formatTime\(ms, lang, data \? data\.hours24 : null\)/);
  assert.match(read("tray.js"), /statusLabel\(data\.status, t, \(ms\) => formatTime\(ms, undefined, data\.hours24\)\)/);
  assert.match(read("main.js"), /formatTime\(settings\.dndUntil, strings\.locale\(\), activeClock\(\), \{ weekday: "short" \}\)/);
  console.log("✔ Uhrzeit: macOS-Schalter, 12/24 Stunden in den eigenen Fenstern (flowplan#1276)");
}
console.log("native: ok");
