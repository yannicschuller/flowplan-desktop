// The instance rail (#12) and "Available offline" (#14) in the running app:
// with three profiles the main window is the frame with the rail, every
// instance a view of its own kept loaded – a switch reloads nothing –,
// unread counts on the tiles, ⌘⌥/Ctrl+Alt+1–9, reordering, unloading after
// the set time, memory per view, the rail off again; and the instance's
// bridge for the offline copy. Three small stand-in instances are enough.
// Usage: node test/rail-app.mjs (Linux without a display: xvfb-run)
import { _electron as electron } from "playwright";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const packaged = process.env.FLOWPLAN_APP;
const executablePath = packaged || require("electron");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(test, what, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await test()) return;
    await sleep(100);
  }
  throw new Error(`timed out: ${what}`);
}

// A 2×2 PNG for the workspace image (GET /api/workspace-icon/…).
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001049444154789c63e02fcb032206080500192603cd620872de0000000049454e44ae426082",
  "hex",
);
function instance(label, unread) {
  const counts = { page: 0, notifications: 0, logout: 0, icon: 0 };
  // signOutFails: the instance cannot end the session right now.
  const state = { signOutFails: false };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/workspace-icon/")) {
      counts.icon++;
      res.setHeader("Content-Type", "image/png");
      return res.end(PNG);
    }
    if (url.pathname === "/api/notifications") {
      counts.notifications++;
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ now: new Date().toISOString(), unread, notifications: [] }));
    }
    if (url.pathname === "/api/auth/logout" && req.method === "POST") {
      counts.logout++;
      if (state.signOutFails) res.statusCode = 503;
      return res.end("{}");
    }
    if (url.pathname === "/") counts.page++;
    res.setHeader("Content-Type", "text/html");
    res.end(`<!doctype html><title>Instance ${label}</title><h1>Instance ${label}</h1>`);
  });
  return new Promise((done) =>
    server.listen(0, "127.0.0.1", () => {
      let stopped = null;
      done({ origin: `http://localhost:${server.address().port}`, counts, state, stop: () => (stopped ??= new Promise((closed) => (server.close(closed), server.closeAllConnections()))) });
    }),
  );
}
const a = await instance("A", 2);
const b = await instance("B", 5);
const c = await instance("C", 120);
const dir = mkdtempSync(join(tmpdir(), "flowplan-rail-"));
const config = () => JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
writeFileSync(
  join(dir, "config.json"),
  JSON.stringify({
    profiles: [
      { id: "work", name: "Work", server: a.origin },
      { id: "home", name: "Privat", server: b.origin },
      { id: "club", name: "Verein", server: c.origin },
    ],
    activeProfile: "work",
    settings: { railUnloadMinutes: 10 },
    // Just updated: "Was ist neu?" comes in the frame (updates.js), not in a view.
    updatePending: { version: JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version, from: "0.9.0", manual: false, notes: [] },
  }),
);
const app = await electron.launch({
  executablePath,
  args: [...(packaged ? [] : ["."]), `--user-data-dir=${dir}`],
  cwd: new URL("..", import.meta.url).pathname,
  // 10 minutes become 6 s; the rail asks for unread counts every ~2 s.
  env: { ...process.env, FLOWPLAN_NOTIFICATION_INTERVAL: "2", FLOWPLAN_RAIL_TIME_SCALE: "0.01" },
});
await app.evaluate(({ app }) => {
  globalThis.memory = [];
  globalThis.railMenus = [];
  globalThis.focused = [];
  app.on("web-contents-created", (_event, contents) => contents.on("focus", () => globalThis.focused.push(contents)));
  app.on("flowplan-rail-memory", (m) => globalThis.memory.push(m));
  app.on("flowplan-rail-menu", (m) => globalThis.railMenus.push(m));
});
const pageOf = async (test) => {
  let found = null;
  await until(() => (found = app.windows().find((p) => !p.isClosed() && test(p.url()))), "a page");
  return found;
};
const windowCount = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const title = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle());
const contentsOf = (origin) => app.evaluate(({ webContents }, origin) => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().startsWith(origin)).length, origin);
const tiles = (rail) => rail.evaluate(() => [...document.querySelectorAll(".rail-item")].map((b) => ({ id: b.dataset.id, text: b.textContent, active: b.classList.contains("active"), asleep: b.classList.contains("asleep") })));

// ---- The frame ----
const rail = await pageOf((url) => url.includes("rail.html"));
const viewA = await pageOf((url) => url.startsWith(a.origin));
assert.equal(await windowCount(), 1, "one window: the frame");
assert.ok((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())).includes("rail.html"), "the window's own page is the rail");
await until(async () => (await tiles(rail)).length === 3, "three tiles");
assert.deepEqual((await tiles(rail)).map((t) => [t.id, t.active]), [["work", true], ["home", false], ["club", false]]);
await until(async () => (await title()) === "Instance A – Work", "the window's title is the view's");
const bounds = await viewA.evaluate(() => [innerWidth, innerHeight]);
const frame = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize());
assert.equal(bounds[0], frame[0] - 64, "the view beside the 64 px rail");
console.log("✔ Rahmen mit Leiste ab dem zweiten Profil");

// ---- Unread counts: the notifier's for the active profile, the rail's own for the others ----
await until(async () => (await tiles(rail)).map((t) => t.text).join(" ") === "W2 P5 V99+", "badges on the tiles", 30000);
assert.ok((await rail.evaluate(() => document.querySelector('[data-id="club"]').getAttribute("aria-label"))).startsWith(`Verein – ${new URL(c.origin).host}, 120 unread`), "named for screen readers");
console.log("✔ Ungelesene Zahlen an den Kacheln");

// ---- Background views: preloaded, a switch reloads nothing ----
await until(async () => (await contentsOf(b.origin)) === 1 && (await contentsOf(c.origin)) === 1, "the others loaded in the background", 30000);
// The updater's views ("Was ist neu?" here, the update button the same way)
// sit in the frame above every instance view – also above those loaded later.
await until(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL().includes("whats-new.html") && !c.isLoading())), "the card after the update");
const layers = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].contentView.children.map((v) => v.webContents?.getURL() || ""));
const cardAt = layers.findIndex((url) => url.includes("whats-new.html"));
assert.ok(cardAt >= 0, "the card is in the frame");
for (const origin of [a.origin, b.origin, c.origin]) assert.ok(layers.findIndex((url) => url.startsWith(origin)) < cardAt, `${origin}: below the card`);
// F6 goes round the views of the frame (window-panes.js), Tab never leaves
// one: page, the quick capture hint, card, rail, page – and Shift+F6 back.
// Neither the hint nor the card took the keyboard by itself.
const press = (part, keyCode, modifiers = []) =>
  app.evaluate(({ webContents }, [part, keyCode, modifiers]) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL().includes(part));
    for (const type of ["keyDown", "keyUp"]) contents.sendInputEvent({ type, keyCode, modifiers });
  }, [part, keyCode, modifiers]);
const keyboardIn = (part, what) => until(() => app.evaluate(({ webContents }, part) => webContents.getAllWebContents().some((c) => c.isFocused() && c.getURL().includes(part)), part), what);
const onElement = (part) => app.evaluate(({ webContents }, part) => webContents.getAllWebContents().find((c) => c.getURL().includes(part)).executeJavaScript("document.activeElement.id || document.activeElement.dataset.id || document.activeElement.dataset.action || document.activeElement.tagName"), part);
await keyboardIn(a.origin, "the page has the keyboard");
assert.deepEqual(await app.evaluate(() => globalThis.focused.map((c) => c.getURL()).filter((url) => /\/(hint|whats-new)\.html/.test(url))), [], "not even for a moment");
await press(a.origin, "F6");
await keyboardIn("hint.html", "F6: into the hint");
await until(async () => (await onElement("hint.html")) === "try", "on its first button");
// Escape closes the hint for good.
await press("hint.html", "Escape");
await until(() => app.evaluate(({ webContents }) => !webContents.getAllWebContents().some((c) => c.getURL().includes("hint.html"))), "the hint gone");
assert.equal(config().onboarding.hintDismissed, true);
await keyboardIn(a.origin, "and the page has the keyboard again");
await press(a.origin, "F6");
await keyboardIn("whats-new.html", "F6: into the card");
await until(async () => (await onElement("whats-new.html")) === "notes", "on the notes, to scroll them");
await sleep(1700); // It stays there: not handed back to the page (updates.js overlay).
await keyboardIn("whats-new.html", "still in the card");
await press("whats-new.html", "F6");
await keyboardIn("rail.html", "F6: into the rail");
await until(async () => (await onElement("rail.html")) === "work", "on the tile in front");
await press("rail.html", "F6");
await keyboardIn(a.origin, "F6: the page again");
await press(a.origin, "F6", ["shift"]);
await keyboardIn("rail.html", "Shift+F6: the other way round");
await press("rail.html", "Escape");
await keyboardIn(a.origin, "Escape in the rail: back to the page");
await press(a.origin, "F6");
await keyboardIn("whats-new.html", "in the card once more");
console.log("✔ F6 geht reihum durch Seite, Hinweis, Karte und Leiste");
// The click closes the card, sometimes before the script's answer arrives:
// that is the expected outcome (checked right below), not an error.
await app
  .evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL().includes("whats-new.html")).executeJavaScript('document.querySelector("[data-action=close]").click()'))
  .catch((error) => {
    if (!/disposed|destroyed/i.test(error.message)) throw error;
  });
await until(async () => !(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL().includes("whats-new.html")))), "the card gone");
await keyboardIn(a.origin, "closed with the keyboard in it: back to the page");
console.log("✔ Was ist neu? im Rahmen über allen Instanzen");
const loadsA = a.counts.page;
const loadsB = b.counts.page;
let started = Date.now();
await rail.click('[data-id="home"]');
await until(async () => config().activeProfile === "home" && (await title()) === "Instance B – Privat", "switched to B");
const switchMs = Date.now() - started;
assert.equal(b.counts.page, loadsB, "B was already loaded: no request");
// F6 goes to the tile in front, wherever it is in the list, with its ring
// although the mouse was in the rail last, also once it is drawn anew.
await press(b.origin, "F6");
await keyboardIn("rail.html", "F6: into the rail again");
await until(() => rail.evaluate(() => (render(), document.activeElement.matches('[data-id="home"]:focus-visible'))), "on the tile in front, to be seen");
await rail.click('[data-id="work"]');
await until(async () => config().activeProfile === "work", "back to A");
assert.equal(a.counts.page, loadsA, "A was kept loaded: no reload");
assert.deepEqual((await tiles(rail)).map((t) => t.active), [true, false, false]);
console.log(`✔ Sofortiger Wechsel ohne Neuladen (${switchMs} ms bis Titel und Konfiguration)`);

// ---- Ctrl+Alt+3 / ⌘⌥3 ----
if (process.platform !== "darwin") {
  await app.evaluate(({ webContents }, origin) => {
    const view = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin));
    view.sendInputEvent({ type: "keyDown", keyCode: "3", modifiers: ["control", "alt"] });
  }, a.origin);
  await until(() => config().activeProfile === "club", "Ctrl+Alt+3 picks the third");
  console.log("✔ Strg+Alt+3 wechselt zur dritten Instanz");
} else {
  await app.evaluate(({ Menu }) => {
    const all = (items) => items.flatMap((i) => [i, ...all(i.submenu?.items || [])]);
    all(Menu.getApplicationMenu().items).find((i) => i.accelerator === "CmdOrCtrl+Alt+3").click();
  });
  await until(() => config().activeProfile === "club", "⌘⌥3 picks the third");
}
const accelerators = await app.evaluate(({ Menu }) => {
  const all = (items) => items.flatMap((i) => [i, ...all(i.submenu?.items || [])]);
  return all(Menu.getApplicationMenu().items)
    .filter((i) => i.type === "radio" && /^CmdOrCtrl\+Alt\+\d$/.test(i.accelerator || ""))
    .map((i) => i.accelerator);
});
assert.deepEqual(accelerators, ["CmdOrCtrl+Alt+1", "CmdOrCtrl+Alt+2", "CmdOrCtrl+Alt+3"], "shown in the profiles menu");

// ---- Reorder ----
await rail.evaluate(() => window.flowplanRail.reorder("club", 0));
await until(() => config().profiles.map((p) => p.id).join() === "club,work,home", "dragged to the top");
await until(async () => (await tiles(rail))[0].id === "club", "the rail follows");
assert.equal(config().activeProfile, "club", "the active profile stays");
await rail.evaluate(() => window.flowplanRail.menu("work"));
await until(() => app.evaluate(() => globalThis.railMenus.length === 1), "the tile's menu");
const menuLabels = (await app.evaluate(() => globalThis.railMenus[0].items)).join("|");
assert.match(menuLabels, /Sign Out|Abmelden|Se déconnecter/);
assert.match(menuLabels, /Profile Settings|Profileinstellungen|Réglages du profil/);
assert.match(menuLabels, /App Settings|App-Einstellungen|Réglages de l’application/);
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" }));
console.log("✔ Ziehen zum Umsortieren, Rechtsklick-Menü");

// ---- Memory per view ----
// A view that has just started may still count 0 MB in one check.
const measured = () => app.evaluate(() => globalThis.memory.find((m) => Object.values(m.perView).filter((mb) => mb > 0).length >= 3));
await until(measured, "a memory check of every view", 30000);
const memory = await measured();
console.log(`  Speicher je Ansicht (MB): ${JSON.stringify(memory.perView)}, zusammen ${memory.total} MB`);

// ---- Unloaded after the set time, back where it was when picked ----
await until(async () => (await contentsOf(a.origin)) === 0 && (await contentsOf(b.origin)) === 0, "the inactive views unloaded", 30000);
assert.equal(await contentsOf(c.origin), 1, "the one in front stays");
await until(async () => (await tiles(rail)).filter((t) => t.asleep).map((t) => t.id).join() === "work,home", "shown asleep");
const before = a.counts.page;
await rail.click('[data-id="work"]');
await until(() => a.counts.page === before + 1, "loads again when picked");
await until(async () => (await title()) === "Instance A – Work", "and shows");
await keyboardIn(a.origin, "with the keyboard in it");
console.log("✔ Inaktive Instanzen werden entladen und beim Wählen neu geladen");

// ---- Available offline: the bridge, the File menu ----
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
const view = await pageOf((url) => url.startsWith(a.origin));
await view.evaluate((id) => (location.hash = `page=${id}`), P2);
await view.evaluate((id) => (location.hash = `page=${id}`), P1);
await sleep(200);
assert.equal(await view.evaluate(() => window.FlowplanDesktop.offline.version), 1);
const wish = await view.evaluate(() => window.FlowplanDesktop.offline.pages());
assert.deepEqual(wish, { version: 1, limit: 500 * 1024 * 1024, pages: [P1, P2] }, "the recently used pages, newest first, and the limit");
const item = () => app.evaluate(({ Menu }) => {
  const i = Menu.getApplicationMenu().getMenuItemById("offline-keep");
  return { enabled: i.enabled, checked: i.checked };
});
assert.deepEqual(await item(), { enabled: false, checked: false }, "off until the page says it keeps a copy");
await view.evaluate((id) => window.FlowplanDesktop.offline.report({ enabled: true, keep: [{ kind: "page", id }], sizes: {} }), P1);
await until(async () => (await item()).enabled && (await item()).checked, "enabled and checked for a kept page");
assert.deepEqual(await view.evaluate(() => window.FlowplanDesktop.offline.pages()), { version: 1, limit: 500 * 1024 * 1024, pages: [P2] }, "kept pages are the page's own");
await view.evaluate(() => {
  window.__keep = [];
  window.addEventListener("flowplan:offline-keep", (e) => window.__keep.push(e.detail));
});
await app.evaluate(({ Menu }) => {
  // Checked (kept): a click releases it.
  Menu.getApplicationMenu().getMenuItemById("offline-keep").click();
});
await until(() => view.evaluate(() => window.__keep.length === 1), "the page is told");
assert.deepEqual(JSON.parse(await view.evaluate(() => window.__keep[0])), { kind: "page", id: P1, on: false });
await sleep(1800);
assert.equal(config().offlinePages.work.last, `${a.origin}/#page=${P1}`, "the last page is remembered for a start offline");
assert.equal(config().offlinePages.work.copy, true);
console.log("✔ Offline verfügbar: Brücke und Menü");

// ---- The tiles: the workspace's look, the dots, the own choice (FlowplanDesktop.identity) ----
const tileOf = (id) =>
  rail.evaluate((id) => {
    const b = document.querySelector(`[data-id="${id}"]`);
    const face = b?.querySelector(".tile");
    const dot = b?.querySelector(".dot");
    return b && {
      kind: b.dataset.tile,
      status: b.dataset.status,
      text: face.textContent,
      src: face.querySelector("img")?.getAttribute("src") || "",
      color: face.style.getPropertyValue("--tile-color"),
      background: getComputedStyle(face).backgroundColor,
      ink: b.classList.contains("ink-dark") ? "dark" : "light",
      label: b.getAttribute("aria-label"),
      dot: dot && getComputedStyle(dot).display,
      box: [b.getBoundingClientRect().width, b.getBoundingClientRect().height, b.getBoundingClientRect().top],
    };
  }, id);
const reportFrom = (page, report) => page.evaluate((r) => window.FlowplanDesktop.identity.report(r), report);
assert.equal(await view.evaluate(() => window.FlowplanDesktop.identity.version), 1);
const before0 = await tileOf("work");
assert.equal(before0.kind, "initials");
await reportFrom(view, { version: 1, workspace: { name: "Marketing", icon: "🚀", accent: "#0f766e" }, call: false, dnd: true });
await until(async () => (await tileOf("work")).kind === "emoji", "the workspace's emoji on the tile");
let tile = await tileOf("work");
assert.equal(tile.text, "🚀");
assert.equal(tile.color, "#0f766e");
assert.equal(tile.background, "rgb(15, 118, 110)", "on the workspace's accent");
assert.equal(tile.status, "dnd");
assert.equal(tile.dot, "grid", "the moon shows");
assert.match(tile.label, /^Work – localhost:\d+ \(Marketing\), .*do not disturb/, "named for screen readers");
assert.deepEqual(tile.box.slice(0, 2), before0.box.slice(0, 2), "no layout jump");
await reportFrom(view, { version: 1, workspace: { name: "Marketing", icon: "🚀", accent: "#0f766e" }, call: true, dnd: true });
await until(async () => (await tileOf("work")).status === "call", "a call before do not disturb");
// An uploaded image: fetched once from the instance itself, kept as a data URL.
await reportFrom(view, { version: 1, workspace: { name: "Marketing", icon: null, iconImage: "/api/workspace-icon/ws1?v=1a2b3c4d", accent: "#0f766e" }, call: false, dnd: false });
await until(async () => (await tileOf("work")).kind === "image", "the workspace's image on the tile");
tile = await tileOf("work");
assert.equal(tile.src, `data:image/png;base64,${PNG.toString("base64")}`, "a data URL, never the address");
assert.equal(tile.status, "", "no dot");
assert.equal(tile.dot, "none");
assert.equal(a.counts.icon, 1);
const cached = JSON.parse(readFileSync(join(dir, "rail-tiles.json"), "utf8"));
assert.equal(cached.look.work.image, tile.src, "kept for the next start");
await reportFrom(view, { version: 1, workspace: { name: "Marketing", icon: null, iconImage: "/api/workspace-icon/ws1?v=1a2b3c4d", accent: "#0f766e" }, call: false, dnd: false });
await sleep(500);
assert.equal(a.counts.icon, 1, "the same image: not fetched again");
// Refused: an address elsewhere, a wrong version, junk.
for (const bad of [
  { version: 1, workspace: { name: "X", icon: null, iconImage: "https://evil.example/x.png", accent: null }, call: true, dnd: false },
  { version: 1, workspace: { name: "X", icon: null, iconImage: `${b.origin}/api/workspace-icon/x`, accent: null }, call: true, dnd: false },
  { version: 2, workspace: { name: "X", icon: "🙈", accent: null }, call: true, dnd: false },
  "junk",
])
  await reportFrom(view, bad);
await sleep(800);
tile = await tileOf("work");
assert.equal(tile.kind, "image", "unchanged");
assert.equal(tile.status, "");
assert.equal(b.counts.icon, 0, "no other origin asked");
console.log("✔ Kachel mit Symbol und Akzent des Arbeitsbereichs, Punkte für Anruf und Nicht stören");
// The own choice (profile settings): it wins; "Reset" brings the workspace's look back.
await press(a.origin, "F6");
await keyboardIn("rail.html", "in the rail");
await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("manage-profiles").click());
const profilesPage = await pageOf((url) => url.includes("profiles.html"));
await until(() => profilesPage.evaluate(() => document.querySelectorAll("li .tile-edit").length === 3), "the profiles with their tiles");
await keyboardIn("profiles.html", "asked for with the keyboard in the rail: the page has it now");
assert.equal(await profilesPage.evaluate(() => document.querySelector('li[data-id="work"] .profile-tile img')?.getAttribute("src")?.slice(0, 22)), "data:image/png;base64,", "the preview as in the rail");
// Every row has the same buttons: named with the profile they are for.
const names = await profilesPage.$$eval('li[data-id="work"] button', (list) => list.map((b) => b.getAttribute("aria-label")));
assert.ok(names.length >= 3 && names.every((name) => /^[^…]+: Work$/.test(name)), names.join(" | "));
assert.equal(new Set(await profilesPage.$$eval("li button", (list) => list.map((b) => b.getAttribute("aria-label")))).size, await profilesPage.$$eval("li button", (list) => list.length), "no two of the page alike");
await profilesPage.evaluate(() => document.querySelector('li[data-id="work"] .tile-edit').click());
// The colours are one radio group: named, one Tab stop, the arrow keys choose.
const colours = () => profilesPage.$$eval("#tile-swatches [role=radio]", (list) => list.map((b) => ({ name: b.getAttribute("aria-label"), chosen: b.getAttribute("aria-checked") === "true", tab: b.tabIndex })));
const chosen = async () => (await colours()).filter((c) => c.chosen).map((c) => c.name).join();
assert.match((await colours()).map((c) => c.name).join(), /^Automatic,Indigo,Teal,Orange,Purple,Blue,Pink,Green,Gr[ae]y,Own colou?r$/);
await profilesPage.focus("#tile-swatches [aria-checked=true]");
await profilesPage.keyboard.press("ArrowRight");
await profilesPage.keyboard.press("ArrowRight");
assert.equal(await chosen(), "Teal");
assert.deepEqual((await colours()).filter((c) => c.tab === 0).map((c) => c.name), ["Teal"], "one Tab stop");
assert.equal(await profilesPage.evaluate(() => document.activeElement.getAttribute("aria-label")), "Teal");
// The arrows reach the own colour, which only Enter or a click opens.
await profilesPage.keyboard.press("End");
assert.equal(await chosen(), "Teal", "no colour of one's own yet");
await profilesPage.evaluate(() => {
  const field = document.querySelector("#tile-swatches input[type=color]");
  field.value = "#aa5500";
  field.dispatchEvent(new Event("input"));
});
assert.match(await chosen(), /^Own colou?r: #aa5500$/, "the own colour is the chosen one");
await profilesPage.evaluate(() => {
  const input = document.getElementById("tile-emoji");
  input.value = "🦊";
  input.dispatchEvent(new Event("input"));
  document.querySelector('#tile-swatches [data-color="#4d7a1a"]').click();
});
assert.equal(await profilesPage.evaluate(() => document.getElementById("tile-preview").textContent), "🦊", "the dialog's preview");
await profilesPage.evaluate(() => document.getElementById("tile-save").click());
await until(async () => (await tileOf("work")).text === "🦊", "the own emoji on the tile");
assert.equal((await tileOf("work")).color, "#4d7a1a");
await assert.rejects(profilesPage.evaluate(() => window.flowplanDesktop.setTile("work", { image: "https://evil.example/me.png" })), /tile/i, "an address is no image");
await profilesPage.evaluate(() => window.flowplanDesktop.setTile("work", { color: "#fde047" }));
await until(async () => (await tileOf("work")).ink === "dark", "dark ink on a light own colour");
assert.equal((await tileOf("work")).kind, "initials");
// Closed and opened again at once: the "close" event only comes with the next
// frame and must not empty the dialog that is open by then.
await profilesPage.evaluate(async () => {
  const edit = () => document.querySelector('li[data-id="work"] .tile-edit').click();
  edit();
  document.getElementById("tile-cancel").click();
  edit();
  await new Promise((done) => setTimeout(done, 300));
});
await profilesPage.evaluate(() => document.getElementById("tile-reset").click());
await until(async () => (await tileOf("work")).kind === "image", "reset: the workspace's look again");
assert.equal(JSON.parse(readFileSync(join(dir, "rail-tiles.json"), "utf8")).own.work, undefined);
await profilesPage.evaluate(() => document.getElementById("back").click());
await pageOf((url) => url.startsWith(a.origin));
console.log("✔ Eigene Kachel je Profil, Zurücksetzen auf automatisch");

// ---- A tile's menu: Sign Out, the profile's own settings ----
{
  await app.evaluate(({ Menu, dialog }) => {
    Menu.prototype.popup = function () {
      globalThis.railMenu = this;
    };
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const choose = async (id, label) => {
    await rail.evaluate((id) => window.flowplanRail.menu(id), id);
    await app.evaluate((_e, label) => globalThis.railMenu.items.find((i) => new RegExp(label).test(i.label)).click(), label);
  };
  await rail.click('[data-id="home"]');
  const home = await pageOf((url) => url.startsWith(b.origin));
  await home.evaluate(() => localStorage.setItem("offline-copy", "kept"));
  const cookies = () =>
    app.evaluate(async ({ webContents }, origin) => {
      const { session } = webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin));
      return (await session.cookies.get({ url: origin })).map((c) => c.name);
    }, b.origin);
  await app.evaluate(({ webContents }, origin) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(origin)).session.cookies.set({ url: origin, name: "sid", value: "x", httpOnly: true, expirationDate: Date.now() / 1000 + 3600 }), b.origin);
  assert.deepEqual(await cookies(), ["sid"]);
  // The instance cannot end the session: this computer forgets it all the
  // same, and nothing else (the offline copy stays, as the question says).
  b.state.signOutFails = true;
  const pages = b.counts.page;
  await choose("home", "Sign Out|Abmelden|Se déconnecter");
  await until(() => b.counts.logout === 1 && b.counts.page > pages, "asked, and the sign-in loads");
  assert.deepEqual(await cookies(), [], "signed out on this computer");
  const signedOut = await pageOf((url) => url.startsWith(b.origin));
  assert.equal(await signedOut.evaluate(() => localStorage.getItem("offline-copy")), "kept");
  // "Profile Settings…": the list opens at that profile.
  await choose("club", "Profile Settings|Profileinstellungen|Réglages du profil");
  const profiles = await pageOf((url) => url.includes("profiles.html"));
  await until(() => profiles.evaluate(() => document.activeElement.dataset.id === "club"), "at the profile whose tile it was");
  assert.equal(await profiles.evaluate(() => document.querySelector(".profiles li.spotlight")?.dataset.id), "club", "lit up for a moment");
  if (process.env.FLOWPLAN_SHOTS) await profiles.screenshot({ path: join(process.env.FLOWPLAN_SHOTS, "profiles-spotlight.png") });
  await rail.click('[data-id="work"]');
  await until(() => config().activeProfile === "work", "back at the first one");
  await pageOf((url) => url.startsWith(a.origin));
  console.log("✔ Abmelden ohne Antwort der Instanz, Profileinstellungen am richtigen Profil");
}
// Offline: an instance that does not answer any more gets the grey dot.
await b.stop();
await until(async () => (await tileOf("home")).status === "offline", "the grey dot", 30000);
assert.match((await tileOf("home")).label, /offline/);
console.log("✔ Offline-Punkt, wenn die Instanz nicht erreichbar ist");

// ---- The app's settings from the instance (flowplan#1191, FlowplanDesktop.openAppSettings) ----
{
  const own = await pageOf((url) => url.startsWith(a.origin));
  assert.equal(await own.evaluate(() => typeof window.FlowplanDesktop.openAppSettings), "function");
  await own.evaluate(() => window.FlowplanDesktop.openAppSettings("rail"));
  const opened = await pageOf((url) => url.includes("settings.html"));
  assert.match(opened.url(), /[?&]section=general&group=group-rail/, "at the rail's group");
  const shown = () => opened.evaluate(() => ({ section: [...document.querySelectorAll(".panel")].find((p) => !p.hidden)?.id, spot: document.querySelector(".group.spotlight")?.id || "" }));
  await until(async () => (await shown()).spot === "group-rail", "the rail's group lights up");
  assert.equal((await shown()).section, "general");
  // Open already: brought forward at another section; unknown names change nothing.
  await own.evaluate(() => window.FlowplanDesktop.openAppSettings("updates"));
  await until(async () => (await shown()).section === "updates", "at Updates");
  await own.evaluate(() => window.FlowplanDesktop.openAppSettings("constructor"));
  await own.evaluate(() => window.FlowplanDesktop.openAppSettings({ section: "spelling" }));
  await sleep(300);
  assert.equal((await shown()).section, "updates", "nothing for unknown names");
  assert.equal((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes("settings.html")).length)), 1, "one settings window");
  await own.evaluate(() => window.FlowplanDesktop.openAppSettings("general"));
  await until(async () => (await shown()).section === "general", "back at General");
  console.log("✔ App-Einstellungen aus der Instanz, am gewünschten Abschnitt");
}

// ---- The rail off (Settings → General): the window as always, and on again ----
await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("settings").click());
const settings = await pageOf((url) => url.includes("settings.html"));
// Rendered: the limit's first option is 200 MB, the saved default 500 MB.
await until(() => settings.evaluate(() => document.getElementById("offlineLimitMb")?.value === "500"), "the settings page with the saved choices");
assert.equal(await settings.evaluate(() => document.getElementById("instanceRail").checked), true, "on by default");
assert.equal(await settings.evaluate(() => document.getElementById("railUnloadMinutes").value), "10");
assert.equal(await settings.evaluate(() => document.getElementById("offlineLimitMb").value), "500");
await settings.evaluate(() => document.getElementById("instanceRail").click());
await until(() => config().settings.instanceRail === false, "saved");
const mainUrl = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()).filter((u) => !u.includes("settings.html")));
await until(async () => (await mainUrl()).length === 1 && (await mainUrl())[0].startsWith(a.origin), "a plain window of the active profile", 30000);
await settings.evaluate(() => document.getElementById("instanceRail").click());
await until(async () => (await mainUrl()).length === 1 && (await mainUrl())[0].includes("rail.html"), "the frame again", 30000);
console.log("✔ Leiste aus- und wieder einschalten");

await app.close();
await Promise.all([a.stop(), b.stop(), c.stop()]);
console.log("rail app: ok");
