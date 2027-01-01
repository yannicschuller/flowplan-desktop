// The desktop features in the running app, against a small stand-in instance
// (test/stand-in.mjs): the right-click menu (and that it stays out of the
// way where the page has its own), the bridge's spelling and windows, pages
// in windows of their own (remembered and restored), quick capture into the
// inbox with the profile's session, the tray menu with today's tasks,
// flowplan://open links (an unknown instance is asked about first), files
// handed to the app, the settings (launch at login writes the XDG autostart
// entry, a taken shortcut is reported), printing to PDF and the update
// answer as a notification instead of a dialog. Native menus and dialogs are recorded instead
// of shown. No running Flowplan is needed.
// Usage: node test/app.mjs (Linux without a display: xvfb-run)
import { _electron as electron } from "playwright";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { standIn, PAGE, INBOX, JOURNAL, PNG, PROJECTS, HOJKANT, NORDLYS, TEMPLATE, DEFAULT_TEMPLATE } from "./stand-in.mjs";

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

// Every folder of this run is its own and goes when it ends (passed or not).
const temporary = [];
const tempDir = (prefix) => {
  const path = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(path);
  return path;
};
process.on("exit", () => {
  for (const path of temporary) rmSync(path, { recursive: true, force: true });
});
// A page as it is shown: its window on screen and a frame drawn (waitForFunction
// polls with requestAnimationFrame, which a hidden window does not run). A
// screenshot of a window that is not shown waits for a frame that never comes.
async function shown(page, timeout = 15000) {
  await page.waitForFunction(() => document.visibilityState === "visible" && document.readyState === "complete", null, { timeout });
}
async function shot(page, name, options = {}) {
  await shown(page);
  await page.screenshot({ path: join(shots, name), ...options });
}
// Waits for a condition in a page that may be hidden (the capture window puts
// itself away): polled on a timer, not on frames a hidden window never draws.
const waitIn = (page, test, arg, timeout = 15000) => page.waitForFunction(test, arg, { polling: 100, timeout });

const instance = await standIn();
const dir = tempDir("flowplan-app-");
// Screenshots of the capture window and the setup step (FLOWPLAN_SHOTS, or a temporary folder).
const shots = process.env.FLOWPLAN_SHOTS || tempDir("flowplan-shots-");
mkdirSync(shots, { recursive: true });
const xdg = join(dir, "xdg");
const appVersion = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const config = () => JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
writeFileSync(
  join(dir, "config.json"),
  JSON.stringify({
    profiles: [{ id: "a1", name: "Work", server: instance.origin }],
    activeProfile: "a1",
    settings: { tray: true, captureShortcut: "CommandOrControl+Alt+Shift+F9" },
    // Just updated from 0.9.0 (updates.js): "Was ist neu?" once after the
    // start – this version's notes from the app's own file
    // (release-notes/<version>.json) when it carries one, 0.9.5's from the feed.
    updatePending: {
      version: appVersion,
      from: "0.9.0",
      manual: false,
      notes: [
        { version: appVersion, sections: [{ key: "improvements", title: "Improvements", items: ["The updater works like Discord's"] }] },
        { version: "0.9.5", sections: [{ key: "breaking", title: "Breaking changes", items: ["An old setting is gone <b>now</b>"] }] },
      ],
    },
  }),
);
const launch = () =>
  electron.launch({
    executablePath,
    // Chromium's fake microphone for the voice note.
    args: [...(packaged ? [] : ["."]), `--user-data-dir=${dir}`, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    cwd: new URL("..", import.meta.url).pathname,
    // A packaged app checks for updates: at a source that is not there.
    env: { ...process.env, XDG_CONFIG_HOME: xdg, FLOWPLAN_NOTIFICATION_INTERVAL: "2", FLOWPLAN_CAPTURE_TICK: "500", FLOWPLAN_HINT_DELAY: "300", FLOWPLAN_WHATS_NEW_DELAY: "300", ...(packaged ? { FLOWPLAN_UPDATE_URL: `${instance.origin}/api/no-updates/` } : {}) },
  });
// Records native menus, dialogs and the app's events instead of showing them.
async function record(app) {
  await app.evaluate(({ app, Menu, dialog }) => {
    globalThis.seen = { menus: [], contextMenus: [], tray: [], dialogs: [], errors: [], updates: [], pageWindows: [], files: [], filesDone: [], captured: [], links: [], notices: [] };
    globalThis.answer = 2;
    Menu.prototype.popup = function () {
      globalThis.seen.menus.push(this);
    };
    app.on("flowplan-context-menu", ({ items }) => globalThis.seen.contextMenus.push(items));
    app.on("flowplan-tray", (items) => globalThis.seen.tray.push(items));
    app.on("flowplan-update", (state) => globalThis.seen.updates.push(state));
    app.on("flowplan-page-window", ({ url }) => globalThis.seen.pageWindows.push(url));
    app.on("flowplan-files", (files) => globalThis.seen.files.push(files));
    app.on("flowplan-files-done", (done) => globalThis.seen.filesDone.push(done));
    app.on("flowplan-captured", (result) => globalThis.seen.captured.push(result));
    app.on("flowplan-link-asked", (asked) => globalThis.seen.links.push(asked));
    app.on("flowplan-notice", (notice) => globalThis.seen.notices.push(notice));
    dialog.showMessageBox = async (...args) => {
      const options = args.length > 1 ? args[1] : args[0];
      globalThis.seen.dialogs.push({ message: options.message, detail: options.detail, buttons: options.buttons });
      return { response: globalThis.answer };
    };
    dialog.showErrorBox = (title, content) => globalThis.seen.errors.push({ title, content });
  });
}
const seen = (app, key) => app.evaluate((_e, key) => globalThis.seen[key].length, key);
const lastContextMenu = (app) => app.evaluate(() => globalThis.seen.contextMenus.at(-1)?.map((i) => i.id || "-"));
// The spell checker's languages before the person chooses (#989): those of
// the app's and the system's languages (checked in the context menu block).
const { automaticSpellLanguages, SPELL_LANGUAGES } = require("../settings.js");
let automaticSpell = null;
// After a moment: on Linux Electron can crash when the menu is made anew again
// and again without a pause.
const clickMenu = async (app, id) => {
  await sleep(50);
  return app.evaluate(({ Menu }, id) => Menu.getApplicationMenu().getMenuItemById(id).click(), id);
};
// A window whose page passes `test`.
async function windowWith(app, test, timeout = 15000) {
  return until(async () => {
    for (const page of app.windows()) {
      if (page.isClosed()) continue;
      if (await page.evaluate(test).catch(() => false)) return page;
    }
    return null;
  }, String(test), timeout);
}
const windowCount = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).length);
const urls = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()));

let app = await launch();
await record(app);
let main = await windowWith(app, () => !!document.getElementById("editor"));
await main.evaluate(() => fetch("/set"));
await main.reload();
await main.waitForSelector("#editor");

// Hover-only controls of the instance rely on these (flowplan#54).
if (process.platform === "linux")
  assert.deepEqual(
    await main.evaluate(() => [
      matchMedia("(hover: hover)").matches,
      matchMedia("(pointer: fine)").matches,
      matchMedia("(any-hover: hover)").matches,
      matchMedia("(any-pointer: coarse)").matches,
      matchMedia("(hover: none)").matches,
    ]),
    [true, true, true, false, false],
    "Linux: the page knows a fine, hovering pointer and no coarse-only touch controls",
  );

// Existing users after the update: one small hint in the corner, never again once closed.
const hintPage = () => windowWith(app, () => location.pathname.endsWith("hint.html") && !!document.getElementById("title").textContent);
{
  const hint = await hintPage();
  assert.equal(await hint.textContent("#title"), "New: quick capture with Ctrl+Alt+Shift+F9");
  await shot(hint, "hint.png");
  assert.equal(config().onboarding.hintShown, true);
  // × closes the hint's page while the click is still being reported: that
  // close is the expected outcome, not an error (checked right below).
  await hint.click("#close").catch((error) => {
    if (!hint.isClosed() && !/closed|destroyed/i.test(error.message)) throw error;
  });
  await until(() => config().onboarding.hintDismissed === true, "dismissed");
  await until(async () => !(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL().includes("hint.html")))), "gone");
  console.log("✔ Einmaliger Hinweis auf Schnell erfassen");
}

// After an update: "Was ist neu?" once, in a card in the corner – the notes
// as text, the record gone once shown.
{
  const card = await windowWith(app, () => location.pathname.endsWith("whats-new.html") && !!document.getElementById("title").textContent);
  assert.equal(await card.textContent("#title"), `New in Flowplan ${appVersion}`);
  assert.equal(await card.textContent("#detail"), "Contains breaking changes – changes you need to adapt to.");
  const releaseNotes = require("../release-notes.js");
  const own = releaseNotes.curatedSections(releaseNotes.curatedOf(releaseNotes.readBundled(), appVersion), "en").flatMap((s) => s.items);
  assert.deepEqual(await card.$$eval("li", (items) => items.map((li) => li.textContent)), [...(own.length ? own : ["The updater works like Discord's"]), "An old setting is gone <b>now</b>"], "the app's own notes, the feed's as text, never markup");
  assert.equal(await card.$$eval("b", (b) => b.length), 0);
  assert.equal(config().updatePending, null, "shown once");
  await shot(card, "whats-new.png");
  await card.click("[data-action=close]").catch((error) => {
    if (!card.isClosed() && !/closed|destroyed/i.test(error.message)) throw error;
  });
  await until(async () => !(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => !c.isDestroyed() && c.getURL().includes("whats-new.html")))), "gone");
  console.log("✔ Was ist neu? einmal nach dem Update");
}

// The right-click menu: none where the page shows its own (Flowplan's
// editor), the native one elsewhere.
{
  await main.click("#editor", { button: "right" });
  await sleep(700);
  assert.equal(await main.evaluate(() => window.webMenu), 1, "the page's own menu");
  assert.equal(await seen(app, "contextMenus"), 0, "Electron does not ask for a menu the page handled");
  await main.click("#field", { button: "right" });
  await until(() => seen(app, "contextMenus"), "menu for the field");
  const field = await lastContextMenu(app);
  for (const id of ["cut", "copy", "paste", "paste-plain", "select-all", "spelling-languages"]) assert.ok(field.includes(id), id);
  assert.equal(field.includes("inspect"), !packaged, "Inspect Element outside the packaged app only");
  await main.click("#own", { button: "right" });
  await until(async () => (await lastContextMenu(app)).includes("link-window"), "menu for a link");
  assert.deepEqual((await lastContextMenu(app)).slice(0, 3), ["link-window", "link-open", "link-copy"]);
  await main.click("#other", { button: "right" });
  await until(async () => (await lastContextMenu(app))[0] === "link-open", "menu for another site");
  assert.ok(!(await lastContextMenu(app)).includes("link-window"));
  await main.click("#image", { button: "right" });
  await until(async () => (await lastContextMenu(app)).includes("image-copy"), "menu for an image");
  assert.ok((await lastContextMenu(app)).includes("image-save"));
  // A misspelled word (the dictionaries are downloaded by Chromium, which CI
  // cannot: the parameters as Chromium reports them).
  const menu = await app.evaluate(({ BrowserWindow }) => {
    const before = globalThis.seen.menus.length;
    const w = BrowserWindow.getAllWindows().find((x) => /localhost/.test(x.webContents.getURL()));
    w.webContents.emit("context-menu", { preventDefault() {} }, { x: 10, y: 10, isEditable: true, misspelledWord: "Flowplanung", dictionarySuggestions: ["Flowplan", "Planung"], editFlags: { canPaste: true } });
    const native = globalThis.seen.menus[before];
    return native.items.map((i) => i.label);
  });
  assert.deepEqual(menu.slice(0, 2), ["Flowplan", "Planung"], "the suggestions first");
  // "Add to Dictionary" adds to the profile's own session.
  await app.evaluate(({ BrowserWindow }) => {
    const items = globalThis.seen.menus.at(-1).items;
    items[2].click();
  });
  const words = () => app.evaluate(({ session }) => session.fromPartition("persist:profile-a1").listWordsInSpellCheckerDictionary());
  await until(async () => (await words()).includes("Flowplanung"), "word in the dictionary");
  // The languages of the spell checker: until chosen those of the app's and
  // the system's languages (#989), not German, English and French for all.
  const sessionLanguages = () => app.evaluate(({ session }) => session.fromPartition("persist:profile-a1").getSpellCheckerLanguages());
  const system = await app.evaluate(({ app }) => [app.getLocale(), ...app.getPreferredSystemLanguages()]);
  automaticSpell = automaticSpellLanguages(system);
  assert.deepEqual(await sessionLanguages(), automaticSpell, `follows ${system.join(", ")}`);
  assert.equal(config().settings.spellLanguagesChosen ?? null, null, "nothing chosen yet");
  // A choice from the menu: saved, applied to the sessions.
  await app.evaluate((electron, index) => globalThis.seen.menus.at(-1).items.find((i) => i.submenu).submenu.items[index].click(), SPELL_LANGUAGES.indexOf("fr-FR"));
  const withFrench = automaticSpell.includes("fr-FR") ? automaticSpell.filter((l) => l !== "fr-FR") : [...automaticSpell, "fr-FR"].sort();
  await until(() => config().settings.spellLanguagesChosen?.join() === withFrench.join(), "French toggled");
  assert.deepEqual([...(await sessionLanguages())].sort(), [...withFrench].sort());
  console.log("✔ Kontextmenü, nicht über dem Menü des Editors");
}

// The instance's bridge: spelling from the page's spell checker, a word for
// the dictionary only when it is one, windows only for its own pages, and a
// drop the person did not make does nothing.
{
  const check = await main.evaluate(() => window.FlowplanDesktop.spelling.check("Haus"));
  assert.deepEqual(Object.keys(check).sort(), ["misspelled", "suggestions"]);
  assert.equal(await main.evaluate(() => window.FlowplanDesktop.spelling.addWord("two words")), false);
  assert.equal(await main.evaluate(() => window.FlowplanDesktop.spelling.addWord("Fluxplan")), true);
  assert.equal(await main.evaluate(() => typeof window.flowplanDesktop), "undefined", "no app bridge on the instance");
  // Cut, copy and paste for the editor's right-click menu: Chromium's edit
  // commands on the page, so its own clipboard handlers see HTML too – only
  // right after the person's click (Playwright's evaluate counts as one).
  {
    const editorText = await main.evaluate(() => document.getElementById("editor").textContent);
    const select = () =>
      main.evaluate(() => {
        const editor = document.getElementById("editor");
        editor.focus();
        const range = document.createRange();
        range.setStart(editor.firstChild, 0);
        range.setEnd(editor.firstChild, "Flowplans".length);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      });
    await app.evaluate(({ clipboard }) => clipboard.writeText("before"));
    await main.bringToFront();
    await select();
    assert.equal(await main.evaluate(() => window.FlowplanDesktop.edit.copy()), true);
    await until(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === "Flowplans", "copied the selection");
    // Paste: the page gets the clipboard's HTML in its paste event.
    await app.evaluate(({ clipboard, ClipboardItem }) => clipboard.write([new ClipboardItem({ "text/html": "<b>fett</b>", "text/plain": "fett" })]));
    await main.evaluate(() => {
      window.pasted = null;
      document.getElementById("editor").addEventListener("paste", (event) => (window.pasted = event.clipboardData.getData("text/html")), { once: true });
    });
    await select();
    assert.equal(await main.evaluate(() => window.FlowplanDesktop.edit.paste()), true);
    await until(() => main.evaluate(() => window.pasted), "the page's paste event");
    assert.match(await main.evaluate(() => window.pasted), /<b>fett<\/b>/);
    await until(() => main.evaluate(() => document.getElementById("editor").innerHTML.includes("fett")), "pasted into the editor");
    // Cut: out of the text, onto the clipboard.
    await main.evaluate(() => {
      const editor = document.getElementById("editor");
      editor.textContent = "Schnitt bleibt";
    });
    await select();
    await main.evaluate(() => {
      const range = getSelection().getRangeAt(0);
      range.setEnd(range.startContainer, "Schnitt".length);
    });
    assert.equal(await main.evaluate(() => window.FlowplanDesktop.edit.cut()), true);
    await until(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === "Schnitt", "cut onto the clipboard");
    await until(() => main.evaluate(() => document.getElementById("editor").textContent.trim() === "bleibt"), "cut out of the text");
    // Without the person's click the page cannot paste (read) the clipboard:
    // once the last one's activation has run out (Chromium: 5 s).
    await app.evaluate(({ clipboard }) => clipboard.writeText("secret"));
    await sleep(5500);
    const unasked = await app.evaluate(
      ({ webContents }, origin) =>
        webContents
          .getAllWebContents()
          .find((c) => c.getURL().startsWith(origin))
          .executeJavaScript("window.FlowplanDesktop.edit.paste()", false),
      instance.origin,
    );
    assert.equal(unasked, false, "no paste without a click");
    assert.doesNotMatch(await main.evaluate(() => document.getElementById("editor").textContent), /secret/);
    await main.evaluate((text) => (document.getElementById("editor").textContent = text), editorText);
    console.log("✔ Ausschneiden, Kopieren, Einfügen für das Menü des Editors");
  }
  const before = await windowCount(app);
  await main.evaluate(() => window.FlowplanDesktop.openWindow("https://evil.example/"));
  await main.evaluate((origin) => window.FlowplanDesktop.openWindow(`${origin}/api/export/x`), instance.origin);
  await sleep(500);
  assert.equal(await windowCount(app), before, "no window for other sites or endpoints");
  await main.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "a.md"));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await sleep(500);
  assert.equal(await seen(app, "files"), 0, "a synthetic drop is not the person's");
  // This computer's key for the instance (device-key.js): there, frozen,
  // kept for the profile – the same after a reload.
  const key = await main.evaluate(() => window.FlowplanDesktop.deviceKey);
  assert.match(key?.id || "", /^[A-Za-z0-9_-]{22}$/);
  assert.match(key?.secret || "", /^[A-Za-z0-9_-]{43}$/);
  assert.equal(await main.evaluate(() => Object.isFrozen(window.FlowplanDesktop.deviceKey)), true);
  assert.ok(existsSync(join(dir, "device-keys", "a1.json")), "kept in the user data folder");
  await main.reload();
  await main.waitForFunction(() => !!window.FlowplanDesktop);
  assert.deepEqual(await main.evaluate(() => window.FlowplanDesktop.deviceKey), key, "the same after a reload");
  // A document of the instance served with a sandbox policy (an uploaded
  // file's preview) has the instance's address but an opaque origin: no
  // bridge there.
  {
    const address = main.url();
    await main.goto(`${instance.origin}/sandboxed`);
    assert.equal(await main.evaluate(() => self.origin), "null");
    assert.equal(await main.evaluate(() => typeof window.FlowplanDesktop), "undefined", "no bridge in a sandboxed document");
    assert.equal(await main.title(), "undefined");
    await main.goto(address);
    await main.waitForFunction(() => !!window.FlowplanDesktop);
  }
  console.log("✔ Brücke der Instanz");
}

// "Im Marketplace veröffentlichen …" (marketplace-window.js): the armed
// window.open opens the marketplace in a window of the app, with
// window.opener for the hand-over; no bridge there, other sites and its own
// window.open go to the browser; unarmed, the marketplace goes to the
// browser as before.
{
  const { createServer } = await import("node:http");
  const marketPage = `<!doctype html><meta charset="utf-8"><title>submit</title>
<script>
addEventListener("message", (e) => {
  if (e.source !== window.opener || e.data?.type !== "flowplan-marketplace-package") return;
  document.title = "got " + e.data.name + " " + e.data.bytes.byteLength;
});
if (window.opener) window.opener.postMessage({ type: "flowplan-marketplace-ready" }, "*");
</script>`;
  const market = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(req.url.startsWith("/submit") ? marketPage : "<!doctype html><title>other</title>");
  });
  await new Promise((done) => market.listen(0, "127.0.0.1", done));
  const mp = `http://127.0.0.1:${market.address().port}`;
  await app.evaluate(({ shell, app }) => {
    globalThis.seen.external = [];
    globalThis.seen.marketWindows = [];
    globalThis.realOpenExternal = shell.openExternal;
    shell.openExternal = async (url) => void globalThis.seen.external.push(url);
    app.on("flowplan-marketplace-window", ({ origin }) => globalThis.seen.marketWindows.push(origin));
  });
  const external = () => app.evaluate(() => globalThis.seen.external);
  const before = await windowCount(app);
  // Unarmed: the browser, as before.
  assert.equal(await main.evaluate((mp) => window.open(`${mp}/submit?handover=1`, "_blank") === null, mp), true);
  await until(async () => (await external()).includes(`${mp}/submit?handover=1`), "unarmed: the browser");
  assert.equal(await main.evaluate(() => window.FlowplanDesktop.marketplaceWindow), true);
  assert.equal(await main.evaluate(() => window.FlowplanDesktop.armMarketplaceWindow("javascript:alert(1)")), false);
  assert.equal(await main.evaluate((origin) => window.FlowplanDesktop.armMarketplaceWindow(origin), instance.origin), false, "never the instance");
  // Armed for another origin: the browser.
  assert.equal(await main.evaluate(() => window.FlowplanDesktop.armMarketplaceWindow("https://marketplace.example.org")), true);
  assert.equal(await main.evaluate((mp) => window.open(`${mp}/submit?handover=1`, "_blank") === null, mp), true);
  await sleep(400);
  assert.equal(await windowCount(app), before);
  // Armed: a window of the app, and the hand-over works.
  const handedOver = await main.evaluate(
    (mp) =>
      new Promise((done) => {
        const armed = window.FlowplanDesktop.armMarketplaceWindow(mp);
        const win = window.open(`${mp}/submit?handover=1#from=x`, "_blank");
        if (!win) return done({ armed, opened: false });
        addEventListener("message", (e) => {
          if (e.source !== win || e.origin !== mp || e.data?.type !== "flowplan-marketplace-ready") return;
          const bytes = new Uint8Array([1, 2, 3]).buffer;
          win.postMessage({ type: "flowplan-marketplace-package", name: "t.flowplan-template", bytes }, mp, [bytes]);
          done({ armed, opened: true });
        });
        setTimeout(() => done({ armed, opened: true, ready: false }), 8000);
      }),
    mp,
  );
  assert.deepEqual(handedOver, { armed: true, opened: true });
  const child = await windowWith(app, () => location.pathname === "/submit" && document.title.startsWith("got "));
  assert.equal(await child.title(), "got t.flowplan-template 3");
  assert.deepEqual(await app.evaluate(() => globalThis.seen.marketWindows), [mp]);
  assert.equal(await windowCount(app), before + 1);
  assert.equal(await child.evaluate(() => typeof window.FlowplanDesktop + typeof window.flowplanDesktop + typeof window.require + typeof window.process), "undefinedundefinedundefinedundefined", "no bridge, no Node");
  assert.equal(
    await app.evaluate(({ webContents, session }, mp) => webContents.getAllWebContents().find((c) => c.getURL().startsWith(mp)).session === session.fromPartition("persist:profile-a1"), mp),
    true,
    "the profile's persistent session",
  );
  // From the marketplace window: other sites and window.open to the browser.
  assert.equal(await child.evaluate(() => window.open("https://example.org/a", "_blank") === null), true);
  await until(async () => (await external()).includes("https://example.org/a"), "window.open from it: the browser");
  await child.evaluate(() => (location.href = "https://example.org/b"));
  await until(async () => (await external()).includes("https://example.org/b"), "another site: the browser");
  assert.equal(new URL(child.url()).pathname, "/submit", "stayed on the marketplace");
  await child.evaluate(() => (location.href = "/other"));
  await until(() => child.url().endsWith("/other"), "the marketplace's own pages stay inside");
  // Taken once: the next window.open goes to the browser again.
  assert.equal(await main.evaluate((mp) => window.open(`${mp}/submit?handover=1`, "_blank") === null, mp), true);
  await sleep(400);
  assert.equal(await windowCount(app), before + 1);
  await app.evaluate(({ BrowserWindow }, mp) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(mp)).close(), mp);
  await until(async () => (await windowCount(app)) === before, "closed");
  await app.evaluate(({ shell }) => (shell.openExternal = globalThis.realOpenExternal));
  market.close();
  console.log("✔ Marketplace im Fenster der App, nur für die Übergabe");
}

// An uploaded file (flowplan#928, file-window.js): opened as a new window
// (target=_blank, window.open) or with a plain link, an image gets a window
// of its own that Escape closes – the main window stays where it was. A
// file sent as a download is downloaded from the main window, without a
// window left over.
{
  const address = main.url();
  await app.evaluate(({ app, session, BrowserWindow }, { folder, address }) => {
    globalThis.seen.fileWindows = [];
    globalThis.seen.downloads = [];
    app.on("flowplan-file-window", ({ url }) => globalThis.seen.fileWindows.push(url));
    const mainContents = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === address).webContents;
    // No save dialog in the test: into a folder of this run.
    session.fromPartition("persist:profile-a1").on("will-download", (_event, item, contents) => {
      item.setSavePath(`${folder}/${item.getFilename()}`);
      globalThis.seen.downloads.push({ url: item.getURL(), fromMain: contents === mainContents });
    });
  }, { folder: tempDir("flowplan-downloads-"), address });
  const before = await windowCount(app);
  // The file window: shown, with the image (its page runs no JavaScript,
  // so it is looked at from the main process).
  const closeWithEscape = async () => {
    await until(
      () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().endsWith("/api/files/img1") && w.isVisible())),
      "the file window shows the image",
    );
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/api/files/img1"));
      w.focus();
      w.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    });
    await until(async () => (await windowCount(app)) === before, "Escape closed the file window");
  };
  // target=_blank (the link of a Files property).
  await main.evaluate(() => {
    const a = Object.assign(document.createElement("a"), { href: "/api/files/img1", target: "_blank", rel: "noreferrer noopener", id: "file-link", textContent: "bild.png" });
    document.body.append(a);
  });
  await main.click("#file-link");
  await until(async () => (await windowCount(app)) === before + 1, "a file window");
  assert.equal(main.url(), address, "the main window stayed where it was");
  await closeWithEscape();
  // window.open and a plain link.
  await main.evaluate(() => void window.open("/api/files/img1", "_blank"));
  await until(async () => (await windowCount(app)) === before + 1, "a file window from window.open");
  await closeWithEscape();
  await main.evaluate(() => document.getElementById("file-link").removeAttribute("target"));
  // (The navigation it starts is stopped: nothing to wait for.)
  await main.click("#file-link", { noWaitAfter: true });
  await until(async () => (await windowCount(app)) === before + 1, "a file window from a plain link");
  assert.equal(main.url(), address, "the plain link did not replace the main window");
  await closeWithEscape();
  assert.equal(await app.evaluate(() => globalThis.seen.fileWindows.length), 3);
  // An HTML file's preview with its scripts: the file window (no JavaScript,
  // no bridge), never the main window.
  await main.evaluate(() => void window.open("/api/files/html1/html?scripts=1", "_blank"));
  await until(async () => (await windowCount(app)) === before + 1, "a file window for the preview");
  assert.equal(main.url(), address, "the preview did not replace the main window");
  await until(
    () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes("/api/files/html1/html") && w.isVisible())),
    "the file window shows the preview",
  );
  assert.equal(
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/api/files/html1/html")).webContents.getTitle()),
    "Vorschau",
    "its script did not run",
  );
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/api/files/html1/html")).close());
  await until(async () => (await windowCount(app)) === before, "the preview window closed");
  assert.equal(await app.evaluate(() => globalThis.seen.fileWindows.length), 4);
  // Another endpoint of the instance asked for as a new window: never loaded
  // into the main window.
  await main.evaluate(() => void window.open("/api/export/x", "_blank"));
  await sleep(500);
  assert.equal(main.url(), address, "no endpoint in the main window");
  assert.equal(await windowCount(app), before);
  // A download: from the main window, no window left over.
  await main.evaluate(() => void window.open("/api/files/doc1", "_blank"));
  await until(() => app.evaluate(() => globalThis.seen.downloads.find((d) => d.url.endsWith("/api/files/doc1") && d.fromMain)), "downloaded from the main window");
  await until(async () => (await windowCount(app)) === before, "no window left over");
  assert.equal(main.url(), address);
  // Playwright still counts the stopped navigation as pending: a fresh page.
  await main.reload();
  await main.waitForSelector("#editor");
  console.log("✔ Hochgeladene Dateien im eigenen Fenster, Escape schließt es");
}

// Back and forward (#125): the menu items follow what the page reports and
// send their command to it, as do the trackpad's swipe (macOS) and the
// mouse's side buttons (app-command); the page goes through its own history.
{
  const menuItem = (id) => app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu().getMenuItemById(id);
    return { enabled: item.enabled, label: item.label, accelerator: item.accelerator };
  }, id);
  const { label, accelerator } = await menuItem("history-back");
  assert.deepEqual({ label, accelerator }, { label: "Back", accelerator: "Alt+Left" });
  assert.equal((await menuItem("history-forward")).accelerator, "Alt+Right");
  await main.evaluate(() => window.FlowplanDesktop.history.state(true, false));
  await until(async () => (await menuItem("history-back")).enabled && !(await menuItem("history-forward")).enabled, "back enabled, forward not");
  await main.evaluate(() => window.FlowplanDesktop.history.state(false, true));
  await until(async () => !(await menuItem("history-back")).enabled && (await menuItem("history-forward")).enabled, "forward enabled, back not");
  await main.evaluate(() => window.FlowplanDesktop.history.state(true, true));
  await until(async () => (await menuItem("history-back")).enabled, "both");
  await clickMenu(app, "history-back");
  await clickMenu(app, "history-forward");
  await app.evaluate(({ BrowserWindow }, origin) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(origin));
    w.emit("swipe", {}, "left");
    w.emit("swipe", {}, "right");
    w.emit("swipe", {}, "up");
    w.emit("app-command", {}, "browser-backward");
    w.emit("app-command", {}, "browser-forward");
    w.emit("app-command", {}, "media-play-pause");
  }, instance.origin);
  await until(async () => (await main.evaluate(() => window.historyCommands.length)) === 6, "six commands");
  assert.deepEqual(await main.evaluate(() => window.historyCommands), ["back", "forward", "back", "forward", "back", "forward"]);
  // Only the two words reach the page.
  await main.evaluate(() => window.FlowplanDesktop.history.state("yes", 1));
  await until(async () => !(await menuItem("history-back")).enabled && !(await menuItem("history-forward")).enabled, "anything but true is false");
  console.log("✔ Zurück und Vorwärts: Menü, Wischen, Maustasten");
}

// Developer tools (#182): View → Developer Tools and Ctrl+Shift+I open
// Chromium's panel for the window in front, and close it again (that the
// app opens no remote debugging port: test/security.mjs).
{
  const item = await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu().getMenuItemById("dev-tools");
    return { label: item.label, accelerator: item.accelerator, role: item.role };
  });
  assert.deepEqual(item, { label: "Developer Tools", accelerator: process.platform === "darwin" ? "Alt+Cmd+I" : "Ctrl+Shift+I", role: "toggledevtools" });
  const toggle = () =>
    app.evaluate(({ BrowserWindow, Menu }, origin) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(origin));
      w.focus();
      Menu.getApplicationMenu().getMenuItemById("dev-tools").click(undefined, w, w.webContents);
    }, instance.origin);
  const opened = () =>
    app.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith(origin)).webContents.isDevToolsOpened(), instance.origin);
  await toggle();
  await until(opened, "developer tools open");
  await toggle();
  await until(async () => !(await opened()), "developer tools closed");
  console.log("✔ Entwicklerwerkzeuge: Menü und Kürzel");
}

// Pages in windows of their own: Shift-click, the bridge; remembered.
{
  await main.click("#own", { modifiers: ["Shift"] });
  await until(() => seen(app, "pageWindows"), "a page window");
  assert.equal(await app.evaluate(() => globalThis.seen.pageWindows[0]), `${instance.origin}/#page=${PAGE}`);
  await main.evaluate((origin) => window.FlowplanDesktop.openWindow(`${origin}/share/x`), instance.origin);
  await until(async () => (await seen(app, "pageWindows")) === 2, "a second page window");
  await until(() => config().pageWindows?.a1?.length === 2, "remembered");
  assert.deepEqual(config().pageWindows.a1.map((w) => w.url), [`${instance.origin}/#page=${PAGE}`, `${instance.origin}/share/x`]);
  assert.ok(config().pageWindows.a1[0].bounds.width >= 380);
  // The page windows have the profile's session and the bridge.
  const pageWindow = await windowWith(app, () => location.hash.includes("page=") && !!window.FlowplanDesktop);
  assert.equal(await pageWindow.evaluate(() => fetch("/api/notifications").then((r) => r.ok)), true);
  // Both on screen before going on: a page window takes the focus when it is
  // shown (ready-to-show), which would put the capture window below away.
  await until(
    () => app.evaluate(({ BrowserWindow }, origin) => {
      const pages = BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().startsWith(`${origin}/#page=`) || w.webContents.getURL().startsWith(`${origin}/share/`));
      return pages.length === 2 && pages.every((w) => w.isVisible());
    }, instance.origin),
    "both page windows shown",
  );
  console.log("✔ Seiten in eigenen Fenstern");
}

// Quick capture: the window, the target picker, chips, Enter saves with the
// profile's session (and an Idempotency-Key), Shift+Enter is a new line,
// "Rückgängig", the clipboard with a link, attachments, a screen region, a
// voice note, the AI suggestion, "Zuletzt erfasst", Esc closes.
const captureWindow = () => windowWith(app, () => location.pathname.endsWith("capture.html") && document.readyState === "complete");
const captureVisible = () => app.evaluate(({ BrowserWindow }) => !!BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("capture.html"))?.isVisible());
const chipTexts = (capture) => capture.evaluate(() => [...document.querySelectorAll("#chips li")].map((li) => li.textContent));
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  // Its page is there before the window is shown (after did-finish-load).
  await until(captureVisible, "the capture window shown");
  await capture.waitForFunction(() => document.getElementById("target-name").textContent.includes("Work"));
  assert.match(await capture.textContent("#target-name"), /^Inbox · Eingang/, "the inbox by default");
  const props = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("capture.html"));
    return { onTop: w.isAlwaysOnTop(), visible: w.isVisible(), small: w.getBounds().height < 500, own: w.webContents.session.getStoragePath() === null };
  });
  assert.deepEqual(props, { onTop: true, visible: true, small: true, own: true }, "above other apps, its own in-memory session");
  await capture.fill("#text", "Erste Zeile");
  await capture.press("#text", "Shift+Enter");
  await capture.type("#text", "zweite Zeile");
  assert.equal(await capture.inputValue("#text"), "Erste Zeile\nzweite Zeile", "Shift+Enter: a new line");
  // The shorthand as chips; a removed chip stays text.
  await capture.fill("#text", "Angebot schreiben morgen 15 Uhr #kunde @anna !hoch");
  await until(async () => (await chipTexts(capture)).length === 4, "four chips");
  const texts = await chipTexts(capture);
  assert.match(texts[0], /^Fällig: Tue, Oct 27, 15:00×$/, "the due date in the window's language, in the person's 24 hours (flowplan#867, flowplan#1276)");
  // The person's time format was asked from the instance (flowplan#1276).
  assert.ok(instance.to("/api/me/clock").length >= 1, "GET /api/me/clock");
  assert.deepEqual(texts.slice(1), ["Tags: Kunde×", "Zuständig: Anna Schmidt×", "Priorität: Hoch×"]);
  await shot(capture, "capture-chips.png");
  // "Text verbessern" (#172): right after "Suggest", a preview with what
  // would be lost; "Use" focused; Esc and "Keep original" keep the text,
  // typing again drops the preview; nothing is saved by it.
  const typed = "Angebot schreiben morgen 15 Uhr #kunde @anna !hoch";
  assert.equal(await capture.evaluate(() => document.getElementById("suggest").nextElementSibling.id), "improve");
  assert.equal(await capture.isVisible("#improve"), true);
  assert.equal((await capture.textContent("#improve")).trim(), "Improve text", "the label (with the sparkle icon)");
  assert.equal(await capture.evaluate(() => !!document.querySelector("#improve svg[aria-hidden=true]")), true);
  await capture.click("#improve");
  await capture.waitForSelector("#improved:not([hidden])");
  assert.equal(await capture.textContent("#improved-text"), "Angebot schreiben morgen 15 Uhr #kunde Anna !hoch");
  assert.equal(await capture.textContent("#improved-lost"), "This would lose: @anna");
  assert.match(await capture.textContent("#improved-head"), /^Improve text \(from the instance's AI\)/);
  assert.equal(await capture.evaluate(() => document.activeElement.id), "improved-use", "Use is focused");
  const asked = JSON.parse(instance.to("/api/ai/capture/improve").at(-1).body);
  assert.equal(asked.pageId, INBOX, "the target's page");
  assert.equal(asked.text, typed);
  assert.equal(asked.locale, "en");
  await shot(capture, "capture-improve.png");
  // A long one scrolls: "Save" stays in the window, below a notice as well.
  const saveSeen = await capture.evaluate(() => {
    const text = document.getElementById("improved-text");
    const toast = document.getElementById("toast");
    const was = [text.textContent, toast.hidden];
    text.textContent = Array.from({ length: 12 }, (_, i) => `Zeile ${i + 1}`).join("\n");
    const bottoms = [true, false].map((hidden) => ((toast.hidden = hidden), document.getElementById("save").getBoundingClientRect().bottom));
    [text.textContent, toast.hidden] = was;
    return bottoms.map((bottom) => bottom <= innerHeight);
  });
  assert.deepEqual(saveSeen, [true, true]);
  await capture.keyboard.press("Escape");
  await capture.waitForSelector("#improved", { state: "hidden" });
  assert.equal(await captureVisible(), true, "Esc in the preview keeps the window");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text");
  assert.equal(await capture.inputValue("#text"), typed, "the original kept");
  // Typing again drops it.
  await capture.click("#improve");
  await capture.waitForSelector("#improved:not([hidden])");
  await capture.type("#text", " x");
  assert.equal(await capture.isHidden("#improved"), true, "typing drops the preview");
  await capture.fill("#text", typed);
  // "Keep original".
  await capture.click("#improve");
  await capture.waitForSelector("#improved:not([hidden])");
  await capture.click("#improved-keep");
  assert.equal(await capture.isHidden("#improved"), true);
  assert.equal(await capture.inputValue("#text"), typed);
  // Offline: no button, no preview; back online: the button again.
  await capture.click("#improve");
  await capture.waitForSelector("#improved:not([hidden])");
  const cdp = await capture.context().newCDPSession(capture);
  const network = (offline) => cdp.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await network(true);
  await capture.waitForSelector("#improve", { state: "hidden" });
  assert.equal(await capture.isHidden("#improved"), true, "going offline drops the preview");
  await network(false);
  await capture.waitForSelector("#improve:not([hidden])");
  await cdp.detach();
  // Enter on "Use" takes the text – into the field, not saved.
  await capture.click("#improve");
  await capture.waitForSelector("#improved:not([hidden])");
  await capture.keyboard.press("Enter");
  assert.equal(await capture.inputValue("#text"), "Angebot schreiben morgen 15 Uhr #kunde Anna !hoch");
  assert.equal(await capture.isHidden("#improved"), true);
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text");
  assert.equal(instance.to("/api/capture/save").length, 0, "nothing saved by it");
  await capture.fill("#text", typed);
  await until(async () => (await chipTexts(capture)).length === 4, "four chips again");
  await capture.click('#chips li[data-id^="date:"] .chip-remove');
  await until(async () => (await chipTexts(capture)).length === 3, "the date chip removed");
  // Tab opens the picker; typing filters; Enter chooses.
  await capture.press("#text", "Tab");
  await capture.waitForSelector("#picker:not([hidden])");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "picker-search");
  assert.deepEqual(await capture.$$eval("#picker-list li", (lis) => lis.map((li) => li.dataset.id)).then((ids) => ids.length), 4, "the inbox, the other database, a page, a journal");
  assert.match(await capture.textContent("#picker-note"), /^2 pages in end-to-end encrypted spaces/, "why encrypted pages are missing");
  // What a screen reader gets: the text field by its own name, not all of the
  // window; the search field with the list that is open under it.
  assert.equal(await capture.getByRole("textbox", { name: "Quick capture", exact: true }).getAttribute("id"), "text");
  assert.equal(await capture.getByRole("combobox", { name: "Target", expanded: true }).getAttribute("aria-activedescendant"), "target-0");
  // A press beside it closes it, one writes on in the text.
  await capture.click(".capture-foot");
  await capture.waitForSelector("#picker", { state: "hidden" });
  await capture.waitForFunction(() => document.activeElement.id === "text");
  await capture.press("#text", "Tab");
  await capture.type("#picker-search", "proj");
  await shot(capture, "capture-target-picker.png");
  await capture.press("#picker-search", "Enter");
  await capture.waitForSelector("#picker", { state: "hidden" });
  assert.match(await capture.textContent("#target-name"), /^Projekte/);
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text", "back in the text");
  assert.equal(instance.to("/api/capture/save").length, 0);
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === 1, "saved");
  const [request] = instance.to("/api/capture/save");
  assert.equal(request.headers.cookie, "sid=stand-in", "with the profile's session");
  assert.equal(request.headers.origin, instance.origin);
  assert.match(request.headers["idempotency-key"], /^[0-9a-f-]{36}$/, "every capture has its key");
  const fields = instance.state.saved[0].fields;
  assert.equal(fields.targetId, PROJECTS);
  assert.equal(fields.text, "Angebot schreiben morgen 15 Uhr #kunde @anna !hoch", "the text as typed; the instance reads it");
  assert.deepEqual(fields.literal, ["date:morgen 15 uhr"], "the removed chip stays text");
  assert.match(fields.today, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(fields.timeZone);
  // The toast: "Öffnen" and "Rückgängig".
  await capture.waitForSelector("#toast:not([hidden])");
  assert.equal(await capture.inputValue("#text"), "", "saved: the field is empty again");
  assert.equal(await capture.isVisible("#toast-undo"), true);
  assert.equal(await capture.isVisible("#toast-open"), true);
  await shot(capture, "capture-undo-toast.png");
  await capture.click("#toast-undo");
  await until(() => instance.state.undone.length === 1, "undone");
  assert.deepEqual(instance.state.undone[0], { kind: "record", pageId: PROJECTS, rowId: instance.state.saved[0].rowId });
  await capture.waitForFunction(() => document.getElementById("status").textContent === "Undone.");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text", "one writes on");
  // Recently used first: Projekte comes back next time.
  assert.deepEqual(config().captureRecent.a1, [PROJECTS]);
  // As a task, into the inbox (Alt+↑ from Projekte goes back to it).
  await capture.press("#text", "Alt+ArrowUp");
  assert.match(await capture.textContent("#target-name"), /^Inbox/);
  await capture.fill("#text", "Anrufen");
  await capture.check("#task");
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === 2, "the task");
  assert.equal(instance.state.saved[1].fields.task, true);
  assert.equal(instance.state.saved[1].fields.dueToday, false, "no date of its own (Flowplan #1032)");
  assert.equal(instance.state.saved[1].fields.targetId, "inbox");
  await capture.waitForSelector("#toast:not([hidden])");
  // "Öffnen": the record in the main window.
  await capture.click("#toast-open");
  await until(async () => (await urls(app)).includes(`${instance.origin}/#page=${INBOX}&row=${instance.state.saved[1].rowId}`), "opened in Flowplan");
  assert.equal(await captureVisible(), false, "the window goes");
  // ↓ in the empty field: "Zuletzt erfasst" (the undone one is gone).
  await clickMenu(app, "quick-capture");
  await capture.press("#text", "ArrowDown");
  await capture.waitForSelector("#recent:not([hidden])");
  assert.deepEqual(await capture.$$eval("#recent-list li span", (s) => s.map((x) => x.textContent)), ["Anrufen"]);
  // The text field names the entry the arrows are on, and only while the list is open.
  const listState = () => capture.evaluate(() => ["aria-controls", "aria-expanded", "aria-activedescendant"].map((name) => document.getElementById("text").getAttribute(name)));
  assert.deepEqual(await listState(), ["recent-list", "true", "recent-0"]);
  assert.equal(await capture.getAttribute("#recent-0", "aria-selected"), "true");
  await capture.press("#text", "Escape");
  await capture.waitForSelector("#recent", { state: "hidden" });
  assert.equal(await captureVisible(), true, "Esc first closes the list");
  assert.deepEqual(await listState(), ["hash-list", "false", null]);
  // A click anywhere on the row opens the entry, not on its button alone.
  await capture.press("#text", "ArrowDown");
  const openedBefore = main.url();
  await main.evaluate(() => (location.hash = ""));
  await capture.click("#recent-0 span");
  await until(async () => (await urls(app)).includes(openedBefore), "opened from the list");
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  await capture.evaluate(() => document.getElementById("recent").hidden) || (await capture.press("#text", "Escape"));
  // The clipboard (Mod+Shift+V): a link, with the title from the instance's preview.
  await app.evaluate(({ clipboard }) => clipboard.writeText("https://example.org/artikel"));
  await capture.press("#text", "Control+Shift+V");
  await capture.waitForFunction(() => document.querySelector("#attachments .link")?.textContent.includes("Ein guter Artikel"));
  assert.match(await capture.getAttribute("#attachments .link .chip-remove", "aria-label"), /^Remove: Ein guter Artikel/, "the × says what it removes");
  assert.ok(instance.to("/api/embed")[0].query.url === "https://example.org/artikel", "fetched by the instance, not the app");
  await app.evaluate(({ clipboard }) => clipboard.writeText("Text aus der Zwischenablage"));
  await capture.click("#paste");
  // The button reads the clipboard through the main process: wait for its answer.
  await waitIn(capture, () => document.getElementById("text").value !== "");
  assert.equal(await capture.inputValue("#text"), "Text aus der Zwischenablage");
  // Files: "Anhängen …" with the same checks as files.js.
  const files = tempDir("flowplan-capture-files-");
  writeFileSync(join(files, "Foto.png"), PNG);
  writeFileSync(join(files, "Notiz.md"), "# Notiz");
  writeFileSync(join(files, "Falsch.png"), "<svg onload=alert(1)>");
  await app.evaluate(({ dialog }, paths) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })), ["Foto.png", "Notiz.md", "Falsch.png"].map((n) => join(files, n)));
  await capture.click("#attach");
  await until(async () => (await capture.$$eval("#attachments li", (l) => l.length)) === 3, "a link and two files");
  assert.match(await capture.textContent("#status"), /Falsch\.png: content does not match its extension/);
  // Remove one again.
  await capture.click('#attachments li:has-text("Notiz.md") .chip-remove');
  await until(async () => (await capture.$$eval("#attachments li", (l) => l.length)) === 2, "removed");
  // A screen region (Linux: the overlay with this screen).
  if (process.platform === "linux") {
    await capture.click("#screen");
    const overlay = await windowWith(app, () => location.pathname.endsWith("region.html"));
    await overlay.waitForFunction(() => document.getElementById("shot").naturalWidth > 0);
    await overlay.mouse.move(40, 40);
    await overlay.mouse.down();
    await overlay.mouse.move(240, 160, { steps: 4 });
    await overlay.mouse.up();
    await until(async () => (await capture.$$eval("#attachments li", (l) => l.length)) === 3, "the region attached");
    assert.match(await capture.textContent("#attachments"), /Bildschirm \d{4}-\d{2}-\d{2}/);
  }
  // A voice note (Chromium's fake microphone): the instance's transcript is the text.
  await capture.fill("#text", "");
  const voice = await capture.$("#voice");
  const box = await voice.boundingBox();
  await capture.mouse.move(box.x + 5, box.y + 5);
  await capture.mouse.down();
  await capture.waitForFunction(() => document.getElementById("voice").classList.contains("recording"));
  await sleep(1200);
  await capture.mouse.up();
  await capture.waitForFunction(() => document.getElementById("text").value.includes("Diktierter Gedanke"), null, { timeout: 15000 });
  assert.equal(instance.to("/api/transcribe").length, 1);
  assert.match(instance.to("/api/transcribe")[0].body.toString("latin1"), /name="pageId"\r\n\r\n33333333-3333-4333-8333-333333333333/, "into the target's page (the inbox)");
  // … and the recording stays attached beside it (#941).
  await capture.waitForFunction(() => /Sprachnotiz|Voice note/.test(document.getElementById("attachments").textContent));
  // With the keyboard (and a screen reader's click): one press starts, the next one stops.
  const pressed = () => capture.getAttribute("#voice", "aria-pressed");
  const transcripts = () => capture.evaluate(() => document.getElementById("text").value.split("Diktierter Gedanke").length - 1);
  await capture.press("#voice", "Enter");
  await capture.waitForFunction(() => document.getElementById("voice").classList.contains("recording"));
  assert.equal(await pressed(), "true");
  assert.equal(await capture.textContent("#status"), "Recording… press again to stop");
  await shot(capture, "capture-voice.png");
  await sleep(800);
  await capture.press("#voice", "Space");
  await until(async () => (await transcripts()) === 2, "the second voice note");
  assert.equal(await pressed(), "false");
  // The shortcut let go before the microphone was ready: it does not record on.
  await capture.press("#text", "Control+Shift+R");
  await capture.waitForFunction(() => document.getElementById("status").textContent.startsWith("Recording"), null, { polling: 5 }).catch(() => {});
  await capture.waitForFunction(() => !document.getElementById("voice").classList.contains("recording") && !document.getElementById("status").textContent);
  assert.equal(await transcripts(), 2);
  // Let go and held again meanwhile: it records. Another window in front (the
  // system's question about the microphone): no key-up comes, it stops.
  await capture.evaluate(() => {
    const key = (type, more = {}) => document.getElementById("text").dispatchEvent(new KeyboardEvent(type, { key: "R", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true, ...more }));
    key("keydown");
    key("keyup");
    key("keydown");
  });
  await capture.waitForFunction(() => document.getElementById("voice").classList.contains("recording"));
  await sleep(800);
  assert.equal(await pressed(), "true", "still held");
  await capture.evaluate(() => window.dispatchEvent(new Event("blur")));
  await until(async () => (await transcripts()) === 3, "the third voice note");
  for (let n = 0; n < 2; n++) await capture.click('#attachments li:nth-last-child(1) .chip-remove');
  await capture.fill("#text", "Diktierter Gedanke");
  // The AI suggestion for the inbox, named by its database: that is where the
  // capture goes already, so its property counts at once.
  const suggested = () => capture.evaluate(() => [...document.querySelectorAll("#chips .kind-field")].map((li) => [li.querySelector("span").textContent, li.classList.contains("muted")]));
  instance.state.suggestion = { targetId: INBOX, targetName: "Eingang", title: "", fields: [{ id: "prio", name: "Priorität", value: "Hoch", label: "Hoch" }] };
  await capture.click("#suggest");
  await capture.waitForSelector("#suggestion:not([hidden])");
  await capture.click("#suggestion .chip-accept");
  assert.deepEqual(await suggested(), [["Priorität: Hoch", false]]);
  await capture.click("#chips .kind-field .chip-remove");
  assert.deepEqual(await suggested(), [], "taken back");
  delete instance.state.suggestion;
  // Chips to accept, nothing applied by itself.
  await capture.click("#suggest");
  await capture.waitForSelector("#suggestion:not([hidden])");
  assert.match(await capture.textContent("#suggestion"), /AI suggestion \(from the instance's AI\)Into “Projekte”✓×Title: Angebot für Kunde schreiben✓×Phase: Angebot✓×/);
  assert.match(await capture.textContent("#target-name"), /^Inbox/, "not applied by itself");
  // A property taken over is a chip like any other, removable; it says which
  // database it is for until that one is the target.
  await capture.click('#suggestion .capture-chip:has-text("Phase") .chip-accept');
  assert.deepEqual(await suggested(), [["Phase: Angebot · Into “Projekte”", true]]);
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text", "back in the text");
  await shot(capture, "capture-suggestion.png");
  await capture.click('#suggestion .capture-chip:has-text("Projekte") .chip-accept');
  assert.match(await capture.textContent("#target-name"), /^Projekte/);
  assert.deepEqual(await suggested(), [["Phase: Angebot", false]]);
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === 3, "with files");
  const withFiles = instance.state.saved[2];
  assert.equal(withFiles.fields.targetId, PROJECTS);
  assert.equal(withFiles.fields.url, "https://example.org/artikel");
  assert.deepEqual(typeof withFiles.fields.cells === "string" ? JSON.parse(withFiles.fields.cells) : withFiles.fields.cells, { phase: "Angebot" }, "the property taken over");
  assert.deepEqual(await suggested(), [], "gone with the capture");
  assert.equal(withFiles.fields.linkTitle, "Ein guter Artikel");
  assert.deepEqual(withFiles.files.map((f) => f.name).slice(0, 1), ["Foto.png"]);
  if (process.platform === "linux") assert.match(withFiles.files[1].name, /^Bildschirm .*\.png$/);
  const recording = withFiles.files.find((f) => /^(Sprachnotiz|Voice note)\.(webm|ogg|m4a)$/.test(f.name));
  assert.ok(recording && /^audio\//.test(recording.type), "the transcribed recording is saved too (#941)");
  assert.equal(withFiles.fields.transcribe, undefined, "not transcribed a second time");
  assert.match(instance.to("/api/capture/save").at(-1).headers["content-type"], /^multipart\/form-data/);
  // Signed out: said so, the text stays.
  instance.state.signedOut = true;
  await clickMenu(app, "quick-capture");
  await capture.fill("#text", "Bleibt hier");
  await capture.press("#text", "Enter");
  await capture.waitForFunction(() => document.getElementById("status").classList.contains("error"));
  assert.match(await capture.textContent("#status"), /localhost/);
  assert.equal(await capture.inputValue("#text"), "Bleibt hier", "the text stays");
  // Typed on meanwhile: the text that was not saved comes back before that.
  await capture.evaluate(() => {
    const text = document.getElementById("text");
    text.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    text.value = "und weiter";
  });
  await capture.waitForFunction(() => document.getElementById("status").classList.contains("error"));
  assert.equal(await capture.inputValue("#text"), "Bleibt hier\nund weiter");
  await capture.fill("#text", "Bleibt hier");
  instance.state.signedOut = false;
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  // Esc keeps the draft.
  await clickMenu(app, "quick-capture");
  assert.equal(await capture.inputValue("#text"), "Bleibt hier", "a draft stays");
  await capture.fill("#text", "");
  await capture.press("#text", "Escape");
  console.log("✔ Schnell erfassen: Ziel, Kürzel, Rückgängig, Zwischenablage, Anhänge, Ausschnitt, Sprachnotiz, Vorschlag");
}

// "As a task" is remembered per target: ticked once for the journal, it
// stays ticked there after saving (and in a new window); other targets keep
// their own choice. The own task page (the preview's `task`) is always a
// task: ticked and disabled.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const pick = async (search) => {
    await capture.press("#text", "Tab");
    await capture.waitForSelector("#picker:not([hidden])");
    await capture.type("#picker-search", search);
    await capture.press("#picker-search", "Enter");
    await capture.waitForSelector("#picker", { state: "hidden" });
  };
  const taskState = () => capture.evaluate(() => ({ checked: document.getElementById("task").checked, disabled: document.getElementById("task").disabled, hint: document.getElementById("task-hint").hidden ? "" : document.getElementById("task-hint").textContent }));
  await pick("tagebuch");
  assert.match(await capture.textContent("#target-name"), /^Tagebuch/);
  assert.deepEqual(await taskState(), { checked: false, disabled: false, hint: "" }, "the journal: a note by default");
  await capture.check("#task");
  await until(() => config().captureTask?.a1?.includes(JOURNAL), "remembered for the journal");
  assert.deepEqual(await taskState(), { checked: true, disabled: false, hint: "(remembered)" });
  assert.match(await capture.getAttribute("#task-label", "title"), /^Remembered for “Tagebuch”/);
  await shot(capture, "capture-task-remembered.png");
  const before = instance.state.saved.length;
  for (const [i, line] of ["Zahnarzt anrufen", "Steuer machen"].entries()) {
    await capture.fill("#text", line);
    await capture.press("#text", "Enter");
    await until(() => instance.state.saved.length === before + i + 1, `saved ${line}`);
    await capture.waitForSelector("#toast:not([hidden])");
    assert.equal(await capture.inputValue("#text"), "", "saved");
    assert.equal(await capture.isChecked("#task"), true, "still ticked after saving");
  }
  assert.deepEqual(instance.state.saved.slice(before).map((s) => [s.fields.targetId, s.fields.task]), [[JOURNAL, true], [JOURNAL, true]], "both as tasks into the journal");
  // Another target keeps its own choice; back at the journal it is ticked again.
  await pick("projekte");
  assert.deepEqual(await taskState(), { checked: false, disabled: false, hint: "" });
  await pick("tagebuch");
  assert.deepEqual(await taskState(), { checked: true, disabled: false, hint: "(remembered)" });
  // The own task page: always a task, the box disabled with a hint.
  instance.state.alwaysTask = [PAGE];
  await pick("notizen");
  await capture.waitForFunction(() => document.getElementById("task").disabled);
  assert.deepEqual(await taskState(), { checked: true, disabled: true, hint: "(always here)" });
  assert.match(await capture.getAttribute("#task-label", "title"), /“Tasks” page always becomes a task/);
  await shot(capture, "capture-task-always.png");
  await capture.fill("#text", "Einkaufen");
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === before + 3, "saved into the task page");
  assert.equal(instance.state.saved.at(-1).fields.task, true);
  assert.equal(config().captureTask.a1.includes(PAGE), false, "nothing remembered for it: the instance decides");
  delete instance.state.alwaysTask;
  // Unticked again for the journal: forgotten.
  await pick("tagebuch");
  await capture.uncheck("#task");
  await until(() => !config().captureTask?.a1?.includes(JOURNAL), "unticked: forgotten");
  assert.deepEqual(await taskState(), { checked: false, disabled: false, hint: "" });
  await pick("projekte");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: „Als Aufgabe“ je Ziel gemerkt, eigene Aufgabenseite immer Aufgabe");
}

// "+ Eigenschaft" (Flowplan #821): any property of the target database set
// with a picker – a select, a number, a relation's records searched on the
// instance – each a removable chip; ">09" that may mean two records offers
// them; the values go with the save; a target without properties has no button.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  await capture.press("#text", "Tab");
  await capture.waitForSelector("#picker:not([hidden])");
  await capture.type("#picker-search", "eingang");
  await capture.press("#picker-search", "Enter");
  await capture.waitForSelector("#add-field:not([hidden])");
  assert.equal((await capture.textContent("#add-field")).trim(), "+ Property");
  const fieldChip = (id) => capture.evaluate((id) => document.querySelector(`#chips li[data-field="${id}"] span`)?.textContent || "", id);
  // ">09": two projects – pick one, its text goes.
  await capture.fill("#text", "Drehtag morgen >09");
  await capture.waitForSelector("#chips .capture-candidate");
  assert.deepEqual(await capture.$$eval("#chips .capture-candidate", (b) => b.map((x) => x.textContent)), ["094 - Højkant", "095 - Nordlys"]);
  await capture.click('#chips .capture-candidate:has-text("094")');
  assert.equal(await capture.inputValue("#text"), "Drehtag morgen");
  assert.equal(await fieldChip("proj"), "Projekt: 094 - Højkant");
  // A select: the property, then the option – typing filters, Enter picks.
  await capture.click("#add-field");
  await capture.waitForSelector("#field-picker:not([hidden])");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "field-search");
  assert.deepEqual(await capture.$$eval("#field-list li span", (s) => s.map((x) => x.textContent)), ["Projekt", "Priorität", "Zuständig", "Budget", "Erledigt", "Tags"], "no formula");
  await shot(capture, "capture-fields.png");
  await capture.type("#field-search", "prio");
  await capture.press("#field-search", "Enter");
  await capture.type("#field-search", "mit");
  await capture.press("#field-search", "Enter");
  await capture.waitForSelector("#field-picker", { state: "hidden" });
  assert.equal(await fieldChip("prio"), "Priorität: Mittel");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text", "back in the text");
  // A number: a small form, Enter sets it.
  await capture.click("#add-field");
  await capture.type("#field-search", "budget");
  await capture.press("#field-search", "Enter");
  await capture.waitForSelector("#field-editor input[type=number]");
  await capture.fill("#field-editor input[type=number]", "12.5");
  await capture.press("#field-editor input[type=number]", "Enter");
  assert.equal(await fieldChip("budget"), "Budget: 12.5");
  // A relation: records searched on the instance; a second one gathers.
  await capture.click("#add-field");
  await capture.type("#field-search", "projekt");
  await capture.press("#field-search", "Enter");
  assert.match(await capture.textContent("#field-picker-head"), /^Projekt · Projekte$/);
  await capture.type("#field-search", "nord");
  await capture.waitForFunction(() => [...document.querySelectorAll("#field-list li span")].map((x) => x.textContent).join() === "095 - Nordlys");
  await capture.press("#field-search", "Enter");
  assert.equal(await fieldChip("proj"), "Projekt: 094 - Højkant, 095 - Nordlys");
  assert.equal(instance.to("/api/capture/records").at(-1).query.q, "nord");
  // Esc: back to the properties, then closed – the window stays.
  await capture.click("#add-field");
  await capture.type("#field-search", "erledigt");
  await capture.press("#field-search", "Enter");
  await capture.waitForSelector("#field-editor input[type=checkbox]");
  await capture.keyboard.press("Escape");
  await capture.waitForSelector("#field-list:not([hidden])");
  await capture.keyboard.press("Escape");
  await capture.waitForSelector("#field-picker", { state: "hidden" });
  assert.equal(await captureVisible(), true);
  // Removed again: not sent.
  await capture.click('#chips li[data-field="budget"] .chip-remove');
  assert.equal(await fieldChip("budget"), "");
  const before = instance.state.saved.length;
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === before + 1, "saved with properties");
  const sent = instance.state.saved.at(-1).fields;
  assert.equal(sent.text, "Drehtag morgen");
  assert.deepEqual(sent.fields, { proj: [HOJKANT, NORDLYS], prio: "Mittel" });
  // The instance has it a moment before the window hears so.
  await until(() => capture.evaluate(() => document.querySelectorAll("#chips li[data-field]").length === 0), "saved: the chips go", 5000);
  // What the instance did not take is said.
  instance.state.skip = ["Priorität"];
  await capture.fill("#text", "Noch eins");
  await capture.click("#add-field");
  await capture.type("#field-search", "prio");
  await capture.press("#field-search", "Enter");
  await capture.press("#field-search", "Enter");
  await capture.press("#text", "Enter");
  await capture.waitForFunction(() => document.getElementById("toast-text").textContent.includes("not set: Priorität"));
  delete instance.state.skip;
  // "Save" with a property's form still open takes along what stands in it;
  // what does not fit is said, and nothing is saved without it.
  const budget = async (value) => {
    await capture.click("#add-field");
    await capture.type("#field-search", "budget");
    await capture.press("#field-search", "Enter");
    await capture.waitForSelector("#field-editor input[type=number]");
    await capture.type("#field-editor input[type=number]", value);
  };
  await capture.fill("#text", "Mit Budget");
  await budget("1e");
  const count = instance.state.saved.length;
  await capture.click("#save");
  await capture.waitForFunction(() => document.getElementById("status").textContent === "Please enter a valid value.");
  assert.equal(await capture.isVisible("#field-editor input[type=number]"), true, "still open");
  assert.equal(await capture.evaluate(() => document.activeElement.type), "number");
  await capture.fill("#field-editor input[type=number]", "42");
  await capture.click("#save");
  await until(() => instance.state.saved.length === count + 1, "saved with the button");
  assert.deepEqual([instance.state.saved.at(-1).fields.text, instance.state.saved.at(-1).fields.fields], ["Mit Budget", { budget: 42 }]);
  await until(() => capture.evaluate(() => document.querySelectorAll("#chips li[data-field]").length === 0), "saved: the chips go", 5000);
  // Left empty, it asks for nothing.
  await capture.fill("#text", "Ohne Budget");
  await budget("");
  await capture.click("#save");
  await until(() => instance.state.saved.length === count + 2, "saved without it");
  assert.equal("fields" in instance.state.saved.at(-1).fields, false);
  await capture.waitForSelector("#field-picker", { state: "hidden" });
  // Another target without properties: no button, nothing kept.
  await capture.press("#text", "Tab");
  await capture.type("#picker-search", "notizen");
  await capture.press("#picker-search", "Enter");
  await capture.waitForSelector("#add-field", { state: "hidden" });
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: „+ Eigenschaft“ und >Titel");
}

// "#" (Flowplan #1122): a list at the "#" – into a database its tags, into a
// page the headings the preview names; ↑↓, Enter, Tab or a click picks
// (Enter does not save then), Esc closes the list only; an instance before
// 0.14.3 sends no headings: no list.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const pick = async (name) => {
    await capture.press("#text", "Tab");
    await capture.type("#picker-search", name);
    await capture.press("#picker-search", "Enter");
    await capture.waitForSelector("#picker", { state: "hidden" });
  };
  const hashOptions = () => capture.$$eval("#hash-list li span", (s) => s.map((x) => x.textContent));
  const savedBefore = instance.state.saved.length;
  // The inbox: the options of its tag property.
  await pick("eingang");
  await capture.waitForSelector("#add-field:not([hidden])");
  await capture.fill("#text", "Anrufen ");
  await capture.type("#text", "#rü");
  await capture.waitForSelector("#hash-list:not([hidden])");
  assert.deepEqual(await hashOptions(), ["Rückruf nötig"]);
  assert.equal(await capture.textContent("#hash-list li small"), "Tags", "the property beside it");
  assert.equal(await capture.getAttribute("#hash-list", "aria-label"), "Tags");
  await capture.keyboard.press("Enter");
  await capture.waitForSelector("#hash-list", { state: "hidden" });
  assert.equal(await capture.inputValue("#text"), "Anrufen #Rückruf-nötig ");
  // "#kunde" names the one tag as typed: no list, Enter would save.
  await capture.type("#text", "#kunde");
  await sleep(400);
  assert.equal(await capture.isHidden("#hash-list"), true, "typed already: no list");
  // A page: its headings, filtered as the instance compares.
  await pick("notizen");
  await capture.fill("#text", "");
  await capture.type("#text", "Joggen #rou");
  await capture.waitForSelector("#hash-list:not([hidden])");
  assert.deepEqual(await hashOptions(), ["Routinen am Abend", "Routine-Check", "Morning routines"], "those that start with it first");
  assert.equal(await capture.getAttribute("#hash-list", "role"), "listbox");
  assert.equal(await capture.getAttribute("#hash-list", "aria-label"), "Headings");
  assert.equal(await capture.getAttribute("#text", "aria-expanded"), "true");
  assert.equal(await capture.getAttribute("#text", "aria-controls"), "hash-list");
  assert.equal(await capture.getAttribute("#text", "aria-activedescendant"), "hash-0");
  assert.deepEqual(await capture.$$eval("#hash-list li", (lis) => lis.map((li) => [li.role, li.getAttribute("aria-selected")])), [["option", "true"], ["option", "false"], ["option", "false"]]);
  // At the "#", inside the window.
  const box = await capture.evaluate(() => {
    const list = document.getElementById("hash-list").getBoundingClientRect();
    const text = document.getElementById("text").getBoundingClientRect();
    return { top: list.top, left: list.left, right: list.right, bottom: list.bottom, textTop: text.top, textLeft: text.left, width: innerWidth, height: innerHeight };
  });
  assert.ok(box.top > box.textTop + 20 && box.left > box.textLeft + 40 && box.right <= box.width && box.bottom <= box.height, JSON.stringify(box));
  await shot(capture, "capture-hash.png");
  await capture.emulateMedia({ colorScheme: "dark" });
  await shot(capture, "capture-hash-dark.png");
  await capture.emulateMedia({ colorScheme: null });
  // ↓↓ ↑: the active one moves; Enter takes it, nothing saved.
  await capture.keyboard.press("ArrowDown");
  await capture.keyboard.press("ArrowDown");
  assert.equal(await capture.getAttribute("#text", "aria-activedescendant"), "hash-2");
  await capture.keyboard.press("ArrowUp");
  assert.equal(await capture.textContent("#hash-list li.active span"), "Routine-Check");
  await capture.keyboard.press("ArrowDown");
  await capture.keyboard.press("Enter");
  await capture.waitForSelector("#hash-list", { state: "hidden" });
  assert.equal(await capture.inputValue("#text"), "Joggen #Morning-routines ");
  assert.equal(await capture.getAttribute("#text", "aria-expanded"), "false");
  assert.equal(await capture.evaluate(() => document.getElementById("text").hasAttribute("aria-activedescendant")), false);
  await until(async () => (await chipTexts(capture)).includes("Unter: Morning routines×"), "the chip: under the heading");
  assert.equal(instance.state.saved.length, savedBefore, "Enter in the list saves nothing");
  // Tab picks too; a click picks.
  await capture.fill("#text", "");
  await capture.type("#text", "Rückblick #wo");
  await capture.waitForSelector("#hash-list:not([hidden])");
  await capture.keyboard.press("Tab");
  await capture.waitForSelector("#hash-list", { state: "hidden" });
  assert.equal(await capture.isHidden("#picker"), true, "not the target picker");
  assert.equal(await capture.inputValue("#text"), "Rückblick #Wochenrückblick ");
  await capture.fill("#text", "");
  await capture.type("#text", "Urlaub #ete");
  await capture.waitForSelector("#hash-list:not([hidden])");
  await capture.click('#hash-list li:has-text("Été 2026")');
  assert.equal(await capture.inputValue("#text"), "Urlaub #Été-2026 ");
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text");
  // Esc: the list only, the window stays; typing opens it again.
  await capture.type("#text", "#ide");
  await capture.waitForSelector("#hash-list:not([hidden])");
  assert.deepEqual(await hashOptions(), ["Ideen & Notizen"]);
  await capture.keyboard.press("Escape");
  await capture.waitForSelector("#hash-list", { state: "hidden" });
  assert.equal(await captureVisible(), true, "Esc closes the list only");
  await capture.type("#text", "e");
  await capture.waitForSelector("#hash-list:not([hidden])");
  assert.deepEqual(await hashOptions(), ["Ideen & Notizen"], "typing again opens it");
  // Not in a later line: the instance reads "#Heading" in the first only.
  await capture.fill("#text", "Titel\n");
  await capture.type("#text", "#rou");
  await sleep(400);
  assert.equal(await capture.isHidden("#hash-list"), true, "a later line: no headings");
  // An instance before 0.14.3: no headings, "#" stays text.
  instance.state.headings = undefined;
  await capture.fill("#text", "Alt ");
  const asked = instance.to("/api/capture/preview").length;
  await capture.type("#text", "#rou");
  await until(() => instance.to("/api/capture/preview").slice(asked).some((r) => r.body.toString("utf8").includes("#rou")), "previewed");
  await sleep(300);
  assert.equal(await capture.isHidden("#hash-list"), true, "no headings: no list");
  delete instance.state.headings;
  await capture.fill("#text", "");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  assert.equal(instance.state.saved.length, savedBefore, "nothing saved");
  console.log("✔ Schnell erfassen: „#“ schlägt Überschriften und Tags vor");
}

// "Template" (flowplan#1937): the target database's record templates, its
// default preselected and not sent, "No template" as "none"; nothing for a
// target without templates; another target, saving and an empty window reset it.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const pick = async (name) => {
    await capture.press("#text", "Tab");
    await capture.type("#picker-search", name);
    await capture.press("#picker-search", "Enter");
    await capture.waitForSelector("#picker", { state: "hidden" });
  };
  const chosen = () => capture.evaluate(() => (document.getElementById("template-row").hidden ? null : document.getElementById("template").value));
  const saved = async (text) => {
    const before = instance.state.saved.length;
    await capture.fill("#text", text);
    await capture.press("#text", "Enter");
    await until(() => instance.state.saved.length === before + 1, `saved ${text}`);
    await capture.waitForFunction(() => document.getElementById("text").value === "");
    return instance.state.saved.at(-1).fields.templateId;
  };
  for (const name of ["notizen", "projekte", "tagebuch"]) {
    await pick(name);
    assert.equal(await chosen(), null, `${name}: no templates, no choice`);
  }
  await pick("eingang");
  await capture.waitForSelector("#template-row:not([hidden])");
  assert.equal(await capture.evaluate(() => document.getElementById("template").labels[0].querySelector("span").textContent), "Template", "labelled");
  assert.deepEqual(await capture.$$eval("#template option", (o) => o.map((x) => x.textContent)), ["No template", "Besprechung", "Notiz"]);
  assert.equal(await chosen(), DEFAULT_TEMPLATE, "the default preselected");
  assert.equal(await saved("Mit Standard"), undefined, "the default is not sent");
  await capture.selectOption("#template", TEMPLATE);
  await capture.fill("#text", "Weggelegt");
  // A draft put away keeps its template.
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  await sleep(300);
  assert.equal(await chosen(), TEMPLATE, "kept with the draft");
  await capture.waitForSelector("#add-field:not([hidden])");
  await capture.fill("#text", "Treffen morgen #kunde");
  await until(async () => (await chipTexts(capture)).length === 2, "two chips");
  await shot(capture, "capture-template.png");
  await capture.emulateMedia({ colorScheme: "dark" });
  await shot(capture, "capture-template-dark.png");
  await capture.emulateMedia({ colorScheme: null });
  assert.equal(await saved("Mit Vorlage"), TEMPLATE);
  assert.equal(await chosen(), DEFAULT_TEMPLATE, "saved: the default again");
  await capture.selectOption("#template", "none");
  assert.equal(await saved("Ohne Vorlage"), "none");
  // Another target: the choice goes.
  await capture.selectOption("#template", "none");
  await pick("projekte");
  await pick("eingang");
  assert.equal(await chosen(), DEFAULT_TEMPLATE);
  // A quick action's template is the chosen one; the next plain window has the default.
  const preset = (value) => app.evaluate(({ BrowserWindow }, value) => BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("capture.html")).webContents.send("flowplan:capture-preset", value), value);
  const action = { actionId: "npc", kind: "template", name: "NPC", target: INBOX, task: false, prefix: "", paste: false };
  await preset({ ...action, template: TEMPLATE });
  await until(async () => (await chosen()) === TEMPLATE, "the action's template");
  await preset(null);
  await until(async () => (await chosen()) === DEFAULT_TEMPLATE, "the default again");
  // One that is gone: the default, never sent.
  await preset({ ...action, template: PAGE });
  await until(() => capture.evaluate(() => !document.getElementById("action").hidden), "the action");
  assert.equal(await chosen(), DEFAULT_TEMPLATE);
  assert.equal(await saved("Vorlage gelöscht"), undefined);
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: Vorlage wählen");
}

// The next capture is written while the last one is still on its way: both are
// saved, in their order, and nothing typed goes.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const before = instance.state.saved.length;
  instance.state.holdAnswer = 1500;
  await capture.fill("#text", "Erste Notiz");
  await capture.press("#text", "Enter");
  await until(() => instance.state.holding, "the first one on its way");
  assert.equal(await capture.inputValue("#text"), "", "room for the next one at once");
  await capture.type("#text", "Zweite Notiz");
  await capture.press("#text", "Control+Enter");
  await capture.type("#text", "Dritte");
  assert.ok(instance.state.holding, "typed while the first one was on its way");
  await until(() => instance.state.saved.length === before + 2, "both saved");
  assert.deepEqual(instance.state.saved.slice(before).map((s) => s.fields.text), ["Erste Notiz", "Zweite Notiz"]);
  await capture.waitForFunction(() => !document.getElementById("toast").hidden && !document.getElementById("status").textContent);
  assert.equal(await capture.inputValue("#text"), "Dritte");
  assert.equal(await captureVisible(), true, "Ctrl+Enter closes only when nothing new was begun");
  // "Close" (Ctrl+W, ⌘W): put away, the draft stays.
  const closeFront = () =>
    app.evaluate(({ BrowserWindow, Menu }) => {
      const item = Menu.getApplicationMenu().getMenuItemById("close-window");
      item.click({}, BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("capture.html")));
      return item.accelerator;
    });
  assert.equal(await closeFront(), "CmdOrCtrl+W");
  await until(async () => !(await captureVisible()), "Close puts it away");
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  assert.equal(await capture.inputValue("#text"), "Dritte", "the draft stays");
  await capture.press("#text", "Control+Enter");
  await until(() => instance.state.saved.at(-1).fields.text === "Dritte", "the third one saved");
  await until(async () => !(await captureVisible()), "and the window goes");
  // Opened again it does not say that it is still saving. What was asked for a
  // capture that went belongs to that one: the suggestion is not offered for
  // the next, and undoing one leaves the next one's "Undo".
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window once more");
  assert.equal(await capture.textContent("#status"), "");
  const answered = (path) => instance.to(path).length;
  instance.state.hold = { "/api/ai/capture/suggest": 2000, "/api/capture/undo": 2000 };
  const asked = answered("/api/ai/capture/suggest");
  await capture.fill("#text", "Vierte Notiz");
  await capture.click("#suggest");
  await until(() => answered("/api/ai/capture/suggest") === asked + 1, "a suggestion asked for");
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.at(-1).fields.text === "Vierte Notiz", "the fourth one saved");
  await capture.waitForFunction(() => !document.getElementById("toast").hidden && !document.getElementById("status").textContent);
  await capture.click("#toast-undo");
  await capture.fill("#text", "Fünfte Notiz");
  await capture.press("#text", "Enter");
  await until(() => instance.state.undone.at(-1)?.rowId === instance.state.saved.at(-2).rowId, "the fourth one undone");
  await capture.waitForFunction(() => document.getElementById("status").textContent === "Undone.");
  assert.equal(await capture.isVisible("#toast-undo"), true, "the fifth one can still be undone");
  assert.equal(await capture.isVisible("#suggestion"), false);
  // A voice note still on its way to becoming text keeps the window.
  instance.state.hold = { "/api/transcribe": 1500 };
  const notes = answered("/api/transcribe");
  await capture.press("#voice", "Enter");
  await capture.waitForFunction(() => document.getElementById("voice").classList.contains("recording"));
  await sleep(800);
  await capture.press("#voice", "Enter");
  await until(() => answered("/api/transcribe") === notes + 1, "transcribed");
  await capture.fill("#text", "Sechste Notiz");
  await capture.press("#text", "Control+Enter");
  await until(() => instance.state.saved.at(-1).fields.text === "Sechste Notiz", "the sixth one saved");
  await capture.waitForFunction(() => document.getElementById("text").value === "Diktierter Gedanke");
  assert.equal(await captureVisible(), true, "it did not go while the note was on its way");
  instance.state.hold = {};
  await capture.click("#attachments .chip-remove");
  // On its way for longer than an undo is taken, then queued after all: the
  // "Undo" beside it counts from then on.
  instance.state.hold = { "/api/capture/save": 60_000 };
  const tries = answered("/api/capture/save");
  await capture.fill("#text", "Siebte Notiz");
  await capture.press("#text", "Enter");
  await until(() => answered("/api/capture/save") === tries + 1, "the seventh one on its way");
  await app.evaluate(() => {
    const now = Date.now;
    globalThis.clockBack = () => (Date.now = now);
    Date.now = () => now() + 90_000;
  });
  await instance.stop();
  await capture.waitForSelector("#toast.queued:not([hidden])");
  await capture.click("#toast-undo");
  await capture.waitForFunction(() => document.getElementById("status").textContent !== "Working…" && document.getElementById("status").textContent);
  assert.equal(await capture.textContent("#status"), "Undone.");
  await capture.waitForSelector("#queue", { state: "hidden" });
  await app.evaluate(() => void globalThis.clockBack());
  instance.state.hold = {};
  await instance.start();
  await capture.fill("#text", "");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: weiterschreiben, während gespeichert wird");
}

// With the keyboard alone through the window: Tab opens the list of targets,
// Tab there takes one and goes on, to the button that saves – and to "Undo",
// which stands while one is there. The button is for whoever has no Enter.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const focused = () => capture.evaluate(() => document.activeElement.id);
  // Tab from the text on, until `id` has the focus: the ids on the way.
  const walk = async (id) => {
    const way = [];
    while (way.at(-1) !== id && way.length < 25) {
      await capture.keyboard.press("Tab");
      way.push(await focused());
    }
    return way;
  };
  await capture.fill("#text", "Ohne Maus");
  // On to "+ Property", which the new target turns out not to have: to the next.
  await capture.waitForSelector("#add-field:not([hidden])");
  await capture.press("#text", "Tab");
  await capture.fill("#picker-search", "proj");
  await capture.press("#picker-search", "Tab");
  assert.match(await capture.textContent("#target-name"), /^Projekte/);
  await capture.waitForSelector("#add-field", { state: "hidden" });
  assert.equal(await focused(), "paste");
  await capture.fill("#text", "Ohne Maus #kunde");
  await until(async () => (await chipTexts(capture)).length === 1, "the chip");
  await capture.press("#text", "Tab");
  await capture.fill("#picker-search", "inbox");
  await capture.press("#picker-search", "Tab");
  assert.equal(await capture.isHidden("#picker"), true);
  assert.match(await capture.textContent("#target-name"), /^Inbox/, "Tab takes the target");
  // The first control after the text, and it stays there while the chips and
  // the properties of the target arrive.
  assert.equal(await capture.evaluate(() => document.activeElement.className), "chip-remove");
  await capture.waitForSelector("#add-field:not([hidden])");
  await sleep(600);
  assert.equal(await capture.evaluate(() => document.activeElement.className), "chip-remove", "still there once the chips are drawn anew");
  const way = await walk("save");
  assert.deepEqual([way[0], way.at(-1)], ["add-field", "save"], way.join());
  assert.ok(!way.includes("text") && !way.includes("picker-search"), way.join());
  // Shift+Tab in the list takes the target as well, back to the text.
  await capture.focus("#text");
  await capture.press("#text", "Tab");
  await capture.press("#picker-search", "Shift+Tab");
  assert.equal(await capture.isHidden("#picker"), true);
  assert.equal(await focused(), "text");
  await capture.focus("#save");
  assert.equal(await capture.getByRole("button", { name: "Save", exact: true }).getAttribute("id"), "save");
  await shot(capture, "capture-save.png");
  await capture.keyboard.press("Enter");
  await until(() => instance.state.saved.at(-1).fields.text === "Ohne Maus #kunde", "saved with the button");
  assert.equal(await focused(), "text", "one writes on in the text");
  // "Undo" from the keyboard, later than ten seconds: it stands while one is there.
  await capture.waitForSelector("#toast:not([hidden])");
  await capture.press("#text", "Tab");
  await capture.press("#picker-search", "Tab");
  await walk("toast-undo");
  assert.equal(await focused(), "toast-undo");
  await sleep(11_500);
  assert.equal(await captureVisible(), true);
  assert.equal(await focused(), "toast-undo", "it stands while the keyboard is on it");
  await capture.keyboard.press("Enter");
  await until(() => instance.state.undone.at(-1)?.rowId === instance.state.saved.at(-1).rowId, "undone after more than ten seconds");
  await capture.waitForFunction(() => document.getElementById("status").textContent === "Undone.");
  // The button's colours are those of the other main buttons, and in every
  // language the hint beside it can be read in full.
  const look = await capture.evaluate(() => {
    const { backgroundColor, color } = getComputedStyle(document.getElementById("save"));
    const probe = document.createElement("i");
    probe.className = "probe";
    document.body.append(probe);
    const token = (name) => ((probe.style.color = `var(${name})`), getComputedStyle(probe).color);
    const tokens = [token("--blue"), token("--on-blue")];
    probe.remove();
    return { own: [backgroundColor, color], tokens };
  });
  assert.deepEqual(look.own, look.tokens);
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]) {
    const texts = JSON.parse(readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), "utf8"));
    const cut = await capture.evaluate(
      ([hint, save]) => {
        const node = document.getElementById("hint");
        node.replaceChildren(...hint.split(" · ").flatMap((part, i) => [i ? " · " : "", Object.assign(document.createElement("span"), { textContent: part })]));
        document.getElementById("save").textContent = save;
        const box = (x) => x.getBoundingClientRect();
        const button = box(document.getElementById("save"));
        return [
          ...[...node.children].filter((x) => box(x).left < 0 || box(x).right > button.left || box(x).bottom > innerHeight).map((x) => x.textContent),
          ...(node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1 ? ["hint"] : []),
          ...(button.right > innerWidth || button.bottom > innerHeight ? ["button"] : []),
          ...(document.documentElement.scrollHeight > innerHeight ? ["page"] : []),
        ];
      },
      [texts["capture.hint"], texts["capture.save"]],
    );
    assert.deepEqual(cut, [], lang);
  }
  await capture.reload();
  await capture.waitForFunction(() => document.getElementById("target-name").textContent);
  await capture.fill("#text", "");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: nur mit der Tastatur bis „Speichern“ und „Rückgängig“, Schaltfläche und Hinweis");
}

// Offline: the capture waits in the queue (window, tray), is sent once the
// instance is back – an answer lost on the way is retried with the same key,
// so the instance has it exactly once.
{
  await instance.stop();
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await capture.waitForSelector("#template-row:not([hidden])");
  await capture.selectOption("#template", "none");
  await capture.fill("#text", "Offline notiert #kunde");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.querySelector("#toast.queued") && !document.getElementById("toast").hidden);
  assert.match(await capture.textContent("#toast-text"), /^No connection to localhost:\d+ – queued/);
  assert.equal(await capture.inputValue("#text"), "", "in the queue, not lost");
  await waitIn(capture, () => document.getElementById("queue").textContent === "1 queued");
  // Queued, the window goes with the toast – ten seconds to undo; opened
  // again, it still says what waits (the screenshot needs it on screen).
  await sleep(2500);
  assert.equal(await captureVisible(), true, "time to undo");
  assert.equal(await capture.isVisible("#toast-undo"), true);
  await until(async () => !(await captureVisible()), "the window goes after queueing");
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  assert.equal(await capture.textContent("#queue"), "1 queued");
  // Sent from the keyboard as well: a button that says what it does, and
  // beside it the number for a screen reader.
  await capture.focus("#queue");
  assert.equal(await capture.getByRole("button", { name: "Send now: 1 queued" }).getAttribute("id"), "queue");
  assert.equal(await capture.textContent("#queue-status[role=status]"), "1 queued");
  await shot(capture, "capture-queued.png");
  const queueFile = join(dir, "capture", "a1.json");
  assert.ok(existsSync(queueFile), "kept in the user data folder");
  const stored = JSON.parse(readFileSync(queueFile, "utf8"));
  assert.equal(stored.v, 1);
  if (stored.encrypted) assert.doesNotMatch(readFileSync(queueFile, "utf8"), /Offline notiert/, "encrypted at rest");
  const tray = await until(async () => (await app.evaluate(() => globalThis.seen.tray.at(-1)))?.find((i) => i.id === "tray-capture-queue"), "the tray shows it");
  assert.equal(tray.label, "1 waiting for a connection – send now");
  const before = instance.state.saved.length;
  // Back – and the first answer gets lost.
  instance.state.loseAnswer = true;
  await instance.start();
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await until(() => instance.to("/api/capture/save").filter((r) => r.headers["idempotency-key"] && JSON.stringify(instance.state.saved.at(-1)?.fields || {}).includes("Offline notiert")).length >= 1, "sent once the instance is back", 30000);
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await waitIn(capture, () => document.getElementById("queue").hidden, null, 30000);
  assert.equal(await capture.evaluate(() => document.activeElement.id), "text", "the button went: one writes on in the text");
  const attempts = instance.to("/api/capture/save").filter((r) => r.body.toString("utf8").includes("Offline notiert"));
  assert.ok(attempts.length >= 2, "retried after the lost answer");
  assert.equal(new Set(attempts.map((r) => r.headers["idempotency-key"])).size, 1, "with the same key");
  assert.equal(new Set(attempts.map((r) => r.body.toString("base64"))).size, 1, "and the same body");
  assert.equal(instance.state.saved.length, before + 1, "saved exactly once");
  assert.equal(instance.state.saved.at(-1).fields.templateId, "none", "the queue keeps the template choice");
  assert.equal(JSON.parse(readFileSync(queueFile, "utf8")).v, 1);
  await until(async () => !(await app.evaluate(() => globalThis.seen.tray.at(-1)))?.some((i) => i.id === "tray-capture-queue"), "the tray is clear");
  const recent = (await app.evaluate(() => globalThis.seen.tray.at(-1))).find((i) => i.id === "tray-captured");
  assert.ok(recent.submenu.some((e) => e.label === "Offline notiert #kunde"), "Recently Captured in the tray");
  await capture.press("#text", "Escape");
  console.log("✔ Ohne Verbindung: Warteschlange, gesendet ohne Doppel");
}

// An entry as the target (flowplan#1930): found by typing in the picker, below
// the other matches; "As a task" ticked, headings, no "+ Property"; save,
// queue and undo carry its rowId; only one the instance offered is sent; kept
// for the window, never in config.json; an older instance: no entries, asked once.
{
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await until(captureVisible, "the capture window");
  const rows = () => capture.$$eval("#picker-list li", (lis) => lis.map((li) => [li.querySelector("span")?.textContent || "", li.querySelector("small")?.textContent || li.textContent]));
  const open = async (search) => {
    await capture.press("#text", "Tab");
    await capture.waitForSelector("#picker:not([hidden])");
    await capture.type("#picker-search", search);
  };
  const entryRow = () => capture.waitForSelector('#picker-list li[data-id^="entry:"]');
  const configBefore = JSON.stringify([config().captureRecent, config().captureTask]);
  const askedEntries = () => instance.to("/api/capture/entries").map((r) => r.query.q);
  // One character asks nothing; two ask once.
  await open("n");
  await sleep(400);
  assert.deepEqual(askedEntries().filter((q) => q.length < 2), []);
  const askedBefore = askedEntries().length;
  await capture.type("#picker-search", "o");
  await entryRow();
  assert.deepEqual(askedEntries().slice(askedBefore), ["no"]);
  assert.deepEqual((await rows()).map(([name]) => name), ["Notizen", "095 - Nordlys"], "below the other matches");
  assert.equal((await rows())[1][1], "Record · Projekte · General");
  await shot(capture, "capture-entry-picker.png");
  await capture.emulateMedia({ colorScheme: "dark" });
  await shot(capture, "capture-entry-picker-dark.png");
  await capture.emulateMedia({ colorScheme: null });
  // Long names are cut, both still there.
  instance.state.entries = [{ pageId: PROJECTS, rowId: HOJKANT, name: "Lang ".repeat(16), database: "Eine Datenbank mit einem sehr langen Namen für alles, was noch zu tun ist", space: "General" }];
  await capture.fill("#picker-search", "lang");
  await entryRow();
  const fits = await capture.$eval('#picker-list li[data-id^="entry:"]', (li) => [li.scrollWidth <= li.clientWidth, ...[...li.children].map((c) => c.clientWidth > 80)]);
  assert.deepEqual(fits, [true, true, true]);
  await shot(capture, "capture-entry-long.png");
  delete instance.state.entries;
  // A slow answer for an earlier text is dropped.
  instance.state.holdEntries = { nord: 700 };
  const heldBefore = askedEntries().length;
  await capture.fill("#picker-search", "nord");
  await until(() => askedEntries().length > heldBefore, "asked for the earlier text");
  await capture.fill("#picker-search", "højk");
  await capture.waitForFunction(() => [...document.querySelectorAll("#picker-list li span")].map((x) => x.textContent).join() === "094 - Højkant");
  await sleep(900);
  assert.deepEqual((await rows()).map(([name]) => name), ["094 - Højkant"]);
  delete instance.state.holdEntries;
  await capture.fill("#picker-search", "no");
  await capture.waitForFunction(() => document.querySelectorAll("#picker-list li").length === 2);
  await capture.press("#picker-search", "ArrowDown");
  assert.equal(await capture.getAttribute("#picker-search", "aria-activedescendant"), "target-1");
  await capture.press("#picker-search", "Enter");
  await capture.waitForSelector("#picker", { state: "hidden" });
  assert.match(await capture.textContent("#target-name"), /^095 - Nordlys – Work/);
  assert.match(await capture.getAttribute("#target", "title"), /^Record · Projekte · localhost/);
  assert.equal(await capture.isChecked("#task"), true, "a task at first");
  assert.equal(await capture.isHidden("#task-hint"), true);
  await capture.waitForSelector("#add-field", { state: "hidden" });
  // "#": the entry's headings.
  await capture.type("#text", "Farbe kaufen #wo");
  await capture.waitForSelector("#hash-list:not([hidden])");
  assert.deepEqual(await capture.$$eval("#hash-list li span", (s) => s.map((x) => x.textContent)), ["Wochenrückblick"]);
  const previewed = JSON.parse(instance.to("/api/capture/preview").at(-1).body);
  assert.deepEqual([previewed.targetId, previewed.rowId], [PROJECTS, NORDLYS]);
  await capture.keyboard.press("Enter");
  await shot(capture, "capture-entry-target.png");
  const saved = instance.state.saved.length;
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === saved + 1, "saved into the entry");
  const sent = instance.state.saved.at(-1).fields;
  assert.deepEqual([sent.targetId, sent.rowId, sent.task, "fields" in sent], [PROJECTS, NORDLYS, true, false]);
  await capture.waitForFunction(() => /095 - Nordlys/.test(document.getElementById("toast-text").textContent) && !document.getElementById("toast").hidden);
  const undone = instance.state.undone.length;
  await capture.click("#toast-undo");
  await until(() => instance.state.undone.length === undone + 1, "undone");
  assert.deepEqual(instance.state.undone.at(-1), { kind: "append", pageId: PROJECTS, rowId: NORDLYS, blocks: 1, digest: "0123456789abcdef0123456789abcdef" });
  // Unticked: its own choice, also after the window was away; still the target.
  await capture.uncheck("#task");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  await sleep(300);
  assert.match(await capture.textContent("#target-name"), /^095 - Nordlys/, "kept while the window lives");
  assert.equal(await capture.isChecked("#task"), false);
  assert.equal(JSON.stringify([config().captureRecent, config().captureTask]), configBefore, "nothing of it in config.json");
  // Opened: the entry in the main window.
  await capture.fill("#text", "Notiz dazu");
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === saved + 2, "a note into the entry");
  assert.equal(instance.state.saved.at(-1).fields.task, false);
  await capture.waitForFunction(() => !document.getElementById("toast").hidden && !document.getElementById("toast-open").hidden);
  await capture.click("#toast-open");
  await until(async () => (await urls(app)).includes(`${instance.origin}/#page=${PROJECTS}&row=${NORDLYS}`), "the entry opened");
  // One the instance did not offer (or no id at all): refused, nothing sent.
  for (const rowId of ["12345678-1234-4123-8123-123456789abc", "x", ""]) {
    const message = await capture.evaluate((input) => window.flowplanDesktop.capture.save(input).then(() => "saved", (e) => e.message), { text: "Falsch", targetId: PROJECTS, rowId });
    assert.match(message, /not known in this profile/, rowId);
    assert.equal(await capture.evaluate((input) => window.flowplanDesktop.capture.preview(input), { text: "Falsch", targetId: PROJECTS, rowId }), null);
  }
  assert.equal(instance.state.saved.length, saved + 2);
  assert.ok(!instance.to(/capture\/(save|preview)/).some((r) => r.body.includes("Falsch")));
  // Without a connection: queued with its rowId, sent later.
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window once more");
  await instance.stop();
  await capture.fill("#text", "Später in den Eintrag");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.querySelector("#toast.queued") && !document.getElementById("toast").hidden);
  await instance.start();
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await until(() => instance.state.saved.length === saved + 3, "sent from the queue", 30000);
  assert.deepEqual([instance.state.saved.at(-1).fields.text, instance.state.saved.at(-1).fields.rowId], ["Später in den Eintrag", NORDLYS]);
  await waitIn(capture, () => document.getElementById("queue").hidden, null, 30000);
  await until(async () => !(await captureVisible()), "the window goes after queueing");
  // Queued, and the entry is gone when it is sent: refused for good. "Copy"
  // takes its text and link along, "Discard" asks first.
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window for the refused one");
  await app.evaluate(({ clipboard }) => clipboard.writeText("https://example.org/artikel"));
  await capture.press("#text", "Control+Shift+V");
  await capture.waitForFunction(() => document.querySelector("#attachments .link"));
  await instance.stop();
  await capture.fill("#text", "Eintrag weg");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.querySelector("#toast.queued") && !document.getElementById("toast").hidden);
  instance.state.entries = [];
  await instance.start();
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await waitIn(capture, () => !document.getElementById("attention").hidden, null, 30000);
  assert.match(await capture.textContent("#attention"), /^1 capture could not be sentEintrag weg – /);
  await capture.fill("#text", "Ein Entwurf");
  await capture.click('#attention button:has-text("Copy")');
  await capture.waitForFunction(() => document.getElementById("status").textContent === "Copied");
  assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), "Eintrag weg\nhttps://example.org/artikel");
  assert.equal(await capture.inputValue("#text"), "Ein Entwurf", "the draft stays as it was");
  await shot(capture, "capture-refused.png");
  await app.evaluate(() => (globalThis.answer = 1));
  await capture.click("#attention button.danger");
  await until(() => app.evaluate(() => globalThis.seen.dialogs.at(-1)?.message === "Discard “Eintrag weg”?"), "asked first");
  assert.deepEqual(await app.evaluate(() => globalThis.seen.dialogs.at(-1).buttons), ["Discard", "Cancel"]);
  await sleep(300);
  assert.equal(await capture.isVisible("#attention"), true, "cancelled: it stays");
  await app.evaluate(() => (globalThis.answer = 0));
  await capture.click("#attention button.danger");
  await capture.waitForSelector("#attention", { state: "hidden" });
  await app.evaluate(() => (globalThis.answer = 2));
  await capture.fill("#text", "");
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  delete instance.state.entries;
  // An instance before 0.17.1: no entries, no message, asked once until the
  // targets are read again.
  instance.state.entries = null;
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window, older instance");
  const older = askedEntries().length;
  await open("højk");
  await capture.waitForFunction(() => document.querySelector("#picker-list .empty"));
  assert.equal(askedEntries().length, older + 1);
  await capture.fill("#picker-search", "nordlicht");
  await sleep(500);
  assert.equal(askedEntries().length, older + 1, "not asked again");
  assert.equal(await capture.textContent("#status"), "");
  delete instance.state.entries;
  await capture.evaluate(() => window.flowplanDesktop.capture.info(true));
  await capture.fill("#picker-search", "højk");
  await entryRow();
  // Back to a database for what follows.
  await capture.fill("#picker-search", "projekte");
  await capture.press("#picker-search", "Enter");
  assert.match(await capture.textContent("#target-name"), /^Projekte/);
  await capture.press("#text", "Escape");
  await until(async () => !(await captureVisible()), "Esc closes");
  console.log("✔ Schnell erfassen: in einen bestehenden Eintrag");
}

// The tray: today's tasks of the active profile, unread notifications.
{
  // A window in front reads the tasks again after an error (signed out above).
  await main.bringToFront();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => /localhost/.test(w.webContents.getURL())).focus());
  const tray = await until(async () => {
    const items = await app.evaluate(() => globalThis.seen.tray.at(-1));
    return items && items.some((i) => i.id === "tray-task") && items.find((i) => i.id === "tray-inbox").label.match(/2/) ? items : null;
  }, "tray with tasks and unread count", 20000).catch(async (e) => {
    console.log(JSON.stringify(await app.evaluate(() => globalThis.seen.tray.map((items) => items.map((i) => i.label)))));
    throw e;
  });
  const tasks = tray.filter((i) => i.id === "tray-task").map((i) => i.label);
  assert.deepEqual(tasks.map((l) => l.replace(/^\S+ /, "")), ["Überfällig", "Angebot schicken"], "due today or overdue, oldest first");
  assert.ok(tray.some((i) => i.id === "tray-capture"));
  assert.ok(tray.some((i) => i.id === "tray-quit"));
  console.log("✔ Symbol mit Aufgaben von heute");
}

// The "Today" window (desk.js): what an instance did not say is not a fact,
// and ticking a task keeps the keyboard where it was.
{
  await app.evaluate(({ Tray }) => {
    const own = Tray.prototype.setToolTip;
    Tray.prototype.setToolTip = function (text) {
      globalThis.trayIcon = this;
      return own.call(this, text);
    };
  });
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("todayWindow"));
  await settings.evaluate(() => window.flowplanDesktop.settings.set({ todayWindow: true }));
  await settings.close();
  await until(() => app.evaluate(() => !!globalThis.trayIcon), "the tray's icon");
  const clickTray = () => app.evaluate(() => void globalThis.trayIcon.emit("click"));
  // Without a window manager (xvfb) the focus now and then goes straight back
  // to the main window, and "Today" with it: opened again.
  const openToday = async () => {
    // Not a window that is closing right now, as the settings just did.
    const visible = () => app.evaluate(({ BrowserWindow }) => !!BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.isDestroyed() && w.webContents.getURL().includes("today.html"))?.isVisible());
    for (let i = 0; i < 6; i++) {
      if (!(await visible())) await clickTray();
      await sleep(700);
      if (await visible()) return;
    }
    throw new Error("the Today window does not stay");
  };
  // Neither meetings nor tasks can be read right now.
  instance.state.status = { "/api/scheduling/meetings": 503, "/api/tasks": 503 };
  await openToday();
  const today = await windowWith(app, () => location.pathname.endsWith("today.html"));
  const said = () => today.evaluate(() => ["no-meeting", "no-tasks", "problems"].map((id) => (document.getElementById(id).hidden ? "" : document.getElementById(id).textContent)));
  await until(async () => (await said())[0] !== "Loading…", "answered");
  assert.deepEqual((await said()).slice(0, 2), ["Meetings not available right now", "Tasks not available right now"]);
  assert.match((await said())[2], /Work/, "which profile it is about");
  await shot(today, "today-unavailable.png");
  // Both answer: no meeting any more, two tasks.
  const close = async () => {
    await today.press("body", "Escape");
    await until(() => app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("today.html")).isVisible()), "Esc closes");
  };
  await close();
  instance.state.meetings = [];
  instance.state.status = {};
  await openToday();
  const names = () => today.$$eval("#tasks .today-task-text span", (all) => all.map((x) => x.textContent));
  await until(async () => (await names()).length === 2, "two tasks");
  assert.deepEqual(await said(), ["No more meetings today.", "", ""]);
  await shot(today, "today.png");
  const focus = () => today.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.id);
  await today.press("#tasks li:first-child .today-check", "Space");
  await today.waitForFunction(() => document.getElementById("ticked").textContent === "“Überfällig” completed · Undo");
  assert.equal(await focus(), "Complete “Überfällig”", "still on it while it is sent");
  await until(async () => (await today.$$("#tasks .today-check")).length === 1, "gone after a moment");
  assert.equal(await focus(), "Complete “Angebot schicken”", "on to the next one");
  await today.keyboard.press("Space");
  await until(async () => !(await today.$$("#tasks .today-check")).length, "the last one");
  assert.equal(await focus(), "tasks-title");
  assert.deepEqual(await said(), ["No more meetings today.", "Nothing left for today.", ""]);
  console.log("✔ Heute: nicht erreichbar ist nicht „nichts mehr“, Abhaken mit der Tastatur");

  // "Completed · Undo" for the one ticked last, without a journal as well,
  // and reached with Tab. The instance cannot be reached: the task is still
  // completed, and "Undo" is there for another try.
  const line = () => today.evaluate(() => (document.getElementById("undo-line").hidden ? null : document.getElementById("undo-line").innerText.replace(/\s+/g, " ").trim()));
  assert.equal(await line(), "Completed · Undo");
  await shot(today, "today-undo.png");
  for (let i = 0; i < 6 && !(await focus()).startsWith("Undo"); i++) await today.keyboard.press("Tab");
  assert.equal(await focus(), "Undo: Angebot schicken");
  const commands = () => instance.to("/api/command").map((r) => ({ ...JSON.parse(r.body), key: r.headers["idempotency-key"] }));
  const before = commands().length;
  instance.state.status = { "/api/command": 503 };
  await today.keyboard.press("Enter");
  await until(async () => (await line()) === "forced 503 Undo", "it says that it did not work");
  assert.equal(await today.textContent("#ticked[role=status]"), "forced 503");
  assert.deepEqual([await names(), await focus()], [[], "Undo: Angebot schicken"]);
  await shot(today, "today-undo-failed.png");
  instance.state.status = {};
  // Without a connection at all: said in words, not as the network's code.
  await instance.stop();
  await today.keyboard.press("Enter");
  await until(async () => (await line()) === "No connection – the task is still completed. Undo", "it says that there is no connection");
  assert.deepEqual([await names(), await focus()], [[], "Undo: Angebot schicken"]);
  await shot(today, "today-undo-offline.png");
  await instance.start();
  // Longer than the ten seconds: it stays while the focus is on it.
  await sleep(10_500);
  assert.match(await line(), /Undo$/);
  await today.keyboard.press("Enter");
  await until(async () => (await names()).length === 1, "the task is back");
  assert.deepEqual([await names(), await focus(), await line()], [["Angebot schicken"], "Complete “Angebot schicken”", null]);
  assert.equal(await today.isChecked("#tasks .today-check"), false);
  assert.equal(await today.textContent("#ticked"), "Undone.");
  assert.deepEqual(await said(), ["No more meetings today.", "", ""]);
  const [failed, undone] = commands().slice(before);
  assert.deepEqual(undone.undo, [{ kind: "task.update", pageId: undone.undo[0].pageId, rowId: null, index: 0, text: "Angebot schicken", status: "open" }]);
  assert.ok(undone.key && undone.key === failed.key, "both tries are one and the same for the instance");
  await close();

  // A task that comes again, between two others: taken back while it is still
  // going, it is in its place again – without the next occurrence, with its rule.
  const task = (index, text, more = {}) => ({ pageId: PROJECTS, rowId: null, index, text, checked: false, due: "2020-01-01", title: "Projekt", ...more });
  instance.state.tasks = [task(0, "Eins"), task(1, "Miete", { status: "progress", repeat: "monthly/1/d=1" }), task(4, "Drei")];
  await openToday();
  await until(async () => (await names()).length === 3, "three tasks");
  // Ticked without a connection it stays open, and there is nothing to undo.
  await instance.stop();
  await today.click("#tasks li:nth-child(2) .today-check");
  await until(async () => (await said())[2] === "No connection – the task is still open.", "why it is still open");
  assert.deepEqual([await names(), await today.isChecked("#tasks li:nth-child(2) .today-check"), await line()], [["Eins", "Miete", "Drei"], false, null]);
  await instance.start();
  await today.click("#tasks li:nth-child(2) .today-check");
  await until(async () => (await line()) === "Completed · Undo", "it works now");
  assert.equal((await said())[2], "", "nothing says any more that it is open");
  await today.click("#undo");
  await until(async () => (await line()) === null && (await names()).length === 3, "open again");
  await today.click("#tasks li:nth-child(2) .today-check");
  await today.click("#undo");
  await until(async () => !(await today.isChecked("#tasks li:nth-child(2) .today-check")), "open again");
  await sleep(800);
  assert.deepEqual(await names(), ["Eins", "Miete", "Drei"], "it did not go after all");
  const box = (name) => `#tasks .today-check[aria-label="Complete “${name}”"]`;
  await today.click(box("Eins"));
  await today.click(box("Miete"));
  await until(async () => (await names()).join() === "Drei", "two are gone");
  await today.click("#undo");
  await until(async () => (await names()).join() === "Miete,Drei", "the one ticked last is in its place");
  assert.equal(await focus(), "Complete “Miete”");
  const where = { pageId: PROJECTS, rowId: null, text: "Miete" };
  assert.deepEqual(commands().at(-1).undo, [
    { kind: "task.delete", ...where, index: 2 },
    { kind: "task.update", ...where, index: 1, status: "progress", repeat: "monthly/1/d=1" },
  ]);
  // Its next occurrence was changed meanwhile: the instance leaves it, and says why.
  await today.click(box("Miete"));
  await until(async () => (await names()).join() === "Drei", "ticked again");
  instance.state.undoRefused = "The next occurrence was changed.";
  await today.click("#undo");
  await until(async () => (await line()) === "The next occurrence was changed. Undo", "why it stays completed");
  assert.deepEqual(await names(), ["Drei"]);
  delete instance.state.undoRefused;
  // Left, it goes by itself, and it does not wait when the window is opened anew.
  await today.focus("#note");
  await sleep(11_000);
  assert.equal(await line(), null, "gone after ten seconds");
  await today.click(box("Drei"));
  await until(async () => (await line()) === "Completed · Undo", "the next one");
  await close();
  await openToday();
  await until(async () => (await names()).length === 3, "read again");
  assert.equal(await line(), null);
  // In a list longer than the window it is in sight.
  await close();
  instance.state.tasks = Array.from({ length: 12 }, (_, i) => task(i, `Aufgabe ${i + 1}`));
  await openToday();
  await until(async () => (await names()).length === 12, "a long list");
  await today.click("#tasks li:nth-child(1) .today-check");
  await until(async () => (await names()).length === 11, "one less");
  await shot(today, "today-undo-long.png");
  assert.equal(
    await today.evaluate(() => {
      const box = document.getElementById("undo").getBoundingClientRect();
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.id;
    }),
    "undo",
  );
  // Coming to it leaves the list where it is.
  await today.evaluate(() => document.getElementById("undo").scrollIntoView({ block: "nearest" }));
  assert.equal(await today.evaluate(() => document.querySelector(".today-card").scrollTop), 0);
  // It hides no task the keyboard comes to, and why "Undo" did not work is
  // there in full.
  const hidden = [];
  for (let i = 0; i < 40 && !(await focus()).startsWith("Undo"); i++) {
    await today.keyboard.press("Tab");
    const behind = await today.evaluate(() => {
      const on = document.activeElement;
      const box = on.getBoundingClientRect();
      return [box.top + 2, box.bottom - 2].some((y) => !on.contains(document.elementFromPoint(box.left + box.width / 2, y)));
    });
    if (behind) hidden.push(await focus());
  }
  assert.deepEqual([await focus(), hidden], ["Undo: Aufgabe 1", []]);
  instance.state.undoRefused = "The next occurrence of this recurring task was changed in the meantime and stays as it is. This one therefore stays completed.";
  await today.keyboard.press("Enter");
  await until(async () => (await line()).startsWith("The next occurrence of"), "why it stays completed");
  await shot(today, "today-undo-refused-long.png");
  assert.deepEqual(
    await today.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const [text, line] = [box("undo-text"), box("undo-line")];
      return [text.height > 30, text.top >= line.top, text.bottom <= innerHeight];
    }),
    [true, true, true],
  );
  delete instance.state.undoRefused;
  await close();
  // Opened again while a tick is still on its way, and the list as well: no
  // "Undo" for a list that goes.
  instance.state.tasks = [task(0, "Eins"), task(1, "Zwei")];
  await openToday();
  await until(async () => (await names()).join() === "Eins,Zwei", "two tasks");
  instance.state.hold = { "/api/command": 3000, "/api/tasks": 6000 };
  await today.click("#tasks li:nth-child(1) .today-check");
  await close();
  await openToday();
  await until(async () => (await names()).join() === "Zwei", "ticked");
  assert.equal(await line(), null);
  await until(async () => (await names()).join() === "Eins,Zwei", "read again");
  assert.equal(await line(), null);
  instance.state.hold = {};
  await close();
  delete instance.state.tasks;
  delete instance.state.meetings;
  console.log("✔ Heute: „Erledigt · Rückgängig“, mit der Tastatur, ohne Verbindung und bei wiederkehrenden Aufgaben");
}

// The search window (desk.js): what it says and what it opens, with answers
// made up here in place of the instances'.
{
  await app.evaluate(({ app, globalShortcut, ipcMain }) => {
    const own = globalShortcut.register;
    globalShortcut.register = (keys, run) => ((globalThis.openSearch = run), own.call(globalShortcut, keys, run));
    globalThis.found = { items: [], problems: [] };
    globalThis.openedHits = [];
    ipcMain.removeHandler("flowplan:switcher-search");
    ipcMain.handle("flowplan:switcher-search", () => {
      if (!globalThis.found) throw new Error("no answer");
      return globalThis.found;
    });
    ipcMain.removeHandler("flowplan:switcher-open");
    ipcMain.handle("flowplan:switcher-open", (_event, ref) => globalThis.openedHits.push(ref));
  });
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("todayWindow"));
  await settings.evaluate(() => window.flowplanDesktop.settings.set({ switcherShortcut: "Alt+Shift+F4" }));
  await settings.close();
  await app.evaluate(() => globalThis.openSearch());
  const search = await windowWith(app, () => location.pathname.endsWith("switcher.html"));
  const answer = (found, text) => app.evaluate((_e, found) => (globalThis.found = found), found).then(() => search.fill("#query", text));
  const problems = ["Vertrieb und Marketing Nord", "Kundenprojekte der Agentur", "Verein"].map((profile) => ({ kind: "offline", profile }));
  await answer({ items: [{ ref: "one", kind: "document", title: "Angebot", profile: "Work" }], problems }, "ang");
  await search.waitForSelector("#results li");
  assert.equal(await search.getAttribute("#query", "aria-expanded"), "true");
  assert.equal(await search.evaluate(() => ((p) => p.scrollWidth <= p.clientWidth && p.scrollHeight <= p.clientHeight)(document.getElementById("problems"))), true, "every profile that is missing is named in full");
  assert.match(await search.textContent("#problems"), /Vertrieb.*Kundenprojekte.*Verein/);
  await shot(search, "search-problems.png");
  await answer({ items: [], problems: [] }, "angx");
  await search.waitForFunction(() => document.getElementById("empty").textContent);
  assert.equal(await search.getByRole("status").filter({ hasText: "Nothing found" }).count(), 1, "said to a screen reader");
  assert.equal(await search.getAttribute("#query", "aria-expanded"), "false");
  // A search that failed leaves nothing of the one before to open.
  await answer({ items: [{ ref: "one", kind: "document", title: "Angebot", profile: "Work" }], problems: [] }, "ang");
  await search.waitForSelector("#results li");
  await answer(null, "angeb");
  await search.waitForFunction(() => document.getElementById("empty").textContent === "The search did not work.");
  await search.press("#query", "Enter");
  await sleep(300);
  assert.deepEqual(await app.evaluate(() => globalThis.openedHits), []);
  await search.fill("#query", "");
  await search.press("#query", "Escape");
  console.log("✔ Suchfenster: fehlende Profile ganz genannt, „nichts gefunden“ angesagt, nach einem Fehler öffnet nichts Altes");
}

// flowplan://open: a page of a known instance; an unknown one is asked about.
{
  await app.evaluate(({ app }, link) => app.emit("second-instance", {}, ["flowplan", link], "/"), `flowplan://open?instance=${encodeURIComponent(instance.origin)}&page=${INBOX}`);
  await until(async () => (await urls(app)).includes(`${instance.origin}/#page=${INBOX}`), "the linked page");
  const before = config().profiles.length;
  await app.evaluate(() => (globalThis.answer = 2));
  await app.evaluate(({ app }) => app.emit("second-instance", {}, ["flowplan", "flowplan://open?instance=https%3A%2F%2Funknown.example&page=44444444-4444-4444-8444-444444444444"], "/"));
  await until(() => seen(app, "links"), "asked");
  assert.deepEqual(await app.evaluate(() => globalThis.seen.links[0]), { origin: "https://unknown.example", response: 2 });
  assert.ok(!(await urls(app)).some((u) => u.includes("unknown.example")), "nothing opened without consent");
  assert.equal(config().profiles.length, before);
  // Not a page: ignored.
  await app.evaluate(({ app }) => app.emit("second-instance", {}, ["flowplan", "flowplan://open?instance=javascript:alert(1)"], "/"));
  await sleep(300);
  assert.equal(await seen(app, "links"), 1);
  console.log("✔ Links flowplan://open");
}

// Files handed to the app (flowplan-desktop#11): Markdown straight to the
// import as new pages; images, PDFs and text into quick capture's window,
// attached, on the inbox – saved only when the person saves.
{
  const files = tempDir("flowplan-files-");
  writeFileSync(join(files, "Notiz.md"), "# Notiz\n\nText");
  writeFileSync(join(files, "Zweite.markdown"), "# Zweite");
  writeFileSync(join(files, "Foto.png"), PNG);
  writeFileSync(join(files, "Falsch.png"), "<svg onload=alert(1)>");
  await app.evaluate(({ app }) => app.on("flowplan-capture-share", (shared) => (globalThis.shared ??= []).push(shared)));
  const argv = ["flowplan", join(files, "Notiz.md"), join(files, "Zweite.markdown"), join(files, "Foto.png"), join(files, "Falsch.png")];
  const dialogsBefore = await seen(app, "dialogs");
  const uploadsBefore = instance.to("/api/upload").length;
  await app.evaluate(({ app }, argv) => app.emit("second-instance", {}, argv, "/"), argv);
  // Markdown: both at once, no question.
  await until(() => seen(app, "filesDone"), "imported as pages");
  assert.deepEqual(await app.evaluate(() => globalThis.seen.files[0]), { accepted: ["Notiz.md", "Zweite.markdown"], refused: [] });
  const vault = instance.to("/api/import/source")[0].body;
  assert.ok(vault.includes("PK\u0003\u0004"));
  assert.ok(vault.includes("Notiz.md") && vault.includes("Zweite.md"), "one page per file");
  await until(async () => (await urls(app)).includes(`${instance.origin}/#page=${PAGE}`), "the new page opens");
  // …and counts as recently opened (the Dock menu, the jump list).
  await until(() => config().recentPages?.some((e) => e.profile === "a1" && e.url === `${instance.origin}/#page=${PAGE}` && e.title === "Stand-in"), "a recent page");
  // The image: in quick capture's window, the wrong one named.
  const capture = await captureWindow();
  await until(() => app.evaluate(() => globalThis.shared?.length), "shared with quick capture");
  assert.deepEqual(await app.evaluate(() => globalThis.shared[0]), { added: ["Foto.png"], refused: ["Falsch.png"], text: false, link: null });
  await until(async () => (await capture.$$eval("#attachments li", (l) => l.map((li) => li.textContent))).some((x) => x.includes("Foto.png")), "attached");
  await waitIn(capture, () => /Falsch\.png/.test(document.getElementById("status").textContent));
  assert.equal(await seen(app, "dialogs"), dialogsBefore, "no question");
  assert.equal(instance.to("/api/upload").length, uploadsBefore, "nothing sent before saving");
  const savedBefore = instance.state.saved.length;
  await capture.fill("#text", "Vom App-Symbol");
  await capture.press("#text", "Enter");
  await until(() => instance.state.saved.length === savedBefore + 1, "saved");
  const saved = instance.state.saved.at(-1);
  assert.equal(saved.fields.targetId, "inbox", "the inbox first");
  assert.deepEqual(saved.files.map((f) => f.name), ["Foto.png"]);
  // flowplan://share: text and a link, filled in.
  await app.evaluate(({ app }) => app.emit("second-instance", {}, ["flowplan", "flowplan://share?text=Geteilter%20Text&url=https%3A%2F%2Fexample.org%2Fartikel"], "/"));
  await until(() => app.evaluate(() => globalThis.shared?.length === 2), "shared text");
  await waitIn(capture, () => document.getElementById("text").value.includes("Geteilter Text"));
  assert.ok((await capture.$$eval("#attachments li", (l) => l.map((li) => li.textContent))).some((x) => x.includes("example.org") || x.includes("Ein guter Artikel")));
  await capture.press("#text", "Escape");
  console.log("✔ Dateien übernehmen, Teilen mit Flowplan");
}

// Settings: tray, launch at login (XDG autostart on Linux), the shortcut.
{
  const settingsKey = await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("settings").accelerator);
  if (process.platform === "darwin") {
    // ⌘, from the open page, though the page would take the key itself.
    assert.equal(settingsKey, "Cmd+,");
    await app.evaluate(({ BrowserWindow, webContents }) => {
      const page = webContents.getAllWebContents().find((c) => /^https?:/.test(c.getURL()));
      BrowserWindow.fromWebContents(page)?.focus();
      page.sendInputEvent({ type: "keyDown", keyCode: ",", modifiers: ["meta"] });
      page.sendInputEvent({ type: "keyUp", keyCode: ",", modifiers: ["meta"] });
    });
  } else {
    assert.ok(!settingsKey, "Windows and Linux keep Ctrl+, for the page");
    await clickMenu(app, "settings");
  }
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && !!document.getElementById("tray"));
  await settings.waitForFunction(() => document.getElementById("shortcut").value !== "");
  assert.equal(await settings.isChecked("#tray"), true);
  const data = await settings.evaluate(() => window.flowplanDesktop.settings.get());
  assert.equal(data.shortcutStatus, "ok");
  if (process.platform === "linux") {
    const file = join(xdg, "autostart", "flowplan.desktop");
    await settings.check("#launchAtLogin");
    await until(() => existsSync(file), "autostart entry");
    await settings.check("#startHidden");
    await until(() => readFileSync(file, "utf8").includes('"--hidden"'), "hidden start");
    // Electron with the app's folder (npm start) or the app itself, then --hidden.
    assert.match(readFileSync(file, "utf8"), packaged ? /^Exec="[^"]+" "--hidden"$/m : /^Exec="[^"]+" "[^"]+" "--hidden"$/m);
    await settings.uncheck("#launchAtLogin");
    await until(() => !existsSync(file), "removed again");
    assert.equal(config().settings.startHidden, false);
  }
  // A shortcut another app holds is reported and not kept.
  await app.evaluate(({ globalShortcut }) => globalShortcut.register("Alt+Shift+F7", () => {}));
  const taken = await settings.evaluate(() => window.flowplanDesktop.settings.set({ captureShortcut: "Alt+Shift+F7" }).then(() => "saved", (e) => e.message));
  assert.match(taken, /Alt\+Shift\+F7/);
  assert.equal(config().settings.captureShortcut, "CommandOrControl+Alt+Shift+F9", "the previous one stays");
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("CommandOrControl+Alt+Shift+F9")), true);
  await settings.evaluate(() => window.flowplanDesktop.settings.set({ captureShortcut: "Alt+Shift+F8" }));
  assert.equal(config().settings.captureShortcut, "Alt+Shift+F8");
  assert.deepEqual(await app.evaluate(({ globalShortcut }) => [globalShortcut.isRegistered("Alt+Shift+F8"), globalShortcut.isRegistered("CommandOrControl+Alt+Shift+F9")]), [true, false]);
  // The sections: one at a time, chosen in the list on the left.
  await settings.click('#nav button[data-section="capture"]');
  assert.equal(await settings.isVisible("#tray"), false, "General is put away");
  await settings.click("#off");
  await until(() => config().settings.captureShortcut === null, "switched off");
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Alt+Shift+F8")), false);
  // Values the page cannot set.
  await settings.evaluate(() => window.flowplanDesktop.settings.set({ spellLanguages: ["xx"], tray: "yes", partition: "persist:x" }));
  assert.ok(!("partition" in config().settings));
  assert.equal(config().settings.tray, true);
  // Changed in a menu while the window is open: it follows, and switching
  // one language here leaves the others as they are.
  await clickMenu(app, "capture-shortcut");
  await settings.waitForFunction(() => document.getElementById("shortcut").value && document.getElementById("shortcut-label").classList.contains("ok"));
  await clickMenu(app, "capture-shortcut");
  await settings.waitForFunction(() => !document.getElementById("shortcut").value);
  const spelling = () => config().settings.spellLanguagesChosen;
  const french = await settings.isChecked("#spell-fr");
  await clickMenu(app, "menu-spell-fr-FR");
  await settings.waitForFunction((on) => document.getElementById("spell-fr").checked === on, !french);
  const spanish = await settings.isChecked("#spell-es");
  await settings.evaluate(() => document.getElementById("spell-es").click());
  await until(() => spelling()?.includes("es") === !spanish, "Spanish switched");
  assert.equal(spelling().includes("fr-FR"), !french, "French stays as the menu set it");
  await settings.evaluate(() => document.getElementById("spell-es").click());
  await until(() => spelling().includes("es") === spanish, "Spanish switched back");
  await clickMenu(app, "menu-spell-fr-FR");
  await settings.waitForFunction((on) => document.getElementById("spell-fr").checked === on, french);
  await settings.click('#nav button[data-section="general"]');
  await settings.click("#tray");
  await until(() => config().settings.tray === false, "tray off");
  // "Beta-Versionen erhalten" (updates.js): off by default, saved at once; a
  // regular version shows the plain hint, a beta that it stays (or the way
  // back below).
  const beta = appVersion.includes("-");
  const st = (key, ...args) => settings.evaluate(([key, args]) => window.flowplanStrings.t(key, ...args), [key, args]);
  await settings.click('#nav button[data-section="updates"]');
  assert.equal(await settings.isChecked("#betaUpdates"), false);
  assert.equal(await settings.textContent("#betaUpdates-hint"), await st(beta ? "settings.betaInstalledHint" : "settings.betaUpdatesHint"));
  await settings.click("#betaUpdates");
  await until(() => config().settings.betaUpdates === true, "betas on");
  // "Zur stabilen Version zurück": only while a beta is installed – asked
  // first; cancelled, nothing happens; `npm start` updates nothing, so the
  // answer is said on the page and the switch stays as it was.
  assert.equal(await settings.isVisible("#stable"), beta, "the way back only on a beta");
  if (beta && !packaged) {
    assert.equal(await settings.textContent("#stable"), await st("settings.stableButtonAny"), "no lookup in npm start: no number");
    assert.equal(await settings.textContent("#stable-status"), await st("settings.stableHintManual"));
    const asked = await seen(app, "dialogs");
    await settings.click("#stable");
    await until(async () => (await seen(app, "dialogs")) === asked + 1, "asked first");
    const question = await app.evaluate(() => globalThis.seen.dialogs.at(-1));
    assert.equal(question.message, await st("settings.stableConfirmAny"));
    assert.equal(question.detail, await st("settings.stableConfirmDetailManual"));
    assert.deepEqual(question.buttons, [await st("settings.stableConfirmDownload"), await st("settings.cancel")]);
    await sleep(300);
    assert.equal(config().settings.betaUpdates, true, "cancelled: nothing changes");
    assert.equal(await settings.textContent("#stable-status"), await st("settings.stableHintManual"));
    await app.evaluate(() => (globalThis.answer = 0));
    await settings.click("#stable");
    await settings.waitForFunction((text) => document.getElementById("stable-status").textContent === text, await st("settings.stableFailed", await st("updates.onlyInstalled")));
    assert.equal(config().settings.betaUpdates, true, "nothing changes");
    assert.equal(await settings.isChecked("#betaUpdates"), true);
    await app.evaluate(() => (globalThis.answer = 2));
  }
  await settings.click("#betaUpdates");
  await until(() => config().settings.betaUpdates === false, "betas off");
  await settings.click('#nav button[data-section="general"]');
  // Quick actions: none by default; with a shortcut one opens the window ready for it.
  assert.deepEqual(config().settings.captureActions || [], []);
  await settings.press('#nav button[data-section="general"]', "ArrowDown");
  assert.equal(await settings.evaluate(() => document.activeElement.dataset.section), "capture", "↓ moves through the sections");
  // The arrow keys only choose the kind (macOS opens the list), "Add" adds it.
  assert.equal(await settings.inputValue("#action-kind"), "task");
  if (process.platform !== "darwin") {
    await settings.press("#action-kind", "ArrowDown");
    assert.equal(await settings.inputValue("#action-kind"), "journal");
    await sleep(300);
    assert.deepEqual(config().settings.captureActions || [], [], "nothing added yet");
  }
  await settings.selectOption("#action-kind", "task");
  await settings.click("#action-add");
  await until(() => config().settings.captureActions?.length === 1, "an action");
  await settings.waitForFunction(() => document.activeElement === document.querySelector('.action-row[data-id="task"] input'));
  await settings.waitForSelector('.action-row[data-id="task"]');
  assert.equal(await settings.textContent('.action-row[data-id="task"] .action-status'), "No shortcut – not active");
  await settings.click('.action-row[data-id="task"] button:has-text("Change")');
  await settings.press('.action-row[data-id="task"] .action-shortcut', "Alt+Shift+F5");
  await until(() => config().settings.captureActions[0].shortcut === "Alt+Shift+F5", "its shortcut");
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Alt+Shift+F5")), true);
  await settings.waitForFunction(() => document.querySelector('.action-row[data-id="task"] .action-status').textContent === "Active");
  // Each change draws the list anew: the keyboard stays on its control, which
  // is named with its action.
  const rename = async (name) => {
    await settings.fill('.action-row[data-id="task"] input', name);
    await settings.press('.action-row[data-id="task"] input', "Tab");
    await until(() => config().settings.captureActions[0].name === name, "the new name");
  };
  await rename("Errand");
  await settings.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Target: Errand");
  // Also while a name is typed, as when the targets come late: the text stays,
  // with the space at its end that is not saved.
  await settings.press('.action-row[data-id="task"] input', "End");
  await settings.keyboard.type("s for ");
  await settings.evaluate(() => loadTargets());
  await settings.waitForFunction(() => document.activeElement.closest(".action-row")?.querySelector("select").ariaLabel === "Target: Errands for");
  await settings.keyboard.type("me");
  assert.equal(await settings.inputValue('.action-row[data-id="task"] input'), "Errands for me");
  await settings.keyboard.press("Tab");
  await until(() => config().settings.captureActions[0].name === "Errands for me", "the whole name");
  await rename("Task");
  await settings.waitForFunction(() => document.activeElement.getAttribute("aria-label") === "Target: Task");
  assert.ok(await settings.getByRole("button", { name: "Remove: Task", exact: true }).count());
  // What went wrong is said in one line for every section, in sight without scrolling.
  const line = await settings.evaluate(() => {
    const error = document.getElementById("error");
    const main = error.parentElement;
    main.scrollTop = 0;
    error.textContent = "It did not work.";
    const box = error.getBoundingClientRect();
    const seen = { scrolls: main.scrollHeight > main.clientHeight + 40, bottom: box.bottom <= innerHeight, top: document.elementFromPoint(box.x + 20, box.y + box.height / 2) === error };
    error.textContent = "";
    return seen;
  });
  assert.deepEqual(line, { scrolls: true, bottom: true, top: true });
  await shot(settings, "settings-quick-actions.png", { fullPage: true });
  await settings.click('.action-row[data-id="task"] button:has-text("Try it")');
  const preset = await windowWith(app, () => location.pathname.endsWith("capture.html") && !document.getElementById("action").hidden);
  assert.equal(await preset.textContent("#action"), "Quick action: Task");
  assert.equal(await preset.isChecked("#task"), true, "as a task");
  await preset.press("#text", "Escape");
  // A shortcut another app holds is reported for that action.
  const actions = config().settings.captureActions;
  const answer = await settings.evaluate((list) => window.flowplanDesktop.settings.set({ captureActions: [...list, { id: "bookmark", kind: "bookmark", name: "Lesezeichen", shortcut: "Alt+Shift+F7", target: "inbox" }] }), actions);
  assert.deepEqual(answer.actionStatus, { task: "ok", bookmark: "conflict" });
  await settings.reload();
  await settings.click('#nav button[data-section="capture"]');
  await settings.waitForFunction(() => document.querySelector('.action-row[data-id="bookmark"] .action-status')?.textContent === "Shortcut used by another app");
  // Removed by its button, it can be taken back: at its place, with its shortcut.
  const registered = () => app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Alt+Shift+F5"));
  const kept = config().settings.captureActions;
  const undo = settings.locator(".action-removed button");
  assert.equal(await undo.count(), 0);
  await settings.click('.action-row[data-id="task"] button:has-text("Remove")');
  await undo.waitFor();
  assert.equal(await settings.textContent(".action-removed span"), "“Task” removed");
  assert.equal(await settings.textContent("#action-said"), "“Task” removed · Undo");
  assert.deepEqual(await settings.evaluate(() => [...document.getElementById("actions").children].map((x) => x.dataset.id || "undo")), ["undo", "bookmark"], "offered where it was");
  assert.deepEqual(config().settings.captureActions.map((a) => a.id), ["bookmark"]);
  assert.equal(await registered(), false);
  await shot(settings, "settings-quick-action-removed.png", { fullPage: true });
  await undo.click();
  await until(() => config().settings.captureActions.length === 2, "the action again");
  assert.deepEqual(config().settings.captureActions, kept);
  assert.equal(await registered(), true);
  await settings.waitForFunction(() => document.activeElement === document.querySelector('.action-row[data-id="task"] input'));
  assert.equal(await undo.count(), 0);
  // Another one added: the offer ends, as the list has room for eight.
  await settings.click('.action-row[data-id="bookmark"] button:has-text("Remove")');
  await undo.waitFor();
  await settings.selectOption("#action-kind", "note");
  await settings.click("#action-add");
  await settings.waitForSelector('.action-row[data-id="note"]');
  assert.equal(await undo.count(), 0);
  // Removed: its shortcut is free again.
  await settings.evaluate(() => window.flowplanDesktop.settings.set({ captureActions: [] }));
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("Alt+Shift+F5")), false);
  assert.match(await settings.textContent("#queue-storage"), /(encrypted with the system's key store|unencrypted in the app's data folder)/, "says how the queue is kept");
  await settings.close();
  // The menu switches the shortcut on again (the default) and picks languages.
  await clickMenu(app, "capture-shortcut");
  await until(() => config().settings.captureShortcut === "CommandOrControl+Shift+Space", "shortcut on from the menu");
  assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById("capture-shortcut").checked), true);
  await clickMenu(app, "menu-spell-fr-FR");
  // Back to the automatic languages' French – still a choice of the person's.
  await until(() => config().settings.spellLanguagesChosen?.includes("fr-FR") === automaticSpell.includes("fr-FR"), "French toggled back from the menu");
  console.log("✔ Einstellungen");
}

// Printing: Save as PDF writes the page (print stylesheet), Print shows a preview.
{
  const pdf = join(dir, "page.pdf");
  await app.evaluate(({ dialog }, pdf) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: pdf })), pdf);
  await main.bringToFront();
  await clickMenu(app, "save-pdf");
  await until(() => existsSync(pdf) && readFileSync(pdf).length > 500, "PDF written");
  assert.equal(readFileSync(pdf).subarray(0, 5).toString(), "%PDF-");
  // It is said, and a click shows the file in its folder. Cancelled: nothing is said.
  const notice = () => app.evaluate(() => (({ title, body }) => ({ title, body }))(globalThis.seen.notices.at(-1) || {}));
  await until(async () => (await notice()).title === "Saved as PDF", "the notice");
  assert.equal((await notice()).body, "page.pdf – click to see the file in its folder.");
  const inFolder = await app.evaluate(({ shell }) => {
    const own = shell.showItemInFolder;
    let path = null;
    shell.showItemInFolder = (file) => void (path = file);
    globalThis.seen.notices.at(-1).click();
    shell.showItemInFolder = own;
    return path;
  });
  assert.equal(inFolder, pdf);
  const said = await seen(app, "notices");
  await app.evaluate(({ dialog }) => (dialog.showSaveDialog = async () => ({ canceled: true, filePath: "" })));
  await clickMenu(app, "save-pdf");
  await sleep(500);
  assert.equal(await seen(app, "notices"), said);
  const before = await windowCount(app);
  await clickMenu(app, "print");
  await until(async () => (await urls(app)).some((u) => u.startsWith("file:") && u.endsWith(".pdf")), "print preview");
  assert.equal(await windowCount(app), before + 1);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith(".pdf")).close());
  console.log("✔ Drucken und PDF");
}

// Updates: the menu's check answers in the pill at the button's place –
// never a dialog, no system notification, and no button without an update.
{
  const dialogs = await seen(app, "dialogs");
  const notices = await seen(app, "notices");
  await clickMenu(app, "check-updates");
  // npm start does not update itself; the packaged app cannot reach the source.
  const state = await until(async () => {
    const last = await app.evaluate(() => globalThis.seen.updates.at(-1));
    return last && ["not-installed", "error"].includes(last.phase) && last.pill ? last : null;
  }, "update state", 45000);
  assert.equal(state.phase, packaged ? "error" : "not-installed");
  assert.equal(state.notice, null, "no notification");
  if (packaged) {
    assert.ok(instance.to(/\/api\/no-updates\//).length, "asked the given source");
    assert.equal(state.pill.text, "Couldn’t reach the update server");
    assert.equal(state.pill.action.id, "retry");
    assert.ok((await app.evaluate(() => globalThis.seen.updates)).some((u) => u.pill?.kind === "checking"), "checking first");
  } else assert.deepEqual(state.pill, { kind: "info", text: "Updates are only available in the installed app", dismiss: "Dismiss", ms: 8000 });
  assert.equal(state.button, null, "no button without an update");
  // The pill in the window's top bar: read out, as text, not focused.
  const corner = () => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL().includes("update-button.html"))?.id ?? null);
  await until(corner, "the pill's view");
  const pillState = async () =>
    app.evaluate(async ({ webContents }) => {
      const c = webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html"));
      return c && c.executeJavaScript(`({ text: document.getElementById("pill-text").textContent, role: document.getElementById("pill").getAttribute("role"), live: document.getElementById("pill").getAttribute("aria-live"), hidden: document.getElementById("pill").hidden, kind: document.getElementById("pill").dataset.kind, button: document.getElementById("update").hidden })`).then((p) => ({ ...p, focused: c.isFocused() }));
    });
  const shown = await until(async () => {
    const p = await pillState();
    return p && !p.hidden && p.text ? p : null;
  }, "the pill's text");
  assert.equal(shown.text, state.pill.text);
  assert.deepEqual([shown.role, shown.live, shown.kind, shown.button, shown.focused], ["status", "polite", state.pill.kind, true, false]);
  // Handed the focus by itself (as Chromium may when the window comes back to the front): back to the page.
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html")).focus());
  await until(async () => (await pillState())?.focused === false, "the focus back on the page", 5000);
  // F6 goes to its button (window-panes.js), and on to the page.
  const pressF6 = (inPill) =>
    app.evaluate(({ BrowserWindow }, inPill) => {
      const pill = (w) => w.contentView.children.map((v) => v.webContents).find((c) => c?.getURL().includes("update-button.html"));
      const w = BrowserWindow.getAllWindows().find(pill);
      (inPill ? pill(w) : w.webContents).sendInputEvent({ type: "keyDown", keyCode: "F6" });
    }, inPill);
  await pressF6(false);
  await until(
    () => app.evaluate(({ webContents }) => ((c) => c.isFocused() && c.executeJavaScript('document.activeElement.closest("#pill") !== null'))(webContents.getAllWebContents().find((c) => c.getURL().includes("update-button.html")))),
    "F6: on the pill's button",
    5000,
  );
  await pressF6(true);
  await until(async () => (await pillState())?.focused === false, "F6: the page again", 5000);
  // Wide enough for its text, at the right edge of the top bar.
  const bounds = await app.evaluate(({ BrowserWindow, webContents }) => {
    const c = webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html"));
    for (const w of BrowserWindow.getAllWindows()) for (const v of w.contentView.children) if (v.webContents === c) return { view: v.getBounds(), width: w.getContentSize()[0] };
    return null;
  });
  // As high as the top bar's buttons, centred in it, 8 px from the window's edge (updates.js BUTTON).
  assert.ok(bounds && bounds.view.width > 60 && bounds.view.x + bounds.view.width === bounds.width - 8 && bounds.view.y === 12 && bounds.view.height === 32, JSON.stringify(bounds));
  // While the pill shows, the page leaves it room (insetRight: its width, its
  // 8 px edge and the 8 px gap) and moves its own top bar buttons aside.
  const viewBounds = () =>
    app.evaluate(({ BrowserWindow, webContents }) => {
      const c = webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html"));
      for (const w of BrowserWindow.getAllWindows()) for (const v of w.contentView.children) if (v.webContents === c) return v.getBounds();
      return null;
    });
  const insetRight = () => main.evaluate(() => window.FlowplanDesktop.windowChrome.get().insetRight);
  await until(async () => (await insetRight()) === bounds.view.width + 16, `the page leaves the pill's room (${bounds.view.width + 16})`, 5000);
  assert.equal(await main.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--desktop-titlebar-inset-right").trim()), `${bounds.view.width + 16}px`);
  // The download (updates.js pill() `compact`; npm start downloads nothing,
  // so its state goes to the page as updates.js sends it): the button's
  // 32 px with a ring, the percentage only in its label – no text pill.
  const send = (content) => app.evaluate(({ webContents }, content) => webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html")).send("flowplan:update-state", content), content);
  const downloadText = await app.evaluate(() => process.mainModule.require("./strings").t("updates.downloadingPill", "1.5.0", 36));
  await send({ button: null, pill: { kind: "downloading", compact: true, percent: 36, text: downloadText } });
  const ringState = () =>
    app.evaluate(({ webContents }) => {
      const c = webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html"));
      return c.executeJavaScript(`(() => { const r = document.getElementById("ring"); return { hidden: r.hidden, role: r.getAttribute("role"), now: r.getAttribute("aria-valuenow"), label: r.getAttribute("aria-label"), title: r.title, pill: document.getElementById("pill").hidden, button: document.getElementById("update").hidden, width: r.getBoundingClientRect().width, offset: document.getElementById("ring-fill").getAttribute("stroke-dashoffset") }; })()`).then((r) => ({ ...r, focused: c.isFocused() }));
    });
  const ringShown = await until(async () => {
    const r = await ringState();
    const v = await viewBounds();
    return !r.hidden && v?.width === 32 ? { ...r, view: v } : null;
  }, "the download ring, 32 px", 5000);
  assert.deepEqual([ringShown.role, ringShown.now, ringShown.label, ringShown.title, ringShown.pill, ringShown.button, ringShown.width, ringShown.offset, ringShown.focused], ["progressbar", "36", downloadText, downloadText, true, true, 32, "64", false]);
  assert.deepEqual(ringShown.view, { x: bounds.width - 8 - 32, y: 12, width: 32, height: 32 }, "the green button's place and size");
  await until(async () => (await insetRight()) === 48, "the ring's room: as the button's", 5000);
  // The tip (updates.js tip()): a click on the ring shows the progress
  // below it, the view grows over the page (its room stays the button's),
  // the system's tooltip makes way, and Escape closes it.
  {
    const tip = { title: "Downloading Flowplan 1.5.0", detail: "36% – 15 of 43 MB", percent: 36 };
    await send({ button: null, pill: { kind: "downloading", compact: true, percent: 36, text: downloadText }, tip });
    const inCorner = (code) => app.evaluate(({ webContents }, code) => webContents.getAllWebContents().find((x) => x.getURL().includes("update-button.html")).executeJavaScript(code), code);
    await until(async () => (await inCorner(`document.getElementById("ring").title`)) === "", "the tip says it, no system tooltip", 5000);
    await inCorner(`document.getElementById("ring").click()`);
    const open = await until(async () => {
      const t = await inCorner(`(() => { const b = document.getElementById("tip"); return { hidden: b.hidden, title: document.getElementById("tip-title").textContent, detail: document.getElementById("tip-detail").textContent, bar: document.getElementById("tip-bar").value, role: b.getAttribute("role"), described: document.getElementById("ring").getAttribute("aria-describedby"), valuetext: document.getElementById("ring").getAttribute("aria-valuetext") }; })()`);
      const v = await viewBounds();
      return !t.hidden && v?.height > 32 ? { ...t, view: v } : null;
    }, "the tip open, the view grown", 5000);
    assert.deepEqual([open.title, open.detail, open.bar, open.role, open.described, open.valuetext], [tip.title, tip.detail, 36, "tooltip", "tip", tip.detail]);
    assert.ok(open.view.width > 32 && open.view.width <= 320, `as wide as the tip: ${open.view.width}`);
    assert.equal(open.view.x + open.view.width, bounds.width - 8, "still at the button's right edge");
    assert.equal(await insetRight(), 48, "the page's room stays the button's");
    await inCorner(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await until(async () => (await inCorner(`document.getElementById("tip").hidden`)) && (await viewBounds())?.height === 32, "Escape closes it, the view back to 32 px", 5000);
    await send({ button: null, pill: { kind: "downloading", compact: true, percent: 36, text: downloadText } });
    await until(async () => (await inCorner(`document.getElementById("ring").title`)) === downloadText, "without a tip the tooltip again", 5000);
  }
  await until(async () => (await main.evaluate(() => getComputedStyle(document.getElementById("topbar")).paddingRight)) === "48px", "the old top bar leaves the ring's 48 px", 5000);
  // A notice above the page's top bar ("Beta-Version …") moves the corner
  // down with it, and back up when it goes; a bar that does not reach the
  // window's corner (a docked panel beside it) does not.
  {
    const place = (style) => main.evaluate((style) => Object.assign(document.getElementById("topbar").style, style), style);
    // At the window's top edge, as in Flowplan (the stand-in's own bar is inside its page).
    await place({ position: "absolute", left: "0px", right: "0px", top: "0px" });
    await main.waitForTimeout(700);
    assert.equal((await viewBounds())?.y, 12, "without a notice in its usual place");
    await place({ top: "36px" });
    await until(async () => (await viewBounds())?.y === 48, "the ring in the top bar below the notice", 5000);
    await place({ right: "300px" });
    await until(async () => (await viewBounds())?.y === 12, "beside a docked panel: at the window's top", 5000);
    await place({ right: "0px" });
    await until(async () => (await viewBounds())?.y === 48, "in the top bar again", 5000);
    await place({ top: "0px" });
    await until(async () => (await viewBounds())?.y === 12, "without the notice back up", 5000);
    await place({ position: "", left: "", right: "", top: "" });
  }
  // Back to the pill of the check: its room again.
  await send(await app.evaluate(() => globalThis.seen.updates.at(-1).pill && { button: null, pill: globalThis.seen.updates.at(-1).pill }));
  await until(async () => (await viewBounds())?.width === bounds.view.width && (await insetRight()) === bounds.view.width + 16, "the pill's room again", 5000);
  // An instance from before the room (Flowplan ≤ 0.14.2, the stand-in's top
  // bar keeps 27 px): the app gives its top bar the room itself
  // (window-chrome.js TOP_BAR_CSS) – under the page's CSP too – and takes it
  // back when the corner goes.
  const topBarPadding = () => main.evaluate(() => getComputedStyle(document.getElementById("topbar")).paddingRight);
  await until(async () => (await topBarPadding()) === `${bounds.view.width + 16}px`, "the old top bar leaves the pill's room", 5000);
  const before = main.url();
  await main.goto(`${instance.origin}/?strict`);
  assert.equal(await main.evaluate(() => getComputedStyle(document.body).marginTop), "8px", "the CSP holds back the page's inline style");
  await until(async () => (await topBarPadding()) === `${bounds.view.width + 16}px`, "the room again after a new document, under the CSP", 5000);
  await main.goto(before);
  await until(async () => (await topBarPadding()) === `${bounds.view.width + 16}px`, "and back on the page before", 5000);
  // "Schließen": gone, and the view with it.
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL().includes("update-button.html")).executeJavaScript(`document.getElementById("pill-dismiss").click()`));
  await until(async () => (await corner()) === null, "the pill goes when closed", 5000);
  await until(async () => (await topBarPadding()) === "27px", "the top bar's own padding again", 5000);
  assert.equal(await seen(app, "notices"), notices, "no notification");
  assert.equal(await seen(app, "dialogs"), dialogs, "no dialog");
  // The menu's item stays "Check for Updates…" (there is no check to wait for here).
  assert.deepEqual(await app.evaluate(({ Menu }) => { const i = Menu.getApplicationMenu().getMenuItemById("check-updates"); return [i.label, i.enabled]; }), ["Check for Updates…", true]);
  // Without being closed, it goes by itself after eight seconds.
  await clickMenu(app, "check-updates");
  await until(corner, "again");
  await until(async () => (await corner()) === null, "gone after its time", 12000);
  console.log("✔ Update-Antwort in der Pille statt Mitteilung oder Dialog");
}

// "Über Flowplan" (about.js): the app's own small window from the Help
// menu – the version, the instance with its version, the links, "Copy
// details" to the clipboard – once at a time, closed with Esc.
{
  await app.evaluate(({ shell, clipboard }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
    clipboard.writeText("before");
  });
  await clickMenu(app, "about");
  const page = await windowWith(app, () => location.pathname.endsWith("about.html") && document.getElementById("instance").textContent.includes("Flowplan 0."));
  const host = new URL(instance.origin).host;
  const beta = appVersion.includes("-");
  assert.equal(await page.textContent("#version"), beta ? `Version ${appVersion} (Beta)` : `Version ${appVersion}`);
  assert.equal(await page.textContent("#instance"), `Connected to ${host} · Flowplan 0.14.3`);
  assert.equal(await page.textContent("#copyright"), "© 2027 Yannic Schuller · Open source (AGPL-3.0)");
  assert.deepEqual(await page.$$eval(".about-link", (links) => links.map((l) => l.textContent)), ["What’s new?", "Documentation", "Report a bug", "Website"]);
  assert.equal((await page.title()), "About Flowplan");
  const info = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("about.html"));
    return { resizable: w.isResizable(), size: w.getContentSize() };
  });
  assert.equal(info.resizable, false);
  assert.ok(info.size[0] === 400 && info.size[1] >= 300 && info.size[1] <= 640, JSON.stringify(info));
  // Once at a time.
  await clickMenu(app, "about");
  await sleep(300);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes("about.html")).length), 1);
  // "Copy details": to the clipboard, nothing sent; "Copied" for a moment.
  const before = instance.requests.length;
  await page.click("#copy");
  await page.waitForFunction(() => document.getElementById("copied").textContent === "Copied");
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  assert.match(copied, new RegExp(`^Flowplan Desktop ${appVersion.replace(/\./g, "\\.")} \\((beta|stable)`));
  assert.match(copied, /\nElectron \d+\.\d+\.\d+ · Chromium \d+[.\d]* · Node \d+\.\d+\.\d+\n/);
  assert.match(copied, /\nOS: .+ · (x64|arm64)\nPackaging: .+\n/);
  assert.ok(copied.endsWith(`\nInstance: ${host} · Flowplan 0.14.3`), copied);
  assert.equal(instance.requests.length, before, "nothing is sent");
  await shot(page, "about.png");
  // The links: in the default browser, by the app; "What's new?" in the card.
  await page.click('.about-link[data-id="docs"]');
  await page.click('.about-link[data-id="report"]');
  await page.click('.about-link[data-id="website"]');
  await until(async () => (await app.evaluate(() => globalThis.opened.length)) === 3, "three links opened");
  assert.deepEqual(await app.evaluate(() => globalThis.opened), ["https://docs.flowplan.org/en/desktop-app", "https://github.com/yannicschuller/flowplan/issues/new/choose", "https://flowplan.org"]);
  await page.click('.about-link[data-id="whats-new"]');
  const card = await windowWith(app, () => location.pathname.endsWith("whats-new.html") && !!document.getElementById("title").textContent);
  assert.equal(await card.textContent("#title"), `New in Flowplan ${appVersion}`, "this version's own notes");
  // Asked for: the keyboard is on the notes, the arrows scroll them.
  await card.waitForFunction(() => document.activeElement.id === "notes");
  await until(() => app.evaluate(({ webContents }) => webContents.getAllWebContents().find((c) => c.getURL().includes("whats-new.html")).isFocused()), "the card has the keyboard");
  const notes = JSON.parse(readFileSync(new URL(`../release-notes/${appVersion.split("-")[0]}.json`, import.meta.url), "utf8"));
  assert.equal(await card.$$eval("li", (items) => items.length), Object.values(notes).filter(Array.isArray).flat().length, "every line of the notes");
  await card.click("[data-action=close]").catch((error) => {
    if (!card.isClosed() && !/closed|destroyed/i.test(error.message)) throw error;
  });
  await until(async () => !(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => !c.isDestroyed() && c.getURL().includes("whats-new.html")))), "the card closed");
  // Esc closes the window.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("about.html"));
    w.focus();
    w.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  });
  await until(async () => !(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => !c.isDestroyed() && c.getURL().includes("about.html")))), "closed with Esc", 5000);
  console.log("✔ Über Flowplan: eigenes Fenster, Infos kopieren, Links");
}

// Page windows come back after a restart, and the main window where it
// was (session-restore.js, flowplan-desktop#15).
{
  const last = config().lastPage?.a1;
  assert.ok(last && last !== `${instance.origin}/`, "the main window's last address is kept");
  await app.close();
  app = await launch();
  await record(app);
  await until(async () => (await urls(app)).filter((u) => u.startsWith(instance.origin)).length >= 3, "main window and two page windows");
  assert.ok((await urls(app)).includes(`${instance.origin}/share/x`));
  const mainUrl = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0].webContents.getURL());
  await until(async () => (await mainUrl()) === last, "the main window where it was");
  // Its address is there before the page: leaving it while it loads fails.
  await until(() => app.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0].webContents.isLoading()), "loaded");
  // Back to the start page for what follows.
  await app.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id)[0].loadURL(`${origin}/`), instance.origin);
  await until(async () => (await mainUrl()) === `${instance.origin}/`, "the start page");
  await sleep(1200);
  assert.ok(!(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL().includes("hint.html")))), "the hint never comes back");
  // Closing one forgets it.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/share/x")).close());
  await until(() => config().pageWindows?.a1?.length === 1, "forgotten").catch((e) => {
    console.log(JSON.stringify(config().pageWindows), urls);
    throw e;
  });
  console.log("✔ Seitenfenster nach Neustart");
}

// A page that crashed or stopped answering (#182): a dialog with the reason
// instead of a white window; "Reload" loads the page again.
{
  const before = await app.evaluate(() => globalThis.seen.dialogs.length);
  await app.evaluate(() => (globalThis.answer = 0));
  const reloaded = () =>
    app.evaluate(({ BrowserWindow }, origin) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === `${origin}/`);
      return !!w && !w.webContents.isCrashed() && !w.webContents.isLoading();
    }, instance.origin);
  await app.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === `${origin}/`).webContents.forcefullyCrashRenderer(), instance.origin);
  await until(async () => (await app.evaluate(() => globalThis.seen.dialogs.length)) > before, "the crash is reported");
  const gone = await app.evaluate((_e, at) => globalThis.seen.dialogs[at], before);
  assert.equal(gone.message, "This page crashed.");
  assert.match(gone.detail, /^Reason: (crashed|killed|abnormal-exit) \(code -?\d+\)\. .*View → Developer Tools \(Ctrl\+Shift\+I\)/);
  assert.deepEqual(gone.buttons, ["Reload", "Close"]);
  await until(reloaded, "loaded again");
  // Not answering: asked once, "Wait" keeps the page as it is.
  await app.evaluate(() => (globalThis.answer = 0));
  await app.evaluate(({ BrowserWindow }, origin) => {
    const w = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL() === `${origin}/`);
    w.emit("unresponsive");
    w.emit("unresponsive");
  }, instance.origin);
  await until(async () => (await app.evaluate(() => globalThis.seen.dialogs.length)) === before + 2, "the hang is reported");
  await sleep(300);
  assert.equal(await app.evaluate(() => globalThis.seen.dialogs.length), before + 2, "once while the dialog is open");
  const hung = await app.evaluate((_e, at) => globalThis.seen.dialogs[at], before + 1);
  assert.equal(hung.message, "This page is not responding.");
  assert.deepEqual(hung.buttons, ["Wait", "Reload"]);
  await app.evaluate(() => (globalThis.answer = 2));
  console.log("✔ Abgestürzte oder hängende Seite: Meldung und Neu laden");
}

// A capture queued while the queue is being sent stays in it and is sent
// later (flowplan-desktop#8): the round merges by id, it does not put back
// the queue it started with.
{
  await instance.stop();
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await capture.fill("#text", "Zuerst in der Warteschlange");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.getElementById("queue").textContent === "1 queued");
  await until(async () => !(await captureVisible()), "the window goes after queueing");
  const during = () => instance.to("/api/capture/save").filter((r) => r.body.toString("utf8").includes("Während des Sendens"));
  await app.evaluate(({ app }) => app.on("flowplan-capture-queued", ({ id }) => (globalThis.queuedIds ??= []).push(id)));
  const queuedIds = () => app.evaluate(() => globalThis.queuedIds?.length ?? 0);
  // Back, but slow to answer the queued capture.
  instance.state.holdAnswer = 8000;
  await instance.start();
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await until(() => instance.state.holding, "the queued capture is being sent", 15000);
  // Meanwhile another capture, which the instance cannot take right now:
  // into the queue.
  instance.state.unavailableOnce = true;
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window again");
  await capture.fill("#text", "Während des Sendens");
  await capture.press("#text", "Enter");
  await until(async () => (await queuedIds()) === 1, "queued after the refusal");
  assert.ok(instance.state.holding, "queued while the first send still waits");
  // The first answer arrives; the second capture is still queued and goes
  // with the same key once due.
  await until(() => !instance.state.holding, "the first send answered", 15000);
  await until(() => during().length >= 2, "the capture queued during the send is sent too", 30000);
  assert.equal(new Set(during().map((r) => r.headers["idempotency-key"])).size, 1, "with its key");
  assert.equal(instance.state.saved.filter((x) => x.fields.text === "Während des Sendens").length, 1, "saved once");
  assert.equal(instance.state.saved.filter((x) => x.fields.text === "Zuerst in der Warteschlange").length, 1);
  await clickMenu(app, "quick-capture");
  await waitIn(capture, () => document.getElementById("queue").hidden, null, 30000);
  await capture.press("#text", "Escape");
  console.log("✔ Während des Sendens erfasst: bleibt in der Warteschlange");
}

// Without a connection after a restart: the capture waits in the queue.
// "Remove profile" says that it would be deleted (flowplan-desktop#8).
{
  await instance.stop();
  await clickMenu(app, "quick-capture");
  const capture = await captureWindow();
  await capture.fill("#text", "Offline notiert nach Neustart");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.getElementById("queue").textContent === "1 queued");
  await clickMenu(app, "manage-profiles");
  // "Remove" on the profiles page, answered with "Cancel".
  const onProfilesPage = (script) =>
    app.evaluate(({ BrowserWindow }, script) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("profiles.html"));
      return w ? w.webContents.executeJavaScript(script) : null;
    }, script);
  await until(() => onProfilesPage("!!window.flowplanDesktop?.removeProfile"), "the profiles page");
  const asked = await seen(app, "dialogs");
  await app.evaluate(() => (globalThis.answer = 1));
  await onProfilesPage('window.flowplanDesktop.removeProfile("a1").then(() => true)');
  assert.equal(await seen(app, "dialogs"), asked + 1);
  const dialog = await app.evaluate(() => globalThis.seen.dialogs.at(-1));
  assert.equal(dialog.message, "Remove the profile “Work”?");
  assert.match(dialog.detail, /^Quick captures not sent yet: 1\. They exist only on this computer and are deleted too\.\n\nThe app signs out of localhost:\d+ /);
  assert.match(dialog.detail, /changes you made offline that have not been synced yet/);
  assert.equal(config().profiles.length, 1, "cancelled: nothing removed");
  assert.equal(await capture.textContent("#queue"), "1 queued");
  await app.evaluate(() => (globalThis.answer = 2));
  console.log("✔ Ohne Verbindung bleibt nichts verloren; „Profil entfernen“ nennt, was noch nicht gesendet ist");

  // "Send now" in the settings: it says that it is at work and what came of
  // it, and the keyboard stays – on the button, or on the result once the
  // button has nothing left to send.
  await clickMenu(app, "settings");
  const settings = await windowWith(app, () => location.pathname.endsWith("settings.html") && document.getElementById("queue-status").textContent.startsWith("1 capture"));
  await settings.click('#nav button[data-section="offline"]');
  // Every text of the line and where the focus was, as it went.
  await settings.evaluate(() => {
    window.went = [];
    const line = document.getElementById("queue-status");
    new MutationObserver(() => window.went.push([line.textContent, document.activeElement.id])).observe(line, { childList: true, characterData: true, subtree: true });
  });
  const went = () => settings.evaluate(() => window.went.splice(0));
  const line = () => settings.textContent("#queue-status[role=status]");
  const waits = "1 capture waiting for the connection, sent automatically.";
  await settings.focus("#queue-send");
  await settings.keyboard.press("Enter");
  await until(async () => (await line()) === `Sending did not work just now · ${waits}`, "it did not work");
  assert.deepEqual((await went())[0], ["Sending…", "queue-send"], "at work, said at once");
  assert.equal(await settings.evaluate(() => document.activeElement.id), "queue-send");
  await instance.start();
  // Slow: it says so for as long as it takes, a second press sends nothing more.
  instance.state.hold = { "/api/capture/save": 1500 };
  const sends = () => instance.to("/api/capture/save").length;
  const sentBefore = sends();
  await settings.keyboard.press("Enter");
  await until(() => sends() === sentBefore + 1, "being sent");
  await settings.keyboard.press("Enter");
  assert.deepEqual([await line(), await settings.getAttribute("#queue-send", "aria-disabled")], ["Sending…", "true"]);
  await until(async () => (await line()) === "1 queued capture sent", "sent");
  assert.deepEqual([await settings.isHidden("#queue-send"), await settings.evaluate(() => document.activeElement.id)], [true, "queue-status"]);
  assert.equal(sends(), sentBefore + 1);
  assert.equal(instance.state.saved.at(-1).fields.text, "Offline notiert nach Neustart");
  instance.state.hold = {};
  // Gone by itself while the settings still show it: not "did not work".
  await instance.stop();
  await settings.close();
  await clickMenu(app, "quick-capture");
  await until(captureVisible, "the capture window");
  await capture.fill("#text", "Von selbst gesendet");
  await capture.press("#text", "Enter");
  await waitIn(capture, () => document.getElementById("queue").textContent === "1 queued");
  await clickMenu(app, "settings");
  const again = await windowWith(app, () => location.pathname.endsWith("settings.html") && document.getElementById("queue-status").textContent.startsWith("1 capture"));
  await again.click('#nav button[data-section="offline"]');
  await instance.start();
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit("resume"));
  await waitIn(capture, () => document.getElementById("queue").hidden, null, 30000);
  await again.click("#queue-send");
  await until(async () => (await again.textContent("#queue-status")) !== "Sending…", "an answer");
  assert.equal(await again.textContent("#queue-status"), "Nothing is waiting.");
  await instance.stop();
  await again.close();
  console.log("✔ „Jetzt senden“ sagt, was es tut und was daraus wurde");
}
await app.close();

// System audio for meeting notes (#199, system-audio.js): Linux offers it
// where a PulseAudio server (PipeWire's too) exists – CI has none and cannot
// arm; getDisplayMedia() stays refused unless the window was
// armed – then the one request of its main frame is answered with a screen
// and loopback audio, and the next one is refused again. A frame inside
// the page cannot use the window's arming. (Real system audio cannot be
// checked here: CI has no sound server.) Run in an app started without
// Chromium's fake media UI, which would answer every request itself.
async function checkSystemAudio(app, main) {
  const sound = require("../system-audio.js").pulseServerPresent();
  assert.deepEqual(
    await main.evaluate(() => ({ ...window.FlowplanDesktop.systemAudio })),
    sound ? { supported: true, platform: "linux" } : { supported: false, platform: "linux", reason: "no-sound-server" },
  );
  assert.equal(await main.evaluate(() => Object.isFrozen(window.FlowplanDesktop.systemAudio)), true);
  assert.deepEqual(await main.evaluate(() => window.FlowplanDesktop.armSystemAudio()), sound ? { ok: true } : { ok: false, reason: "no-sound-server" });
  // Whatever the bridge armed, the next steps start unarmed.
  await app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) process.mainModule.require("./system-audio").arming.clear(w.webContents.id);
  });
  await app.evaluate(({ app }) => {
    globalThis.seen.displayMedia = [];
    app.on("flowplan-display-media", (answer) => globalThis.seen.displayMedia.push(answer));
  });
  const displayMedia = (where = "main") =>
    main.evaluate(async (where) => {
      const target = where === "frame" ? document.getElementById("capture-frame").contentWindow : window;
      try {
        const stream = await target.navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        const kinds = stream.getTracks().map((t) => t.kind).sort();
        for (const track of stream.getTracks()) track.stop();
        return { ok: true, kinds };
      } catch (error) {
        return { ok: false, name: error.name };
      }
    }, where);
  // Unarmed (a call's screen, flowplan#955): the app's picker asks which
  // screen or window; cancelled, nothing is shared – chosen, it is.
  const picker = () => windowWith(app, () => location.pathname.endsWith("screen-picker.html") && document.querySelectorAll(".picker-card").length > 0);
  // The picker closes as soon as it answers: the click is the last thing its page does.
  const press = async (id) => (await picker()).evaluate((id) => document.getElementById(id).click(), id).catch(() => {});
  const cancelled = displayMedia();
  {
    // The picker as it is shown: the screens' tab chosen, a preview chosen,
    // "Share sound" only where the computer can record what it plays.
    const page = await picker();
    const view = await page.evaluate(() => ({
      tab: document.querySelector('[role="tab"][aria-selected="true"]')?.id,
      chosen: document.querySelector(".picker-card.chosen")?.dataset.id || "",
      focused: document.activeElement?.classList.contains("picker-card"),
      share: !document.getElementById("share").disabled,
      sound: !document.getElementById("sound-row").hidden,
    }));
    assert.equal(view.tab, "tab-screens");
    assert.ok(view.chosen.startsWith("screen:") && view.focused && view.share, JSON.stringify(view));
    const offered = await app.evaluate(() => process.mainModule.require("./system-audio").currentCapability().supported);
    assert.equal(view.sound, offered, "Share sound only where the computer can");
    await shot(page, "screen-picker.png");
  }
  await press("cancel");
  const unarmed = await cancelled;
  assert.equal(unarmed.ok, false, "unarmed: the picker was cancelled");
  assert.ok(["NotAllowedError", "AbortError"].includes(unarmed.name), unarmed.name);
  const sharing = displayMedia();
  await press("share");
  const shared = await sharing;
  assert.ok(shared.ok && shared.kinds.includes("video"), `the chosen screen is shared (${shared.name || ""})`);
  assert.equal((await app.evaluate(() => globalThis.seen.displayMedia)).at(-1).picked?.startsWith("screen:"), true);
  const arm = () =>
    app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => /localhost/.test(x.webContents.getURL()));
      // The store main.js uses (the bridge cannot arm without a sound server).
      process.mainModule.require("./system-audio").arming.arm(w.webContents.id);
    });
  // A frame inside the page: refused, and the window stays armed.
  await main.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.id = "capture-frame";
    frame.allow = "display-capture";
    frame.srcdoc = "<p>frame</p>";
    document.body.append(frame);
    return new Promise((done) => frame.addEventListener("load", done, { once: true }));
  });
  await arm();
  assert.equal((await displayMedia("frame")).ok, false, "not for a frame inside the page");
  assert.equal(await app.evaluate(() => process.mainModule.require("./system-audio").arming.size()), 1, "still armed");
  // The armed request: answered with loopback audio, once.
  const armed = await displayMedia();
  const answers = await app.evaluate(() => globalThis.seen.displayMedia);
  assert.deepEqual(answers.at(-1), { armed: true, answered: true, audio: "loopback" }, "a screen and the system's audio, no picker");
  if (armed.ok) assert.ok(armed.kinds.includes("video"), "the page gets the screen (and stops it)");
  else console.log(`  (the armed stream did not start here: ${armed.name} – no sound server for loopback audio)`);
  assert.equal(await app.evaluate(() => process.mainModule.require("./system-audio").arming.size()), 0, "disarmed");
  // The next request is no armed one any more: the picker asks again.
  const next = displayMedia();
  await press("cancel");
  const again = await next;
  assert.equal(again.ok, false, "the next request is not answered with system audio");
  assert.ok(["NotAllowedError", "AbortError"].includes(again.name), again.name);
  assert.deepEqual((await app.evaluate(() => globalThis.seen.displayMedia)).at(-1), { armed: false, answered: false }, "unarmed again");
  await main.evaluate(() => document.getElementById("capture-frame").remove());
  console.log("✔ Systemton: nur die eine vorbereitete Bildschirmfreigabe");
}

// First run: after the instance is added and signed in, the setup's last
// step – its switches are the settings, all skippable; no hint afterwards.
{
  await instance.start();
  const fresh = tempDir("flowplan-setup-");
  const freshConfig = () => JSON.parse(readFileSync(join(fresh, "config.json"), "utf8"));
  app = await electron.launch({
    executablePath,
    args: [...(packaged ? [] : ["."]), `--user-data-dir=${fresh}`],
    cwd: new URL("..", import.meta.url).pathname,
    env: { ...process.env, XDG_CONFIG_HOME: join(fresh, "xdg"), FLOWPLAN_HINT_DELAY: "300", ...(packaged ? { FLOWPLAN_UPDATE_URL: `${instance.origin}/api/no-updates/` } : {}) },
  });
  await record(app);
  const setup = await windowWith(app, () => document.readyState === "complete" && location.pathname.endsWith("setup.html") && !!document.getElementById("server") && !document.getElementById("connect").hidden);
  await setup.fill("#server", instance.origin);
  await setup.click("#submit");
  const step = await windowWith(app, () => new URLSearchParams(location.search).get("step") === "desktop" && document.getElementById("shortcut").value !== "", 20000).catch(async (e) => {
    console.log(JSON.stringify({ urls: await urls(app), onboarding: freshConfig().onboarding, requests: instance.requests?.slice?.(-15)?.map?.((r) => r.path || r.url) }));
    throw e;
  });
  assert.equal(await step.textContent("h1:visible"), "How Flowplan should run on this computer");
  assert.equal(await step.isChecked("#capture"), true, "quick capture on by default");
  assert.equal(await step.inputValue("#shortcut"), process.platform === "darwin" ? "⌘⇧Space" : "Ctrl+Shift+Space");
  assert.equal(await step.isChecked("#tray"), process.platform === "darwin", "as the settings' default of this system");
  assert.equal(await step.isChecked("#launchAtLogin"), false);
  assert.equal(await step.isDisabled("#startHidden"), true, "only with launch at login");
  // The settings' own switches in the settings' own words; the shortcut's
  // field is named by what it opens, its state only described.
  assert.deepEqual(await step.getByRole("switch").evaluateAll((list) => list.map((s) => s.labels[0].textContent.trim())), ["Turn on quick capture", await step.textContent("#tray-label"), "Open at login", "Start without a window"]);
  assert.equal(await step.getByRole("textbox", { name: "Open quick capture", exact: true }).getAttribute("aria-describedby"), "shortcut-status");
  await shot(step, "setup-step.png", { fullPage: true });
  // A shortcut another app holds: reported, the previous one stays.
  await app.evaluate(({ globalShortcut }) => globalShortcut.register("Alt+Shift+F6", () => {}));
  await step.click("#record");
  await step.press("#shortcut", "Alt+Shift+F6");
  await step.waitForFunction(() => document.getElementById("shortcut-status").classList.contains("conflict"));
  assert.match(await step.textContent("#shortcut-status"), /Alt\+Shift\+F6 is already used by another app/);
  assert.equal(freshConfig().settings?.captureShortcut ?? "CommandOrControl+Shift+Space", "CommandOrControl+Shift+Space");
  // "Abbrechen" ends the recording with the first click; the app's own
  // shortcut can be recorded (it is paused meanwhile), Escape cancels.
  await step.click("#record");
  assert.equal(await step.evaluate(() => document.getElementById("shortcut").classList.contains("recording")), true);
  await step.click("#record");
  assert.equal(await step.evaluate(() => document.getElementById("shortcut").classList.contains("recording")), false, "cancelled with one click");
  assert.equal(await step.textContent("#record"), "Change");
  await step.click("#record");
  await step.keyboard.press("Escape");
  await step.waitForFunction(() => !document.getElementById("shortcut").classList.contains("recording"));
  await step.click("#record");
  await step.keyboard.press("Control+Alt+KeyK");
  await until(() => freshConfig().settings?.captureShortcut === "CommandOrControl+Alt+K" || freshConfig().settings?.captureShortcut === "Control+Alt+K", "recorded");
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered(process.platform === "darwin" ? "Control+Alt+K" : "CommandOrControl+Alt+K")), true, "registered after the recording");
  // "Ausprobieren" opens the capture window.
  await step.click("#try");
  const capture = await windowWith(app, () => location.pathname.endsWith("capture.html") && !!document.getElementById("text"));
  await until(async () => app.evaluate(({ BrowserWindow }) => !!BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().includes("capture.html"))?.isVisible()), "the capture window");
  await capture.press("#text", "Escape");
  // The choices are the settings.
  await step.check("#tray");
  await until(() => freshConfig().settings?.tray === true, "tray on");
  await step.check("#launchAtLogin");
  await until(() => freshConfig().settings?.launchAtLogin === true, "launch at login");
  assert.equal(await step.isDisabled("#startHidden"), false);
  await step.check("#startHidden");
  await until(() => freshConfig().settings?.startHidden === true, "in the background");
  if (process.platform === "linux") assert.ok(existsSync(join(fresh, "xdg", "autostart", "flowplan.desktop")));
  await step.uncheck("#launchAtLogin");
  await until(() => freshConfig().settings?.launchAtLogin === false && freshConfig().settings?.startHidden === false, "both off again");
  await step.click("#done");
  await until(() => freshConfig().onboarding?.setupDone === true, "done");
  await until(async () => (await urls(app)).some((u) => u.startsWith(instance.origin)), "back at the instance");
  await sleep(1000);
  assert.ok(!(await app.evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL().includes("hint.html")))), "no hint after the setup");
  assert.ok(!(await urls(app)).some((u) => u.includes("step=desktop")), "the step does not come back");
  await checkSystemAudio(app, await windowWith(app, () => !!window.FlowplanDesktop && location.protocol === "http:"));
  await app.close();
  console.log("✔ Einrichtung: So soll Flowplan auf diesem Computer laufen");
}
await instance.stop();
console.log("app: ok");
