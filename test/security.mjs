// What the window lets through (guards.js, profiles.js, notifications.js, strings.js, updates.js,
// context-menu.js, deep-links.js, files.js, instance-api.js, settings.js), checked
// with Node alone – no Electron, no network. Usage: node test/security.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const root = new URL("..", import.meta.url).pathname;
const guards = require("../guards.js");
const profiles = require("../profiles.js");
const strings = require("../strings.js");
const notifications = require("../notifications.js");
const { isOwnPage, isInstancePage, allowedInWindow, isSignInRedirect, permissionAllowed, permissionCheckAllowed, updateFeedUrl, classifyHealth } = guards;

const pagesDir = join(root, "pages");
const page = (name) => pathToFileURL(join(pagesDir, name)).href;
const server = "https://flowplan.example.com";

// E1: the bridge answers only the app's own pages.
{
  assert.equal(isOwnPage(page("setup.html"), pagesDir), true);
  assert.equal(isOwnPage(`${page("offline.html")}?server=x&lang=de`, pagesDir), true);
  assert.equal(isOwnPage(page("sign-in.html"), pagesDir), true);
  assert.equal(isOwnPage(page("profiles.html"), pagesDir), true);
  assert.equal(isOwnPage(`${server}/`, pagesDir), false, "the instance has no bridge");
  assert.equal(isOwnPage(`${server}/pages/setup.html`, pagesDir), false);
  assert.equal(isOwnPage("https://evil.example/file:///x/pages/setup.html", pagesDir), false);
  assert.equal(isOwnPage(pathToFileURL(join(root, "main.js")).href, pagesDir), false, "other files of the app");
  assert.equal(isOwnPage(`${page("")}../main.js`, pagesDir), false, "no climbing out of pages/");
  assert.equal(isOwnPage(`${page("")}%2e%2e/main.js`, pagesDir), false);
  assert.equal(isOwnPage(pathToFileURL(pagesDir).href, pagesDir), false, "the directory itself is no page");
  assert.equal(isOwnPage(pathToFileURL(`${pagesDir}-evil/setup.html`).href, pagesDir), false, "a sibling directory with the same prefix");
  assert.equal(isOwnPage(undefined, pagesDir), false, "a sender frame that is gone");
  assert.equal(isOwnPage("", pagesDir), false);
  // The preload defines the bridge only on file: pages.
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  assert.match(preload, /if \(location\.protocol === "file:"\)\s*contextBridge\.exposeInMainWorld/);
  // Every handler in main.js goes through the guard.
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.equal((main.match(/ipcMain\.handle\(/g) || []).length, 1, "ipcMain.handle only inside handle()");
  assert.match(main, /isOwnPage\(from, defaultPagesDir\)/);
  console.log("✔ Bridge nur für eigene Seiten");
}

// E15: the tiny bridge of the instance (window.FlowplanDesktop) – only on the
// window profile's own instance, only notifications on/off, every call
// checked against the main frame and the session's profile.
{
  const own = "https://flowplan.example.com";
  assert.equal(isInstancePage(`${own}/#page=1`, own), true);
  assert.equal(isInstancePage(`${own}/api/auth/login`, own), true);
  assert.equal(isInstancePage("https://evil.example/", own), false);
  assert.equal(isInstancePage("https://flowplan.example.com.evil.example/", own), false);
  assert.equal(isInstancePage("http://flowplan.example.com/", own), false, "another scheme is another origin");
  assert.equal(isInstancePage(page("setup.html"), own), false, "file: pages have the other bridge");
  assert.equal(isInstancePage(`${own}/`, undefined), false, "no profile, no instance");
  assert.equal(isInstancePage(undefined, own), false);
  assert.equal(isInstancePage("javascript:alert(1)", own), false);
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  assert.match(preload, /else if \(instance && \(location\.protocol === "https:" \|\| location\.protocol === "http:"\) && location\.origin === instance && self\.origin === instance\) \{\s*const bridge = \{/);
  // Made in the page's world (flowplan#1276): frozen, `hours24` a getter
  // over the preload's own value, and `ai` only with Apple's on-device model
  // (device-ai.js, test/device-ai.mjs). Nothing else exposes it.
  assert.doesNotMatch(preload, /exposeInMainWorld\("FlowplanDesktop"/);
  assert.match(preload, /contextBridge\.executeInMainWorld\(\{\s*func: \(bridge, raw, clockNow\) => \{/);
  assert.match(preload, /Object\.defineProperty\(parts, "hours24", \{ get: \(\) => clockNow\(\), enumerable: true \}\);/);
  assert.match(preload, /if \(raw\) \{[\s\S]*?parts\.ai = Object\.freeze\(\{/);
  assert.match(preload, /Object\.defineProperty\(window, "FlowplanDesktop", \{ value: Object\.freeze\(parts\), enumerable: true \}\)/);
  assert.match(preload, /args: \[bridge, raw, clockNow\],/);
  // The clock: a boolean or null, asked before the page runs, changes as a
  // window event without data.
  assert.match(preload, /const value = ipcRenderer\.sendSync\("flowplan:clock"\);\s*hours24 = typeof value === "boolean" \? value : null;/);
  assert.match(preload, /const next = typeof value === "boolean" \? value : null;\s*if \(next === hours24\) return;\s*hours24 = next;\s*window\.dispatchEvent\(new CustomEvent\("flowplan:clock"\)\);/);
  assert.ok(preload.indexOf('ipcRenderer.sendSync("flowplan:clock")') > preload.indexOf("location.origin === instance"), "on the instance's pages only");
  const instanceBridge = preload.slice(preload.indexOf("const bridge = {"));
  const INSTANCE_CHANNELS = ["add-passkey-in-browser", "ai-availability", "ai-cancel", "ai-generate", "ai-stream", "clear-cache", "drop-files", "edit", "history-state", "identity-report", "mail-watch-active", "mail-watch-disable", "mail-watch-enable", "mail-watch-reset", "mail-watch-status", "notifications-enabled", "notifications-refresh", "notifications-set-enabled", "notifications-test", "offline-pages", "offline-report", "open-app-settings", "open-window", "spelling-add-word", "system-audio-arm", "touch-id-read", "touch-id-remove", "touch-id-save", "touch-id-status"];
  // ai-present, clock, touch-id-present and device-key ask before the page runs (clock also comes from the app), marketplace-arm right before window.open
  // (all of them synchronously, checked below); ai-chunk, history-command, call-answer, call-mute and
  // offline-keep come from the app; call-ring and call-active are messages without an answer (checked below);
  // window-chrome asks before the page runs, window-chrome-opt-in, titlebar-colors, titlebar-area, top-bar
  // and first-paint are messages (native-shell.js, flowplan-desktop#15, flowplan#1374 – checked below).
  assert.deepEqual(
    [...new Set([...instanceBridge.matchAll(/"flowplan:([a-z-]+)"/g)].map((m) => m[1]))].filter((c) => !["ai-present", "clock", "device-key", "touch-id-present", "system-audio", "marketplace-arm", "ai-chunk", "history-command", "call-answer", "call-ring", "call-mute", "call-active", "offline-keep", "window-chrome", "window-chrome-opt-in", "titlebar-colors", "titlebar-area", "top-bar", "first-paint"].includes(c)).sort(),
    INSTANCE_CHANNELS,
    "notifications, a word, a window, cut/copy/paste, dropped files, back and forward, the on-device model, clearing the window's cache, arming system audio, the passkey link, the offline copy's pages (#14), the rail tile's report (#12), the mail watch (test/mail-watch.mjs), Touch ID for the mail vault (test/touch-id.mjs) – nothing else",
  );
  // The window's frame and the first paint: only the instance's main frame is told or heard.
  const shell = readFileSync(join(root, "native-shell.js"), "utf8");
  assert.match(shell, /ipcMain\.on\("flowplan:window-chrome", \(event\) => \{[\s\S]{0,200}if \(w && deps\.ownInstance\(event\)\) answer = chromeOf\(w\);/);
  assert.match(shell, /ipcMain\.on\("flowplan:window-chrome-opt-in", \(event, value\) => \{\s*const profile = deps\.ownInstance\(event\);\s*if \(!profile/);
  // The overlay's colours and width (flowplan#1374): only from the main frame of the
  // instance's own page in a window with the overlay, the colours checked (window-chrome.js cleanColor).
  assert.match(shell, /return w && !w\.ownerWindow && frames\.get\(w\)\?\.overlay && deps\.ownInstance\(event\) \? w : null;/);
  assert.match(shell, /ipcMain\.on\("flowplan:titlebar-colors", \(event, value\) => \{\s*const w = overlayWindow\(event\);/);
  assert.match(shell, /ipcMain\.on\("flowplan:titlebar-area", \(event, value\) => \{\s*const w = overlayWindow\(event\);/);
  assert.match(shell, /const color = chromeRules\.cleanColor\(value\.color\);/);
  // Where the page's top bar starts: the same frame only, a checked number (window-chrome.js topBarOffset, test/native.mjs).
  assert.match(shell, /ipcMain\.on\("flowplan:top-bar", \(event, value\) => \{\s*if \(!deps\.ownInstance\(event\)\) return;/);
  assert.match(shell, /topBars\.set\(event\.sender, chromeRules\.topBarOffset\(value\)\);/);
  // The corner's room on older instances: a fixed sheet, only into the
  // instance's own origin (window-chrome.js insetsTopBar, test/native.mjs),
  // and nowhere else in the app does anything add CSS to a page.
  assert.match(shell, /const wanted = insetRightOf\(w\) > 0 && !!own && chromeRules\.insetsTopBar\(contents\.getURL\(\), own\.server\);/);
  assert.match(shell, /contents\.insertCSS\(chromeRules\.TOP_BAR_CSS\)/);
  for (const file of readdirSync(root).filter((f) => f.endsWith(".js") && f !== "native-shell.js")) assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /insertCSS\(/, `${file} adds no CSS to a page`);
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /ownInstance: \(event\) => \(fromOwnInstance\(event\) \? ownerOf\(event\.sender\.session\) : null\)/);
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /ipcMain\.on\("flowplan:first-paint", \(event, at\) => \{\s*if \(win && !win\.isDestroyed\(\) && event\.sender === win\.webContents && fromOwnInstance\(event\)\)/);
  // "Available offline" (#14): the app's wish for one page as text, the page's report as plain data.
  assert.match(preload, /ipcRenderer\.on\("flowplan:offline-keep", \(_event, detail\) => \{\s*if \(typeof detail === "string" && detail\.length <= 200\) window\.dispatchEvent\(new CustomEvent\("flowplan:offline-keep", \{ detail \}\)\);/);
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /handle\("flowplan:offline-report", \(event, value\) => !!offlineCopy\?\.report\(ownerOf\(event\.sender\.session\), value\), \{ instance: true \}\);/);
  // An incoming call (flowplan#955, calls.js): the ring only from the instance's main frame,
  // checked and shortened; the answer back as text, the page's event as text.
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /ipcMain\.on\("flowplan:call-ring", \(event, json\) => \{\s*if \(!fromOwnInstance\(event\)\) return;\s*const ring = calls\.parseRing\(json\);/);
  assert.match(instanceBridge, /callRing: \(ring\) => void ipcRenderer\.send\("flowplan:call-ring", String\(ring \|\| ""\)\.slice\(0, 2000\)\)/);
  assert.match(preload, /if \(typeof detail === "string" && detail\.length <= 200\) window\.dispatchEvent\(new CustomEvent\("flowplan:call-answer", \{ detail \}\)\);/);
  // "Stummschalten im Anruf" (call-mute.js): a boolean in, only from the instance; an event without data out.
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /ipcMain\.on\("flowplan:call-active", \(event, on\) => \{\s*if \(!fromOwnInstance\(event\) \|\| !callMute\) return;/);
  assert.match(instanceBridge, /callActive: \(on\) => void ipcRenderer\.send\("flowplan:call-active", on === true\)/);
  assert.match(preload, /ipcRenderer\.on\("flowplan:call-mute", \(\) => window\.dispatchEvent\(new CustomEvent\("flowplan:call-mute"\)\)\);/);
  // Back and forward: two booleans in, a fixed word out – nothing else crosses.
  assert.match(readFileSync(join(root, "main.js"), "utf8"), /handle\("flowplan:history-state", \(event, back, forward\) => void \(historyStates\.set\(event\.sender, \{ back: back === true, forward: forward === true \}\)/);
  assert.match(instanceBridge, /if \(command === "back" \|\| command === "forward"\) callback\(command\);/);
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.deepEqual([...main.matchAll(/handle\("flowplan:([a-z-]+)",[^\n]*\{ instance: true \}\);/g)].map((m) => m[1]).sort(), INSTANCE_CHANNELS, "only these channels answer the instance");
  // The device key (device-key.js, #133): only the main frame of the
  // calling session's own instance, for that profile; the page gets a frozen copy.
  assert.match(main, /ipcMain\.on\("flowplan:device-key", \(event\) => \{\s*let key = null;\s*try \{\s*const owner = fromOwnInstance\(event\) \? ownerOf\(event\.sender\.session\) : null;\s*if \(owner && app\.isReady\(\)\) key = deviceKeys\(\)\.get\(owner\.id\);/);
  assert.match(instanceBridge, /bridge\.deviceKey = Object\.freeze\(\{ id: key\.id, secret: key\.secret \}\)/);
  assert.match(main, /capture\?\.forgetProfile\(id\);\s*deviceKeys\(\)\.forget\(id\);/, "removing the profile removes its key");
  // The device's clock (flowplan#1276): only the main frame of the calling session's own instance.
  assert.match(main, /ipcMain\.on\("flowplan:clock", \(event\) => \{\s*let value = null;\s*try \{\s*if \(fromOwnInstance\(event\)\) \{\s*value = deviceClock\(\);/);
  // What the instance channels take is checked again in the main process.
  assert.match(main, /handle\("flowplan:spelling-add-word", \(event, word\) => dictionaryWord\(word\) && /);
  // Cut, copy and paste (the editor's right-click menu): only one of the three
  // words runs, on the calling page itself, and only right after the person's click.
  assert.match(main, /const EDIT_COMMANDS = new Set\(\["cut", "copy", "paste"\]\);\s*handle\("flowplan:edit", \(event, command\) => EDIT_COMMANDS\.has\(command\) && \(event\.sender\[command\]\(\), true\), \{ instance: true \}\);/);
  for (const command of ["cut", "copy", "paste"])
    assert.match(instanceBridge, new RegExp(`${command}: \\(\\) => \\(navigator\\.userActivation\\?\\.isActive \\? ipcRenderer\\.invoke\\("flowplan:edit", "${command}"\\)`));
  assert.match(main, /handle\("flowplan:drop-files", \(event, paths\) => void takeFiles\(fileRules\.droppedPaths\(paths\)\)/);
  assert.match(main, /const target = passkeyLinkUrl\(url, ownerOf\(event\.sender\.session\)\?\.server\);\s*if \(!target \|\| Date\.now\(\) - passkeyLinkAt < 2000\) return false;/, "the passkey link: only the calling session's own instance");
  assert.match(main, /handle\("flowplan:open-window", \(event, url\) => void openPageWindow\(ownerOf\(event\.sender\.session\)\?\.id, url\)/, "a window of the calling session's own profile");
  assert.match(main, /const target = profile && instancePageUrl\(url, profile\.server\);\s*if \(!target\) return null;/, "and only a page of its instance");
  // "Desktop-Einstellungen öffnen" (flowplan#1191): only a name of the
  // fixed list crosses, checked in the preload and again in main.js; the
  // page gets nothing back, and the settings channels stay the app's own.
  {
    const appSettings = require(join(root, "settings.js"));
    const listed = JSON.parse(preload.match(/const APP_SETTINGS_SECTIONS = (\[[^\]]*\]);/)[1]);
    assert.deepEqual(listed, Object.keys(appSettings.SECTIONS), "the preload knows the sections of settings.js");
    assert.match(instanceBridge, /openAppSettings: \(section\) => void ipcRenderer\.invoke\("flowplan:open-app-settings", APP_SETTINGS_SECTIONS\.includes\(section\) \? section : ""\)\.catch\(\(\) => \{\}\),/);
    assert.match(main, /handle\("flowplan:open-app-settings", \(_event, section\) => void showSettings\(appSettings\.cleanSection\(section\)\), \{ instance: true \}\);/);
    assert.equal(appSettings.cleanSection("rail"), "rail");
    assert.equal(appSettings.cleanSection("apple-intelligence"), "apple-intelligence");
    for (const bad of ["", "constructor", "__proto__", "toString", "general ", "../x", null, undefined, 1, {}, ["rail"]]) assert.equal(appSettings.cleanSection(bad), "", String(bad));
    const html = readFileSync(join(root, "pages", "settings.html"), "utf8");
    for (const [name, [panel, group]] of Object.entries(appSettings.SECTIONS)) {
      assert.match(html, new RegExp(`<button type="button" data-section="${panel}"`), `${name}: a section of the page`);
      assert.match(html, new RegExp(`<section id="${panel}" class="panel"`), `${name}: its panel`);
      if (group) assert.match(html, new RegExp(`<div class="group" id="${group}" tabindex="-1">`), `${name}: its group`);
    }
    console.log("✔ App-Einstellungen aus der Instanz: nur bekannte Abschnitte");
  }
  // Clearing the cache (#182): the caller's own session, HTTP and code
  // cache only, at most once a minute – never its storage or sign-in.
  assert.match(main, /handle\("flowplan:clear-cache", \(event\) => \(clearAllowed\(event\.sender\.session\) \? webCache\.clearWebCache\(event\.sender\.session\) : false\), \{ instance: true \}\);/);
  assert.doesNotMatch(readFileSync(join(root, "web-cache.js"), "utf8"), /clearStorageData/);
  // Spelling suggestions come from the spell checker in the page, no IPC.
  const spelling = instanceBridge.slice(instanceBridge.indexOf("check:"), instanceBridge.indexOf("addWord:"));
  assert.match(spelling, /webFrame\.isWordMisspelled\(value\)/);
  assert.doesNotMatch(spelling, /ipcRenderer/);
  // Only real drops by the person, after the page's own handlers, with
  // files from the disk – a page cannot make the app read a file.
  const drop = preload.slice(preload.indexOf('window.addEventListener("drop"'));
  assert.match(drop, /if \(event\.defaultPrevented \|\| !event\.isTrusted \|\| !event\.dataTransfer\) return;/);
  assert.match(drop, /webUtils\.getPathForFile\(file\)/);
  assert.match(main, /if \(!frame \|\| frame\.parent\) return false;/, "the main frame only");
  assert.match(main, /return !!owner && instanceFrame\(frame, owner\.server\);/, "of the session's own profile, by the frame's origin");
  // A document with the instance's address but an opaque origin (served
  // with a sandbox policy) is no page of the instance.
  {
    const { instanceFrame } = guards;
    assert.equal(instanceFrame({ url: `${server}/#page=1`, origin: server }, server), true);
    assert.equal(instanceFrame({ url: `${server}/api/files/f1/html?scripts=1`, origin: "null" }, server), false, "opaque origin");
    assert.equal(instanceFrame({ url: `${server}/`, origin: "https://evil.example" }, server), false);
    assert.equal(instanceFrame({ url: "https://evil.example/", origin: server }, server), false);
    assert.equal(instanceFrame({ url: `${server}/`, origin: server }, undefined), false);
    assert.equal(instanceFrame(null, server), false);
    assert.match(main, /instanceFrame\(frame, owner\.server\) && systemAudio\.arming\.take\(contents\.id\)/, "an armed screen: the frame's origin too");
    assert.match(main, /const callFrame = [^;]*instanceFrame\(frame, owner\.server\);/, "a call's screen: the frame's origin too");
    assert.doesNotMatch(main, /isInstancePage\(frame\.url, owner\.server\)/, "no frame is judged by its address alone");
  }
  assert.match(main, /additionalArguments: profile \? \[`--flowplan-instance=\$\{profile\.server\}`/);
  console.log("✔ Kleine Brücke nur auf der eigenen Instanz");
}

// E17: the new rules of the window – links to the browser, pages in their
// own window, words for the dictionary, links flowplan://, dropped files,
// settings – and that nothing of it opens a dialog in the middle of work.
{
  const { instanceOrigin, externalUrl, instancePageUrl, opensOwnWindow, dictionaryWord } = guards;
  assert.equal(instanceOrigin("https://flowplan.example.com/x?y"), "https://flowplan.example.com");
  assert.equal(instanceOrigin("http://localhost:3000"), "http://localhost:3000");
  for (const bad of ["http://flowplan.example.com", "javascript:alert(1)", "file:///etc", "https://u:p@flowplan.example.com", "ftp://x", "", undefined]) assert.equal(instanceOrigin(bad), null, String(bad));
  assert.equal(externalUrl("https://example.org/a"), "https://example.org/a");
  assert.equal(externalUrl("mailto:a@example.org"), "mailto:a@example.org");
  // Phone properties (flowplan#1262): digits and a leading + only.
  assert.equal(externalUrl("tel:+4930123456"), "tel:+4930123456");
  assert.equal(externalUrl("TEL:0301234"), "tel:0301234");
  for (const bad of ["tel:", "tel:12", "tel:+49 30", "tel:123;ext=1", "tel:123?x=1", "tel:javascript:1"]) assert.equal(externalUrl(bad), null, bad);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "flowplan://open", "smb://server/share", "ms-settings:", "vbscript:x", "data:text/html,x", "https://u:p@example.org/", "", 42]) assert.equal(externalUrl(bad), null, String(bad));
  assert.equal(instancePageUrl(`${server}/#page=1`, server), `${server}/#page=1`);
  for (const bad of [`${server}/api/export/x`, "https://evil.example/", `${server.replace("https", "http")}/`, "https://u:p@flowplan.example.com/", "javascript:alert(1)"]) assert.equal(instancePageUrl(bad, server), null, bad);
  assert.equal(instancePageUrl(`${server}/`, undefined), null);
  assert.deepEqual(["new-window", "background-tab", "foreground-tab", "default", "other", "save-to-disk", undefined].map(opensOwnWindow), [true, true, true, false, false, false, false]);
  // An uploaded file never replaces the window (flowplan#928): a window of
  // its own, without preload, JavaScript, windows or navigation of its own.
  const { instanceFileUrl } = guards;
  for (const ok of [`${server}/api/files/0b7c2a8e-4c1d-4e5f-9a6b-1c2d3e4f5a6b`, `${server}/api/files/f1?crop=0.1,0.2`, `${server}/api/share/tok-1/files/f1`, `${server}/api/files/f1/html`, `${server}/api/files/f1/html?scripts=1`, `${server}/api/share/tok-1/files/f1/html?scripts=1`])
    assert.equal(instanceFileUrl(ok, server), ok, ok);
  for (const bad of [`${server}/api/files/f1/html/x`, `${server}/api/files/f1/sheet`, `${server}/api/files/placeholders/x`, `${server}/api/export/x`, `${server}/api/auth/desktop`, `${server}/#page=1`, "https://evil.example/api/files/f1", "https://u:p@flowplan.example.com/api/files/f1", "javascript:alert(1)", 42])
    assert.equal(instanceFileUrl(bad, server), null, String(bad));
  assert.equal(instanceFileUrl(`${server}/api/files/f1`, undefined), null);
  {
    const main = readFileSync(join(root, "main.js"), "utf8");
    const wire = main.slice(main.indexOf("function wireWindow("), main.indexOf("// The marketplace window for the hand-over"));
    assert.match(wire, /if \(instanceFileUrl\(url, origin\(\)\)\) \{\s*fileWindow\(url\);\s*return \{ action: "deny" \};/, "window.open and target=_blank");
    assert.match(wire, /if \(instanceFileUrl\(url, origin\(\)\)\) \{\s*event\.preventDefault\(\);\s*return void fileWindow\(url\);/, "a plain link");
    assert.ok(wire.indexOf("instanceFileUrl(url, origin())") < wire.indexOf("else if (own) w.loadURL(own);"), "before the window would load it");
    // Into the window itself only a page of the instance, never an endpoint.
    assert.doesNotMatch(wire, /w\.loadURL\(url\)/);
    const files = readFileSync(join(root, "file-window.js"), "utf8");
    assert.doesNotMatch(files, /preload:|additionalArguments|shell\./);
    assert.match(files, /javascript: false/);
    assert.match(files, /sandbox: true/);
    assert.match(files, /contextIsolation: true/);
    assert.match(files, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/);
    assert.match(files, /contents\.on\("will-navigate", \(event\) => event\.preventDefault\(\)\);/);
    assert.match(files, /const target = instanceFileUrl\(url, origin\);\s*if \(!target/);
  }
  for (const ok of ["Flowplan", "l'été", "Müller-Lüdenscheidt", "a"]) assert.equal(dictionaryWord(ok), true, ok);
  for (const bad of ["two words", "<b>", "x".repeat(65), "-x", "x-", "1abc", "", null, "a\nb"]) assert.equal(dictionaryWord(bad), false, String(bad));
  const main = readFileSync(join(root, "main.js"), "utf8");
  // A link to an unknown instance asks first; nothing is added or opened before.
  const ask = main.slice(main.indexOf("async function askAddInstance"), main.indexOf("// Files handed to the app"));
  assert.ok(ask.indexOf("dialog.showMessageBox") < ask.indexOf("profiles.addProfile"), "asked before a profile is added");
  assert.match(ask, /if \(response !== 0\) return;/);
  assert.match(ask, /certificate = await checkServerTrusting\(origin\);/, "and only a real Flowplan");
  assert.match(ask, /if \(externalUrl\(url\)\) void shell\.openExternal\(url\);/);
  // Dropped files are checked by name and content and read only after the person said where.
  const take = main.slice(main.indexOf("async function importFiles"), main.indexOf("// ---- Menus ----"));
  assert.ok(take.indexOf("showMessageBox") < take.indexOf("fs.readFileSync"), "confirmed before anything is read");
  assert.match(main, /const verdict = fileRules\.classifyFile\(\{ name, size: stat\.size, head \}\);/);
  // New windows follow the same rules as the main window.
  assert.match(main, /function openPageWindow\(profileId, url, bounds\) \{[\s\S]*?wireWindow\(w, profileId, \{ primary: false \}\);/);
  // The right-click menu hands only http(s) and mailto to the system.
  const menu = readFileSync(join(root, "context-menu.js"), "utf8");
  assert.match(menu, /case "open-link":\s*return externalUrl\(item\.value\) && deps\.openExternal\(item\.value\);/);
  assert.match(menu, /case "add-word":\s*return dictionaryWord\(item\.value\) && /);
  // The instance is asked at its own origin only, with the profile's session.
  const client = readFileSync(join(root, "instance-api.js"), "utf8");
  assert.match(client, /if \(url\.origin !== origin\) throw new ApiError\("server"\);/);
  assert.match(client, /redirect: "error"/);
  assert.doesNotMatch(client, /require\("node:(fs|child_process)"\)|shell\./, "no files, no shell");
  assert.match(main, /createInstanceApi\(\{ origin: profile\.server, fetch: \(url, init\) => ses\.fetch\(url, init\) \}\)/);
  // Settings come in checked, whatever the page or the file says.
  assert.match(main, /writeConfig\(\{ settings: appSettings\.applyPatch\(readConfig\(\), patch, process\.platform, spellSystem\(\)\) \}\);/);
  for (const channel of ["settings-get", "settings-set", "check-updates", "capture-info", "capture-save", "capture-close", "update-state", "update-action"])
    assert.ok(main.includes(`handle("flowplan:${channel}", `), channel);
  assert.doesNotMatch(main, /handle\("flowplan:(settings|capture|update)[a-z-]*",[^\n]*\{ instance: true \}/, "not for the instance");
  // Quick capture's channels answer only the capture window's own page,
  // the screen region only its overlay (guards.js fromWindow).
  const captureChannels = [...main.matchAll(/handle\("flowplan:(capture-[a-z-]+)",/g)].map((m) => m[1]);
  assert.ok(captureChannels.length >= 18, "the capture window's channels");
  for (const channel of captureChannels) assert.match(main, new RegExp(`handle\\("flowplan:${channel}", [^\\n]*captureWindow\\);`), `${channel}: the capture window only`);
  assert.match(main, /const captureWindow = \{ window: \(\) => capture\?\.window\(\) \};/);
  // Where the app keeps its data (#7): only the settings window picks a
  // folder or goes back to the default.
  for (const channel of ["data-folder-choose", "data-folder-default"])
    assert.match(main, new RegExp(`handle\\("flowplan:${channel}", [^\\n]*\\{ window: \\(\\) => settingsWindow \\}\\);`), `${channel}: the settings window only`);
  assert.match(main, /window \? fromWindow\(event\.sender, from, window\(\), defaultPagesDir\)/);
  assert.match(main, /handle\("flowplan:region-done", [\s\S]*?\{ window: \(\) => screenShots\.window\(\) \}\);/);
  const fakeWindow = { webContents: {}, isDestroyed: () => false };
  assert.equal(guards.fromWindow(fakeWindow.webContents, page("capture.html"), fakeWindow, pagesDir), true);
  assert.equal(guards.fromWindow({}, page("capture.html"), fakeWindow, pagesDir), false, "another window of the app");
  assert.equal(guards.fromWindow(fakeWindow.webContents, `${server}/`, fakeWindow, pagesDir), false, "not its own page");
  assert.equal(guards.fromWindow(fakeWindow.webContents, page("capture.html"), null, pagesDir), false, "no window");
  // Its session is its own and in memory; the microphone alone for it.
  const captureSource = readFileSync(join(root, "capture.js"), "utf8");
  assert.match(captureSource, /const PARTITION = "flowplan-capture";/, "not persisted, not a profile's");
  assert.match(captureSource, /capturePermissionAllowed\(permission, details, !!window && wc === window\.webContents && deps\.isOwnPage\(wc\.getURL\(\)\)\)/);
  // Links on the clipboard are previewed by the instance, never fetched here.
  assert.doesNotMatch(captureSource, /\bfetch\(|net\.request|https?\.get\(/, "no requests of its own");
  // The page keeps its strict CSP; the instance's words (chips, headings and
  // tags of "#", Flowplan #1122) are text, never markup; places only as
  // custom properties through the CSSOM.
  const captureHtml = readFileSync(join(pagesDir, "capture.html"), "utf8");
  assert.ok(captureHtml.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self'; media-src 'self' blob:; style-src 'self'; script-src 'self'" />`), "capture.html: the CSP as before");
  assert.doesNotMatch(captureHtml, /<script(?![^>]*\ssrc=)|\sstyle=|\son[a-z]+=/i, "capture.html: no inline script, style or handler");
  assert.match(captureHtml, /<script src="\.\.\/capture-hash\.js"><\/script>\s*<script src="\.\.\/clock\.js"><\/script>\s*<script src="capture-page\.js"><\/script>/);
  const capturePage = readFileSync(join(pagesDir, "capture-page.js"), "utf8");
  const hashSource = readFileSync(join(root, "capture-hash.js"), "utf8");
  // clock.js (flowplan#1276): plain functions for the pages too.
  const clockSource = readFileSync(join(root, "clock.js"), "utf8");
  assert.doesNotMatch(clockSource, /\bdocument\.|\bwindow\.(?!flowplanClock|FlowplanDesktop)|require\(/, "clock.js: plain functions");
  for (const [name, source] of [["capture-page.js", capturePage], ["capture-hash.js", hashSource], ["clock.js", clockSource]]) {
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment|document\.write|setAttribute\("style"|\beval\(|new Function/, `${name}: text only`);
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket/, `${name}: no requests of its own`);
  }
  for (const [use] of capturePage.matchAll(/\.style\b[^;]*/g)) assert.match(use, /^\.style\.setProperty\("--[a-z-]+", /, `capture-page.js: custom properties only (${use})`);
  assert.doesNotMatch(hashSource, /\bdocument\b|\bwindow\.(?!flowplan)/, "capture-hash.js: plain functions");
  assert.match(capturePage, /const name = document\.createElement\("span"\);\s*name\.textContent = item\.label;/, "a heading or tag as text");
  assert.match(capturePage, /mirror\.replaceChildren\(document\.createTextNode\(text\.value\.slice\(0, hashState\.token\.start\)\), mark\);/, "the mirror holds the text as text");
  // The queue is written with the system's key store when there is one.
  assert.match(main, /safeStorage\.encryptString/);
  assert.match(main, /getSelectedStorageBackend\?\.\(\) === "basic_text"\) return \{ available: false \}/, "Linux without a key store counts as none");
  // Updates never open a dialog (no surprise popups while typing); a check
  // from the menu answers in a system notification.
  const updatesSource = readFileSync(join(root, "updates.js"), "utf8");
  assert.doesNotMatch(updatesSource, /showMessageBox|showErrorBox|\bdialog\./);
  // A Windows ZIP copy never downloads, installs or restarts into the setup (#6).
  assert.match(updatesSource, /kind = installKind\(\);\s*const install = canInstall\(kind\);\s*updater\.autoDownload = install;\s*updater\.autoInstallOnAppQuit = install;/);
  assert.match(updatesSource, /if \(!updater \|\| state\.phase !== "ready" \|\| !canInstall\(kind\)\) return false;/);
  assert.equal((updatesSource.match(/quitAndInstall|downloadUpdate\(/g) || []).length, 1, "one install only (install(), for the button and the start window)");
  // The start window installs only what splashAtStart() allows, after the
  // updater confirmed the downloaded file, and only a copy that installs itself.
  assert.match(updatesSource, /if \(!splashAtStart\(\{ pending: config\.updatePending, current, kind: installKind\(\), managed: !!managedBy\(\), beta: betaOn\(\) \}\)\) return false;/);
  // Betas (pre-releases) only with "Beta-Versionen erhalten": electron-updater
  // gets allowPrerelease from the setting alone (it would turn it on by
  // itself on an installed beta), before any listener or check, and a
  // downgrade is never allowed – also after a mirror's channel is set.
  assert.match(updatesSource, /function applyChannel\(\) \{\s*if \(!updater\) return;\s*Object\.assign\(updater, channelOptions\(\{ beta: betaOn\(\) \}\)\);/);
  assert.match(updatesSource, /updater\.autoInstallOnAppQuit = install;\s*\/\/ [^\n]*\n\s*applyChannel\(\);\s*const notesFor/, "set in prepare(), before the first check");
  assert.match(updatesSource, /const channelOptions = \(\{ beta = false \} = \{\}\) => \(\{ allowPrerelease: beta === true, allowDowngrade: false \}\);/);
  assert.doesNotMatch(updatesSource, /allowDowngrade\s*=\s*true|allowPrerelease\s*=\s*true/);
  // One exception: "Zur stabilen Version zurück" – one check with
  // downgrades, only in backToStable(), only after the settings page's
  // question (main.js), the automatic options back right after it.
  assert.equal((updatesSource.match(/allowDowngrade: true/g) || []).length, 1, "a downgrade in one place only");
  assert.match(updatesSource, /const stableOptions = \(\) => \(\{ allowPrerelease: false, allowDowngrade: true \}\);/);
  assert.equal((updatesSource.match(/stableOptions\(\)/g) || []).length, 2, "defined and used once");
  assert.match(updatesSource, /async function backToStable\([^)]*\) \{[\s\S]*?Object\.assign\(updater, stableOptions\(\)\);\s*let result = null;\s*try \{\s*result = await updater\.checkForUpdates\(\);\s*\} finally \{\s*applyChannel\(\);\s*\}/, "downgrades off again after that one check");
  assert.match(updatesSource, /const check = \(\) => \{\s*if \(toStable\) return;/, "no automatic check meanwhile");
  assert.match(updatesSource, /\/\/ Going back to the stable version checks by itself \(backToStable\(\)\)\.\s*if \(toStable\) return;\s*dispatch\(\{ type: "check", manual: false \}\);\s*ask\(\);/);
  assert.equal((main.match(/updates\.backToStable\(/g) || []).length, 1, "only from the settings page's question");
  assert.match(main, /const \{ response \} = await \(parent \? dialog\.showMessageBox\(parent, options\) : dialog\.showMessageBox\(options\)\);\s*if \(response !== 0\) return publicSettings\(\);\s*await updates\.backToStable\(\{ setBeta: \(on\) => changeSettings\(\{ betaUpdates: on \}\) \}\);/);
  assert.match(main, /handle\("flowplan:back-to-stable", \(\) => backToStable\(\), \{ window: \(\) => settingsWindow \}\);/, "the settings window alone");
  assert.match(updatesSource, /if \(!offer \|\| \["checking", "downloading", "ready"\]\.includes\(stableRun\.phase\) \|\| restarting\) return offer;/, "only on a beta, once at a time");
  assert.match(updatesSource, /if \(updater\.channel !== channel[^\n]*\) updater\.channel = channel;\s*updater\.allowDowngrade = false;/, "a channel turns downgrades on in electron-updater: off again");
  assert.match(updatesSource, /updater\.on\("update-available", \(info\) => \{\s*if \(!wanted\(info\.version, betaOn\(\)\)\) return dispatch\(\{ type: "not-available" \}\);/, "a beta found after switching off is not offered");
  assert.match(updatesSource, /const keep = wanted\(info\.version, betaOn\(\)\);\s*updater\.autoInstallOnAppQuit = install && keep;/);
  // The setting reaches the updater from both places that set it up, and a
  // change checks again.
  assert.equal((main.match(/betaUpdates: \(\) => settings\(\)\.betaUpdates/g) || []).length, 2, "installAtStart and setupUpdates");
  assert.match(main, /if \(next\.betaUpdates !== before\.betaUpdates\) updates\.betaChanged\(\);/);
  assert.match(updatesSource, /function betaChanged\(\) \{[\s\S]*?applyChannel\(\);[\s\S]*?dispatch\(\{ type: "check", manual: false \}\);\s*ask\(\);\s*\}/);
  assert.match(updatesSource, /if \(found && state\.phase === "ready" && canInstall\(kind\)\) \{/);
  assert.match(updatesSource, /async function installAtStart\(options = \{\}\) \{\s*deps = \{ \.\.\.deps, \.\.\.options \};\s*const \{ app \} = electron\(\);\s*if \(!app\.isPackaged \|\| managedBy\(\)\) return false;/, "never for npm start or a package manager");
  // The button restarts only after the windows closed (unsaved work keeps them).
  assert.match(updatesSource, /if \(!\(await deps\.closeWindows\(\)\)\) \{/);
  assert.match(main, /w\.webContents\.once\("will-prevent-unload", onPrevented\);/, "a page's beforeunload stops the restart");
  assert.doesNotMatch(main, /will-prevent-unload", \(event\) => event\.preventDefault\(\)/, "never overridden");
  // The button and the card never take the focus; the splash has no bridge.
  assert.doesNotMatch(updatesSource, /view\.webContents\.focus\(\)|\.view\.webContents\.focus|showInactive|\.focus\(\{/);
  assert.match(updatesSource, /webPreferences: \{ contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false \},\n  \}\);/, "the start window: no preload");
  // Each update page gets only its own state, and only its own clicks count.
  assert.match(main, /handle\("flowplan:update-state", \(event\) => updates\.pageState\(event\.sender\)\);/);
  assert.match(main, /handle\("flowplan:update-action", \(event, id\) => updates\.act\(String\(id\), event\.sender\)\);/);
  assert.match(main, /handle\("flowplan:update-size", \(event, width, tip\) => updates\.resize\(Number\(width\), event\.sender, tip && typeof tip === "object" \? \{ width: Number\(tip\.width\), height: Number\(tip\.height\) \} : null\)\);/);
  assert.match(updatesSource, /function resize\(width, sender, tipSize = null\) \{\s*if \(!corner \|\| sender !== corner\.view\.webContents\) return;/, "only the corner's own page sizes it");
  assert.match(updatesSource, /const TIP_MAX = \{ width: 320, height: 200 \};/, "the open tip has a ceiling");
  assert.match(updatesSource, /const PILL_MAX = 360;/);
  assert.match(updatesSource, /if \(!corner \|\| sender !== corner\.view\.webContents \|\| !\["update", "retry", "dismiss", "page"\]\.includes\(id\)\) return;/, "the pill's clicks: three and the focus back, from its own page");
  // A check someone asked for answers in the pill – a system notification
  // only without a window to be seen; automatic checks say nothing.
  assert.match(updatesSource, /if \(!target \|\| target\.isDestroyed\(\) \|\| !target\.isVisible\(\) \|\| target\.isMinimized\(\)\) \{\s*said = notice\(/);
  assert.equal((updatesSource.match(/deps\.notify\(/g) || []).length, 2, "that fallback and unsaved work only");
  assert.match(updatesSource, /\} else if \(ANSWERS\.has\(state\.phase\)\) \{\s*setPill\(pill\(state, \{ translate: t, current \}\)\);/);
  // sign-in.js handles flowplan://sign-in only, deep-links.js the rest.
  const signIn = readFileSync(join(root, "sign-in.js"), "utf8");
  assert.match(signIn, /if \(!isSignInLink\(link\)\) return;/);
  console.log("✔ Kontextmenü, Links, Fenster, Dateien und Einstellungen geprüft");
}

// E16: notifications ask only the profile's own instance with its own session
// and a click opens only an address of that instance.
{
  const own = "https://flowplan.example.com";
  assert.equal(notifications.targetUrl("/#page=a&row=b", own), `${own}/#page=a&row=b`);
  for (const url of ["https://evil.example/", "//evil.example/", "javascript:alert(1)", "file:///etc/passwd", `https://x:y@flowplan.example.com/`, "http://flowplan.example.com/"])
    assert.equal(notifications.targetUrl(url, own), `${own}/`, url);
  const notifier = readFileSync(join(root, "notifier.js"), "utf8");
  assert.match(notifier, /new URL\("\/api\/notifications", profile\.server\)/, "the profile's own instance");
  assert.match(notifier, /deps\.sessionFor\(profile\)\.fetch\(/, "with the profile's own session");
  assert.match(notifier, /redirect: "error"/, "no redirects elsewhere");
  assert.doesNotMatch(notifier, /require\("node:(fs|child_process)"\)|shell\./, "no files, no shell");
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /const target = notificationRules\.targetUrl\(url, profile\.server\);/, "a click is checked");
  assert.match(main, /const asked = target && sameOriginAs\(target, origin\) \? target : null;\n\s*void loadInstance\(mainTarget\(\), \(start && offlineCopy\?\.startUrl\(activeProfile\(\), asked\)\) \|\| asked \|\| origin\);/, "and checked again before loading (the offline start: offline-pages.startUrl, the instance's own page only)");
  // Nothing from the server is trusted unchecked.
  const feed = notifications.cleanFeed({ unread: "9", notifications: [{ id: "a", text: { toString: () => "x" }, url: ["/"], push: 1 }] });
  assert.deepEqual(feed, { unread: 0, quiet: false, actionsApi: false, notifications: [{ id: "a", text: "", detail: "", url: "", createdAt: null, read: false, push: false, kind: "", subtype: "", actions: null }] });
  // Only the known buttons (POST /api/notifications/action); never an approval.
  assert.deepEqual(notifications.cleanFeed({ notifications: [{ id: "a", actions: ["read", "approve", "reject", { toString: () => "done" }, "read"] }] }).notifications[0].actions, ["read"]);
  assert.equal(notifications.cleanFeed({ quiet: "yes" }).quiet, false, "only true silences");
  console.log("✔ Mitteilungen nur von der eigenen Instanz");
}

// E2/E7: what may open inside the window.
{
  const identityHosts = new Set(["login.idp.example"]);
  const options = { server, pagesDir, identityHosts };
  assert.equal(allowedInWindow(`${server}/api/auth/x`, options), true, "the instance's sign-in");
  assert.equal(allowedInWindow(`${server}/some/page`, options), true);
  assert.equal(allowedInWindow("https://evil.example/api/auth/x", options), false, "/api/auth/ elsewhere");
  assert.equal(allowedInWindow("https://evil.example/", options), false);
  assert.equal(allowedInWindow(`https://evil.example/${server}/api/auth/x`, options), false);
  assert.equal(allowedInWindow("https://login.idp.example/authorize", options), true, "the identity provider");
  assert.equal(allowedInWindow("https://login.idp.example.evil.example/", options), false);
  assert.equal(allowedInWindow(page("setup.html"), options), true, "the app's own pages");
  assert.equal(allowedInWindow(pathToFileURL(join(root, "package.json")).href, options), false, "other files");
  assert.equal(allowedInWindow("file:///etc/passwd", options), false);
  assert.equal(allowedInWindow(`${server}/x`, { ...options, server: undefined }), false, "no server, no instance");
  assert.equal(allowedInWindow("not a url", options), false);
  // Only redirects from the instance's sign-in add identity hosts.
  assert.equal(isSignInRedirect(`${server}/api/auth/login`, server), true);
  assert.equal(isSignInRedirect(`${server}/share/x`, server), false);
  assert.equal(isSignInRedirect("https://evil.example/api/auth/login", server), false);
  console.log("✔ Navigation im Fenster");
}

// E14: profiles – one session per profile, only the active profile's
// instance in the window, nothing from config.json trusted unchecked.
{
  const work = "https://flowplan.company.example";
  const own = "https://notes.example";
  // An older config with one address becomes the first profile and keeps the
  // default session (its sign-in and offline copy stay).
  const migrated = profiles.loadProfiles({ server: work, window: { width: 900 } });
  assert.deepEqual(migrated, { profiles: [{ id: "main", name: "flowplan.company.example", server: work, legacy: true }], activeProfile: "main" });
  assert.equal(profiles.partitionFor(migrated.profiles[0]), null, "the migrated profile uses the default session");
  assert.deepEqual(profiles.loadProfiles({}), { profiles: [], activeProfile: null });
  assert.deepEqual(profiles.loadProfiles({ server: "javascript:alert(1)" }).profiles, [], "only http(s) addresses");
  assert.deepEqual(profiles.loadProfiles({ server: `${work}/path` }).profiles, [], "only an origin, as saved by the app");
  // New profiles get their own persistent partition, derived from the id.
  let state = migrated;
  let added;
  ({ state, profile: added } = profiles.addProfile(state, { name: "  Privat\n ", server: own }, "abc123"));
  assert.equal(added.name, "Privat", "one line, trimmed");
  assert.equal(state.activeProfile, "abc123", "a new profile becomes active");
  assert.equal(profiles.partitionFor(added), "persist:profile-abc123");
  ({ state } = profiles.addProfile(state, { name: "", server: own }, "abc123"));
  assert.equal(new Set(state.profiles.map((p) => p.id)).size, 3, "ids stay unique");
  assert.equal(state.profiles[2].name, "notes.example", "no name: the host");
  const partitions = state.profiles.map((p) => profiles.partitionFor(p));
  assert.equal(new Set(partitions).size, partitions.length, "no two profiles share a session – also on the same instance");
  // config.json is checked again: a partition or legacy flag cannot be
  // smuggled in, ids are plain, and only one profile owns the default session.
  const loaded = profiles.loadProfiles({
    profiles: [
      { id: "a1", name: "A", server: work, legacy: true },
      { id: "b2", name: "B", server: own, legacy: true, partition: "persist:profile-a1" },
      { id: "../x", name: "C", server: own },
      { id: "a1", name: "Duplicate", server: own },
      { id: "c3", name: "D", server: "file:///etc/passwd" },
      { id: "d4", name: "E\u0000\u2028x", server: own },
      null,
    ],
    activeProfile: "nope",
  });
  assert.deepEqual(loaded.profiles.map((p) => p.id), ["a1", "b2", "d4"]);
  assert.equal(profiles.partitionFor(loaded.profiles[0]), null);
  assert.equal(profiles.partitionFor(loaded.profiles[1]), "persist:profile-b2", "the partition comes from the id, not the file");
  assert.equal(loaded.profiles[2].name, "E x", "no control characters in menus");
  assert.equal(loaded.activeProfile, "a1", "an unknown active profile falls back to the first");
  assert.throws(() => profiles.partitionFor({ id: "../../x" }));
  assert.throws(() => profiles.addProfile(state, { name: "x", server: "file:///etc/passwd" }));
  assert.equal(profiles.cleanName("x".repeat(500), own).length, 60);
  // Navigation stays with the active profile's instance: the other profile's
  // address – and its identity provider – go to the browser.
  const active = profiles.activeOf(state);
  const optionsFor = (profile, hosts = new Set()) => ({ server: profile.server, pagesDir, identityHosts: hosts });
  const workHosts = new Set(["login.idp.example"]);
  assert.equal(allowedInWindow(`${own}/x`, optionsFor(active)), true);
  assert.equal(allowedInWindow(`${work}/x`, optionsFor(active)), false, "another profile's instance is not in this window");
  assert.equal(allowedInWindow("https://login.idp.example/authorize", optionsFor(active)), false, "identity hosts stay with their profile");
  assert.equal(allowedInWindow("https://login.idp.example/authorize", optionsFor(migrated.profiles[0], workHosts)), true);
  assert.equal(permissionAllowed("notifications", {}, false), false, "a session outside its active profile gets no permissions");
  // Switching, removing and the command line only reach saved profiles.
  assert.equal(profiles.nextProfile(state).id, "main", "next wraps around");
  assert.equal(profiles.profileFromArgs(state, ["app", "--profile=abc123"]).id, "abc123");
  assert.equal(profiles.profileFromArgs(state, ["app", "--profile=privat"]).id, "abc123", "by name too");
  assert.equal(profiles.profileFromArgs(state, ["app", `--profile=${own}`]), null, "never a new address");
  assert.equal(profiles.profileFromArgs(state, ["app"]), null);
  const removedId = state.activeProfile;
  const removed = profiles.removeProfile(state, removedId);
  assert.equal(removed.profiles.length, 2);
  assert.equal(removed.activeProfile, "abc123", "the active one moves to its neighbour");
  assert.ok(!removed.profiles.some((p) => p.id === removedId));
  assert.deepEqual(profiles.removeProfile({ profiles: [added], activeProfile: added.id }, added.id), { profiles: [], activeProfile: null });
  assert.throws(() => profiles.renameProfile(state, "unknown", "x"));
  assert.equal(profiles.renameProfile(state, "main", "Arbeit").profiles[0].name, "Arbeit");
  // What is written back: no unknown fields, the active address mirrored
  // for older versions.
  assert.deepEqual(profiles.toConfig(loaded), {
    profiles: [
      { id: "a1", name: "A", server: work, legacy: true },
      { id: "b2", name: "B", server: own },
      { id: "d4", name: "E x", server: own },
    ],
    activeProfile: "a1",
    server: work,
  });
  assert.equal(profiles.profileLabel({ name: "Arbeit", server: work }), "Arbeit – flowplan.company.example");
  // main.js: every window gets the partition of its profile, navigation and
  // permissions ask the window's profile, a switch forgets pending sign-ins,
  // and the profile channels go through the guarded handle() like the rest.
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /partition \? \{ partition \} : \{\}/);
  assert.match(main, /allowedInWindow\(url, \{ server: origin\(\)/);
  assert.match(main, /owner\.id === state\.activeProfile && sameOriginAs\(wc\.getURL\(\), owner\.server\)/);
  assert.match(main, /signIn\.reset\(\)/);
  for (const channel of ["get-profiles", "add-profile", "rename-profile", "remove-profile", "switch-profile", "show-profiles", "new-profile"])
    assert.match(main, new RegExp(`handle\\("flowplan:${channel}"`), channel);
  assert.doesNotMatch(main, /flowplan:set-server/, "addresses only come in as checked profiles");
  console.log("✔ Profile getrennt");
}

// E3: permissions of the instance.
{
  const from = true;
  assert.equal(permissionAllowed("notifications", {}, from), true);
  assert.equal(permissionAllowed("clipboard-read", {}, from), true);
  assert.equal(permissionAllowed("media", { mediaTypes: ["audio"] }, from), true, "microphone for voice notes");
  // Calls (flowplan#955): the camera for the instance's main frame only.
  assert.equal(permissionAllowed("media", { mediaTypes: ["video"], isMainFrame: true }, from), true, "the camera for a call");
  assert.equal(permissionAllowed("media", { mediaTypes: ["audio", "video"], isMainFrame: true }, from), true);
  assert.equal(permissionAllowed("media", { mediaTypes: ["video"] }, from), false, "no camera for a frame inside a page");
  assert.equal(permissionAllowed("media", { mediaTypes: ["audio", "video"], isMainFrame: false }, from), false);
  assert.equal(permissionAllowed("media", { mediaTypes: ["video", "video", "audio"], isMainFrame: true }, from), false);
  assert.equal(permissionAllowed("media", { mediaTypes: ["video", "midi"], isMainFrame: true }, from), false);
  assert.equal(permissionAllowed("media", { mediaTypes: [] }, from), false);
  assert.equal(permissionAllowed("media", {}, from), false);
  assert.equal(permissionAllowed("display-capture", {}, from), false, "no screen for a frame inside a page");
  assert.equal(permissionAllowed("display-capture", {}, from, { systemAudioArmed: false }), false, "no screen unless armed or the main frame");
  assert.equal(permissionAllowed("display-capture", {}, from, { systemAudioArmed: true }), true, "the one armed request for system audio (#199)");
  assert.equal(permissionAllowed("display-capture", { isMainFrame: true }, from), true, "a call's screen – main.js asks which (screen-picker.js)");
  assert.equal(permissionAllowed("display-capture", { isMainFrame: true }, false), false, "never outside the instance");
  assert.equal(permissionAllowed("display-capture", {}, false, { systemAudioArmed: true }), false, "never outside the instance");
  assert.equal(permissionAllowed("media", { mediaTypes: ["video"] }, from, { systemAudioArmed: true }), false, "arming is no camera");
  assert.equal(permissionAllowed("geolocation", {}, from), false);
  assert.equal(permissionAllowed("media", { mediaTypes: ["audio"] }, false), false, "only the instance");
  assert.equal(permissionAllowed("notifications", {}, false), false);
  // Persistent storage for the offline copy (#417): asked and checked only
  // for the active profile's own instance; other checks keep Electron's answer.
  assert.equal(permissionAllowed("persistent-storage", {}, from), true);
  assert.equal(permissionAllowed("persistent-storage", {}, false), false, "not for other sites");
  assert.equal(permissionCheckAllowed("persistent-storage", true), true);
  assert.equal(permissionCheckAllowed("persistent-storage", false), false, "the check refuses other sites too");
  assert.equal(permissionCheckAllowed("persistent-storage", undefined), false);
  assert.equal(permissionCheckAllowed("notifications", false), true, "other checks unchanged; their requests decide");
  const mainSource = readFileSync(join(root, "main.js"), "utf8");
  assert.match(mainSource, /ses\.setPermissionCheckHandler\(\(wc, permission, requestingOrigin\) =>/);
  assert.match(mainSource, /owner\.id === state\.activeProfile && sameOriginAs\(requestingOrigin, owner\.server\)/);
  console.log("✔ Berechtigungen");
}

// System audio for meeting notes (#199): only the main frame of the
// profile's own instance may arm a window; the bridge gets it in both
// variants (with and without Apple's model); the Mac build says why it
// records audio.
{
  const systemAudio = require("../system-audio.js");
  const may = (frameUrl, isMainFrame = true, origin = server) => systemAudio.mayArm({ frameUrl, isMainFrame, origin }, isInstancePage);
  assert.equal(may(`${server}/meet/abc`), true);
  assert.equal(may(`${server}/meet/abc`, false), false, "not from a frame inside the page");
  assert.equal(may("https://evil.example/meet"), false, "another origin");
  assert.equal(may("https://flowplan.example.com.evil.example/"), false);
  assert.equal(may("http://flowplan.example.com/"), false, "http of the same host");
  assert.equal(may(page("settings.html")), false, "not the app's own pages");
  assert.equal(may(`${server}/`, true, null), false, "a session without a profile");
  assert.equal(may(undefined), false, "a frame that is gone");
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  const armAt = preload.indexOf("bridge.armSystemAudio =");
  const capAt = preload.indexOf("bridge.systemAudio =");
  const split = preload.indexOf("func: (bridge, raw, clockNow) => {");
  assert.ok(armAt > 0 && capAt > 0 && split > armAt && split > capAt, "on the bridge before it is exposed – with and without `ai`");
  assert.ok(preload.indexOf('ipcRenderer.sendSync("flowplan:system-audio")') > preload.indexOf("location.origin === instance"), "on the instance's pages only");
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /handle\("flowplan:system-audio-arm", \(event\) => armSystemAudio\(event\), \{ instance: true \}\);/, "an instance channel");
  assert.match(main, /ipcMain\.on\("flowplan:system-audio", \(event\) => \{\s*let value = null;\s*try \{\s*if \(fromOwnInstance\(event\)\) value = systemAudioCapability\(\);/, "the capability for the instance alone");
  assert.match(main, /setDisplayMediaRequestHandler\(\(request, callback\) => answerDisplayMedia/);
  assert.doesNotMatch(main, /useSystemPicker/, "no picker of the system for unarmed requests either");
  assert.doesNotMatch(main, /appendSwitch\("enable-features"/, "Electron 45 needs no feature switch for loopback");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const info = pkg.build.mac.extendInfo;
  assert.match(info.NSMicrophoneUsageDescription, /meeting notes, and calls|meeting notes and calls/);
  assert.match(info.NSAudioCaptureUsageDescription, /meeting notes/, "macOS 14.2+: the CoreAudio tap needs it");
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt_PT", "pt_BR", "ru", "zh_CN", "zh_TW"]) {
    const text = readFileSync(join(root, "build", "mac-locales", `${lang}.lproj`, "InfoPlist.strings"), "utf8");
    for (const key of ["NSMicrophoneUsageDescription", "NSAudioCaptureUsageDescription"]) assert.match(text, new RegExp(`^"${key}" = "[^"]+";$`, "m"), `${lang}: ${key}`);
  }
  assert.ok(pkg.build.mac.extraResources.some((r) => r.from === "build/mac-locales"), "the translations are in the app");
  const entitlements = readFileSync(join(root, "build", "entitlements.mac.plist"), "utf8");
  assert.match(entitlements, /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/, "the microphone under the hardened runtime");
  // Calls (flowplan#955): the camera under the hardened runtime, with its purpose text.
  assert.match(entitlements, /<key>com\.apple\.security\.device\.camera<\/key>\s*<true\/>/, "the camera for calls");
  assert.match(info.NSCameraUsageDescription, /calls/);
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt_PT", "pt_BR", "ru", "zh_CN", "zh_TW"])
    assert.match(readFileSync(join(root, "build", "mac-locales", `${lang}.lproj`, "InfoPlist.strings"), "utf8"), /^"NSCameraUsageDescription" = "[^"]+";$/m, `${lang}: NSCameraUsageDescription`);
  console.log("✔ Systemton nur für die eigene Instanz");
}

// E5/E8: the update source.
{
  assert.equal(updateFeedUrl("https://mirror.example/flowplan/"), "https://mirror.example/flowplan/");
  assert.equal(updateFeedUrl("http://mirror.example/flowplan/"), null, "http is refused");
  assert.equal(updateFeedUrl("http://evil.example/"), null);
  assert.equal(updateFeedUrl("ftp://mirror.example/"), null);
  assert.equal(updateFeedUrl("file:///tmp/feed/"), null);
  assert.equal(updateFeedUrl("not a url"), null);
  assert.equal(updateFeedUrl(""), null);
  assert.equal(updateFeedUrl(undefined), null);
  assert.equal(updateFeedUrl("http://127.0.0.1:4321/"), "http://127.0.0.1:4321/", "loopback for test/update.mjs");
  assert.equal(updateFeedUrl("http://localhost:4321/"), "http://localhost:4321/");
  // updates.js names the source; outside Electron it still loads.
  const { feed } = require("../updates.js");
  assert.equal(feed({ FLOWPLAN_UPDATE_URL: "http://evil.example/" }).url, null);
  assert.equal(feed({ FLOWPLAN_UPDATE_URL: "http://evil.example/" }).ignored, "http://evil.example/");
  assert.equal(feed({ FLOWPLAN_UPDATE_URL: "https://mirror.example/f/" }).url, "https://mirror.example/f/");
  assert.match(feed({}).label, /github\.com\/yannicschuller\/flowplan-desktop/);
  console.log("✔ Updatequelle nur https");
}

// E10: what the health check says.
{
  assert.equal(classifyHealth({ status: 200, contentType: "application/json", data: { service: "flowplan" } }), "ok");
  assert.equal(classifyHealth({ status: 503, contentType: "application/json", data: { service: "flowplan", status: "degraded" } }), "ok", "a degraded Flowplan is still Flowplan");
  assert.equal(classifyHealth({ status: 200, data: { checks: { database: "ok" }, searchBacklog: 0 } }), "ok", "older versions");
  assert.equal(classifyHealth({ status: 401, contentType: "text/html", data: null }), "proxy-auth");
  assert.equal(classifyHealth({ status: 403, data: null }), "proxy-auth");
  assert.equal(classifyHealth({ status: 407, data: null }), "proxy-auth");
  assert.equal(classifyHealth({ status: 502, contentType: "text/html", data: null }), "error");
  assert.equal(classifyHealth({ status: 404, data: null }), "error");
  assert.equal(classifyHealth({ status: 200, contentType: "text/html; charset=utf-8", data: null }), "html");
  assert.equal(classifyHealth({ status: 200, contentType: "application/json", data: { status: "ok" } }), "other");
  console.log("✔ Antworten des Servers unterschieden");
}

// E9: words in eleven languages, English otherwise.
{
  assert.equal(strings.pickLocale("de-CH"), "de");
  assert.equal(strings.pickLocale("fr_CA"), "fr");
  assert.equal(strings.pickLocale("en-US"), "en");
  assert.equal(strings.pickLocale("it-IT"), "en");
  assert.equal(strings.pickLocale("pl-PL"), "pl");
  assert.equal(strings.pickLocale("ru_RU"), "ru");
  // One neutral Spanish for Spain and Latin America.
  for (const value of ["es", "es-ES", "es_419", "es-MX", "es-AR", "es-US"]) assert.equal(strings.pickLocale(value), "es", value);
  assert.equal(strings.tagOf("es"), "es");
  // Standard Hindi in Devanagari.
  for (const value of ["hi", "hi-IN", "hi_IN"]) assert.equal(strings.pickLocale(value), "hi", value);
  assert.equal(strings.tagOf("hi"), "hi");
  // Brazilian Portuguese its own; every other Portuguese the European one.
  for (const value of ["pt", "pt-PT", "pt_PT", "pt-AO", "pt-MZ"]) assert.equal(strings.pickLocale(value), "pt", value);
  for (const value of ["pt-BR", "pt_BR", "pt-br"]) assert.equal(strings.pickLocale(value), "pt-BR", value);
  assert.equal(strings.tagOf("pt"), "pt-PT");
  assert.equal(strings.tagOf("pt-BR"), "pt-BR");
  // Chromium makes "pt-BR" of a bare "pt", which Linux in Portugal names first.
  assert.equal(strings.systemLocale("pt-BR", ["pt-BR", "pt"]), "pt-BR");
  assert.equal(strings.systemLocale("pt-BR", ["pt", "pt-BR", "en"]), "pt");
  assert.equal(strings.systemLocale("pt-BR", []), "pt-BR");
  assert.equal(strings.systemLocale("pt-PT", ["pt-AO", "pt"]), "pt-PT");
  assert.equal(strings.systemLocale("en-US", ["en-US", "pt"]), "en-US");
  assert.equal(strings.pickLocale(undefined), "en");
  // Simplified Chinese; Traditional Chinese (Taiwan, Hong Kong, Macau) its own.
  for (const value of ["zh", "zh-CN", "zh_CN", "zh-Hans", "zh-Hans-CN", "zh-SG", "zh-Hans-HK"]) assert.equal(strings.pickLocale(value), "zh", value);
  for (const value of ["zh-TW", "zh_HK", "zh-MO", "zh-Hant", "zh-Hant-TW", "zh-Hant-HK", "zh_TW"]) assert.equal(strings.pickLocale(value), "zh-Hant", value);
  assert.equal(strings.tagOf("zh-Hant"), "zh-Hant");
  assert.deepEqual(strings.LOCALES, ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]);
  // The catalogues (locales/*.json, edited by translate.flowplan.org): flat
  // { "area.key": "text" }, written as JSON.stringify(…, null, 2) + "\n".
  const localesDir = join(root, "locales");
  const catalogues = {};
  for (const lang of strings.LOCALES) {
    const raw = readFileSync(join(localesDir, `${lang}.json`), "utf8");
    const parsed = JSON.parse(raw);
    assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed), `${lang}.json: an object`);
    for (const [key, text] of Object.entries(parsed)) assert.equal(typeof text, "string", `${lang}.json: ${key} is text`);
    assert.equal(raw, JSON.stringify(parsed, null, 2) + "\n", `${lang}.json: formatted with two spaces and a final newline`);
    catalogues[lang] = parsed;
  }
  assert.deepEqual(strings.CATALOGUES, catalogues, "strings.js reads the catalogues");
  const enKeys = Object.keys(catalogues.en);
  assert.ok(enKeys.length > 300, "English has the words");
  // German (written first) and English (the source of translations): the same
  // keys in the same order, none empty.
  assert.deepEqual(Object.keys(catalogues.de), enKeys, "de.json and en.json: the same keys in the same order");
  for (const lang of ["de", "en"]) for (const key of enKeys) assert.ok(catalogues[lang][key].trim(), `${lang}.json: ${key} is not empty`);
  // The other languages: no key that English does not have, and in English's
  // order; a missing or empty text falls back to English.
  for (const lang of ["es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]) {
    const keys = Object.keys(catalogues[lang]);
    for (const key of keys) assert.ok(Object.hasOwn(catalogues.en, key), `${lang}.json: ${key} is not in en.json`);
    assert.deepEqual(keys, enKeys.filter((key) => Object.hasOwn(catalogues[lang], key)), `${lang}.json: in the order of en.json`);
    const missing = enKeys.filter((key) => !catalogues[lang][key]?.trim());
    if (missing.length) console.log(`  ${lang}.json: ${missing.length} texts in English (${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ", …" : ""})`);
  }
  strings.setLocale("fr");
  const sample = enKeys.find((key) => catalogues.fr[key]);
  assert.equal(strings.t(sample), catalogues.fr[sample]);
  // Every language has English's {0} placeholders.
  const placeholders = (text) => (text.match(/\{\d+\}/g) || []).sort().join();
  for (const lang of strings.LOCALES)
    for (const [key, text] of Object.entries(catalogues[lang])) if (text) assert.equal(placeholders(text), placeholders(catalogues.en[key]), `${lang}.json: ${key} has the same placeholders as English`);
  // How many: "<key>.one" beside the text where a language says it with its
  // form for one, instead of "capture(s)".
  for (const lang of strings.LOCALES) for (const [key, text] of Object.entries(catalogues[lang])) assert.doesNotMatch(text, /\p{L}\(\p{L}{1,2}\)/u, `${lang}.json: ${key}: two texts`);
  for (const key of enKeys.filter((k) => k.endsWith(".one"))) assert.ok(catalogues.en[key.slice(0, -4)], `${key}: beside the text for many`);
  const counts = [
    ["en-GB", 1, "1 unread notification"],
    ["en-GB", 2, "2 unread notifications"],
    ["en-GB", 0, "0 unread notifications"],
    ["de", 1, "1 ungelesene Benachrichtigung"],
    ["fr", 0, "0 notification non lue"],
    ["fr", 5, "5 notifications non lues"],
    ["ru", 21, "Непрочитанные уведомления: 21"],
  ];
  for (const [lang, count, text] of counts) {
    strings.setLocale(lang);
    assert.equal(strings.t("tray.unread", count), text);
  }
  // Not translated yet: the language's own text for many, not the English one.
  const singular = strings.STRINGS["tray.unread.one"];
  const french = singular.splice(strings.LOCALES.indexOf("fr"), 1, "")[0];
  strings.setLocale("fr");
  assert.equal(strings.t("tray.unread", 1), "1 notifications non lues");
  singular[strings.LOCALES.indexOf("fr")] = french;
  // French says "vous", never "tu".
  for (const [key, text] of Object.entries(catalogues.fr)) assert.doesNotMatch(text, /(^|[\s'’«(-])(tu|toi|ton|ta|tes|te)(?=$|[\s,.!?:;»)])/iu, `fr.json: ${key} says "vous"`);
  // Russian says "вы", Portuguese never "tu", Polish never "Pan"/"Pani" (as
  // the web app's catalogues); Russian text is Cyrillic, except fixed values.
  const fixed = ["signIn.codePlaceholder", "setup.placeholder", "capture.refused"];
  for (const [key, text] of Object.entries(catalogues.ru)) {
    assert.doesNotMatch(text, /(?<!\p{L})(?:ты|тебя|тебе|тобой|тво[йяеёи]\p{L}*)(?!\p{L})/iu, `ru.json: ${key} says "вы"`);
    if (text && !fixed.includes(key)) assert.match(text, /\p{Script=Cyrillic}/u, `${key}: Russian`);
  }
  for (const [key, text] of Object.entries(catalogues.pt)) assert.doesNotMatch(text, /(?<!\p{L})(?:tu|te|ti|contigo|teu|tua|teus|tuas)(?!\p{L})/iu, `pt.json: ${key} never says "tu"`);
  // Neither Portuguese uses the everyday words of the other.
  const foreign = {
    pt: /(?<!\p{L})(?:usuári[oa]s?|celular(?:es)?|compartilh\p{L}+|senhas?|equipes?|aplicativos?|gerenci\p{L}+|telas?|salv(?:ar|ando|o)|baix(?:ar|ando|ado)|configurações|links?|você)(?!\p{L})/iu,
    "pt-BR": /(?<!\p{L})(?:ficheiros?|utilizador(?:es)?|telemóve(?:l|is)|ecrãs?|palavras?-passe|partilh\p{L}+|equipas?|encripta\p{L}+|registos?|guardar|definições|ligaç(?:ão|ões)|separador(?:es)?|aplicaç(?:ão|ões)|predefini\p{L}+|transferi(?:r|do|da)|transferências?|câmara)(?!\p{L})/iu,
  };
  for (const [lang, words] of Object.entries(foreign)) for (const [key, text] of Object.entries(catalogues[lang])) assert.doesNotMatch(text.replaceAll("área de transferência", ""), words, `${lang}.json: ${key}`);
  assert.deepEqual(Object.keys(catalogues["pt-BR"]), enKeys, "pt-BR.json: every text");
  for (const [key, text] of Object.entries(catalogues.pl)) assert.doesNotMatch(text, /(?<!\p{L})(?:Pan|Pani|Państwo)(?!\p{L})/u, `pl.json: ${key} says "ty"`);
  // Spanish says "tú" (as the web app's catalogue), never "usted"/"ustedes".
  for (const [key, text] of Object.entries(catalogues.es)) assert.doesNotMatch(text, /(?<!\p{L})(?:usted|ustedes)(?!\p{L})/iu, `es.json: ${key} says "tú"`);
  // Hindi says "आप", never "तुम"/"तू", and is Devanagari (not a copied
  // English text), except fixed values and names.
  for (const [key, text] of Object.entries(catalogues.hi)) {
    assert.doesNotMatch(text, /(?<!\p{L}|\p{M})(?:तुम|तुम्हें|तुम्हारा|तुम्हारी|तुम्हारे|तू|तुझे|तेरा|तेरी|तेरे)(?!\p{L}|\p{M})/u, `hi.json: ${key} says "आप"`);
    if (text && ![...fixed, "capture.fieldType.url", "switcher.system.spotlight", "switcher.system.missionControl"].includes(key)) assert.match(text, /\p{Script=Devanagari}/u, `${key}: Hindi`);
  }
  // Chinese text is Chinese (not a copied English one), except a few fixed values.
  for (const lang of ["zh", "zh-Hant"])
    for (const [key, text] of Object.entries(catalogues[lang])) {
      if (!text || ["signIn.codePlaceholder", "setup.placeholder", "capture.refused", "switcher.system.spotlight"].includes(key)) continue;
      assert.match(text, /\p{Script=Han}/u, `${lang}.json: ${key}: Chinese`);
    }
  // Traditional Chinese (Taiwan's usage) has none of the Simplified forms and
  // quotes with 「」, like the web app's zh-Hant catalogue.
  for (const [key, text] of Object.entries(catalogues["zh-Hant"])) {
    assert.doesNotMatch(text, /[这个们为会时说对发设务载钮项开关档现应网线击户帐页图标签输择编删]/u, `zh-Hant.json: ${key}: Traditional characters`);
    assert.doesNotMatch(text, /[“”]/u, `zh-Hant.json: ${key}: 「」`);
  }
  // Context for translators: every key, nothing else.
  const context = JSON.parse(readFileSync(join(localesDir, "context.json"), "utf8"));
  assert.deepEqual(Object.keys(context), enKeys, "context.json: every key of en.json, in its order");
  for (const [key, text] of Object.entries(context)) assert.ok(typeof text === "string" && text.trim(), `context.json: ${key}`);
  // The pages get the catalogues from the preload, asked from main.js, which
  // answers only the app's own pages.
  const preloadSource = readFileSync(join(root, "preload.js"), "utf8");
  const mainSource = readFileSync(join(root, "main.js"), "utf8");
  assert.match(preloadSource.slice(0, preloadSource.indexOf("else if (instance")), /strings: ipcRenderer\.sendSync\("flowplan:strings"\) \|\| \{\},/, "the pages' bridge only");
  assert.match(mainSource, /ipcMain\.on\("flowplan:strings", \(event\) => \{\s*let value = null;\s*try \{\s*if \(isOwnPage\(event\.senderFrame\?\.url, defaultPagesDir\)\) value = strings\.CATALOGUES;/, "the app's own pages only");
  // The packaged app has the catalogues.
  const packaged = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).build.files;
  for (const lang of strings.LOCALES) assert.ok(packaged.includes(`locales/${lang}.json`), `package.json build.files: locales/${lang}.json`);
  strings.setLocale("de");
  assert.equal(strings.t("menu.checkUpdates"), "Nach Updates suchen …");
  assert.equal(strings.t("menu.nextProfile"), "Nächstes Profil");
  assert.equal(strings.t("profiles.removeConfirm", "Arbeit"), "Profil „Arbeit“ entfernen?");
  assert.equal(strings.t("updates.available", "1.2.3"), "Flowplan 1.2.3 ist verfügbar");
  strings.setLocale("fr");
  assert.equal(strings.t("setup.connect"), "Se connecter");
  assert.equal(strings.t("menu.manageProfiles"), "Gérer les profils…");
  strings.setLocale("zh-CN");
  assert.equal(strings.locale(), "zh");
  assert.equal(strings.tagOf(strings.locale()), "zh-Hans");
  assert.equal(strings.t("menu.checkUpdates"), "检查更新…");
  assert.equal(strings.t("profiles.removeConfirm", "工作"), "移除账户“工作”？");
  assert.equal(strings.t("spelling.de-DE"), "德语");
  strings.setLocale("zh-TW");
  assert.equal(strings.locale(), "zh-Hant");
  assert.equal(strings.tagOf(strings.locale()), "zh-Hant");
  assert.equal(strings.t("menu.checkUpdates"), "檢查更新…");
  assert.equal(strings.t("profiles.removeConfirm", "工作"), "移除帳號「工作」？");
  assert.equal(strings.serverLocale("zh-Hant"), "en");
  strings.setLocale("zh-CN");
  // The instance's shorthand parser knows de, en and fr only.
  assert.equal(strings.serverLocale("zh"), "en");
  assert.equal(strings.serverLocale("fr"), "fr");
  assert.equal(strings.serverLocale("pt"), "en");
  assert.equal(strings.serverLocale("pt-BR"), "en", "an instance that knows no pt-BR never gets it");
  assert.equal(strings.serverLocale("es"), "en");
  strings.setLocale("es-MX");
  assert.equal(strings.locale(), "es");
  assert.equal(strings.t("menu.settings"), "Ajustes…");
  assert.equal(strings.t("profiles.removeConfirm", "Trabajo"), "¿Quitar el perfil “Trabajo”?");
  assert.equal(strings.t("spelling.es"), "Español");
  assert.equal(strings.serverLocale("hi"), "en");
  strings.setLocale("hi-IN");
  assert.equal(strings.locale(), "hi");
  assert.equal(strings.t("menu.settings"), "सेटिंग…");
  assert.equal(strings.t("profiles.removeConfirm", "कार्यस्थल"), "प्रोफ़ाइल “कार्यस्थल” निकालें?");
  assert.equal(strings.t("spelling.hi"), "हिन्दी");
  strings.setLocale("pt-PT");
  assert.equal(strings.t("menu.settings"), "Definições…");
  assert.equal(strings.t("profiles.removeConfirm", "Trabalho"), "Remover o perfil “Trabalho”?");
  strings.setLocale("pt-BR");
  assert.equal(strings.t("menu.settings"), "Configurações…");
  assert.equal(strings.t("headers.save"), "Salvar");
  strings.setLocale("ru");
  assert.equal(strings.t("setup.connect"), "Подключиться");
  strings.setLocale("pl");
  assert.equal(strings.t("menu.checkUpdates"), "Sprawdź uaktualnienia…");
  strings.setLocale("xx");
  assert.equal(strings.t("setup.connect"), "Connect");
  assert.equal(strings.t("missing.key"), "missing.key");
  // The pages ask only for words that exist.
  for (const name of ["setup.html", "offline.html", "sign-in.html", "profiles.html", "settings.html", "capture.html", "update-button.html", "update-splash.html", "whats-new.html", "region.html", "hint.html", "switch.html", "move.html", "switcher.html", "today.html", "screen-picker.html", "rail.html", "about.html"]) {
    const html = readFileSync(join(pagesDir, name), "utf8");
    for (const [, key] of html.matchAll(/data-i18n(?:-\w+)?="([^"]+)"/g)) assert.ok(strings.STRINGS[key], `${name}: ${key}`);
    // Screen readers hear the app's language too: no aria-label left in English alone.
    for (const [tag] of html.matchAll(/<[^>]*\saria-label="[^"]*"[^>]*>/g)) assert.match(tag, /data-i18n-aria="/, `${name}: ${tag}`);
    assert.match(html, /script-src 'self'/, `${name}: CSP without inline scripts`);
  }
  console.log("✔ Sprachen");
}

// The marketplace window (marketplace-window.js): only the armed
// window.open to the instance's marketplace gets a window of the app – no
// preload, sandboxed, navigation on the marketplace and GitHub only;
// everything else still goes to the system browser.
{
  const mp = require("../marketplace-window.js");
  const market = "https://marketplace.flowplan.org";
  // What the instance may arm.
  assert.equal(mp.marketplaceOrigin(market, server), market);
  assert.equal(mp.marketplaceOrigin("https://market.example.org/some/path", server), "https://market.example.org", "the origin alone");
  assert.equal(mp.marketplaceOrigin("http://localhost:3402", server), "http://localhost:3402", "loopback for local tests");
  for (const bad of ["http://marketplace.flowplan.org", "https://user:pw@marketplace.flowplan.org", "javascript:alert(1)", "file:///etc/passwd", "flowplan://open", "", "not a url", undefined, 42, `https://${"a".repeat(2000)}.example`])
    assert.equal(mp.marketplaceOrigin(bad, server), null, String(bad).slice(0, 40));
  assert.equal(mp.marketplaceOrigin(server, server), null, "never the instance itself");
  // Armed once, for that origin, for a few seconds.
  let clock = 1000;
  const arming = mp.createArming({ now: () => clock, ttl: 10_000 });
  assert.equal(arming.take(1, `${market}/submit?handover=1`), null, "unarmed: the browser");
  arming.arm(1, market);
  assert.equal(arming.take(2, `${market}/submit?handover=1`), null, "another window");
  assert.equal(arming.take(1, `${market}/submit?handover=1#from=${encodeURIComponent(server)}`), market);
  assert.equal(arming.take(1, `${market}/submit?handover=1`), null, "taken once");
  arming.arm(1, market);
  assert.equal(arming.take(1, "https://evil.example/submit?handover=1"), null, "another origin");
  assert.equal(arming.take(1, `${market}/submit`), null, "a wrong target disarms");
  for (const bad of [`https://marketplace.flowplan.org.evil.example/`, `http://marketplace.flowplan.org/`, `https://u:p@marketplace.flowplan.org/`, "javascript:alert(1)"]) {
    arming.arm(1, market);
    assert.equal(arming.take(1, bad), null, bad);
  }
  arming.arm(1, market);
  clock += 10_001;
  assert.equal(arming.take(1, `${market}/submit?handover=1`), null, "too late");
  assert.equal(arming.arm(1, null), false, "no origin, nothing armed");
  // Inside the marketplace window: the marketplace and GitHub's sign-in.
  const inside = (url) => mp.allowedInMarketplaceWindow(url, market);
  assert.equal(inside(`${market}/submit?handover=1`), true);
  assert.equal(inside(`${market}/api/auth/github`), true);
  assert.equal(inside("https://github.com/login/oauth/authorize?client_id=x"), true);
  assert.equal(inside("https://github.com/sessions/two-factor"), true);
  for (const bad of [server, `${server}/#marketplace-import`, "https://gist.github.com/", "https://github.com.evil.example/", "http://github.com/login", "https://evil.example/", "file:///etc/passwd", "javascript:alert(1)", "about:blank", undefined])
    assert.equal(inside(bad), false, String(bad));
  assert.equal(mp.allowedInMarketplaceWindow(`${market}/`, null), false);
  assert.equal(mp.externalFromMarketplace("https://example.org/x"), "https://example.org/x");
  assert.equal(mp.externalFromMarketplace("mailto:a@example.org"), "mailto:a@example.org");
  for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "flowplan://open?x", "smb://host/share"]) assert.equal(mp.externalFromMarketplace(bad), null, bad);
  // The window itself: no preload, no bridge, sandboxed.
  const options = mp.windowOptions({ isMac: true });
  const prefs = options.webPreferences;
  assert.equal("preload" in prefs, false, "no preload");
  assert.equal("additionalArguments" in prefs, false, "no --flowplan-instance, so no bridge either");
  assert.equal("partition" in prefs, false, "the opener's session (Chromium keeps an opener only within one)");
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.nodeIntegrationInSubFrames, false);
  assert.equal(prefs.webviewTag, false);
  assert.equal(options.autoHideMenuBar, false, "the menu bar like the other windows on a Mac");
  assert.equal(mp.windowOptions({ isMac: false }).autoHideMenuBar, true);
  // The preload: the arming on the instance's bridge only; main.js answers
  // the instance's main frame only, and allows a window only when armed.
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  assert.ok(preload.indexOf('ipcRenderer.sendSync("flowplan:marketplace-arm"') > preload.indexOf("location.origin === instance"), "on the instance's pages only");
  assert.ok(preload.indexOf("marketplaceWindow: true") < preload.indexOf("func: (bridge, raw, clockNow) => {"), "with and without `ai`");
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /ipcMain\.on\("flowplan:marketplace-arm", \(event, value\) => \{\s*let ok = false;\s*try \{\s*const owner = fromOwnInstance\(event\) \? ownerOf\(event\.sender\.session\) : null;/, "the instance's main frame alone");
  assert.equal((main.match(/action: "allow"/g) || []).length, 1, "one window.open is ever allowed");
  assert.match(main, /const armed = marketplaceArming\.take\(w\.webContents\.id, url\);\s*if \(armed && isInstancePage\(w\.webContents\.getURL\(\), origin\(\)\)\) \{/, "armed, from a page of the instance");
  assert.match(main, /if \(!armed\) return void child\.destroy\(\);/, "no other child window survives");
  const wire = main.slice(main.indexOf("function wireMarketplaceWindow("), main.indexOf("// A page that crashed or stopped answering"));
  assert.match(wire, /contents\.setWindowOpenHandler\(\(\{ url \}\) => \{\s*outside\(url\);\s*return \{ action: "deny" \};/, "window.open from it: the browser");
  assert.match(wire, /contents\.on\("will-navigate"/);
  assert.match(wire, /contents\.on\("will-redirect"/, "server redirects too");
  assert.doesNotMatch(wire, /preload|handoff|openPageWindow|instancePageUrl/, "nothing of the instance's windows");
  assert.match(main, /if \(details\.webContents && marketplaceContents\.has\(details\.webContents\)\) return;/, "GitHub in the marketplace window is no identity provider of the instance");
  console.log("✔ Marketplace-Fenster nur für die Übergabe");
}

// Developer tools (#182): a menu item for the window in front – no remote
// debugging port, no inspector, no switch that opens either.
{
  const sources = ["main.js", "page-windows.js", "sign-in.js", "print.js", "settings.js", "package.json"].map((f) => readFileSync(join(root, f), "utf8")).join("\n");
  assert.doesNotMatch(sources, /remote-debugging|--inspect|ELECTRON_ENABLE_LOGGING/, "no debugging port or inspector");
  assert.doesNotMatch(sources, /devTools:\s*true/, "no window opens its developer tools by itself");
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /\{ id: "dev-tools", role: "toggleDevTools", label: t\("menu.devTools"\), accelerator: isMac \? "Alt\+Cmd\+I" : "Ctrl\+Shift\+I" \}/);
  assert.doesNotMatch(main, /openDevTools\(/, "opened by the person only");
  console.log("✔ Entwicklerwerkzeuge nur über das Menü, ohne Debug-Port");
}

// "Passkey hinzufügen" → "Im Schlüsselbund (iCloud)": only the profile's own
// /passkey-add?token=… goes to the default browser.
{
  const { passkeyLinkUrl } = guards;
  const token = "A".repeat(40) + "b_-";
  assert.equal(passkeyLinkUrl(`${server}/passkey-add?token=${token}`, server), `${server}/passkey-add?token=${token}`);
  assert.equal(passkeyLinkUrl(`http://localhost:3000/passkey-add?token=${token}`, "http://localhost:3000"), `http://localhost:3000/passkey-add?token=${token}`, "loopback http like the instance");
  for (const bad of [
    `https://evil.example/passkey-add?token=${token}`,
    `http://flowplan.example.com/passkey-add?token=${token}`,
    `${server}/api/auth/desktop?token=${token}`,
    `${server}/passkey-add/../login?token=${token}`,
    `${server}/passkey-add?token=short`,
    `${server}/passkey-add?token=${token}&return=flowplan://passkey?state=xxxxxxxxxxxxxxxxxxxx`,
    `${server}/passkey-add?token=${token}&token=${token}`,
    `${server}/passkey-add?token=${token}#frag`,
    `https://user:pw@flowplan.example.com/passkey-add?token=${token}`,
    `file:///passkey-add?token=${token}`,
    "javascript:alert(1)",
    "",
    42,
    undefined,
  ])
    assert.equal(passkeyLinkUrl(bad, server), null, String(bad));
  assert.equal(passkeyLinkUrl(`http://flowplan.example.com/passkey-add?token=${token}`, "http://flowplan.example.com"), null, "an instance over plain http is no instance");
  assert.equal(passkeyLinkUrl(`${server}/passkey-add?token=${token}`, undefined), null, "no profile, nothing");
  console.log("✔ Passkey-Link nur zur eigenen Instanz");
}

// Custom HTTP headers per profile (custom-headers.js, flowplan#860): which
// names and values are taken, that they go to exactly the profile's
// instance (also its WebSockets) and nowhere else, and that no page gets
// their values.
{
  const headerRules = require("../custom-headers.js");
  const { headerProblem, checkHeaders, sameInstance, withHeaders, headerNames, MAX_HEADERS } = headerRules;
  const secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const headers = [
    { name: "CF-Access-Client-Id", value: "abc123.access" },
    { name: "CF-Access-Client-Secret", value: secret },
  ];
  assert.equal(headerProblem("CF-Access-Client-Id", "x"), null);
  assert.equal(headerProblem("P-Access-Token-Id", "x"), null);
  for (const name of ["Bad Name", "a:b", "Ü", "x".repeat(65)]) assert.equal(headerProblem(name, "x"), "nameInvalid", name);
  for (const name of ["Authorization", "Host", "Cookie", "Content-Length", "Connection", "Transfer-Encoding", "Origin", "User-Agent", "Upgrade", "Sec-WebSocket-Key", "Proxy-Authorization", "X-Forwarded-For", "Idempotency-Key", "Content-Type"])
    assert.equal(headerProblem(name, "x"), "nameReserved", name);
  for (const value of ["a\r\nX-Evil: 1", "a\nb", "naïve", "x".repeat(4097)]) assert.equal(headerProblem("X-Token", value), "valueInvalid");
  assert.equal(headerProblem("X-Token", ""), "valueEmpty");
  assert.deepEqual(checkHeaders([{ name: "X-A", value: "1" }, { name: "x-a", value: "2" }]).problems, [null, "nameDuplicate"]);
  assert.equal(checkHeaders(Array.from({ length: MAX_HEADERS + 1 }, (_, i) => ({ name: `X-${i}`, value: "v" }))).problems[MAX_HEADERS], "tooMany");
  assert.deepEqual(checkHeaders([{ name: " X-A ", value: " 1 " }, { name: "", value: "" }]).headers, [{ name: "X-A", value: "1" }]);

  // Exactly the instance: scheme, host and port; its WebSockets count.
  for (const url of [`${server}/`, `${server}/api/health`, `${server}:443/x`, "wss://flowplan.example.com/api/realtime"]) assert.equal(sameInstance(url, server), true, url);
  for (const url of [
    "http://flowplan.example.com/",
    "ws://flowplan.example.com/",
    "https://flowplan.example.com:8443/",
    "https://evil.flowplan.example.com/",
    "https://flowplan.example.com.evil.example/",
    "https://github.com/yannicschuller/flowplan-desktop/releases/download/v1.4.1/latest.yml",
    "https://objects.githubusercontent.com/x",
    "https://login.microsoftonline.com/",
    "file:///x/pages/setup.html",
    "devtools://devtools/x",
    "nonsense",
  ])
    assert.equal(sameInstance(url, server), false, url);
  const base = { Accept: "*/*", "User-Agent": "Flowplan" };
  assert.deepEqual(withHeaders(base, `${server}/api/health`, server, headers), { ...base, "CF-Access-Client-Id": "abc123.access", "CF-Access-Client-Secret": secret });
  assert.deepEqual(withHeaders(base, "https://github.com/x", server, headers), base, "update checks get nothing");
  assert.deepEqual(withHeaders(base, "https://other.example/", server, headers), base);
  assert.deepEqual(withHeaders({ "cf-access-client-id": "own" }, `${server}/`, server, headers), { "cf-access-client-id": "own", "CF-Access-Client-Secret": secret }, "the request's own win");
  assert.deepEqual(withHeaders(base, `${server}/`, server, []), base);
  assert.equal(headerNames(headers), "CF-Access-Client-Id, CF-Access-Client-Secret");

  const main = readFileSync(join(root, "main.js"), "utf8");
  // Every profile session adds them, looked up per request, only for its instance.
  assert.match(main, /watchCertificates\(ses, profile\);\n  if \(profile\) installHeaders\(ses, profile\.id\);/);
  assert.match(main, /ses\.webRequest\.onBeforeSendHeaders\(\(details, callback\) => \{\n    const owner = profiles\.findProfile\(state, profileId\);\n    const headers = headersOf\(owner\);\n    callback\(\{ requestHeaders: headers\.length \? customHeaders\.withHeaders\(details\.requestHeaders, details\.url, owner\.server, headers\) : details\.requestHeaders \}\);/);
  // The health check while adding: with the typed headers, to its own origin.
  assert.match(main, /customHeaders\.withHeaders\(details\.requestHeaders, details\.url, origin, headers\)/);
  assert.match(main, /await checkServerTrusting\(origin, headers\)/);
  // Only one onBeforeSendHeaders per session: nothing else replaces them.
  assert.equal((main.match(/onBeforeSendHeaders/g) || []).length, 2);
  // The pages get the names, never the values; removed with the profile.
  assert.match(main, /headers: headersOf\(\{ id \}\)\.map\(\(header\) => header\.name\)/);
  assert.match(main, /headerStore\(\)\?\.forget\(id\);/);
  assert.doesNotMatch(main, /console\.(log|warn|error)\([^)]*[Hh]eader/);
  // Errors about a row name the header, never its value.
  assert.match(main, /t\(`headers\.\$\{problems\[index\]\}`, String\(rows\[index\]\?\.name \?\? ""\)\.trim\(\) \|\| "–", customHeaders\.MAX_HEADERS\)/);
  // Not in config.json: profiles.js keeps no headers.
  assert.doesNotMatch(readFileSync(join(root, "profiles.js"), "utf8"), /headers/);
  // The update check runs elsewhere and never adds them.
  assert.doesNotMatch(readFileSync(join(root, "updates.js"), "utf8"), /custom-headers|onBeforeSendHeaders/);
  // The pages: password fields, and a saved value is kept, never shown.
  const editor = readFileSync(join(root, "pages", "headers-editor.js"), "utf8");
  assert.match(editor, /valueInput\.type = "password"/);
  assert.match(editor, /\{ name, keep: true \}/);
  assert.match(readFileSync(join(root, "preload.js"), "utf8"), /setHeaders: \(id, rows\) => ipcRenderer\.invoke\("flowplan:set-headers", id, rows\)/);
  // A proxy's sign-in is said as such.
  assert.equal(strings.t("server.proxyLogin"), strings.CATALOGUES.en["server.proxyLogin"]);
  assert.equal(strings.CATALOGUES.de["server.proxyLogin"], "Die Instanz antwortet mit einer Anmeldeseite eines Proxys – trag unter Erweitert die Header ein, die dein Proxy erwartet.");
  console.log("✔ Eigene HTTP-Header nur an die eigene Instanz");
}

// The mover's window (data-mover.js, #7): sandboxed, no Node, its own
// minimal preload (the progress in, Cancel out – nothing else), navigates
// nowhere; Cancel counts only from that window; the page has a strict CSP
// and no inline scripts or styles.
{
  const mover = readFileSync(join(root, "data-mover.js"), "utf8");
  assert.match(mover, /webPreferences: \{ preload: path\.join\(pagesDir, "move-preload\.js"\), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false \}/);
  assert.match(mover, /win\.webContents\.on\("will-navigate", \(event\) => event\.preventDefault\(\)\);/);
  assert.match(mover, /setWindowOpenHandler\(\(\) => \(\{ action: "deny" \}\)\)/);
  assert.match(mover, /ipcMain\.on\("flowplan:move-cancel", \(event\) => \{\s*if \(win && !win\.isDestroyed\(\) && event\.sender === win\.webContents\) cancel\(\);/);
  const preload = readFileSync(join(root, "pages", "move-preload.js"), "utf8");
  assert.deepEqual([...preload.matchAll(/ipcRenderer\.(\w+)\("([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`), ["on flowplan:move-progress", "send flowplan:move-cancel"], "one channel in, one out");
  assert.doesNotMatch(preload, /require\("node:|process\./);
  const html = readFileSync(join(root, "pages", "move.html"), "utf8");
  assert.match(html, /content="default-src 'none'; img-src 'self'; style-src 'self'; script-src 'self'"/);
  assert.doesNotMatch(html, /<script>|\sstyle=|\son[a-z]+=/i, "no inline scripts or styles");
  assert.doesNotMatch(readFileSync(join(root, "pages", "move-page.js"), "utf8"), /innerHTML|\.style\b/, "text only");
  // The mover runs instead of the app, never next to it; Chromium is in a
  // throwaway folder before `ready` (data-folder.js beginMove).
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /if \(mover && !mover\.abort\) runMover\(/);
  assert.match(main, /else if \(dataStart\.abort \|\| !app\.requestSingleInstanceLock\(\)\) app\.quit\(\);\nelse \{/);
  console.log("✔ Umzugsfenster abgeschottet");
}

// The rail tile's report (#12, FlowplanDesktop.identity): only from the
// instance's own top frame, plain data of limited size, checked field by
// field (rail.cleanIdentity, test/instances.mjs); an uploaded workspace
// image only as a path on the instance's own origin, fetched there with the
// profile's own session, a raster image by its bytes – never an address
// elsewhere. The rail and the profiles page show images from data: only.
{
  const preload = readFileSync(join(root, "preload.js"), "utf8");
  const instanceBridge = preload.slice(preload.indexOf("const bridge = {"));
  assert.ok(preload.indexOf("identity: {") > preload.indexOf("location.origin === instance"), "on the instance's pages only");
  assert.match(instanceBridge, /identity: \{\s*version: 1,\s*report: \(state\) => \{\s*if \(window\.top !== window\) return;[\s\S]{0,200}if \(text\.length <= 20_000\) value = JSON\.parse\(text\);[\s\S]{0,80}ipcRenderer\.invoke\("flowplan:identity-report", value\)/);
  const main = readFileSync(join(root, "main.js"), "utf8");
  assert.match(main, /handle\("flowplan:identity-report", \(event, value\) => !!instanceViews\?\.identity\(ownerOf\(event\.sender\.session\), value, event\.sender, primaryContents\.has\(event\.sender\)\), \{ instance: true \}\);/);
  // The own tile: from the app's profiles page only, checked again here.
  assert.match(main, /handle\("flowplan:set-tile", \(_event, id, choice\) => \{[\s\S]{0,200}if \(choice !== null && !railRules\.cleanOwnTile\(choice\)\) throw/);
  const views = readFileSync(join(root, "instance-views.js"), "utf8");
  const fetcher = views.slice(views.indexOf("async function fetchImage"));
  assert.match(fetcher, /if \(fetching\.get\(profile\.id\) === url \|\| !sameOrigin\(url, profile\.server\)\) return;/, "the instance's own origin only");
  assert.match(fetcher, /deps\.sessionFor\(profile\)\.fetch\(url, \{[\s\S]{0,120}redirect: "error"/, "with the profile's session, no redirects");
  assert.match(fetcher, /if \(!response\.ok \|\| \(response\.url && !sameOrigin\(response\.url, profile\.server\)\)\) return;/);
  assert.match(fetcher, /if \(size > rules\.MAX_LOOK_IMAGE\) return/, "size-limited while reading");
  assert.match(fetcher, /rules\.lookImage\(/, "a raster image by its bytes");
  // Nothing else in the app fetches a tile's image.
  for (const name of ["rail.js", "rail-tiles.js", "pages/rail-page.js", "pages/profiles-page.js"])
    assert.doesNotMatch(readFileSync(join(root, name), "utf8"), /\bfetch\(|XMLHttpRequest|net\.request/, `${name}: no requests`);
  for (const name of ["rail.html", "profiles.html"]) {
    const csp = /content-security-policy" content="([^"]+)"/i.exec(readFileSync(join(pagesDir, name), "utf8"))[1];
    assert.match(csp, /img-src 'self' data:;/, `${name}: images from the app and data: only`);
    assert.doesNotMatch(csp, /https?:|\*/, `${name}: no remote images`);
  }
  const railPage = readFileSync(join(pagesDir, "rail-page.js"), "utf8");
  assert.doesNotMatch(railPage, /innerHTML|outerHTML|insertAdjacentHTML|setAttribute\("style"/, "the rail: text and data: images only");
  assert.match(railPage, /\^data:image\\\/\(png\|jpeg\|webp\|gif\|svg\\\+xml\);base64,/, "the page takes data: images only");
  // The identity carries nothing about others: only the person's own call and do-not-disturb.
  const rules = require("../rail.js");
  const report = rules.cleanIdentity({ version: 1, workspace: { name: "W", icon: null, accent: null }, call: true, dnd: true, people: ["x"], presence: { a: 1 } }, "https://w.example");
  assert.deepEqual(Object.keys(report).sort(), ["call", "dnd", "look"]);
  assert.deepEqual(Object.keys(report.look).sort(), ["accent", "emoji", "imageUrl", "name", "svg"]);
  console.log("✔ Kacheln der Leiste: Bericht geprüft, Bilder nur vom eigenen Ursprung");
}

// The search window's page icons (page-icons.js): symbols are the app's
// own files drawn as a CSS mask of a fixed class, an uploaded image a
// checked data: URL from the main process – never SVG or markup from the
// network, the CSP strict as before (only data: images added).
{
  const html = readFileSync(join(pagesDir, "switcher.html"), "utf8");
  const csp = /content-security-policy" content="([^"]+)"/i.exec(html)[1];
  assert.equal(csp, "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'", "the search window: images from the app and data: only");
  assert.doesNotMatch(html, /<script>|<style|\sstyle=|\son[a-z]+=/i);
  const pageSource = readFileSync(join(pagesDir, "switcher-page.js"), "utf8");
  assert.doesNotMatch(pageSource, /innerHTML|outerHTML|insertAdjacentHTML|DOMParser|createContextualFragment|document\.write|\.style\b|fetch\(|XMLHttpRequest/, "text, fixed classes and data: images only");
  assert.match(pageSource, /const DATA_IMAGE = \/\^data:image\\\/\(png\|jpeg\|webp\|gif\);base64,/, "raster data: images only, no SVG");
  assert.match(pageSource, /pageIcons\.cleanPlan\(item\.icon\)/, "the plan checked again in the page");
  // The symbols: files of the app, nothing in them that runs or loads.
  const css = readFileSync(join(pagesDir, "page-icons.css"), "utf8");
  for (const [, url] of css.matchAll(/url\(([^)]*)\)/g)) assert.match(url, /^page-icons\/(regular|duotone)\/[A-Za-z]+\.svg$/, url);
  const icons = require("../page-icons.js");
  for (const [weight, name] of icons.symbolFiles())
    assert.doesNotMatch(readFileSync(join(pagesDir, "page-icons", weight, `${name}.svg`), "utf8"), /<script|href|url\(|<style|\son[a-z]+=|<image|<use|foreignObject/i, name);
  // The uploaded image: the profile's own instance, no redirects, size-limited, raster by its bytes.
  const api = readFileSync(join(root, "instance-api.js"), "utf8");
  const image = api.slice(api.indexOf("async function image("), api.indexOf("// The person's workspaces"));
  assert.match(image, /if \(url\.origin !== origin/, "own origin only");
  assert.match(image, /redirect: "error"/);
  assert.match(image, /if \(response\.url && new URL\(response\.url\)\.origin !== origin\)/);
  assert.match(image, /if \(size > max\)/, "size-limited while reading");
  const deskApiSource = readFileSync(join(root, "desk-api.js"), "utf8");
  assert.match(deskApiSource, /return rail\.lookImage\(bytes, type\);/, "a raster image by its bytes");
  const desk = readFileSync(join(root, "desk.js"), "utf8");
  assert.match(desk, /deps\.handle\("flowplan:switcher-image", \(_event, ref\) => hitImage\(ref\), fromSwitcher\);/, "the search window only, by a hit's reference");
  assert.match(desk, /const path = item && switcherRules\.imagePath\(item\);/, "only the image of a hit of the last answer");
  console.log("✔ Seitensymbole der Suche: eigene Dateien, Bilder nur geprüft als data:");
}

// "Über Flowplan" (about.js, pages/about.html): a strict page without
// inline scripts or styles, channels that answer only the About window,
// links by id to fixed addresses through the app's external-link check,
// and no network of its own – only the instance's bootstrap with the
// profile's session (instance-api.js).
{
  const html = readFileSync(join(pagesDir, "about.html"), "utf8");
  const csp = /content-security-policy" content="([^"]+)"/i.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.match(csp, /img-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /unsafe|https?:|\*|data:|connect-src/, "nothing from elsewhere, no connections");
  assert.doesNotMatch(html, /<script>|<script(?![^>]*\ssrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=|href="https?:/i, "no inline scripts, styles, handlers or links");
  const pageSource = readFileSync(join(pagesDir, "about-page.js"), "utf8");
  assert.doesNotMatch(pageSource, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\.style\b|fetch\(|XMLHttpRequest|WebSocket|window\.open|location\s*=|href/, "text only, no network, no address of its own");
  assert.match(pageSource, /desktop\.about\.open\(button\.dataset\.id\)/, "a link by its id");
  // The bridge: five channels, the link as a string id.
  const preloadSource = readFileSync(join(root, "preload.js"), "utf8");
  const bridge = /about: \{([\s\S]*?)\n    \},/.exec(preloadSource)[1];
  assert.deepEqual([...bridge.matchAll(/"(flowplan:about-[a-z]+)"/g)].map((m) => m[1]).sort(), ["flowplan:about-copy", "flowplan:about-info", "flowplan:about-open", "flowplan:about-server", "flowplan:about-size"]);
  // main.js: every about channel answers only the About window's own page.
  const mainSource = readFileSync(join(root, "main.js"), "utf8");
  const handlers = [...mainSource.matchAll(/handle\("(flowplan:about-[a-z]+)",[^\n]*\n/g)];
  assert.equal(handlers.length, 5);
  for (const [line, channel] of handlers) assert.match(line, /, aboutOnly\);\n$/, `${channel}: the About window alone`);
  assert.match(mainSource, /const aboutOnly = \{ window: \(\) => about\?\.window\(\) \};/);
  assert.equal((mainSource.match(/flowplan:about-/g) || []).length, 5, "no other use of the channels");
  // The window's external links go through the app's check (guards.externalUrl).
  assert.match(mainSource, /openExternal: \(url\) => \{\s*if \(externalUrl\(url\)\) void shell\.openExternal\(url\);\s*\}/);
  const aboutSource = readFileSync(join(root, "about.js"), "utf8");
  assert.doesNotMatch(aboutSource, /shell\.openExternal|require\("node:(?:https?|net)"\)|\bfetch\(|net\.request|\bsession\.|\bnet\b\s*[,}]/, "no own browser call, no own network");
  assert.match(aboutSource, /deps\.apiFor\(profile\)\.bootstrap\(\)/, "the version from the bootstrap, with the profile's session");
  const about = require("../about.js");
  for (const id of about.LINK_IDS.filter((id) => id !== "whats-new")) assert.ok(guards.externalUrl(about.LINKS[id]("de")), id);
  for (const id of about.LINK_IDS.filter((id) => id !== "whats-new")) assert.match(about.LINKS[id]("en"), /^https:\/\/(docs\.flowplan\.org|github\.com\/yannicschuller\/flowplan|flowplan\.org)(\/|$)/, id);
  // Unknown ids open nothing (not even Object's own properties).
  const opened = [];
  const fakeDeps = { locale: () => "de", openExternal: (url) => opened.push(url), showWhatsNew: () => opened.push("card") };
  const open = (id) => {
    if (id === "whats-new") return fakeDeps.showWhatsNew();
    if (about.LINK_IDS.includes(id) && Object.hasOwn(about.LINKS, id)) fakeDeps.openExternal(about.LINKS[id](fakeDeps.locale()));
  };
  for (const id of ["constructor", "__proto__", "toString", "https://evil.example", "", "docs "]) open(id);
  assert.deepEqual(opened, []);
  assert.match(aboutSource, /if \(LINK_IDS\.includes\(id\) && Object\.hasOwn\(LINKS, id\)\) deps\.openExternal\(LINKS\[id\]\(deps\.locale\(\)\)\);/, "the same rule in the window");
  // The instance's version: only a version-like string, from the bootstrap answer.
  const apiSource = readFileSync(join(root, "instance-api.js"), "utf8");
  assert.match(apiSource, /version: typeof data\?\.instance\?\.about\?\.version === "string" && \/\^\[0-9A-Za-z\]\[0-9A-Za-z\.\+-\]\{0,39\}\$\/\.test/);
  console.log("✔ Über Flowplan: CSP, eigene Kanäle, Links nur über die Prüfung");
}

// The release workflow checks for a supported Electron the same way CI does.
{
  const ci = readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(ci, /dist-tags\.latest/, "CI compares with the latest Electron");
  assert.match(ci, /test:security/, "CI runs this test");
  assert.match(ci, /test:profiles/, "CI runs the profiles test");
  assert.match(ci, /test:notifications/, "CI runs the notifications test");
  assert.match(ci, /test:features/, "CI runs the features test");
  assert.match(ci, /test:app/, "CI runs the app test");
  assert.match(ci, /test:device-ai\n/, "CI runs the on-device model test");
  assert.match(ci, /test:device-ai-app/, "CI runs the on-device model's app test");
  assert.match(ci, /test:passkeys/, "CI runs the passkeys test");
  console.log("✔ CI prüft Electron und Tests");
}

// The packaged app's Electron fuses (electron-builder's build.electronFuses):
// no Node mode, no NODE_OPTIONS or --inspect, the code only from its checked
// app.asar, cookies encrypted on disk. grantFileProtocolExtraPrivileges stays
// on: Electron reads file: pages out of app.asar only with it – without it
// every page of the app (setup, settings, rail, offline) is ERR_FILE_NOT_FOUND
// and blank (1.5.2-beta.5; test/packaged.mjs starts the packaged app).
{
  const build = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).build;
  assert.deepEqual(build.electronFuses, {
    runAsNode: false,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: true,
  });
  assert.notEqual(build.asar, false, "the app is packed into app.asar");
  // The app's own pages on file: use none of file:'s extra rights: no
  // fetch, module scripts or service workers there.
  for (const name of readdirSync(join(root, "pages")).filter((n) => /\.(html|js)$/.test(n))) {
    const source = readFileSync(join(root, "pages", name), "utf8");
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|serviceWorker|type="module"|\bimport\(/, name);
  }
  // Helpers run as Node only outside the packaged app (the test stand-ins).
  for (const file of ["device-calendars.js", "device-ai-rules.js", "touch-id.js"]) {
    const source = readFileSync(join(root, file), "utf8");
    const packagedBranch = source.slice(source.indexOf("if (packaged) {"), source.indexOf("const wanted"));
    assert.doesNotMatch(packagedBranch, /ELECTRON_RUN_AS_NODE/, file);
  }
  // Every packaged app is started before it is published.
  assert.match(readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8"), /node test\/packaged\.mjs/, "releases start the packaged app");
  assert.match(readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8"), /test:packaged/, "CI starts the packaged app");
  console.log("✔ Electron-Fuses der gebauten App");
}
