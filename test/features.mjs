// The decisions behind the right-click menu, quick capture, the tray, links
// to pages, page windows, dropped files, launch at login, printing and the
// updater (button, start window, notes) – with Node alone, no Electron. What the app asks an instance
// (instance-api.js) runs against a small stand-in instance (test/stand-in.mjs)
// with Node's fetch. Usage: node test/features.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn, INBOX, WORKSPACE, SPACE, PAGE, TASK_PAGE, PNG, USER, PROJECTS, JOURNAL, ANNA, HOJKANT, NORDLYS, HEADINGS } from "./stand-in.mjs";

import * as updateNix from "../scripts/update-nix.mjs";
const require = createRequire(import.meta.url);
const strings = require("../strings.js");
const settings = require("../settings.js");
const { contextMenuItems } = require("../context-menu.js");
const api = require("../instance-api.js");
const deepLinks = require("../deep-links.js");
const files = require("../files.js");
const pageWindows = require("../page-windows.js");
const windowRules = require("../window-state.js");
const { coverQuery } = require("../switch-cover.js");
const autostart = require("../autostart.js");
const startMenu = require("../start-menu.js");
const print = require("../print.js");
const updates = require("../updates.js");
const { trayItems, statusLabel, parseStatus } = require("../tray.js");
const calls = require("../calls.js");
const picker = require("../screen-picker.js");
const zoom = require("../zoom.js");
const { messageFor, clipboardLink, audioOk, cleanInput, saveFields } = require("../capture.js");
const targetRules = require("../capture-targets.js");
const queueRules = require("../capture-queue.js");
const historyRules = require("../capture-history.js");
const captureStore = require("../capture-store.js");
const { createDeviceKeys, validDeviceKey } = require("../device-key.js");
const actionRules = require("../capture-actions.js");
const fieldRules = require("../capture-fields.js");
const hashRules = require("../capture-hash.js");
const onboarding = require("../onboarding.js");
const screenRules = require("../screen-capture.js");
const guards = require("../guards.js");
const systemAudio = require("../system-audio.js");
// sign-in.js needs Electron only once its sign-in is set up.
const { passkeyWay, passkeyLinkOffered, chooseWebAuthnAccount, touchIdGroup, enableTouchId } = require("../sign-in.js");
strings.setLocale("en");
const { t } = strings;
const server = "https://flowplan.example.com";

// Settings: defaults per system, only valid values, unknown keys dropped.
{
  assert.deepEqual(settings.settingsOf({}, "darwin"), { tray: true, launchAtLogin: false, startHidden: false, captureShortcut: "CommandOrControl+Shift+Space", spellLanguages: ["en-US"], deviceAi: true, captureActions: [], captureKeepVoice: true, updateNotes: "all", betaUpdates: false, callMuteShortcut: null, switcherShortcut: "Alt+Space", todayWindow: false, mentionsBreakThrough: false, restoreWindows: true, nativeTitleBar: false, instanceRail: true, railUnloadMinutes: 30, offlineLimitMb: 500 });
  assert.equal(settings.settingsOf({}, "win32").tray, false, "off on Windows");
  assert.equal(settings.settingsOf({}, "linux").tray, false, "off on Linux");
  const saved = settings.settingsOf({ settings: { tray: "yes", launchAtLogin: true, captureShortcut: "rm -rf", spellLanguages: ["xx", "fr-FR"], partition: "persist:x" } }, "linux");
  assert.equal(saved.tray, false, "a string is no switch");
  assert.equal(saved.captureShortcut, settings.DEFAULT_SHORTCUT, "an invalid shortcut falls back");
  assert.deepEqual(saved.spellLanguages, ["fr-FR"]);
  assert.ok(!("partition" in saved));
  assert.equal(settings.settingsOf({ settings: { captureShortcut: null } }).captureShortcut, null, "switched off");
  assert.equal(settings.settingsOf({ settings: { deviceAi: false } }).deviceAi, false, "Apple Intelligence switched off");
  assert.equal(settings.settingsOf({ settings: { deviceAi: "no" } }).deviceAi, true, "only a boolean switches");
  assert.equal(settings.settingsOf({ settings: { captureKeepVoice: false } }).captureKeepVoice, false, "recording not kept (#941)");
  assert.equal(settings.settingsOf({ settings: { captureKeepVoice: "no" } }).captureKeepVoice, true, "only a boolean switches");
  assert.equal(settings.applyPatch({}, { deviceAi: false }).deviceAi, false);
  assert.deepEqual(settings.settingsOf({ settings: { spellLanguages: [] } }).spellLanguages, ["en-US"], "never without a language");
  // Spanish, Hindi, Polish, both Portuguese and Russian can be chosen; not on by default.
  assert.deepEqual(settings.settingsOf({ settings: { spellLanguages: ["ru", "pt-PT", "pl", "pt-BR", "es", "es-MX", "hi", "hi-IN"] } }).spellLanguages, ["es", "hi", "pl", "pt-PT", "pt-BR", "ru"]);
  assert.deepEqual(settings.SPELL_LANGUAGES, ["de-DE", "en-US", "es", "fr-FR", "hi", "pl", "pt-PT", "pt-BR", "ru"]);
  for (const ok of ["CommandOrControl+Shift+Space", "Alt+Shift+K", "Control+Alt+F12", "Super+Plus", "Ctrl+Shift+1"]) assert.equal(settings.isShortcut(ok), true, ok);
  for (const bad of ["Space", "K", "Shift+K", "Ctrl+", "Ctrl+Ctrl+K", "Hyper+K", "Ctrl+Shift+Space+K", "", null, "Ctrl+" + "K".repeat(80)]) assert.equal(settings.isShortcut(bad), false, String(bad));
  const patched = settings.applyPatch({ settings: { launchAtLogin: true, startHidden: true } }, { launchAtLogin: false, tray: true, evil: 1 }, "linux");
  assert.deepEqual(patched, { tray: true, launchAtLogin: false, startHidden: false, captureShortcut: settings.DEFAULT_SHORTCUT, deviceAi: true, captureActions: [], captureKeepVoice: true, updateNotes: "all", betaUpdates: false, callMuteShortcut: null, switcherShortcut: "Alt+Space", todayWindow: false, mentionsBreakThrough: false, restoreWindows: true, nativeTitleBar: false, instanceRail: true, railUnloadMinutes: 30, offlineLimitMb: 500, spellLanguagesChosen: null }, "hidden only with launch at login");
  assert.equal(settings.applyPatch({}, { captureShortcut: "Nope" }).captureShortcut, settings.DEFAULT_SHORTCUT);
  assert.equal(settings.shortcutLabel("CommandOrControl+Shift+Space", "darwin"), "⌘⇧Space");
  assert.equal(settings.shortcutLabel("CommandOrControl+Shift+Space", "win32"), "Ctrl+Shift+Space");
  console.log("✔ Einstellungen geprüft");
}

// The spell checker's languages (#989): until the person chooses, those of
// the app's and the system's languages the spell checker has, English else;
// the fixed German, English and French of 1.4.4 and before, which every
// change of a setting stored, become the automatic ones; a choice stays.
{
  const auto = settings.automaticSpellLanguages;
  assert.deepEqual(auto(["en-US"]), ["en-US"], "an English system: English only");
  assert.deepEqual(auto(["en-GB", "en"]), ["en-US"]);
  assert.deepEqual(auto(["de", "de-CH", "en-US"]), ["de-DE", "en-US"]);
  assert.deepEqual(auto(["fr_CA"]), ["fr-FR"]);
  assert.deepEqual(auto(["pt-BR", "ru-RU", "pl-PL"]), ["pl", "pt-BR", "ru"]);
  assert.deepEqual(auto(["pt-BR", "pt-BR", "pt"]), ["pt-BR"], "Linux adds a bare pt: not the European dictionary too");
  assert.deepEqual(auto(["pt", "pt", "pt-BR", "en"]), ["en-US", "pt-PT"], "Portugal on Linux");
  assert.deepEqual(auto(["pt-AO"]), ["pt-PT"]);
  assert.deepEqual(auto(["es-ES"]), ["es"], "Spain's Spanish: the one Spanish dictionary");
  assert.deepEqual(auto(["es-419", "es-MX", "en-US"]), ["en-US", "es"], "Latin American Spanish too");
  assert.deepEqual(auto(["hi-IN", "en-IN"]), ["en-US", "hi"], "India: Hindi and English");
  assert.deepEqual(auto(["it", "nl-NL"]), ["en-US"], "no dictionary offered: English");
  assert.deepEqual(auto([]), ["en-US"]);
  assert.deepEqual(auto(), ["en-US"]);
  assert.deepEqual(auto(["de-DE", "fr"], ["en-US", "fr-FR"]), ["fr-FR"], "only what the spell checker has");
  assert.deepEqual(auto(["de-DE"], ["en-US"]), ["en-US"]);
  assert.deepEqual(auto(["de-DE"], []), ["de-DE"], "an empty list is no list (not known yet)");
  const english = { preferred: ["en-US"], available: ["de-DE", "en-US", "es", "fr-FR", "hi", "pl", "pt-PT", "ru"] };
  const german = { preferred: ["de-DE", "en-GB"], available: english.available };
  const spellOf = (config, system = english) => settings.settingsOf(config, "linux", system).spellLanguages;
  // Never set: the system's.
  assert.deepEqual(spellOf({}), ["en-US"]);
  assert.deepEqual(spellOf({ settings: { tray: true } }, german), ["de-DE", "en-US"]);
  // The old default stored by 1.4.4 (any change of a setting wrote it): automatic.
  assert.deepEqual(spellOf({ settings: { spellLanguages: ["de-DE", "en-US", "fr-FR"] } }), ["en-US"], "the old default becomes the automatic one");
  assert.deepEqual(spellOf({ settings: { spellLanguages: ["fr-FR", "de-DE", "en-US"] } }), ["en-US"], "in any order");
  // Another list stored by 1.4.4 was a choice: kept.
  assert.deepEqual(spellOf({ settings: { spellLanguages: ["de-DE", "en-US"] } }), ["de-DE", "en-US"]);
  assert.deepEqual(spellOf({ settings: { spellLanguages: ["xx"] } }), ["en-US"], "nothing valid: automatic");
  // From 1.4.5 on a choice has its own key – also German, English and French.
  assert.deepEqual(spellOf({ settings: { spellLanguagesChosen: ["de-DE", "en-US", "fr-FR"] } }), ["de-DE", "en-US", "fr-FR"]);
  assert.deepEqual(spellOf({ settings: { spellLanguagesChosen: null, spellLanguages: ["ru"] } }, german), ["de-DE", "en-US"], "the new key wins");
  // Writing: another setting keeps the automatic languages (and drops the old key) …
  const migrated = settings.applyPatch({ settings: { spellLanguages: ["de-DE", "en-US", "fr-FR"], tray: false } }, { tray: true }, "linux", english);
  assert.equal(migrated.spellLanguagesChosen, null);
  assert.ok(!("spellLanguages" in migrated), "config.json keeps the choice only");
  assert.deepEqual(spellOf({ settings: migrated }, german), ["de-DE", "en-US"], "still automatic, for whatever the system is");
  // … an old choice stays one …
  assert.deepEqual(settings.applyPatch({ settings: { spellLanguages: ["pl", "ru"] } }, { tray: true }, "linux", english).spellLanguagesChosen, ["pl", "ru"]);
  // … and a choice is stored, even one equal to the old default or the automatic one.
  const chose = settings.applyPatch({}, { spellLanguages: ["fr-FR", "en-US", "de-DE"] }, "linux", english);
  assert.deepEqual(chose.spellLanguagesChosen, ["de-DE", "en-US", "fr-FR"]);
  assert.deepEqual(spellOf({ settings: chose }), ["de-DE", "en-US", "fr-FR"]);
  assert.deepEqual(settings.applyPatch({}, { spellLanguages: ["en-US"] }, "linux", english).spellLanguagesChosen, ["en-US"]);
  assert.deepEqual(settings.applyPatch({ settings: chose }, { captureShortcut: null }, "linux", english).spellLanguagesChosen, ["de-DE", "en-US", "fr-FR"]);
  // Something invalid chooses nothing.
  assert.equal(settings.applyPatch({}, { spellLanguages: ["xx"] }, "linux", english).spellLanguagesChosen, null);
  assert.equal(settings.applyPatch({}, { spellLanguages: [] }, "linux", english).spellLanguagesChosen, null);
  console.log("✔ Sprachen der Rechtschreibprüfung nach System (#989)");
}

// The right-click menu: suggestions, the dictionary, links, images, fields.
{
  const opts = { t, platform: "linux", origin: server, spellLanguages: ["de-DE", "en-US"] };
  const ids = (items) => items.map((i) => i.id || "-");
  let items = contextMenuItems({ isEditable: true, misspelledWord: "wrold", dictionarySuggestions: ["world", "wold", "a", "b", "c", "d", "e"], editFlags: { canCut: true, canCopy: true, canPaste: true, canSelectAll: true } }, opts);
  assert.deepEqual(items.slice(0, 6).map((i) => i.value), ["world", "wold", "a", "b", "c", "d"], "at most six suggestions, first");
  assert.equal(items[6].id, "spelling-add");
  assert.equal(items[6].value, "wrold");
  assert.deepEqual(ids(items).slice(7), ["-", "cut", "copy", "paste", "paste-plain", "select-all", "-", "spelling-languages"]);
  assert.equal(items.find((i) => i.id === "paste-plain").role, "pasteAndMatchStyle");
  const languages = items.find((i) => i.id === "spelling-languages").submenu;
  assert.deepEqual(languages.map((l) => [l.value, l.checked]), [["de-DE", true], ["en-US", true], ["es", false], ["fr-FR", false], ["hi", false], ["pl", false], ["pt-PT", false], ["pt-BR", false], ["ru", false]]);
  items = contextMenuItems({ isEditable: true, misspelledWord: "zzzq", dictionarySuggestions: [] }, { ...opts, spellLanguages: ["fr-FR"] });
  assert.equal(items[0].id, "spelling-none");
  assert.equal(items[0].enabled, false);
  assert.equal(items.find((i) => i.id === "spelling-languages").submenu.find((l) => l.value === "fr-FR").enabled, false, "the last language stays");
  assert.ok(!contextMenuItems({ isEditable: true, misspelledWord: "<script>", dictionarySuggestions: [] }, opts).some((i) => i.id === "spelling-add"), "no odd words for the dictionary");
  // Not editable, no misspelling: no suggestions (Chromium only reports them in fields).
  assert.ok(!contextMenuItems({ isEditable: false, misspelledWord: "wrold", selectionText: "wrold" }, opts).some((i) => i.id?.startsWith("spelling")));
  // Links: the instance's own pages also in their own window; http(s) and mailto only.
  items = contextMenuItems({ linkURL: `${server}/#page=${PAGE}` }, opts);
  assert.deepEqual(ids(items), ["link-window", "link-open", "link-copy"]);
  items = contextMenuItems({ linkURL: "https://example.org/x" }, opts);
  assert.deepEqual(ids(items), ["link-open", "link-copy"]);
  items = contextMenuItems({ linkURL: "mailto:a@example.org?subject=x" }, opts);
  assert.equal(items.find((i) => i.id === "link-copy").value, "a@example.org", "the address of a mail link");
  for (const linkURL of ["javascript:alert(1)", "file:///etc/passwd", "flowplan://open?x", "https://u:p@example.org/"]) assert.deepEqual(contextMenuItems({ linkURL }, opts), [], linkURL);
  // Images: copy, save as (not from file: or javascript:).
  assert.deepEqual(ids(contextMenuItems({ mediaType: "image", srcURL: `${server}/api/files/x`, hasImageContents: true }, opts)), ["image-copy", "image-save"]);
  assert.deepEqual(ids(contextMenuItems({ mediaType: "image", srcURL: "file:///etc/passwd" }, opts)), ["image-copy"]);
  // A selection: copy; macOS adds Look Up; outside the packaged app Inspect.
  assert.deepEqual(ids(contextMenuItems({ selectionText: "Hallo" }, opts)), ["copy", "select-all"]);
  assert.deepEqual(ids(contextMenuItems({ selectionText: "Hallo" }, { ...opts, platform: "darwin" })), ["copy", "select-all", "-", "look-up"]);
  assert.equal(contextMenuItems({ selectionText: "Hallo" }, { ...opts, platform: "darwin" }).at(-1).label, "Look Up “Hallo”");
  assert.deepEqual(ids(contextMenuItems({}, opts)), [], "nothing to offer: no menu");
  assert.deepEqual(ids(contextMenuItems({}, { ...opts, dev: true })), ["inspect"]);
  assert.equal(contextMenuItems({ isEditable: true, editFlags: { canPaste: false } }, opts).find((i) => i.id === "paste").enabled, false);
  console.log("✔ Kontextmenü");
}

// Links to pages: forms, checks, which profile.
{
  const id = PAGE;
  assert.deepEqual(deepLinks.parseLink(`flowplan://open?instance=${encodeURIComponent(server)}&page=${id}`), { kind: "open", origin: server, url: `${server}/#page=${id}` });
  assert.deepEqual(deepLinks.parseLink(`flowplan://open?instance=${server}&page=${id.toUpperCase()}&row=${INBOX}`).url, `${server}/#page=${id}&row=${INBOX}`);
  assert.deepEqual(deepLinks.parseLink(`flowplan://open/flowplan.example.com?page=${id}`), { kind: "open", origin: server, url: `${server}/#page=${id}` }, "the path form");
  assert.deepEqual(deepLinks.parseLink(`flowplan://open?url=${encodeURIComponent(`${server}/#page=${id}`)}`), { kind: "open", origin: server, url: `${server}/#page=${id}` });
  assert.deepEqual(deepLinks.parseLink(`flowplan://open?instance=${server}`), { kind: "open", origin: server, url: `${server}/` });
  // "Open in the app" of Flowplan in a browser (flowplan#972): the address as it is, built with URLSearchParams.
  for (const address of [`${server}/#page=${id}&row=${INBOX}`, `${server}/?workspace=w#inbox`, `${server}/`]) {
    const link = `flowplan://open?${new URLSearchParams({ url: address })}`;
    assert.deepEqual(deepLinks.parseLink(link), { kind: "open", origin: server, url: address }, address);
    assert.deepEqual(deepLinks.linkTarget(deepLinks.parseLink(link), { profiles: [{ id: "p1", server }], activeProfile: "p1" }), { profileId: "p1", url: address });
  }
  assert.deepEqual(deepLinks.linkTarget(deepLinks.parseLink(`flowplan://open?${new URLSearchParams({ url: "https://other.example.org/#page=x" })}`), { profiles: [{ id: "p1", server }], activeProfile: "p1" }), {
    unknown: "https://other.example.org",
    url: "https://other.example.org/#page=x",
  });
  assert.deepEqual(deepLinks.parseLink("flowplan://sign-in?code=x"), { kind: "sign-in" });
  for (const bad of [
    `flowplan://open?instance=http://evil.example&page=${id}`, // http only on loopback
    `flowplan://open?instance=javascript:alert(1)&page=${id}`,
    `flowplan://open?instance=file:///etc&page=${id}`,
    `flowplan://open?instance=${server}&page=../../x`,
    `flowplan://open?instance=${server}&row=${id}`, // a row needs its page
    `flowplan://open?url=${encodeURIComponent(`${server}/api/export/x`)}`, // no endpoints
    `flowplan://open?url=${encodeURIComponent("https://u:p@flowplan.example.com/")}`,
    `flowplan://open?instance=https://u:p@flowplan.example.com&page=${id}`,
    "flowplan://open/evil.example%2F..%2F?page=x",
    "flowplan://delete?all=1",
    "https://flowplan.example.com/",
    `flowplan://open?instance=${server}&page=${id}&x=${"a".repeat(5000)}`,
    undefined,
  ])
    assert.equal(deepLinks.parseLink(bad), null, String(bad).slice(0, 80));
  assert.equal(deepLinks.parseLink(`flowplan://open?instance=http://localhost:3000&page=${id}`).origin, "http://localhost:3000", "loopback for local tests");
  const state = { profiles: [{ id: "a", server: "https://other.example" }, { id: "b", server }, { id: "c", server }], activeProfile: "c" };
  const link = deepLinks.parseLink(`flowplan://open?instance=${server}&page=${id}`);
  assert.deepEqual(deepLinks.linkTarget(link, state), { profileId: "c", url: link.url }, "the active profile when it points there");
  assert.deepEqual(deepLinks.linkTarget(link, { ...state, activeProfile: "a" }), { profileId: "b", url: link.url }, "otherwise the first");
  assert.deepEqual(deepLinks.linkTarget(deepLinks.parseLink("flowplan://open?instance=https://new.example"), state), { unknown: "https://new.example", url: "https://new.example/" }, "an unknown instance is asked about");
  assert.equal(deepLinks.linkTarget({ kind: "sign-in" }, state), null);
  assert.deepEqual(deepLinks.linksFromArgs(["app", "--x", "flowplan://open?a", "FLOWPLAN://sign-in"]), ["flowplan://open?a", "FLOWPLAN://sign-in"]);
  assert.equal(deepLinks.pageLink(server, id), `flowplan://open?instance=${encodeURIComponent(server)}&page=${id}`);
  assert.deepEqual(deepLinks.parseLink(deepLinks.pageLink(server, id, INBOX)).url, `${server}/#page=${id}&row=${INBOX}`, "what the server builds opens");
  console.log("✔ Links flowplan://open");
}

// Files: types by name and content, sizes, the command line, the vault.
{
  const head = (text) => Buffer.from(text, "latin1");
  assert.deepEqual(files.classifyFile({ name: "Scan.PDF", size: 1000, head: head("%PDF-1.7") }), { kind: "pdf", mime: "application/pdf" });
  assert.deepEqual(files.classifyFile({ name: "a.png", size: PNG.length, head: PNG.subarray(0, 16) }), { kind: "image", mime: "image/png" });
  assert.deepEqual(files.classifyFile({ name: "notes.md", size: 10, head: head("# Notes") }), { kind: "markdown", mime: "text/markdown" });
  assert.deepEqual(files.classifyFile({ name: "a.txt", size: 10, head: head("hello") }), { kind: "text", mime: "text/plain" });
  assert.deepEqual(files.classifyFile({ name: "evil.png", size: 10, head: head("<svg onload=") }), { error: "content" }, "the content must match");
  assert.deepEqual(files.classifyFile({ name: "a.txt", size: 10, head: Buffer.from([0x4d, 0x5a, 0, 0]) }), { error: "content" }, "no binaries as text");
  for (const name of ["a.exe", "a.svg", "a.html", "a.js", "a", "a.zip", ".md.exe"]) assert.deepEqual(files.classifyFile({ name, size: 10, head: head("x") }), { error: "type" }, name);
  assert.deepEqual(files.classifyFile({ name: "big.pdf", size: files.MAX_MEDIA_BYTES + 1, head: head("%PDF-") }), { error: "size" });
  assert.deepEqual(files.classifyFile({ name: "big.md", size: files.MAX_TEXT_BYTES + 1, head: head("#") }), { error: "size" });
  assert.deepEqual(files.classifyFile({ name: "empty.md", size: 0 }), { error: "empty" });
  const argv = ["/opt/Flowplan/flowplan", "--no-sandbox", "--profile=a", "flowplan://open?x", "/home/u/Scan.pdf", "file:///home/u/Notiz%20eins.md", "https://example.org/a.pdf", "relative.txt", "/home/u/app.exe", "/home/u/Scan.pdf"];
  assert.deepEqual(files.filesFromArgs(argv), ["/home/u/Scan.pdf", "/home/u/Notiz eins.md"]);
  assert.deepEqual(files.filesFromArgs(argv, { cwd: "/home/u" }), ["/home/u/Scan.pdf", "/home/u/Notiz eins.md", "/home/u/relative.txt"]);
  assert.equal(files.filesFromArgs(["app", ...Array.from({ length: 20 }, (_, i) => `/x/${i}.md`)]).length, files.MAX_FILES);
  assert.deepEqual(files.droppedPaths(["/a/b.pdf", "relative.pdf", "/a/c.exe", 42, "/a/\0.pdf", "/a/d.md"]), ["/a/b.pdf", "/a/d.md"]);
  assert.deepEqual(files.droppedPaths("not a list"), []);
  assert.equal(files.titleOf("/x/Mein Plan\n.final.md"), "Mein Plan .final");
  const entries = files.vaultEntries([
    { name: "Notiz.md", kind: "markdown", bytes: Buffer.from("# Notiz") },
    { name: "Foto.png", kind: "image", bytes: PNG },
    { name: "Notiz.txt", kind: "text", bytes: Buffer.from("zwei") },
  ]);
  assert.deepEqual(entries.map((e) => e.name), ["Notiz.md", "Foto.md", "Foto.png", "Notiz 2.md"]);
  assert.equal(entries[1].data.toString(), "![[Foto.png]]\n", "images and PDFs embedded in their note");
  // The ZIP is a real one (checked by an independent reader when there is one).
  assert.equal(api.crc32(Buffer.from("123456789")), 0xcbf43926);
  const zip = api.zipStore(entries);
  assert.equal(zip.readUInt32LE(0), 0x04034b50);
  const dir = mkdtempSync(join(tmpdir(), "flowplan-zip-"));
  writeFileSync(join(dir, "v.zip"), zip);
  try {
    const listed = execFileSync("python3", ["-I", "-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip() or 'ok'); print('|'.join(z.namelist()))", join(dir, "v.zip")]).toString().trim().split("\n");
    assert.deepEqual(listed, ["ok", "Notiz.md|Foto.md|Foto.png|Notiz 2.md"]);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  console.log("✔ Dateien prüfen");
}

// Pages in windows of their own: only the profile's pages, sane sizes.
{
  const profile = { id: "a", server };
  const config = {
    pageWindows: {
      a: [
        { url: `${server}/#page=${PAGE}`, bounds: { x: 10, y: 20, width: 900, height: 700 } },
        { url: "https://evil.example/", bounds: {} },
        { url: `${server}/api/export/x` },
        { url: `${server}/share/abc`, bounds: { width: 10, height: 10 } },
        { url: "javascript:alert(1)" },
      ],
      gone: [{ url: `${server}/` }],
    },
  };
  assert.deepEqual(pageWindows.savedPageWindows(config, profile), [
    { url: `${server}/#page=${PAGE}`, bounds: { x: 10, y: 20, width: 900, height: 700 } },
    { url: `${server}/share/abc`, bounds: null },
  ]);
  assert.deepEqual(pageWindows.savedPageWindows(config, { id: "b", server }), []);
  const next = pageWindows.withPageWindows(config, { profiles: [profile] }, "a", [{ url: `${server}/#page=x`, bounds: { width: 800, height: 600, x: 1.5, y: 2 } }, { url: "https://evil.example/" }]);
  assert.deepEqual(next, { a: [{ url: `${server}/#page=x`, bounds: { width: 800, height: 600 } }] }, "removed profiles fall away, odd places too");
  assert.deepEqual(pageWindows.withPageWindows(next, { profiles: [profile] }, "a", []), {}, "no windows, no entry");
  console.log("✔ Seitenfenster merken");
}

// The main window's size and place (window-state.js, flowplan#428): a
// saved place no screen shows any more, a size saved while minimised or
// anything broken opens centred on the main screen – never as a small
// window in a corner.
{
  const { validBounds, stateToSave } = windowRules;
  // A MacBook (menu bar 25 px, Dock below) and an external screen to its left.
  const laptop = { bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 25, width: 1512, height: 890 } };
  const external = { bounds: { x: -2560, y: -300, width: 2560, height: 1440 }, workArea: { x: -2560, y: -275, width: 2560, height: 1415 } };
  const centred = { x: 96, y: 40, width: 1320, height: 860 };
  // A normal saved window stays where it was.
  assert.deepEqual(validBounds({ x: 100, y: 60, width: 1200, height: 800 }, [laptop], laptop), { x: 100, y: 60, width: 1200, height: 800 });
  assert.deepEqual(validBounds({ x: -2000, y: 0, width: 1600, height: 1000 }, [laptop, external], laptop), { x: -2000, y: 0, width: 1600, height: 1000 }, "on the external screen");
  // The external screen unplugged: centred on the laptop, its size kept where it fits.
  assert.deepEqual(validBounds({ x: -2000, y: 0, width: 1600, height: 1000 }, [laptop], laptop), { x: 0, y: 25, width: 1512, height: 890 });
  assert.deepEqual(validBounds({ x: -2000, y: 0, width: 1000, height: 700 }, [laptop], laptop), { x: 256, y: 120, width: 1000, height: 700 });
  // Minimised on Windows (-32000, 160×28), a frame of zero, nothing, junk.
  for (const bad of [{ x: -32000, y: -32000, width: 160, height: 28 }, { x: 0, y: 982, width: 0, height: 0 }, {}, null, undefined, "x", { x: 10, y: 10, width: 1.5e9, height: 800 }, { x: 10, y: 40, width: 200, height: 200 }])
    assert.deepEqual(validBounds(bad, [laptop], laptop), centred, JSON.stringify(bad));
  assert.deepEqual(validBounds({ x: "10", y: 10, width: 900, height: 700 }, [laptop], laptop), { x: 306, y: 120, width: 900, height: 700 }, "no usable place: the size centred");
  // A size without a place: centred.
  assert.deepEqual(validBounds({ width: 900, height: 600 }, [laptop], laptop), { x: 306, y: 170, width: 900, height: 600 });
  // Only a corner on the screen (less than a title bar): centred.
  assert.deepEqual(validBounds({ x: 1450, y: 870, width: 1000, height: 700 }, [laptop], laptop), { x: 256, y: 120, width: 1000, height: 700 });
  // Mostly on the screen but over its edge or under the menu bar: moved onto it.
  assert.deepEqual(validBounds({ x: 800, y: 0, width: 1000, height: 700 }, [laptop], laptop), { x: 512, y: 25, width: 1000, height: 700 });
  // Larger than the screen: shrunk to its work area.
  assert.deepEqual(validBounds({ x: 0, y: 25, width: 3000, height: 2000 }, [laptop, external], laptop), { x: 0, y: 25, width: 1512, height: 890 });
  // No screens at all: just a checked size.
  assert.deepEqual(validBounds({ x: 5, y: 5, width: 900, height: 700 }, []), { width: 900, height: 700 });
  assert.deepEqual(validBounds(null, [laptop], laptop, { fallback: { width: 1100, height: 820 } }), { x: 206, y: 60, width: 1100, height: 820 }, "a page window's size");

  // What is saved: the normal frame, never one of minimised or full screen.
  const normal = { x: 100, y: 60, width: 1200, height: 800 };
  assert.deepEqual(stateToSave({ bounds: normal, normal, last: normal }), { ...normal, maximized: false, fullScreen: false });
  assert.deepEqual(stateToSave({ bounds: { x: -32000, y: -32000, width: 160, height: 28 }, normal: { x: 0, y: 0, width: 0, height: 0 }, last: normal, minimized: true }), { ...normal, maximized: false, fullScreen: false }, "minimised");
  assert.deepEqual(stateToSave({ bounds: { x: 0, y: 0, width: 1512, height: 982 }, normal: { x: 0, y: 982, width: 0, height: 0 }, last: normal, fullScreen: true }), { ...normal, maximized: false, fullScreen: true }, "full screen");
  assert.deepEqual(stateToSave({ bounds: { x: 0, y: 25, width: 1512, height: 890 }, normal, maximized: true }), { ...normal, maximized: true, fullScreen: false }, "maximised: the normal size it returns to");
  assert.deepEqual(stateToSave({ bounds: { x: 0, y: 0, width: 0, height: 0 }, normal: { x: 0, y: 0, width: 0, height: 0 }, minimized: true }, normal), { ...normal, maximized: false, fullScreen: false }, "nothing usable: what was saved before");
  assert.deepEqual(stateToSave({ minimized: true }, {}), { maximized: false, fullScreen: false }, "nothing at all: no size (the default at the next start)");
  assert.deepEqual(stateToSave({ bounds: { x: 10.4, y: 20.6, width: 900.2, height: 700 } }), { x: 10, y: 21, width: 900, height: 700, maximized: false, fullScreen: false });
  // A saved state opens where it was.
  assert.deepEqual(validBounds(stateToSave({ bounds: normal }), [laptop], laptop), normal);

  // The cover between two profiles (switch-cover.js) gets only its words.
  assert.deepEqual(coverQuery({ name: "Arbeit", text: "Profil wird geöffnet …", phase: "in", lang: "de" }), { name: "Arbeit", text: "Profil wird geöffnet …", phase: "in", lang: "de" });
  assert.equal(coverQuery({ name: "x".repeat(100), phase: "evil" }).name.length, 60);
  assert.equal(coverQuery({ phase: "evil" }).phase, "cover");
  assert.equal(coverQuery({ phase: "start" }).phase, "start", "the app's start (flowplan#851)");
  // Packaged, like every module main.js requires (a missing one stops the app at start).
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const mainSource = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  for (const [, name] of mainSource.matchAll(/require\("\.\/([\w-]+)"\)/g)) assert.ok(pkg.build.files.includes(`${name}.js`), `package.json build.files: ${name}.js`);
  console.log("✔ Fenstergröße und -platz geprüft");
}

// The Flowplan mark as a loading animation (flowplan#851): the approved
// reference's keyframes in the stylesheet, the same mark on every page that
// shows it, stack at the app's start, flow while connecting, still with
// reduced motion – no inline styles (the pages' CSP).
{
  const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const css = read("pages/style.css");
  const block = (selector) => {
    // A rule of its own (at the start of a line, not after a comma).
    const lines = css.split("\n");
    const at = lines.findIndex((line, i) => line === `${selector} {` && !lines[i - 1].endsWith(","));
    assert.ok(at >= 0, selector);
    return lines.slice(at, lines.indexOf("}", at) + 1).join("\n");
  };
  assert.match(block(".mark"), /--dur: 1\.6s;/);
  assert.match(css, /\.mark\.flow \.l1,\s*\.mark\.flow \.l2 \{\s*animation: mark-pulse var\(--dur\) ease-in-out infinite;/);
  assert.match(block(".mark.flow .l2"), /animation-delay: calc\(var\(--dur\) \* 0\.22\);/);
  assert.match(block(".mark.stack .plan"), /animation: mark-drop calc\(var\(--dur\) \* 1\.6\) cubic-bezier\(0\.2, 0\.8, 0\.2, 1\) infinite;/);
  assert.match(css, /\.mark\.stack \.l1,\s*\.mark\.stack \.l2 \{\s*animation: mark-rise calc\(var\(--dur\) \* 1\.6\) ease-out infinite;\s*animation-delay: calc\(var\(--dur\) \* 0\.18\);/);
  assert.match(block(".mark.stack .l2"), /animation-delay: calc\(var\(--dur\) \* 0\.36\);/);
  assert.match(block(".mark .l1"), /--o: 0\.72;/);
  assert.match(block(".mark .l2"), /--o: 0\.42;/);
  const keyframes = (name) => css.slice(css.indexOf(`@keyframes ${name} {`), css.indexOf("\n}", css.indexOf(`@keyframes ${name} {`)) + 2).replace(/\s+/g, " ");
  assert.equal(keyframes("mark-pulse"), "@keyframes mark-pulse { 0%, 100% { opacity: 0.25; } 35% { opacity: 1; } }");
  assert.equal(keyframes("mark-drop"), "@keyframes mark-drop { 0% { opacity: 0; transform: translateY(-5px); } 18%, 78% { opacity: 1; transform: none; } 100% { opacity: 0; transform: none; } }");
  assert.equal(keyframes("mark-rise"), "@keyframes mark-rise { 0%, 8% { opacity: 0; transform: translateY(-3px); } 26%, 78% { opacity: var(--o); transform: none; } 100% { opacity: 0; } }");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.mark \.plan,\s*\.mark \.l1,\s*\.mark \.l2 \{\s*animation: none !important;/);
  // One mark, the web app's geometry, on the pages that show it.
  const marks = ["setup.html", "offline.html", "switch.html"].map((name) => {
    const html = read(`pages/${name}`);
    assert.doesNotMatch(html, /\sstyle=/, `${name}: no inline style`);
    // The drawn mark, not the picture (setup's last step, no loading, keeps it).
    assert.equal(html.split("build/icon.png").length - 1, name === "setup.html" ? 1 : 0, name);
    if (name === "setup.html") assert.match(html, /<main id="connect">\s*<!--[^>]*-->\s*<svg class="mark" id="mark"/);
    const svg = html.match(/<svg class="mark[^"]*" id="mark"[\s\S]*?<\/svg>/);
    assert.ok(svg, name);
    return svg[0].replace(/class="mark[^"]*"/, 'class="mark"');
  });
  assert.equal(new Set(marks).size, 1, "the same mark everywhere");
  for (const part of ['<rect width="32" height="32" rx="9" fill="url(#mark-tile)" />', 'stop-color="#4146e6"', 'stop-color="#6a3fe0"', '<path class="plan" d="M16 6.8 25.2 11.4 16 16 6.8 11.4Z" fill="#fff" />', 'stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"', '<path class="l1" d="M6.8 16 16 20.6 25.2 16" opacity=".72" />', '<path class="l2" d="M6.8 20.6 16 25.2 25.2 20.6" opacity=".42" />', 'aria-hidden="true"'])
    assert.ok(marks[0].includes(part), part);
  // Between two profiles it flows, at the start it stacks; while the setup
  // connects and the offline page tries again it flows.
  assert.match(read("pages/switch.html"), /<svg class="mark flow" id="mark"/);
  assert.match(read("pages/switch-page.js"), /if \(params\.get\("phase"\) === "start"\) document\.getElementById\("mark"\)\.setAttribute\("class", "mark stack"\);/);
  assert.match(read("pages/setup.js"), /submit\.textContent = t\("setup\.connecting"\);\s*\n(\s*\/\/.*\n)*\s*mark\.classList\.add\("flow"\);/);
  assert.match(read("pages/setup.js"), /submit\.textContent = idle\(\);\s*\n\s*mark\.classList\.remove\("flow"\);/);
  assert.match(read("pages/offline.js"), /mark\.classList\.add\("flow"\);\s*\n\s*if \(\(await window\.flowplanDesktop\.retry\(pressed\)\) !== false\) return;/);
  assert.match(read("pages/offline.js"), /window\.addEventListener\("online", \(\) => retry\(\)\);/);
  // The start cover: once, not hidden, not for a switch; the window shows
  // with it and it goes once the instance has loaded.
  const main = read("main.js");
  assert.match(main, /if \(!hidden && !keep && profile\?\.server && !startCovered\) \{\s*startCovered = true;\s*coverStart\(w, show\);/);
  assert.match(main, /attachCover\(w, \{ name: "", text: t\("setup\.connecting"\), phase: "start"/);
  assert.match(main, /cover\.view\.webContents\.once\("did-finish-load", show\);/);
  assert.match(main, /w\.webContents\.once\("did-stop-loading", reveal\);/);
  assert.match(main, /w\.once\("ready-to-show", show\);/);
  console.log("✔ Flowplan-Zeichen als Ladeanimation");
}

// Launch at login.
{
  assert.deepEqual(autostart.loginItemOptions({ launchAtLogin: true, startHidden: true }, { platform: "darwin" }), { openAtLogin: true });
  assert.deepEqual(autostart.loginItemOptions({ launchAtLogin: true, startHidden: true }, { platform: "win32", execPath: "C:\\Flowplan.exe" }), { openAtLogin: true, path: "C:\\Flowplan.exe", args: ["--hidden"] });
  assert.deepEqual(autostart.loginItemOptions({ launchAtLogin: false, startHidden: true }, { platform: "win32", execPath: "x" }), { openAtLogin: false, path: "x", args: [] });
  assert.equal(autostart.autostartPath({ XDG_CONFIG_HOME: "/cfg" }, "/home/u"), "/cfg/autostart/flowplan.desktop");
  assert.equal(autostart.autostartPath({ XDG_CONFIG_HOME: "relative" }, "/home/u"), "/home/u/.config/autostart/flowplan.desktop");
  const entry = autostart.autostartEntry({ command: "/opt/Flow plan/$x`y\"z", args: [], hidden: true });
  assert.match(entry, /^\[Desktop Entry\]\nType=Application\n/);
  assert.match(entry, /^Exec="\/opt\/Flow plan\/\\\$x\\`y\\"z" "--hidden"$/m, "quoted as the specification wants");
  assert.throws(() => autostart.autostartEntry({ command: "/x\nExec=evil" }));
  assert.deepEqual(autostart.linuxCommand({ env: { APPIMAGE: "/home/u/Flowplan.AppImage" }, execPath: "/tmp/.mount/flowplan" }), { command: "/home/u/Flowplan.AppImage", args: [] }, "the AppImage, not its mount");
  assert.deepEqual(autostart.linuxCommand({ env: {}, execPath: "/node_modules/electron/dist/electron", packaged: false, appPath: "/src/app" }), { command: "/node_modules/electron/dist/electron", args: ["/src/app"] });
  // Nix (#783): the package's command from the PATH, not the store path behind the wrapper.
  assert.deepEqual(autostart.linuxCommand({ env: { FLOWPLAN_LAUNCH_COMMAND: "flowplan", APPIMAGE: "/x.AppImage" }, execPath: "/nix/store/abc-flowplan-desktop-1.3.16-extracted/flowplan" }), { command: "flowplan", args: [] });
  for (const bad of ["flow plan", "../flowplan", "flowplan\nExec=evil", "rel/flowplan", ""])
    assert.deepEqual(autostart.linuxCommand({ env: { FLOWPLAN_LAUNCH_COMMAND: bad }, execPath: "/opt/flowplan" }), { command: "/opt/flowplan", args: [] }, JSON.stringify(bad));
  assert.equal(autostart.startsHidden(["x", "--hidden"]), true);
  assert.equal(autostart.startsHidden(["x"], { wasOpenedAtLogin: true }), true);
  assert.equal(autostart.startsHidden(["x"], { wasOpenedAtLogin: false, wasOpenedAsHidden: true }), false);
  assert.equal(autostart.startsHidden(["x"], {}), false);
  console.log("✔ Beim Anmelden starten");
}

// Printing and PDFs.
{
  assert.equal(print.paperFor("de-DE"), "A4");
  assert.equal(print.paperFor("en-US"), "Letter");
  assert.equal(print.paperFor("en-GB"), "A4");
  assert.equal(print.paperFor("fr"), "A4");
  assert.deepEqual(print.pdfOptions("en-CA"), { pageSize: "Letter", printBackground: true, preferCSSPageSize: true, margins: { marginType: "default" }, generateTaggedPDF: true, generateDocumentOutline: true });
  assert.equal(print.pdfFileName("Plan: Q1/Q2 <final>?"), "Plan Q1 Q2 final.pdf");
  assert.equal(print.pdfFileName(" ... "), "Flowplan.pdf");
  assert.equal(print.pdfFileName("x".repeat(300)).length, 124);
  console.log("✔ Drucken und PDF");
}

// The updater like Discord's: silent downloads, a button in the corner when
// ready, an answer to the menu's check as a notification – never a dialog.
{
  const notice = (s, current = "1.0.8") => updates.notice(s, { translate: t, current, source: "GitHub releases of x" });
  const button = (s, kind = "installer", managed = false) => updates.button(s, { kind, managed, translate: t });
  let s = updates.INITIAL;
  s = updates.reduce(s, { type: "check", manual: false });
  assert.equal(button(s), null, "an automatic check shows nothing");
  assert.equal(notice(s), null);
  s = updates.reduce(s, { type: "available", version: "1.1.0", canInstall: true });
  assert.equal(s.phase, "downloading");
  assert.equal(button(s), null, "no button, no toast while downloading");
  assert.equal(notice(s), null, "and no notification");
  s = updates.reduce(s, { type: "progress", percent: 42.4, transferred: 12_300_000, total: 85_000_000, bytesPerSecond: 2_100_000 });
  assert.equal(updates.taskbarProgress(s), 0.424, "the progress on the Dock icon or taskbar alone");
  s = updates.reduce(s, { type: "downloaded", version: "1.1.0" });
  assert.equal(updates.taskbarProgress(s), -1);
  assert.deepEqual(button(s), { action: "restart", version: "1.1.0", label: "Update", tooltip: "Update ready – restart" });
  assert.equal(notice(s), null, "ready without being asked: the button only");
  assert.equal(updates.reduce(s, { type: "error", message: "x" }), s, "a failed later check keeps the update");
  assert.equal(updates.reduce(s, { type: "not-available" }), s, "and so does a check that finds nothing newer");
  assert.equal(updates.reduce(s, { type: "available", version: "1.1.0", canInstall: true }), s, "the same version found again stays ready (no flicker)");
  assert.equal(updates.reduce(s, { type: "check", manual: false }), s);
  // Every way of installing: only a copy that installs itself gets "restart".
  assert.equal(button(s, "appimage").action, "restart");
  assert.equal(button(s, "mac-signed").action, "restart");
  assert.equal(button(s, "portable"), null, "a ready update only where the app installs it");
  assert.equal(button(s, "installer", true), null, "never for a package manager's installation");
  // The menu's check while ready: the notification says so at once.
  const asked = updates.reduce(s, { type: "check", manual: true });
  assert.equal(asked.phase, "ready");
  assert.deepEqual(notice(asked), { title: "Flowplan 1.1.0 is ready", body: "Restart to update with the green button at the top right of the window or from the menu. Otherwise it installs when Flowplan quits." });
  assert.equal(updates.reduce(asked, { type: "answered" }).manual, false, "answered once");
  // An automatic check meanwhile keeps the menu's question open.
  const both = updates.reduce(updates.reduce(updates.INITIAL, { type: "check", manual: true }), { type: "check", manual: false });
  assert.equal(both.manual, true);
  assert.equal(notice(both), null, "still checking: nothing yet");
  // From the menu: an answer either way, errors only then.
  let m = updates.reduce(updates.reduce(updates.INITIAL, { type: "check", manual: true }), { type: "not-available" });
  assert.deepEqual(notice(m), { title: "Flowplan is up to date", body: "Version 1.0.8\nUpdate source: GitHub releases of x" });
  assert.equal(notice(updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "not-available" })), null, "an automatic check says nothing");
  const d = updates.reduce(updates.reduce(updates.INITIAL, { type: "check", manual: true }), { type: "available", version: "1.1.0", canInstall: true });
  assert.equal(notice(d).title, "Downloading Flowplan 1.1.0…");
  assert.match(notice(d).body, /^Downloading in the background\. Then a green Update button appears/);
  // A download the menu started: its end is said too, ready or failed.
  const dDone = updates.reduce(updates.reduce(d, { type: "answered" }), { type: "downloaded", version: "1.1.0" });
  assert.equal(notice(dDone).title, "Flowplan 1.1.0 is ready");
  const dFailed = updates.reduce(updates.reduce(d, { type: "answered" }), { type: "error", message: "sha512 checksum mismatch" });
  assert.equal(notice(dFailed).title, "Checking for updates did not work");
  const quiet = updates.reduce(updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "available", version: "1.1.0", canInstall: true }), { type: "error", message: "x" });
  assert.equal(notice(quiet), null, "a background download fails quietly (tried again at the next check)");
  assert.equal(notice(updates.reduce(updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "available", version: "1.1.0", canInstall: true }), { type: "downloaded", version: "1.1.0" })), null, "and ends quietly: the button only");
  let e = updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "error", message: "offline" });
  assert.equal(notice(e), null, "an automatic check fails quietly");
  assert.equal(button(e), null);
  e = updates.reduce(updates.reduce(updates.INITIAL, { type: "check", manual: true }), { type: "error", message: "net::ERR" });
  assert.equal(notice(e).title, "Checking for updates did not work");
  assert.match(notice(e).body, /net::ERR – the latest version is also available at https:\/\/flowplan\.org\/download/);
  // Unsigned macOS and the like: the button leads to the download.
  let u = updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "available", version: "2.0.0", canInstall: false });
  assert.equal(u.phase, "manual-download");
  assert.deepEqual(button(u, "mac-unsigned"), { action: "download", version: "2.0.0", label: "Update", tooltip: "Version 2.0.0 available – click to download" });
  assert.equal(button(u, "tar").action, "download");
  assert.equal(notice(u), null, "found by an automatic check: the button only");
  u = updates.reduce(u, { type: "check", manual: false });
  assert.equal(u.phase, "manual-download", "the button stays during the next check");
  u = updates.reduce(u, { type: "check", manual: true });
  assert.deepEqual(notice(u, "1.4.0"), { title: "Flowplan 2.0.0 is available", body: "You are using version 1.4.0. Download the new version and replace the app with it.\nThe green button at the top right of the window leads to the download." });
  assert.equal(notice(updates.reduce(updates.INITIAL, { type: "not-installed" })).title, "Updates are only available in the installed app");
  // Installed by a package manager (Nix, #783): no updater, no button, the manager named.
  assert.equal(updates.managedBy({}), null);
  assert.equal(updates.managedBy({ FLOWPLAN_UPDATES_MANAGED_BY: " Nix " }), "Nix");
  assert.equal(updates.managedBy({ FLOWPLAN_UPDATES_MANAGED_BY: "<b>Nix</b>" }), "bNixb");
  assert.equal(updates.managedBy({ FLOWPLAN_UPDATES_MANAGED_BY: "x".repeat(99) }).length, 40);
  assert.equal(updates.managedBy({ FLOWPLAN_UPDATES_MANAGED_BY: "<>" }), "package manager");
  const managed = updates.reduce(updates.reduce(updates.INITIAL, { type: "check", manual: true }), { type: "managed", by: "Nix" });
  assert.deepEqual(notice(managed), { title: "Updates come through Nix", body: "This installation does not update itself: the new version arrives when you update Flowplan with Nix. You are using version 1.0.8." });
  assert.equal(button(managed), null);
  assert.equal(button({ ...u, phase: "manual-download" }, "mac-unsigned", true), null, "managed: no button even for a version by hand");
  assert.equal(updates.taskbarProgress(managed), -1);
  // The button looks like the instance's top bar buttons (.button.compact:
  // 32 px high, 6 px corners), 8–12 px from the window's edge, centred in
  // the 57 px top bar above its border line; the page and its style agree.
  assert.deepEqual(updates.BUTTON, { size: 32, right: 8, top: 12, radius: 6 });
  assert.ok(updates.BUTTON.right >= 8 && updates.BUTTON.right <= 12, "a gap to the window's edge");
  assert.equal(updates.BUTTON.top + updates.BUTTON.size / 2, 28, "centred in the 57 px top bar");
  {
    const css = readFileSync(new URL("../pages/style.css", import.meta.url), "utf8");
    const rule = (selector) => new RegExp(`\n${selector.replace(/[.[\]]/g, "\\$&")} \{([^}]*)\}`).exec(css)?.[1] || "";
    const button = rule(".update-corner-button");
    for (const want of [`width: ${updates.BUTTON.size}px;`, `height: ${updates.BUTTON.size}px;`, `border-radius: ${updates.BUTTON.radius}px;`]) assert.ok(button.includes(want), `the button: ${want}`);
    assert.match(rule(".update-corner-button svg"), /width: 1[45]px;/, "a smaller arrow");
    assert.match(rule(".update-pill"), new RegExp(`height: ${updates.BUTTON.size}px;`), "the pill as high as the button: no jump");
  }
  strings.setLocale("de");
  assert.equal(updates.button(s, { kind: "installer" }).tooltip, "Update bereit – neu starten");
  assert.equal(updates.notice(m, { current: "1.0.8" }).title, "Flowplan ist auf dem neuesten Stand");
  strings.setLocale("en");

  // A check someone asked for answers in the pill at the button's place:
  // checking, then up to date (3 s), found (the download, then the button),
  // a version by hand with its link, or no connection with "Retry" (8 s).
  // Automatic checks show nothing.
  const pill = (s, current = "1.0.8") => updates.pill(s, { translate: t, current });
  const checking = updates.reduce(updates.INITIAL, { type: "check", manual: true });
  assert.deepEqual(pill(checking), { kind: "checking", text: "Checking for updates…" });
  assert.equal(pill(updates.reduce(updates.INITIAL, { type: "check", manual: false })), null, "an automatic check: nothing");
  assert.deepEqual(pill(m), { kind: "up-to-date", text: "You’re up to date (1.0.8)", ms: 3000 });
  assert.equal(pill(updates.reduce(m, { type: "answered" })), null, "answered once");
  assert.deepEqual(pill(updates.reduce(d, { type: "progress", percent: 41.6 })), { kind: "downloading", compact: true, percent: 42, text: "Downloading Flowplan 1.1.0… 42%" }, "found: the download, live – compact, the text only as its label");
  assert.equal(pill(updates.reduce(d, { type: "answered" })).kind, "downloading", "until it is ready");
  assert.equal(pill(dDone), null, "ready: the green button is the answer");
  assert.equal(button(dDone).action, "restart");
  assert.equal(pill(quiet), null, "a background download fails quietly");
  const offline = updates.reduce(checking, { type: "error", message: "net::ERR_INTERNET_DISCONNECTED" });
  assert.deepEqual(pill(offline), { kind: "error", text: "Couldn’t reach the update server", action: { id: "retry", label: "Retry" }, dismiss: "Dismiss", ms: 8000 });
  assert.equal(pill(dFailed).text, "Checking for updates did not work", "a failed download says so (not the connection)");
  assert.equal(dFailed.stage, "download");
  assert.equal(pill(e).kind, "error");
  assert.equal(pill(updates.reduce(updates.INITIAL, { type: "check" }) && updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "error", message: "x" })), null, "an automatic check fails quietly");
  assert.deepEqual(pill(u, "1.4.0"), { kind: "available", text: "Flowplan 2.0.0 is available", action: { id: "update", label: "Download" }, dismiss: "Dismiss", ms: 8000 }, "by hand: the link to the download");
  assert.equal(pill(updates.reduce(updates.INITIAL, { type: "not-installed" })).text, "Updates are only available in the installed app");
  assert.equal(pill(managed).text, "Updates come through Nix");
  assert.equal(pill(asked), null, "asked while ready: the button");
  // The tip under the ring or the button (hover, focus, a click on the
  // ring): the download's progress in percent and megabytes, a ready update
  // installs on restart, a version by hand leads to its download.
  {
    const tip = (st, locale = "en") => updates.tip(st, { translate: t, locale });
    const going = updates.reduce(d, { type: "progress", percent: 41.6, transferred: 18_400_000, total: 43_200_000, bytesPerSecond: 2_000_000 });
    assert.equal(going.transferred, 18_400_000);
    assert.equal(going.total, 43_200_000);
    assert.deepEqual(tip(going), { title: "Downloading Flowplan 1.1.0", detail: "42% – 18 of 43 MB", percent: 42 });
    assert.deepEqual(tip(updates.reduce(d, { type: "progress", percent: 5 })), { title: "Downloading Flowplan 1.1.0", detail: "5% downloaded", percent: 5 }, "no size known yet: the percentage alone");
    assert.equal(tip(updates.reduce(d, { type: "progress", percent: 9, transferred: 420_000, total: 4_700_000 })).detail, "9% – 0.4 of 4.7 MB", "small downloads with one decimal");
    assert.equal(tip(updates.reduce(d, { type: "progress", percent: 100, transferred: 50_000_000, total: 43_000_000 })).detail, "100% – 43 of 43 MB", "never more than the total");
    assert.equal(tip(updates.reduce(d, { type: "progress", percent: -3, transferred: Number.NaN, total: "x" })).detail, "0% downloaded", "nonsense from the updater: nothing made up");
    assert.equal(updates.reduce(going, { type: "available", version: "1.2.0", canInstall: true }).transferred, 0, "a newer version starts from zero");
    assert.deepEqual(tip(dDone), { title: "Flowplan 1.1.0 is ready", detail: "Installs when Flowplan restarts – click to restart now." });
    assert.deepEqual(tip(u), { title: "Flowplan 2.0.0 is available", detail: "Click to go to the download." });
    assert.equal(tip(updates.INITIAL), null);
    assert.equal(tip(checking), null, "a check under way: the pill says it");
    assert.equal(tip(m), null);
    strings.setLocale("de");
    assert.deepEqual(tip(going, "de"), { title: "Flowplan 1.1.0 wird geladen", detail: "42 % – 18 von 43 MB", percent: 42 });
    assert.equal(tip(updates.reduce(d, { type: "progress", percent: 9, transferred: 420_000, total: 4_700_000 }), "de").detail, "9 % – 0,4 von 4,7 MB", "German decimals");
    assert.deepEqual(tip(dDone, "de"), { title: "Flowplan 1.1.0 ist bereit", detail: "Wird beim Neustart installiert – ein Klick startet jetzt neu." });
    strings.setLocale("en");
    // Every language has the tip's texts, with all their placeholders.
    for (const locale of strings.LOCALES) {
      strings.setLocale(locale);
      const shown = tip(going, locale);
      assert.ok(shown.title.includes("1.1.0") && !shown.title.includes("{"), `${locale}: the version in the title`);
      assert.ok(shown.detail.includes("42") && shown.detail.includes("18") && shown.detail.includes("43") && !shown.detail.includes("{"), `${locale}: ${shown.detail}`);
      for (const key of ["updates.tipDownloading", "updates.tipProgress", "updates.tipPercent", "updates.tipReady", "updates.tipDownload"]) assert.ok(strings.CATALOGUES[locale][key], `${locale}: ${key}`);
    }
    strings.setLocale("en");
    assert.equal(updates.megabytes(43_200_000, "en"), "43");
    assert.equal(updates.megabytes(0, "en"), "0.0");
    // The view while the tip is open: as wide and tall as the tip (the row
    // above it included), at most TIP_MAX and within the window; closed, the
    // button's row.
    const B = updates.BUTTON.size;
    assert.deepEqual(updates.cornerBounds({ wide: B }), { width: B, height: B });
    assert.deepEqual(updates.cornerBounds({ wide: B, tip: { width: 212.3, height: 98.2 } }), { width: 213, height: 99 });
    assert.deepEqual(updates.cornerBounds({ wide: B, tip: { width: 900, height: 900 } }), { width: updates.TIP_MAX.width, height: updates.TIP_MAX.height + B }, "a ceiling");
    assert.deepEqual(updates.cornerBounds({ wide: B, tip: { width: 212, height: 98 }, windowWidth: 150, windowHeight: 70 }), { width: 150 - 2 * updates.BUTTON.right, height: 70 - updates.BUTTON.top }, "within the window");
    assert.deepEqual(updates.cornerBounds({ wide: B, tip: { width: 0, height: 98 } }), { width: B, height: B }, "no size: closed");
    // The page: the tip is a tooltip described by the ring and the button,
    // with no inline style (the page's CSP), and Escape hands the keyboard back.
    const root = new URL("..", import.meta.url).pathname;
    const html = readFileSync(join(root, "pages", "update-button.html"), "utf8");
    assert.match(html, /<div id="tip" class="update-tip" role="tooltip" hidden>/);
    assert.match(html, /<div id="ring" class="update-ring" role="progressbar" tabindex="0"/, "the ring can take the keyboard");
    assert.doesNotMatch(html, /style=/);
    const js = readFileSync(join(root, "pages", "update-button-page.js"), "utf8");
    assert.doesNotMatch(js, /\.style\b|innerHTML/, "text only, no inline style");
    assert.match(js, /event\.key !== "Escape"[\s\S]*?closeTip\(\);\s*void desktop\.update\.act\("page"\);/);
    assert.match(js, /button\.addEventListener\("click", \(\) => void desktop\.update\.act\("update"\)\);/, "a click on the button keeps its action");
  }
  // The menu's item: disabled while checking, "Restart to Update" once ready.
  assert.deepEqual(updates.checkItem(updates.INITIAL, { translate: t }), { id: "check", label: "Check for Updates…", enabled: true });
  assert.deepEqual(updates.checkItem(checking, { translate: t }), { id: "check", label: "Checking for Updates…", enabled: false }, "no second start");
  assert.deepEqual(updates.checkItem(updates.reduce(updates.INITIAL, { type: "check" }), { translate: t }).enabled, false, "an automatic check too");
  assert.deepEqual(updates.checkItem(s, { translate: t }), { id: "restart", label: "Restart to Update to 1.1.0", enabled: true });
  assert.equal(updates.checkItem(u, { translate: t }).id, "check", "a version by hand: the green button leads to it");
  strings.setLocale("de");
  assert.equal(pill(checking).text, "Suche nach Updates …");
  assert.equal(pill(m, "1.5.0-beta.1").text, "Du hast die neueste Version (1.5.0-beta.1)");
  assert.equal(pill(offline).text, "Keine Verbindung zum Update-Server");
  assert.equal(pill(offline).action.label, "Erneut");
  assert.equal(pill(updates.reduce(d, { type: "progress", percent: 36.2 })).text, "Flowplan 1.1.0 wird geladen … 36 %");
  assert.equal(updates.checkItem(checking).label, "Suche nach Updates …");
  assert.equal(updates.checkItem(s).label, "Neu starten und auf 1.1.0 aktualisieren");
  strings.setLocale("en");
  // The page: a status read out, text only, the spinner still with reduced motion.
  {
    const root = new URL("..", import.meta.url).pathname;
    const html = readFileSync(join(root, "pages", "update-button.html"), "utf8");
    assert.match(html, /<div id="pill" class="update-pill" role="status" aria-live="polite" hidden>/);
    const css = readFileSync(join(root, "pages", "style.css"), "utf8");
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.update-pill \{\s*transition: none;\s*\}[\s\S]*?\.update-pill\[data-kind="checking"\] \.update-pill-spinner \{\s*display: none;/);
    const js = readFileSync(join(root, "pages", "update-button-page.js"), "utf8");
    assert.match(js, /pillText\.textContent = view\.text \|\| "";/);
    assert.doesNotMatch(js.replace(/^desktop\.onFocusPane\(.*$/m, ""), /\.focus\(/, "takes the focus only from F6");
  }
  // The tip does not flicker on hover: the view's size goes to the window
  // only when it changed (the progress renders several times a second), a
  // "pointer left" right after a resize waits for the next move, and the
  // tip is wide enough that growing numbers don't widen it.
  {
    const root = new URL("..", import.meta.url).pathname;
    const js = readFileSync(join(root, "pages", "update-button-page.js"), "utf8");
    assert.match(js, /if \(sent === lastReport\) return;/);
    assert.match(js, /performance\.now\(\) - resizedAt < RESIZE_GRACE/);
    const css = readFileSync(join(root, "pages", "style.css"), "utf8");
    assert.match(css, /\.update-tip \{[^}]*min-width: 240px;/);
  }
  // Which view each state shows, how wide, and the room the page leaves
  // (insetRight): the download is the button's 32 px with a ring (never the
  // width of a text pill shown before), a pill as wide as it is (at most
  // PILL_MAX, never wider than the window) and the page moves aside for it
  // while it shows; the button 48 px; nothing, nothing.
  {
    const { BUTTON, BUTTON_ROOM, PILL_MAX, cornerWidth, cornerRoom } = updates;
    const corner = (s) => ({ button: button(s), pill: pill(s) });
    const downloading = corner(updates.reduce(d, { type: "progress", percent: 36 }));
    assert.equal(downloading.pill.compact, true, "the download: the compact ring");
    assert.equal(downloading.button, null);
    assert.equal(cornerWidth(downloading, 560, 1400), BUTTON.size, "the ring: 32 px, whatever the page said last");
    assert.equal(cornerRoom(downloading, cornerWidth(downloading, 560, 1400)), BUTTON_ROOM);
    const ready = corner(dDone);
    assert.equal(ready.pill, null);
    assert.equal(cornerWidth(ready, 200, 1400), BUTTON.size, "ready: the green button");
    assert.equal(cornerRoom(ready, BUTTON.size), BUTTON_ROOM);
    for (const [name, s] of [["checking", checking], ["up to date", m], ["offline", offline], ["by hand", u], ["managed", managed]]) {
      const shown = corner(s);
      assert.ok(shown.pill && !shown.pill.compact, `${name}: a text pill`);
      assert.equal(cornerWidth(shown, 214, 1400), 214, `${name}: as wide as the pill`);
      assert.equal(cornerRoom(shown, 214), 214 + BUTTON.right + 8, `${name}: the page leaves the pill's room`);
      assert.equal(cornerWidth(shown, 900, 1400), PILL_MAX, `${name}: at most PILL_MAX`);
      assert.equal(cornerWidth(shown, 300, 200), 200 - 2 * BUTTON.right, `${name}: never wider than the window`);
      assert.equal(cornerWidth(shown, 0, 1400), BUTTON.size, `${name}: before the page said`);
    }
    assert.ok(PILL_MAX + BUTTON.right + 8 <= 400, "the widest pill's room fits window-chrome.js's limit");
    assert.equal(cornerRoom(null), 0, "nothing shown: no room");
    assert.equal(cornerRoom({ button: null, pill: null }), 0);
    const css = readFileSync(new URL("../pages/style.css", import.meta.url), "utf8");
    const rule = (selector) => new RegExp(`\n${selector.replace(/[.[\]]/g, "\\$&")} \{([^}]*)\}`).exec(css)?.[1] || "";
    for (const want of [`width: ${BUTTON.size}px;`, `height: ${BUTTON.size}px;`, `border-radius: ${BUTTON.radius}px;`]) assert.ok(rule(".update-ring").includes(want), `the ring as the button: ${want}`);
    assert.match(rule(".update-pill"), new RegExp(`max-width: ${PILL_MAX}px;`), "the pill at most PILL_MAX");
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.update-ring-fill \{\s*transition: none;/, "the ring jumps with reduced motion");
    const root = new URL("..", import.meta.url).pathname;
    const html = readFileSync(join(root, "pages", "update-button.html"), "utf8");
    assert.match(html, /<div id="ring" class="update-ring" role="progressbar" tabindex="0" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" hidden>/, "a progress bar, focusable for its tip, never focused by itself");
    const js = readFileSync(join(root, "pages", "update-button-page.js"), "utf8");
    assert.match(js, /ring\.setAttribute\("aria-valuenow", String\(percent\)\);/);
    assert.match(js, /ring\.setAttribute\("aria-label", view\.text \|\| ""\);/);
    assert.doesNotMatch(js, /\.style\b|innerHTML/, "no style attribute, text only");
  }
  console.log("✔ Update-Knopf statt Hinweis, Antwort in der Pille");
}

// The start window (Windows setup, AppImage): only for an update that was
// downloaded and not installed; "Startet …" only after an install from here.
{
  const pending = { version: "1.4.7", from: "1.4.6", notes: [], manual: false };
  const at = (over = {}) => updates.splashAtStart({ pending, current: "1.4.6", kind: "installer", managed: false, ...over });
  assert.equal(at(), true, "Windows setup with an update waiting");
  assert.equal(at({ kind: "appimage" }), true, "AppImage");
  for (const kind of ["portable", "tar", "mac-signed", "mac-unsigned"]) assert.equal(at({ kind }), false, `${kind}: no start window`);
  assert.equal(at({ managed: true }), false, "a package manager's installation never");
  assert.equal(at({ current: "1.4.7" }), false, "installed already (on quit): normal start");
  assert.equal(at({ current: "1.5.0" }), false, "a newer version installed by hand");
  assert.equal(at({ pending: null }), false, "nothing waiting: no start window, the start is not slowed");
  assert.equal(at({ pending: { ...pending, manual: true } }), false, "a version to download by hand");
  assert.equal(at({ pending: { version: "../1.4.7" } }), false);
  assert.equal(at({ pending: "1.4.7" }), false);
  assert.equal(updates.startsWithSplash({ marker: "1.4.7", current: "1.4.7" }), true, "the installed version: Startet …");
  assert.equal(updates.startsWithSplash({ marker: "1.4.7", current: "1.4.6" }), false, "the install did not happen");
  assert.equal(updates.startsWithSplash({ marker: null, current: "1.4.6" }), false);
  // What config.json keeps: only a newer version, ready or by hand.
  const ready = updates.reduce(updates.INITIAL, { type: "downloaded", version: "1.4.7", notes: [{ version: "1.4.7", sections: [] }] });
  assert.deepEqual(updates.pendingRecord(ready, "1.4.6"), { version: "1.4.7", from: "1.4.6", notes: [{ version: "1.4.7", sections: [] }], manual: false });
  assert.equal(updates.pendingRecord(ready, "1.4.7"), null, "not the running version");
  assert.equal(updates.pendingRecord(updates.reduce(updates.INITIAL, { type: "available", version: "1.4.7", canInstall: true }), "1.4.6"), null, "not while downloading");
  assert.equal(updates.pendingRecord(updates.reduce(updates.INITIAL, { type: "available", version: "1.4.7", canInstall: false }), "1.4.6").manual, true);
  const many = updates.reduce(updates.INITIAL, { type: "downloaded", version: "2.0.0", notes: Array.from({ length: 20 }, (_, i) => ({ version: `1.9.${i}`, sections: [] })) });
  assert.equal(updates.pendingRecord(many, "1.4.6").notes.length, 10, "at most ten versions of notes");
  // The pages: no inline scripts or styles, the splash without a bridge.
  const pages = join(new URL("..", import.meta.url).pathname, "pages");
  for (const name of ["update-splash.html", "update-button.html", "whats-new.html"]) {
    const html = readFileSync(join(pages, name), "utf8");
    assert.match(html, /script-src 'self'/, name);
    assert.doesNotMatch(html, /<script>|\sstyle=|\son[a-z]+=/i, `${name}: no inline script or style`);
  }
  console.log("✔ Startfenster nur mit wartendem Update");
}

// The Windows ZIP (#6): no uninstaller next to the exe means portable; a
// portable copy never downloads or runs the setup, it points to the new ZIP.
{
  const folder = (names) => (dir) => {
    assert.equal(dir, "D:\\Tools\\Flowplan", "the exe's own folder");
    return names;
  };
  const exe = "D:\\Tools\\Flowplan\\Flowplan.exe";
  const installed = ["Flowplan.exe", "Uninstall Flowplan.exe", "resources", "ffmpeg.dll"];
  const portable = ["Flowplan.exe", "resources", "ffmpeg.dll", "LICENSE.electron.txt"];
  assert.equal(updates.windowsInstalled(exe, folder(installed)), true);
  assert.equal(updates.windowsInstalled(exe, folder(portable)), false);
  assert.equal(updates.windowsInstalled(exe, folder(["Flowplan.exe", "uninstall flowplan.exe"])), true, "any case");
  assert.equal(updates.windowsInstalled(exe, folder(["Flowplan.exe", "Uninstall Flowplan.exe.old", "Uninstall.txt"])), false);
  assert.equal(updates.windowsInstalled(exe, () => { throw new Error("EACCES"); }), false, "an unreadable folder counts as portable");
  const win = (names) => updates.installKind({ platform: "win32", env: {}, execPath: exe, listDir: folder(names) });
  assert.equal(win(installed), "installer");
  assert.equal(win(portable), "portable");
  assert.equal(updates.installKind({ platform: "win32", env: {}, execPath: "C:\\Users\\a\\AppData\\Local\\Programs\\Flowplan\\Flowplan.exe", listDir: () => installed }), "installer", "the default folder");
  assert.equal(updates.installKind({ platform: "linux", env: { APPIMAGE: "/x.AppImage" } }), "appimage");
  assert.equal(updates.installKind({ platform: "linux", env: {} }), "tar");
  assert.equal(updates.installKind({ platform: "darwin", macSigned: true }), "mac-signed");
  assert.equal(updates.installKind({ platform: "darwin", macSigned: false }), "mac-unsigned");
  assert.deepEqual(["installer", "portable", "appimage", "tar", "mac-signed", "mac-unsigned"].filter((k) => updates.canInstall(k)), ["installer", "appimage", "mac-signed"]);
  // Where "Herunterladen" leads: the release's ZIP of the same architecture.
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.4.1", arch: "x64", feedUrl: null }), "https://github.com/yannicschuller/flowplan-desktop/releases/download/v1.4.1/Flowplan-1.4.1-windows-x64.zip");
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.4.1", arch: "arm64", feedUrl: null }), "https://github.com/yannicschuller/flowplan-desktop/releases/download/v1.4.1/Flowplan-1.4.1-windows-arm64.zip");
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.4.1", arch: "ia32", feedUrl: null }), updates.DOWNLOAD_PAGE, "no ZIP for that architecture");
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.4.1/../../x", arch: "x64", feedUrl: null }), updates.DOWNLOAD_PAGE, "only a plain version");
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.4.1", arch: "x64", feedUrl: "https://mirror.example/f/" }), updates.DOWNLOAD_PAGE, "a mirror need not carry the ZIP");
  assert.equal(updates.downloadUrl({ kind: "mac-unsigned", version: "1.4.1", arch: "arm64", feedUrl: null }), updates.DOWNLOAD_PAGE);
  // The ZIP's name is the one package.json builds.
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.build.win.artifactName, "Flowplan-${version}-windows-${arch}.${ext}");
  assert.ok(pkg.build.win.target.some((t) => t.target === "zip" && ["x64", "arm64"].every((a) => t.arch.includes(a))));
  // The setup offers a folder (and for me / for everyone); updates keep it.
  assert.equal(pkg.build.nsis.oneClick, false);
  assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, true);
  assert.notEqual(pkg.build.nsis.perMachine, true, "the install-mode page needs perMachine off");
  assert.notEqual(pkg.build.nsis.allowElevation, false, "for everyone needs elevation");

  const notice = (s) => updates.notice({ ...s, manual: true }, { translate: t, current: "1.4.0" });
  // An installed copy still updates itself: download, then "Restart".
  let s = updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "available", version: "1.4.1", canInstall: updates.canInstall(win(installed)), portable: false, download: null });
  assert.equal(s.phase, "downloading");
  s = updates.reduce(s, { type: "downloaded", version: "1.4.1" });
  assert.equal(updates.button(s, { kind: win(installed) }).action, "restart");
  // A portable copy: no download, no restart – the new ZIP by hand.
  const kind = win(portable);
  const zip = updates.downloadUrl({ kind, version: "1.4.1", arch: "x64", feedUrl: null });
  let p = updates.reduce(updates.reduce(updates.INITIAL, { type: "check" }), { type: "available", version: "1.4.1", canInstall: updates.canInstall(kind), portable: kind === "portable", download: zip });
  assert.equal(p.phase, "manual-download");
  assert.equal(p.download, zip);
  assert.equal(updates.taskbarProgress(p), -1, "nothing downloads");
  assert.equal(updates.button(p, { kind }).action, "download", "the button leads to the ZIP");
  assert.equal(notice(p).title, "Flowplan 1.4.1 is available");
  assert.equal(notice(p).body.split("\n")[0], "You are using version 1.4.0 from the ZIP, without installing. Download the new ZIP, quit Flowplan and replace this folder’s contents with it.");
  assert.equal(updates.splashAtStart({ pending: updates.pendingRecord(p, "1.4.0"), current: "1.4.0", kind }), false, "never a start window");
  // A Mac without signature keeps its text and the download page.
  const mac = updates.reduce(updates.INITIAL, { type: "available", version: "1.4.1", canInstall: false });
  assert.equal(notice(mac).body.split("\n")[0], "You are using version 1.4.0. Download the new version and replace the app with it.");
  assert.equal(mac.download, null);
  assert.equal(updates.button(mac, { kind: "mac-unsigned" }).action, "download");
  console.log("✔ Windows-ZIP aktualisiert sich nicht mit dem Setup");
}

// Nix (#783): nix/release.json names the AppImages of one release with
// their SRI hashes; scripts/update-nix.mjs writes it, checked against the
// release feed.
{
  const release = JSON.parse(readFileSync(new URL("../nix/release.json", import.meta.url), "utf8"));
  assert.match(release.version, /^\d+\.\d+\.\d+$/);
  assert.ok(Object.keys(release.assets).length > 0);
  for (const [system, asset] of Object.entries(release.assets)) {
    assert.ok(system in updateNix.SYSTEMS, system);
    assert.match(asset.url, new RegExp(`^https://github\\.com/yannicschuller/flowplan-desktop/releases/download/v${release.version.replaceAll(".", "\\.")}/Flowplan-`));
    assert.match(asset.hash, /^sha256-[A-Za-z0-9+/]{43}=$/);
  }
  assert.equal(updateNix.cleanVersion(" v1.3.17 "), "1.3.17");
  assert.throws(() => updateNix.cleanVersion("1.3"));
  assert.throws(() => updateNix.cleanVersion("1.3.17; rm -rf /"));
  assert.equal(updateNix.sri("sha256", "00".repeat(32)), `sha256-${"A".repeat(43)}=`);
  const asset = (name) => ({ name, browser_download_url: `https://example.invalid/${name}` });
  const { version, found } = updateNix.appImages({ tag_name: "v2.0.0", assets: ["Flowplan-2.0.0-linux-x86_64.AppImage", "Flowplan-2.0.0-linux-arm64.AppImage", "Flowplan-2.0.0-linux-x64.tar.gz", "Flowplan-1.9.0-linux-arm64.AppImage", "latest-linux.yml"].map(asset) });
  assert.equal(version, "2.0.0");
  assert.deepEqual(Object.keys(found), ["x86_64-linux", "aarch64-linux"]);
  assert.equal(found["x86_64-linux"].feed, "https://example.invalid/latest-linux.yml");
  assert.equal(found["aarch64-linux"].feed, null, "no arm64 feed in this release");
  assert.deepEqual(updateNix.appImages({ tag_name: "v2.0.0", assets: [asset("Flowplan-2.0.0-mac.dmg")] }).found, {}, "no AppImage: nothing to change");
  const yml = "version: 2.0.0\nfiles:\n  - url: Flowplan-2.0.0-linux-x86_64.AppImage\n    sha512: abc==\n    size: 1\n  - url: other.AppImage\n    sha512: def==\npath: Flowplan-2.0.0-linux-x86_64.AppImage\nsha512: abc==\n";
  assert.equal(updateNix.feedSha512(yml, "Flowplan-2.0.0-linux-x86_64.AppImage"), "abc==");
  assert.equal(updateNix.feedSha512(yml, "other.AppImage"), "def==");
  assert.equal(updateNix.feedSha512(yml, "missing.AppImage"), null);
  assert.equal(updateNix.releaseJson("2.0.0", { "aarch64-linux": { url: "b", hash: "y" }, "x86_64-linux": { url: "a", hash: "x" } }), '{\n  "version": "2.0.0",\n  "assets": {\n    "x86_64-linux": {\n      "url": "a",\n      "hash": "x"\n    },\n    "aarch64-linux": {\n      "url": "b",\n      "hash": "y"\n    }\n  }\n}\n');
  assert.equal(updateNix.releaseJson(release.version, release.assets), readFileSync(new URL("../nix/release.json", import.meta.url), "utf8"), "the script writes the file as it is");
  console.log("✔ Nix-Paket folgt den Releases");
}

// "Was ist neu?" (#223): the release notes of the versions in between, from
// the release feed (release-notes.js), shown once as plain text after the update.
{
  const notes = require("../release-notes.js");
  const { checkNotes, curatedMarkdown, renderNotes } = await import("../scripts/release-notes.mjs");
  // Every curated file is valid for the release workflow.
  const dir = join(new URL("..", import.meta.url).pathname, "release-notes");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  assert.ok(files.includes("1.3.7.json"), "1.3.7 backfilled");
  for (const f of files) {
    assert.match(f, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?\.json$/, f);
    assert.deepEqual(checkNotes(JSON.parse(readFileSync(join(dir, f), "utf8"))), [], f);
  }
  assert.ok(checkNotes({ fixes: [{ en: "No German" }] }).length);
  assert.ok(checkNotes({ news: [{ de: "Neu", en: "New" }] }).length);
  assert.ok(checkNotes({ fixes: [] }).length, "no items");
  // Every language of the app may have its line; only de and en must.
  const all = { de: "Neu da", en: "New here", es: "Nuevo aquí", fr: "Nouveau ici", hi: "यहाँ नया", pl: "Nowe tutaj", pt: "Novo aqui", "pt-BR": "Novidade aqui", ru: "Новое здесь", zh: "这里是新的", "zh-Hant": "這裡是新的" };
  assert.deepEqual(checkNotes({ features: [all] }), []);
  assert.deepEqual(checkNotes({ features: [{ de: "Neu da", en: "New here", ru: "Новое здесь" }] }), [], "pl, pt optional");
  assert.ok(checkNotes({ features: [{ ...all, pl: "x".repeat(301) }] }).some((e) => /pl is longer than 300/.test(e)));
  assert.ok(checkNotes({ features: [{ ...all, pt: "a\nb c" }] }).some((e) => /pt has a line break/.test(e)));
  assert.ok(checkNotes({ features: [{ ...all, it: "Nuovo qui" }] }).some((e) => /unknown key "it"/.test(e)));
  // Every entry of the coming version – the updater's among them – is in every language of the app.
  const updater = JSON.parse(readFileSync(join(dir, "1.5.0.json"), "utf8"));
  assert.match(updater.improvements[0].en, /^Updates like Discord’s/);
  for (const [key, list] of Object.entries(updater)) for (const item of list) for (const lang of strings.LOCALES.filter((l) => l !== "pt-BR")) assert.ok(item[lang]?.trim(), `1.5.0.json ${key}: ${lang}`);
  assert.deepEqual(checkNotes(updater), []);
  // Brazilian Portuguese came with 1.6.3: its own line there, the European one before.
  const { curatedSections } = require("../release-notes.js");
  assert.equal(curatedSections({ fixes: [all] }, "pt-BR")[0].items[0], "Novidade aqui");
  assert.equal(curatedSections({ fixes: [{ ...all, "pt-BR": undefined }] }, "pt-BR")[0].items[0], "Novo aqui");
  // The script's release body: curated sections, the commits folded away.
  const curated = { breaking: [{ de: "Alt weg", en: "Old setting removed." }], features: [{ de: "Systemton", en: "System sound", issues: [199] }] };
  const body = renderNotes({ version: "1.3.8", previous: "v1.3.7", commits: [{ sha: "a".repeat(40), subject: "Desktop: notes" }], curated, url: "https://github.com/x/d", issuesUrl: "https://github.com/x/s/issues" });
  assert.match(body, /^### Breaking changes\n\n- Old setting removed\.\n\n### New\n\n- System sound \(\[#199\]\(https:\/\/github\.com\/x\/s\/issues\/199\)\)\n\n<details>\n<summary>All commits<\/summary>/);
  assert.match(body, /<\/details>\n\n\*\*Full changelog:\*\* \[v1\.3\.7\.\.\.v1\.3\.8\]/);
  assert.equal(curatedMarkdown({ fixes: [{ de: "x x", en: "Fixed." }] }, "u"), "### Bug fixes\n\n- Fixed.");

  // What GitHub's feed gives for that body (Markdown rendered to HTML): sections, no commit list.
  const html = (version) =>
    `<h3>Breaking changes</h3>\n<ul>\n<li>Old setting <code>x</code> removed in ${version}</li>\n</ul>\n<h3>New</h3>\n<ul>\n<li>System sound (<a href="https://github.com/x/s/issues/199">#199</a>)</li>\n<li>A &amp; B &lt;script&gt;alert(1)&lt;/script&gt; &#8211; &#x2014; done</li>\n</ul>\n<details>\n<summary>All commits</summary>\n<ul>\n<li>Desktop: internal (<a href="#">abc</a>)</li>\n</ul>\n</details>\n<p><strong>Full changelog:</strong> <a href="#">v1...v2</a></p>`;
  const feed = [
    { version: "1.4.0", note: html("1.4.0") },
    { version: "1.3.9", note: "<h3>Bug fixes</h3><ul><li>Fixed it</li></ul><script>alert(1)</script><img src=x onerror=alert(1)><style>body{}</style>" },
    { version: "1.3.8", note: "No content." === "x" ? "" : "<p>Only a paragraph &quot;quoted&quot;</p>" },
    { version: "1.3.7", note: "<h3>New</h3><ul><li>Already installed</li></ul>" },
    { version: "1.5.0", note: "<h3>New</h3><ul><li>Later than the update</li></ul>" },
    { version: "1.4.0-beta.1", note: "<h3>New</h3><ul><li>A beta</li></ul>" },
    { version: "nonsense", note: "<h3>New</h3><ul><li>x</li></ul>" },
    null,
  ];
  const list = notes.notesFromRelease(feed, { current: "1.3.7", next: "1.4.0" });
  assert.deepEqual(list.map((r) => r.version), ["1.4.0", "1.4.0-beta.1", "1.3.9", "1.3.8"], "after the installed one up to the update, newest first (semver)");
  assert.deepEqual(list[0].sections, [
    { key: "breaking", title: "Breaking changes", items: ["Old setting x removed in 1.4.0"] },
    { key: "features", title: "New", items: ["System sound (#199)", "A & B <script>alert(1)</script> – — done"] },
  ], "folded commits and the changelog line fall away; entities become text, never markup");
  assert.deepEqual(list[2].sections, [{ key: "fixes", title: "Bug fixes", items: ["Fixed it"] }], "scripts, styles and images fall away");
  assert.deepEqual(list[3].sections, [{ key: "other", title: "", items: ['Only a paragraph "quoted"'] }]);
  // A mirror's latest.yml: one text for the update, Markdown or HTML.
  const md = notes.notesFromRelease("## What's Changed\n* Fix **sync** by @someone in [#12](https://x)\n\n### Security\n- Token kept `safe`\n\n## New Contributors\n* @someone made their first contribution\n\n**Full Changelog**: https://x", { current: "1.3.7", next: "1.3.8" });
  assert.deepEqual(md, [{ version: "1.3.8", sections: [{ key: "other", title: "What's Changed", items: ["Fix sync by @someone in #12"] }, { key: "security", title: "Security", items: ["Token kept safe"] }] }]);
  assert.deepEqual(notes.notesFromRelease(undefined, { current: "1.3.7", next: "1.3.8" }), []);
  assert.deepEqual(notes.notesFromRelease("", { current: "1.3.7", next: "1.3.8" }), []);
  const long = notes.notesFromRelease([{ version: "1.3.8", note: `<ul><li>${"x".repeat(1000)}</li>${"<li>y</li>".repeat(100)}</ul>` }], { current: "1.3.7", next: "1.3.8" });
  assert.equal(long[0].sections[0].items[0].length, 400, "long lines are cut");
  assert.equal(long[0].sections[0].items.length, 60, "at most 60 lines per version");
  // The three levels.
  assert.equal(notes.notesForLevel(list, "all"), list);
  assert.deepEqual(notes.notesForLevel(list, "breaking"), [{ version: "1.4.0", sections: [list[0].sections[0]] }]);
  assert.deepEqual(notes.notesForLevel(list.slice(1), "breaking"), []);
  assert.deepEqual(notes.notesForLevel(list, "never"), []);
  assert.equal(notes.compareVersions("1.10.0", "1.9.0") > 0, true);
  assert.equal(notes.compareVersions("1.4.0-beta.1", "1.4.0") < 0, true);

  // After the first start of the new version: once, in a card, as the setting says.
  const pendingNotes = { version: "1.4.0", from: "1.3.7", notes: list, manual: false };
  // (Only the feed's notes here: no curated files of the app.)
  const after = (over = {}) => updates.notesAfterUpdate({ pending: pendingNotes, current: "1.4.0", level: "all", translate: t, locale: "en", bundled: {}, ...over });
  const shown = after().card;
  assert.equal(after().clear, true);
  assert.equal(shown.title, "New in Flowplan 1.4.0");
  assert.equal(shown.detail, "Contains breaking changes – changes you need to adapt to.");
  assert.deepEqual(shown.actions.map((a) => a.id), ["close"]);
  assert.deepEqual(shown.notes.map((r) => r.version), ["1.4.0", "1.3.9", "1.3.8"], "a release covers its betas (the same notes)");
  assert.deepEqual(shown.notes[0].sections.map((x) => x.title), ["Breaking changes", "New"]);
  assert.equal(shown.notes[0].title, "Version 1.4.0");
  assert.deepEqual(after({ level: "breaking" }).card.notes.map((r) => r.version), ["1.4.0"], "only breaking changes");
  assert.deepEqual(after({ level: "breaking" }).card.notes[0].sections.map((x) => x.key), ["breaking"]);
  assert.deepEqual(after({ level: "never" }), { clear: true, card: null }, "never: nothing shown, the record goes");
  assert.deepEqual(after({ pending: { ...pendingNotes, notes: list.slice(2) }, level: "breaking" }), { clear: true, card: null }, "breaking only, none in there");
  assert.equal(after({ pending: { ...pendingNotes, notes: list.slice(2) } }).card.detail, "", "no breaking changes: no warning");
  assert.deepEqual(after({ current: "1.3.7" }), { clear: false, card: null }, "not installed yet: kept for later");
  assert.deepEqual(after({ current: "1.4.1" }).card.notes.map((r) => r.version), ["1.4.0", "1.3.9", "1.3.8"], "a later version installed by hand still shows them");
  assert.deepEqual(after({ pending: { ...pendingNotes, from: "1.4.0" } }), { clear: true, card: null }, "nothing between");
  assert.deepEqual(after({ pending: { version: "x" } }), { clear: true, card: null }, "an unreadable record goes");
  assert.deepEqual(after({ pending: undefined }), { clear: false, card: null }, "nothing pending");
  assert.deepEqual(after({ pending: { ...pendingNotes, notes: [{ version: "1.3.0", sections: [] }, { version: "<b>", sections: [] }, "x"] } }), { clear: true, card: null }, "only versions in between, only readable ones");
  strings.setLocale("de");
  assert.deepEqual(updates.notesAfterUpdate({ pending: pendingNotes, current: "1.4.0", bundled: {} }).card.notes[0].sections.map((x) => x.title), ["Breaking Changes", "Neu"], "section titles in the app's language");
  assert.equal(updates.notesAfterUpdate({ pending: pendingNotes, current: "1.4.0", bundled: {} }).card.title, "Neu in Flowplan 1.4.0");
  // A heading of the feed's own: "Other changes" in the app's language; none stays none.
  const own = { version: "1.4.0", from: "1.3.7", notes: [{ version: "1.4.0", sections: [{ key: "other", title: "What's Changed", items: ["Fix sync"] }, { key: "other", title: "", items: ["Plain"] }, { key: "<x>", title: "Odd", items: ["Odd"] }] }] };
  assert.deepEqual(updates.notesAfterUpdate({ pending: own, current: "1.4.0", bundled: {} }).card.notes[0].sections.map((x) => x.title), ["Weitere Änderungen", "", "Weitere Änderungen"]);
  strings.setLocale("en");

  // The app carries its curated notes (release-notes/*.json): a version it
  // has a file of shows in the app's language (English where that language
  // has no line), the others as the feed gave them.
  const bundled = {
    "1.4.0": {
      breaking: [{ de: "Alte Einstellung entfernt.", en: "Old setting removed.", fr: "Ancien réglage supprimé.", issues: [12] }],
      features: [{ de: "Systemton <b>neu</b>", en: "System sound <b>new</b>", fr: "Son système <b>nouveau</b>", pl: "Dźwięk systemowy", issues: [199, 200] }],
      fixes: [{ de: "", en: "Only English" }, "x", null],
    },
    "1.3.8": { fixes: [{ de: "Nie veröffentlicht", en: "Never released" }] },
    "1.3.5": { fixes: [{ de: "Schon installiert", en: "Already installed" }] },
  };
  const card = (locale, over = {}) => {
    strings.setLocale(locale);
    const result = updates.notesAfterUpdate({ pending: { ...pendingNotes, notes: list.filter((r) => r.version !== "1.3.8") }, current: "1.4.0", locale, bundled, ...over }).card;
    strings.setLocale("en");
    return result;
  };
  const fr = card("fr");
  assert.equal(fr.title, "Nouveautés de Flowplan 1.4.0");
  assert.deepEqual(fr.notes.map((r) => r.version), ["1.4.0", "1.3.9"], "only versions the feed named (or the installed one): a file of an unreleased version stays unseen; 1.4.0 covers its beta");
  assert.deepEqual(fr.notes[0].sections, [
    { key: "breaking", title: "Changements incompatibles", items: ["Ancien réglage supprimé (#12)."] },
    { key: "features", title: "Nouvelles fonctionnalités", items: ["Son système nouveau (#199, #200)"] },
    { key: "fixes", title: "Corrections de bogues", items: ["Only English"] },
  ], "the app's language, English where it has no line, text only");
  assert.deepEqual(fr.notes[1].sections, [{ key: "fixes", title: "Corrections de bogues", items: ["Fixed it"] }], "no file: the feed's text, headings still in French");
  assert.equal(fr.detail, "Contient des changements incompatibles – des changements auxquels vous devez vous adapter.");
  assert.deepEqual(card("pl").notes[0].sections.map((x) => x.items[0]), ["Old setting removed (#12).", "Dźwięk systemowy (#199, #200)", "Only English"], "Polish, English where Polish is missing");
  assert.deepEqual(card("pl").notes[0].sections.map((x) => x.title), ["Zmiany niezgodne", "Nowe funkcje", "Poprawki błędów"]);
  assert.deepEqual(card("ru").notes[0].sections[1].items, ["System sound new (#199, #200)"], "no Russian line: English");
  assert.deepEqual(card("de", { level: "breaking" }).notes, [{ version: "1.4.0", title: "Version 1.4.0", sections: [{ key: "breaking", title: "Breaking Changes", items: ["Alte Einstellung entfernt (#12)."] }] }], "the level applies to the curated notes too");
  assert.equal(card("de", { level: "never" }), null);
  // The installed version's file shows even when the feed had nothing for it (a mirror without notes).
  assert.deepEqual(card("de", { pending: { version: "1.4.0", from: "1.3.9", notes: [] } }).notes.map((r) => r.sections[0].items[0]), ["Alte Einstellung entfernt (#12)."]);
  assert.equal(card("de", { pending: { version: "1.4.0", from: "1.3.9", notes: [] }, bundled: {} }), null, "nothing at all: no card");
  // Long or many lines are cut as the feed's are.
  const many = notes.curatedSections({ fixes: Array.from({ length: 80 }, () => ({ de: "y".repeat(500), en: "x" })) }, "de");
  assert.equal(many[0].items.length, 60);
  assert.equal(many[0].items[0].length, 400);
  assert.deepEqual(notes.curatedSections({ fixes: [{ de: "Ab", en: "Done。" }] }, "zh")[0].items, ["Done。"]);
  assert.deepEqual(notes.curatedSections({ fixes: [{ en: "Done", issues: [0, -1, "3", 4] }] }, "xx")[0].items, ["Done (#4)"], "only issue numbers; an unknown language reads English");
  // The real files, packaged with the app: the updater's entry in every language.
  const shipped = notes.readBundled();
  assert.ok(files.length && Object.keys(shipped).length === files.length, "every file is read");
  assert.ok(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).build.files.includes("release-notes/*.json"), "the files are in the app");
  for (const lang of strings.LOCALES) {
    strings.setLocale(lang);
    const line = lang === "pt-BR" ? "pt" : lang; // 1.5.0 is older than pt-BR
    const real = updates.notesAfterUpdate({ pending: { version: "1.5.0", from: "1.4.6", notes: [] }, current: "1.5.0", locale: lang }).card;
    const improved = real.notes[0].sections.find((section) => section.key === "improvements");
    assert.equal(improved.items[0], `${updater.improvements[0][line]}`.trim(), `1.5.0 in ${lang}`);
    assert.equal(improved.title, t("updates.section.improvements"));
    assert.ok(real.notes[0].sections[0].items[0].startsWith(updater.features[0][line].replace(/[.。]$/, "")) && real.notes[0].sections[0].items[0].includes("(#10)"), `1.5.0 features in ${lang}`);
  }
  strings.setLocale("en");
  assert.deepEqual(notes.readBundled("/nonexistent/folder"), {});

  // Every word of the updater (the notifications, the button, the start
  // window, the card, the menu and the settings) is in every language – and
  // translated, except what is the same word there (OK, Version, Update).
  {
    const root = new URL("..", import.meta.url).pathname;
    const source = readFileSync(join(root, "updates.js"), "utf8");
    const used = new Set([...source.matchAll(/\b(?:translate|t)\("([a-z]+\.[A-Za-z.]+)"/g), ...source.matchAll(/"(updates\.[A-Za-z.]+)"/g)].map((m) => m[1]));
    for (const key of ["breaking", "security", "features", "improvements", "fixes"]) used.add(`updates.section.${key}`);
    for (const name of ["update-button.html", "update-splash.html", "whats-new.html", "settings.html"]) {
      const html = readFileSync(join(root, "pages", name), "utf8");
      for (const [, key] of html.matchAll(/data-i18n(?:-\w+)?="((?:updates|settings\.update)[^"]*)"/g)) used.add(key);
    }
    for (const key of ["menu.checkUpdates", "menu.restartToUpdate"]) used.add(key);
    // The beta channel: the switch, its two hints, the version as a beta.
    for (const key of ["settings.betaUpdates", "settings.betaUpdatesHint", "settings.betaInstalledHint", "updates.versionBeta", "updates.beta"]) used.add(key);
    // Back to the stable version: the row, its status lines and the question.
    for (const key of ["Title", "Button", "ButtonAny", "Hint", "HintManual", "Checking", "Downloading", "Ready", "None", "Failed", "Opened", "Confirm", "ConfirmAny", "ConfirmDetail", "ConfirmDetailManual", "ConfirmInstall", "ConfirmDownload"]) used.add(`settings.stable${key}`);
    assert.ok(used.size > 40 && used.has("updates.section.other") && used.has("updates.splashStarting") && used.has("updates.button"), [...used].join());
    const same = { de: ["updates.ok", "updates.version", "updates.versionBeta", "updates.beta", "updates.button", "settings.updates"], fr: ["updates.ok", "updates.version"], es: ["updates.beta"], hi: [], pl: ["updates.ok"], pt: ["updates.ok"], "pt-BR": ["updates.ok"], ru: [], zh: [], "zh-Hant": [] };
    const en = JSON.parse(readFileSync(join(root, "locales", "en.json"), "utf8"));
    for (const lang of strings.LOCALES) {
      const catalogue = JSON.parse(readFileSync(join(root, "locales", `${lang}.json`), "utf8"));
      for (const key of used) {
        assert.ok(typeof catalogue[key] === "string" && catalogue[key].trim(), `${lang}.json: ${key}`);
        if (lang !== "en" && !same[lang].includes(key)) assert.notEqual(catalogue[key], en[key], `${lang}.json: ${key} is translated`);
      }
    }
  }
  // The notes travel with the update: kept with the record, never another version's.
  const plain = updates.reduce(updates.INITIAL, { type: "downloaded", version: "1.3.9", notes: list.slice(2) });
  assert.deepEqual(updates.pendingRecord(plain, "1.3.7").notes, list.slice(2));
  assert.deepEqual(updates.reduce(plain, { type: "available", version: "1.5.0", canInstall: true }).notes, [], "another version's notes are not kept");
  // The settings: three levels, anything else is the default.
  assert.equal(settings.settingsOf({ settings: { updateNotes: "breaking" } }).updateNotes, "breaking");
  assert.equal(settings.settingsOf({ settings: { updateNotes: "sometimes" } }).updateNotes, "all");
  assert.equal(settings.applyPatch({}, { updateNotes: "never" }).updateNotes, "never");
  assert.equal(settings.applyPatch({ settings: { updateNotes: "never" } }, { updateNotes: 3 }).updateNotes, "never");
  // The card and the button put text in as text only.
  for (const name of ["whats-new-page.js", "update-button-page.js", "update-splash-page.js"]) {
    const page = readFileSync(join(new URL("..", import.meta.url).pathname, "pages", name), "utf8");
    assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|\.style\b/, `${name}: no HTML, no inline style`);
  }
  console.log("✔ Was ist neu? nach dem Update");
}

// The beta channel: pre-releases (1.5.0-beta.N) only with "Beta-Versionen
// erhalten" on – the setting, what electron-updater is told, the versions
// the release workflow builds (scripts/next-version.mjs), the release body
// of a beta and its notes in the app.
{
  const notes = require("../release-notes.js");
  const nv = await import("../scripts/next-version.mjs");
  const rn = await import("../scripts/release-notes.mjs");
  // The setting: off by default, a boolean only.
  assert.equal(settings.settingsOf({}).betaUpdates, false);
  assert.equal(settings.settingsOf({ settings: { betaUpdates: true } }).betaUpdates, true);
  assert.equal(settings.settingsOf({ settings: { betaUpdates: "yes" } }).betaUpdates, false);
  assert.equal(settings.applyPatch({}, { betaUpdates: true }).betaUpdates, true);
  assert.equal(settings.applyPatch({ settings: { betaUpdates: true } }, { betaUpdates: 1 }).betaUpdates, true, "an invalid value keeps what was there");
  assert.equal(settings.applyPatch({ settings: { betaUpdates: true } }, { betaUpdates: false }).betaUpdates, false);

  // Version order: a beta before its release, betas by number.
  const order = ["1.4.6", "1.5.0-beta.1", "1.5.0-beta.2", "1.5.0-beta.10", "1.5.0", "1.5.1", "2.0.0-beta.1", "2.0.0"];
  assert.deepEqual([...order].reverse().sort(notes.compareVersions), order);
  assert.ok(notes.compareVersions("v1.5.0-beta.2", "1.5.0-beta.2") === 0);
  assert.equal(notes.isPrerelease("1.5.0-beta.2"), true);
  assert.equal(notes.isPrerelease("1.5.0"), false);
  assert.equal(notes.isPrerelease("nonsense"), false);
  assert.equal(notes.coreOf("1.5.0-beta.2"), "1.5.0");

  // What electron-updater is told: pre-releases only with the switch on – on
  // an installed beta too – and never a downgrade.
  assert.deepEqual(updates.channelOptions({ beta: true }), { allowPrerelease: true, allowDowngrade: false });
  assert.deepEqual(updates.channelOptions({ beta: false }), { allowPrerelease: false, allowDowngrade: false });
  assert.deepEqual(updates.channelOptions({ beta: "true" }), { allowPrerelease: false, allowDowngrade: false });
  assert.deepEqual(updates.channelOptions(), { allowPrerelease: false, allowDowngrade: false });
  assert.equal(updates.wanted("1.5.0-beta.1", false), false, "off: no beta");
  assert.equal(updates.wanted("1.5.0-beta.1", true), true);
  assert.equal(updates.wanted("1.5.0", false), true, "off on a beta: the release replaces it");
  // Switched off: a beta found, downloading or ready goes – a release stays.
  for (const phase of ["manual-download", "downloading", "ready"]) {
    const found = { ...updates.INITIAL, phase, version: "1.5.0-beta.2", notes: [{ version: "1.5.0-beta.2", sections: [] }], download: "https://x" };
    const off = updates.reduce(found, { type: "channel", beta: false });
    assert.equal(off.phase, "idle", phase);
    assert.equal(off.version, null);
    assert.deepEqual(off.notes, []);
    assert.equal(updates.button(off, { kind: "installer", translate: t }), null, `${phase}: no button`);
    assert.equal(updates.pendingRecord(off, "1.4.6"), null, "nothing kept");
    assert.equal(updates.reduce(found, { type: "channel", beta: true }), found, "on: kept");
  }
  const release = { ...updates.INITIAL, phase: "ready", version: "1.5.0" };
  assert.equal(updates.reduce(release, { type: "channel", beta: false }), release, "a regular version stays");
  // The start window installs a downloaded beta only with the switch on.
  const betaPending = { version: "1.5.0-beta.2", from: "1.4.6", notes: [], manual: false };
  assert.equal(updates.splashAtStart({ pending: betaPending, current: "1.4.6", kind: "installer", beta: true }), true);
  assert.equal(updates.splashAtStart({ pending: betaPending, current: "1.4.6", kind: "installer", beta: false }), false);
  assert.equal(updates.splashAtStart({ pending: betaPending, current: "1.4.6", kind: "installer" }), false, "off by default");
  assert.equal(updates.splashAtStart({ pending: { ...betaPending, version: "1.5.0" }, current: "1.5.0-beta.2", kind: "appimage", beta: false }), true, "the release after a beta");
  // A pending record from a beta to its release, and from one beta to the next.
  assert.deepEqual(updates.pendingRecord({ ...updates.INITIAL, phase: "ready", version: "1.5.0" }, "1.5.0-beta.2"), { version: "1.5.0", from: "1.5.0-beta.2", notes: [], manual: false });
  assert.equal(updates.pendingRecord({ ...updates.INITIAL, phase: "ready", version: "1.5.0-beta.1" }, "1.5.0-beta.2"), null, "never back");
  // By hand: the beta's ZIP or its release page (the download page has none).
  assert.equal(updates.downloadUrl({ kind: "portable", version: "1.5.0-beta.1", arch: "arm64", feedUrl: null }), "https://github.com/yannicschuller/flowplan-desktop/releases/download/v1.5.0-beta.1/Flowplan-1.5.0-beta.1-windows-arm64.zip");
  for (const kind of ["mac-unsigned", "tar"]) assert.equal(updates.downloadUrl({ kind, version: "1.5.0-beta.1", arch: "x64", feedUrl: null }), "https://github.com/yannicschuller/flowplan-desktop/releases/tag/v1.5.0-beta.1", kind);
  assert.equal(updates.downloadUrl({ kind: "mac-unsigned", version: "1.5.0", arch: "x64", feedUrl: null }), updates.DOWNLOAD_PAGE, "a release: the download page");
  assert.equal(updates.downloadUrl({ kind: "mac-unsigned", version: "1.5.0-beta.1", arch: "x64", feedUrl: "https://mirror.example/f/" }), updates.DOWNLOAD_PAGE, "a mirror: the download page");
  assert.equal(updates.downloadUrl({ kind: "tar", version: "1.5.0-beta.1/../x", arch: "x64", feedUrl: null }), updates.DOWNLOAD_PAGE);
  // A mirror: beta*.yml when it names a newer version than latest*.yml.
  assert.equal(updates.channelFile("beta", "darwin", "arm64"), "beta-mac.yml");
  assert.equal(updates.channelFile("beta", "win32", "x64"), "beta.yml");
  assert.equal(updates.channelFile("latest", "linux", "x64"), "latest-linux.yml");
  assert.equal(updates.channelFile("beta", "linux", "arm64"), "beta-linux-arm64.yml");
  assert.equal(updates.ymlVersion("version: 1.5.0-beta.2\nfiles:\n  - url: x\n"), "1.5.0-beta.2");
  assert.equal(updates.ymlVersion("version: '1.5.0'\n"), "1.5.0");
  assert.equal(updates.ymlVersion("<html>"), null);
  assert.equal(updates.mirrorChannel({ beta: true, latest: "1.4.6", betaVersion: "1.5.0-beta.2" }), "beta");
  assert.equal(updates.mirrorChannel({ beta: true, latest: "1.5.0", betaVersion: "1.5.0-beta.2" }), "latest", "an old beta file next to the release");
  assert.equal(updates.mirrorChannel({ beta: true, latest: null, betaVersion: "1.5.0-beta.2" }), "beta");
  assert.equal(updates.mirrorChannel({ beta: true, latest: "1.4.6", betaVersion: null }), "latest", "no beta file");
  assert.equal(updates.mirrorChannel({ beta: false, latest: "1.4.6", betaVersion: "1.5.0-beta.2" }), "latest", "off");

  // "Was ist neu?" on a beta: the file of its release, once per release.
  const bundled = { "1.5.0": { features: [{ de: "Beta-Schalter", en: "Beta switch", fr: "Interrupteur bêta" }] } };
  assert.equal(notes.curatedOf(bundled, "1.5.0-beta.2"), bundled["1.5.0"]);
  assert.equal(notes.curatedOf(bundled, "1.5.0"), bundled["1.5.0"]);
  assert.equal(notes.curatedOf(bundled, "1.5.1-beta.1"), null);
  assert.equal(notes.curatedOf({ ...bundled, "1.5.0-beta.2": { fixes: [{ de: "x", en: "y" }] } }, "1.5.0-beta.2").fixes[0].en, "y", "a beta's own file first");
  const betaCard = (pending, current, locale = "de") => updates.notesAfterUpdate({ pending, current, locale, bundled, translate: t });
  strings.setLocale("de");
  const first = betaCard({ version: "1.5.0-beta.1", from: "1.4.6", notes: [] }, "1.5.0-beta.1").card;
  assert.equal(first.title, "Neu in Flowplan 1.5.0-beta.1");
  assert.deepEqual(first.notes.map((r) => [r.version, r.sections[0].items[0]]), [["1.5.0-beta.1", "Beta-Schalter"]], "the installed beta shows its release's notes");
  const feedBetas = [
    { version: "1.5.0", sections: [{ key: "other", title: "", items: ["feed"] }] },
    { version: "1.5.0-beta.2", sections: [{ key: "other", title: "", items: ["feed"] }] },
    { version: "1.5.0-beta.1", sections: [{ key: "other", title: "", items: ["feed"] }] },
    { version: "1.4.7", sections: [{ key: "fixes", title: "Bug fixes", items: ["1.4.7 fix"] }] },
  ];
  assert.deepEqual(betaCard({ version: "1.5.0", from: "1.4.6", notes: feedBetas }, "1.5.0").card.notes.map((r) => r.version), ["1.5.0", "1.4.7"], "a release lists none of its betas");
  assert.deepEqual(betaCard({ version: "1.5.0-beta.2", from: "1.4.6", notes: feedBetas.slice(1) }, "1.5.0-beta.2").card.notes.map((r) => r.version), ["1.5.0-beta.2", "1.4.7"], "of several betas the newest");
  assert.deepEqual(betaCard({ version: "1.5.0", from: "1.5.0-beta.2", notes: feedBetas.slice(0, 1) }, "1.5.0").card.notes.map((r) => r.sections[0].items[0]), ["Beta-Schalter"], "from the beta to its release");
  strings.setLocale("en");
  // The real 1.5.0 notes: the beta switch, in every language, as a beta's too.
  const real = JSON.parse(readFileSync(new URL("../release-notes/1.5.0.json", import.meta.url), "utf8"));
  const switchLine = real.features.find((item) => /Receive beta versions/.test(item.en));
  assert.ok(switchLine, "1.5.0 names the beta switch");
  for (const lang of strings.LOCALES.filter((l) => l !== "pt-BR")) {
    assert.ok(switchLine[lang]?.trim() && switchLine[lang].length <= 300, `beta line: ${lang}`);
    assert.ok(switchLine[lang].includes(strings.CATALOGUES[lang]["settings.betaUpdates"]), `beta line names the switch as the settings do: ${lang}`);
  }
  assert.ok(notes.localNotes([], { from: "1.4.6", current: "1.5.0-beta.3", locale: "fr", bundled: notes.readBundled() })[0].sections.some((x) => x.items.some((i) => i.startsWith("Versions bêta"))), "the packaged file serves the beta");

  // The release workflow's version (scripts/next-version.mjs).
  const next = (current, bump, beta, tags = [`v${current}`]) => nv.nextVersion({ current, bump, beta, tags }).version;
  assert.equal(next("1.4.6", "patch", false), "1.4.7");
  assert.equal(next("1.4.6", "minor", false), "1.5.0");
  assert.equal(next("1.4.6", "major", false), "2.0.0");
  assert.equal(next("1.4.6", "minor", true), "1.5.0-beta.1", "the first beta of the next minor");
  assert.equal(next("1.4.6", "patch", true), "1.4.7-beta.1");
  assert.equal(next("1.5.0-beta.1", "minor", true, ["v1.4.6", "v1.5.0-beta.1"]), "1.5.0-beta.2", "another beta");
  assert.equal(next("1.5.0-beta.1", "patch", true, ["v1.4.6", "v1.5.0-beta.1"]), "1.5.0-beta.2", "the default bump too");
  assert.equal(next("1.5.0-beta.2", "minor", false, ["v1.5.0-beta.1", "v1.5.0-beta.2"]), "1.5.0", "a normal run: the release");
  assert.equal(next("1.5.0-beta.2", "patch", false, ["v1.5.0-beta.2"]), "1.5.0");
  assert.equal(next("1.5.0-beta.2", "major", false, ["v1.5.0-beta.2"]), "2.0.0");
  assert.equal(next("1.5.0-beta.2", "major", true, ["v1.5.0-beta.2"]), "2.0.0-beta.1");
  assert.equal(next("1.4.7-beta.1", "minor", true, ["v1.4.7-beta.1"]), "1.5.0-beta.1", "a patch beta, then a minor one");
  assert.equal(next("1.4.6", "minor", true, ["v1.4.6", "v1.5.0-beta.1", "v1.5.0-beta.3"]), "1.5.0-beta.4", "counts on from the highest tag");
  assert.equal(next("1.4.7", "patch", false, ["v1.4.6"]), "1.4.7", "untagged on main: as it is (as before)");
  assert.equal(next("1.5.0-beta.2", "minor", true, ["v1.5.0-beta.1"]), "1.5.0-beta.2", "an untagged beta: as it is");
  assert.equal(next("1.5.0", "minor", true, ["v1.4.6"]), "1.5.0-beta.1", "an untagged release: its first beta");
  assert.deepEqual(nv.nextVersion({ current: "1.4.6", bump: "minor", beta: true, tags: ["v1.4.6"] }), { version: "1.5.0-beta.1", prerelease: true });
  assert.deepEqual(nv.nextVersion({ current: "1.5.0-beta.1", bump: "minor", beta: false, tags: ["v1.5.0-beta.1"] }), { version: "1.5.0", prerelease: false });
  assert.throws(() => next("1.5.0-beta.2", "minor", true, ["v1.5.0-beta.2", "v1.5.0"]), /released already/, "no beta of a version that is out");
  assert.throws(() => next("1.4.6", "minor", false, ["v1.4.6", "v1.5.0"]), /tagged already/);
  assert.throws(() => next("1.4.6", "huge", false), /patch, minor or major/);
  assert.throws(() => next("1.5.0-rc.1", "patch", false), /package\.json/);
  assert.equal(nv.increment("1.5.0-beta.2", "minor"), "1.5.0");
  assert.equal(nv.increment("1.5.1-beta.1", "minor"), "1.6.0");
  assert.deepEqual(nv.rebuildVersion(" V1.5.0-beta.2 "), { version: "1.5.0-beta.2", prerelease: true });
  assert.deepEqual(nv.rebuildVersion("v1.0.1"), { version: "1.0.1", prerelease: false });
  for (const bad of ["", "1.0", "1.0.1-rc.1", "1.0.1; rm -rf /", "1.0.1-beta.0"]) assert.throws(() => nv.rebuildVersion(bad), /rebuild needs/, bad);
  // The script as the workflow runs it: package.json and the tags of a repository.
  {
    const repo = mkdtempSync(join(tmpdir(), "next-version-"));
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
    const script = new URL("../scripts/next-version.mjs", import.meta.url).pathname;
    const run = (...args) => execFileSync(process.execPath, [script, ...args], { cwd: repo, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "", GITHUB_ACTIONS: "" } });
    git("init", "-q");
    writeFileSync(join(repo, "package.json"), JSON.stringify({ version: "1.4.6" }));
    git("add", ".");
    git("commit", "-qm", "x");
    git("tag", "v1.4.6");
    assert.equal(run("minor", "true"), "version=1.5.0-beta.1\nprerelease=true\n");
    assert.equal(run("patch", "false"), "version=1.4.7\nprerelease=false\n");
    writeFileSync(join(repo, "package.json"), JSON.stringify({ version: "1.5.0-beta.1" }));
    git("commit", "-qam", "Release v1.5.0-beta.1");
    git("tag", "v1.5.0-beta.1");
    assert.equal(run("patch", "true"), "version=1.5.0-beta.2\nprerelease=true\n");
    assert.equal(run("patch", "false"), "version=1.5.0\nprerelease=false\n");
    assert.equal(run("--rebuild", "v1.5.0-beta.1"), "version=1.5.0-beta.1\nprerelease=true\n");
    assert.throws(() => execFileSync(process.execPath, [script, "patch", "maybe"], { cwd: repo, stdio: "pipe" }));
  }

  // The release body of a beta: marked, the release's curated notes.
  assert.deepEqual(rn.parseTag("1.5.0-beta.2"), { core: "1.5.0", beta: 2 });
  assert.equal(rn.parseTag("1.5.0-rc.1"), null);
  assert.equal(rn.notesFileVersion("1.5.0-beta.2"), "1.5.0");
  const curated = { features: [{ de: "Neu", en: "New thing." }] };
  const betaBody = rn.renderNotes({ version: "1.5.0-beta.2", previous: "v1.5.0-beta.1", commits: [], curated, url: "https://github.com/x/d", issuesUrl: "u" });
  assert.match(betaBody, /^> \*\*Beta version\*\* of Flowplan Desktop 1\.5\.0 – a pre-release/);
  assert.match(betaBody, /\n\n### New\n\n- New thing\.\n\n<details>/);
  assert.match(betaBody, /\[v1\.5\.0-beta\.1\.\.\.v1\.5\.0-beta\.2\]/);
  assert.doesNotMatch(rn.renderNotes({ version: "1.5.0", previous: "v1.4.6", commits: [], curated, url: "u", issuesUrl: "u" }), /Beta/, "a release is not marked");
  // The app reads the beta body's lists only: the notice is no item.
  assert.deepEqual(notes.notesFromRelease([{ version: "1.5.0-beta.2", note: `<blockquote><p><strong>Beta version</strong> of …</p></blockquote>\n<h3>New</h3><ul><li>New thing.</li></ul>` }], { current: "1.4.6", next: "1.5.0-beta.2" })[0].sections, [{ key: "features", title: "New", items: ["New thing."] }]);
  const cli = (version) => execFileSync(process.execPath, ["scripts/release-notes.mjs", version], { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.match(cli("1.5.0-beta.1"), /^> \*\*Beta version\*\* of Flowplan Desktop 1\.5\.0[\s\S]*Receive beta versions/);
  assert.throws(() => cli("1.5.0-rc.1"));

  // The workflow: the beta input, the version from the script, a beta as a
  // pre-release that never is "Latest", no Nix step for it.
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /\n      beta:\n        description: [^\n]+\n        type: boolean\n        default: false\n/);
  assert.match(workflow, /node scripts\/next-version\.mjs "\$BUMP" "\$\{BETA:-false\}"/);
  assert.match(workflow, /node scripts\/next-version\.mjs --rebuild "\$REBUILD"/);
  assert.match(workflow, /npm version "\$version" --no-git-tag-version --allow-same-version/);
  assert.match(workflow, /prerelease: \$\{\{ steps\.version\.outputs\.prerelease \}\}/);
  assert.match(workflow, /gh release create "v\$version" --draft "\$\{pre\[@\]\}" "\$\{notes\[@\]\}"/);
  assert.match(workflow, /if \[ "\$PRERELEASE" = true \]; then\s*gh release edit "v\$VERSION" --draft=false --prerelease --latest=false/);
  assert.match(workflow, /else\s*gh release edit "v\$VERSION" --draft=false --prerelease=false --latest/);
  assert.doesNotMatch(workflow, /--draft=false --latest --repo/, "never --latest for every release");
  assert.match(workflow, /nix:\n    needs: \[version, publish\]\n    # [^\n]*\n    if: needs\.version\.outputs\.prerelease != 'true'/);
  assert.match(workflow, /if \[ -f "release-notes\/\$core\.json" \]; then/, "a beta reads its release's notes");
  // Signing and notarization are the same for a beta: no step depends on it.
  const buildJob = workflow.slice(workflow.indexOf("\n  build:"), workflow.indexOf("\n  publish:"));
  assert.doesNotMatch(buildJob, /outputs\.prerelease|inputs\.beta/, "signing and notarization do not depend on it");
  const nixWorkflow = readFileSync(new URL("../.github/workflows/nix.yml", import.meta.url), "utf8");
  assert.match(nixWorkflow, /if: github\.event_name != 'release' \|\| !github\.event\.release\.prerelease/);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.build.publish[0].releaseType, "release");
  assert.equal(pkg.build.publish[0].channel, undefined, "the GitHub provider has no channels: a beta carries latest*.yml");
  assert.ok(!pkg.build.files.some((f) => f.startsWith("scripts")), "the scripts stay out of the app");

  // The settings page: the switch, its hint, the version as a beta.
  const page = readFileSync(new URL("../pages/settings.html", import.meta.url), "utf8");
  assert.match(page, /<input type="checkbox" class="toggle" role="switch" id="betaUpdates" aria-describedby="betaUpdates-hint" \/>/);
  const pageJs = readFileSync(new URL("../pages/settings-page.js", import.meta.url), "utf8");
  assert.match(pageJs, /t\(data\.beta && !s\.betaUpdates \? "settings\.betaInstalledHint" : "settings\.betaUpdatesHint"\)/);
  assert.match(pageJs, /data\.beta \? t\("updates\.versionBeta", data\.version\)/);

  // Back to the stable version: only on a beta, never for a package
  // manager; the updater where the app replaces itself, else the download.
  assert.deepEqual(updates.stableOptions(), { allowPrerelease: false, allowDowngrade: true }, "the one check with a downgrade");
  assert.equal(updates.stableOffer({ current: "1.4.6", kind: "installer", version: "1.4.6" }), null, "no beta: no button");
  assert.equal(updates.stableOffer({ current: "1.5.0", kind: "appimage" }), null);
  assert.equal(updates.stableOffer({ current: "1.5.0-beta.2", kind: "installer", managed: true }), null, "a package manager's copy");
  for (const kind of ["installer", "appimage", "mac-signed"]) assert.deepEqual(updates.stableOffer({ current: "1.5.0-beta.2", kind, version: "1.4.6" }), { action: "install", version: "1.4.6" }, kind);
  assert.deepEqual(updates.stableOffer({ current: "1.5.0-beta.2", kind: "installer", version: "1.5.0-beta.1" }), { action: "install", version: null }, "a beta is no stable version");
  assert.deepEqual(updates.stableOffer({ current: "1.5.0-beta.2", kind: "portable", version: "1.4.6", arch: "x64", feedUrl: null }), { action: "download", version: "1.4.6", url: "https://github.com/yannicschuller/flowplan-desktop/releases/download/v1.4.6/Flowplan-1.4.6-windows-x64.zip" }, "the stable ZIP");
  assert.equal(updates.stableOffer({ current: "1.5.0-beta.2", kind: "portable", version: null, arch: "x64", feedUrl: null }).url, updates.DOWNLOAD_PAGE, "version unknown: the download page");
  assert.equal(updates.stableOffer({ current: "1.5.0-beta.2", kind: "portable", version: "1.4.6", arch: "x64", feedUrl: "https://mirror.example/f/" }).url, updates.DOWNLOAD_PAGE, "a mirror: the download page");
  for (const kind of ["mac-unsigned", "tar"]) assert.deepEqual(updates.stableOffer({ current: "1.5.0-beta.2", kind, version: "1.4.6", arch: "x64", feedUrl: null }), { action: "download", version: "1.4.6", url: updates.DOWNLOAD_PAGE }, kind);
  assert.equal(updates.stableTag({ tag_name: "v1.4.6" }), "1.4.6");
  assert.equal(updates.stableTag({ tag_name: "v1.5.0-beta.2" }), null, "never a pre-release");
  assert.equal(updates.stableTag({ tag_name: "v1.4.6; rm" }), null);
  assert.equal(updates.stableTag(null), null);
  assert.equal(updates.isDowngrade("1.4.6", "1.5.0-beta.2"), true);
  assert.equal(updates.isDowngrade("1.5.0", "1.5.0-beta.2"), false, "the release after the beta is no way back");
  // Nothing of the way back is kept for "Was ist neu?" or the start window.
  const back = { ...updates.INITIAL, phase: "ready", version: "1.4.6", notes: [{ version: "1.4.6", sections: [] }] };
  assert.equal(updates.pendingRecord(back, "1.5.0-beta.2"), null, "no record for an older version");
  assert.equal(updates.splashAtStart({ pending: { version: "1.4.6", from: "1.5.0-beta.2", notes: [], manual: false }, current: "1.5.0-beta.2", kind: "installer" }), false);
  assert.deepEqual(updates.notesAfterUpdate({ pending: { version: "1.5.0-beta.2", from: "1.5.0-beta.1", notes: [] }, current: "1.4.6", bundled: {}, translate: t }), { clear: false, card: null }, "a newer record never shows on an older version");
  assert.equal(updates.button(back, { kind: "installer", translate: t }).action, "restart", "the usual button installs it");
  assert.equal(updates.reduce(back, { type: "channel", beta: false }), back, "the switch going off keeps it");
  assert.equal(updates.reduce(back, { type: "not-available" }), back, "a later check keeps it");
  const updatesJs = readFileSync(new URL("../updates.js", import.meta.url), "utf8");
  assert.match(updatesJs, /if \(isDowngrade\(state\.version, electron\(\)\.app\.getVersion\(\)\)\) writeConfig\(\{ updatePending: null, updateStarting: null \}\);/, "records cleared once the stable version is ready");
  assert.match(updatesJs, /const ahead = !isDowngrade\(state\.version, electron\(\)\.app\.getVersion\(\)\);\s*if \(ahead\) writeConfig\(\{ updateStarting: state\.version \}\);/, "no \"Startet …\" marker for 1.4.6");
  // Settings page: the row (hidden without a beta), its status read out.
  assert.match(page, /<div class="setting" id="stable-row" hidden>/);
  assert.match(page, /<p class="hint" id="stable-status" role="status" aria-live="polite"><\/p>/);
  assert.match(pageJs, /\$\("stable-row"\)\.hidden = !status;/);
  for (const lang of strings.LOCALES.filter((l) => l !== "pt-BR")) assert.ok(switchLine[lang].includes(strings.CATALOGUES[lang]["settings.stableButtonAny"]), `beta line names the way back as the settings do: ${lang}`);
  strings.setLocale("de");
  assert.equal(t("settings.stableButton", "1.4.6"), "Zur stabilen Version zurück (1.4.6)");
  strings.setLocale("en");
  assert.equal(t("settings.stableButton", "1.4.6"), "Back to the stable version (1.4.6)");
  strings.setLocale("de");
  assert.equal(t("settings.betaUpdates"), "Beta-Versionen erhalten");
  assert.equal(t("updates.versionBeta", "1.5.0-beta.2"), "Version 1.5.0-beta.2 (Beta)");
  strings.setLocale("fr");
  assert.equal(t("settings.betaUpdates"), "Recevoir les versions bêta");
  strings.setLocale("en");
  console.log("✔ Beta-Versionen nur mit dem Schalter");
}

// The tray's menu.
{
  const data = { unread: 3, profiles: [{ id: "a", label: "Work" }, { id: "b", label: "Home" }], active: "b", captureLabel: "CommandOrControl+Shift+Space", updateReady: "1.1.0", tasks: { tasks: [{ text: "Angebot", page: "Projekt", pageId: PAGE, rowId: null, overdue: true }], more: 2 } };
  const items = trayItems(data, t);
  const ids = items.map((i) => i.id || "-");
  assert.deepEqual(ids, ["tray-capture", "-", "tray-today", "tray-task", "tray-more-tasks", "-", "tray-inbox", "tray-open", "tray-profiles", "-", "tray-update", "tray-settings", "tray-quit"]);
  assert.equal(items[3].label, "⚠ Angebot");
  assert.equal(items.find((i) => i.id === "tray-inbox").label, "3 unread notifications");
  assert.equal(items.find((i) => i.id === "tray-profiles").submenu.find((p) => p.checked).value, "b");
  assert.equal(items.find((i) => i.id === "tray-update").label, "Restart to Update to 1.1.0");
  assert.equal(trayItems({ ...data, tasks: null, tasksError: "signed-out", profiles: [], updateReady: null }, t).find((i) => i.id === "tray-tasks-error").label, "Not signed in");
  assert.ok(trayItems({ ...data, tasks: { tasks: [], more: 0 } }, t).some((i) => i.id === "tray-no-tasks"));
  // "Nach Updates suchen …" when nothing is ready, disabled while checking.
  const check = trayItems({ ...data, updateReady: null, updateCheck: { label: "Checking for Updates…", enabled: false } }, t).find((i) => i.id === "tray-check-updates");
  assert.deepEqual(check, { id: "tray-check-updates", label: "Checking for Updates…", enabled: false, action: "check-updates" });
  assert.ok(!trayItems(data, t).some((i) => i.id === "tray-check-updates"), "ready: Restart to Update in its place");
  console.log("✔ Menü des Symbols");
}

// What the app asks the instance – against the stand-in, with Node's fetch.
{
  const instance = await standIn({ today: "2026-10-26" });
  const client = api.createInstanceApi({ origin: instance.origin, fetch });
  // Quick capture: workspace, inbox, the web app's command – with the origin.
  const saved = await client.capture({ text: "Idee\nmit Details\n\nund mehr" }, "2026-10-26");
  assert.equal(saved.pageId, INBOX);
  assert.match(saved.url, new RegExp(`/#page=${INBOX}&row=[0-9a-f-]{36}$`));
  const [command] = instance.to("/api/command");
  assert.equal(command.headers.origin, instance.origin, "the instance checks the origin of changes");
  assert.deepEqual(Object.keys(JSON.parse(command.body)).sort(), ["action", "pageId", "rowId", "text", "title"]);
  assert.deepEqual(JSON.parse(command.body).title, "Idee");
  assert.deepEqual(JSON.parse(command.body).text, "mit Details\n\nund mehr");
  // As a task: an open task due today.
  const task = api.captureCommand({ text: "Anrufen <Max>\nNotiz", task: true }, { pageId: INBOX, rowId: PAGE, today: "2026-10-26" });
  assert.equal(task.article, '<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-10-26"><p>Anrufen &lt;Max&gt;</p></li></ul><p>Notiz</p>');
  // Assigned to the person capturing, so it is under "My tasks".
  const mine = api.captureCommand({ text: "Anrufen", task: true }, { pageId: INBOX, rowId: PAGE, today: "2026-10-26", user: { id: USER, name: "Alex <M>" } });
  assert.equal(mine.article, `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-10-26"><p>Anrufen <span data-mention="${USER}" class="mention">@Alex &lt;M&gt;</span></p></li></ul>`);
  assert.doesNotMatch(api.captureCommand({ text: "x", task: true }, { pageId: INBOX, user: { id: "../x", name: "x" } }).article, /data-mention/, "only a real id");
  await client.capture({ text: "Als Aufgabe", task: true }, "2026-10-26");
  assert.match(JSON.parse(instance.to("/api/command").at(-1).body).article, new RegExp(`data-mention="${USER}"`));
  assert.equal(task.text, undefined);
  assert.throws(() => api.captureCommand({ text: "   " }, { pageId: INBOX }), (e) => e.kind === "empty");
  assert.throws(() => api.captureCommand({ text: "x".repeat(20_001) }, { pageId: INBOX }), (e) => e.kind === "too-long");
  assert.throws(() => api.captureCommand({ text: "x" }, { pageId: "../x" }), (e) => e.kind === "no-inbox");
  // Bootstrap is asked once.
  await client.capture({ text: "Zweite" });
  assert.equal(instance.to("/api/bootstrap").length, 1);
  // Today's tasks: due today or earlier, across workspaces, oldest first.
  const today = await client.todayTasks("2026-10-26");
  assert.deepEqual(today.tasks.map((x) => [x.text, x.overdue]), [["Überfällig", true], ["Angebot schicken", false]]);
  assert.equal(instance.to("/api/tasks")[0].query.workspace, WORKSPACE);
  // Files: upload with a known length, the record with the file, imports.
  const stored = await client.upload(INBOX, { name: "bild.png", type: "image/png", bytes: PNG });
  assert.equal(stored.url, "/api/files/f1");
  const upload = instance.to("/api/upload")[0];
  assert.ok(Number(upload.headers["content-length"]) > PNG.length, "multipart with its length");
  assert.match(upload.headers["content-type"], /^multipart\/form-data; boundary=/);
  assert.ok(upload.body.includes(PNG), "the file itself");
  assert.match(upload.body.toString("latin1"), /name="pageId"\r\n\r\n33333333-3333-4333-8333-333333333333\r\n/);
  await client.recordWithFile(INBOX, "Bild", stored);
  assert.equal(JSON.parse(instance.to("/api/command").at(-1).body).article, '<p><img src="/api/files/f1" alt="bild.png"></p>');
  await client.importRecords(INBOX, [{ name: "a.md", type: "text/markdown", bytes: Buffer.from("# A") }]);
  assert.equal(instance.to(/\/import-markdown$/)[0].path, `/api/pages/${INBOX}/import-markdown`);
  const pages = await client.importPages(WORKSPACE, SPACE, api.zipStore([{ name: "a.md", data: Buffer.from("x") }]));
  assert.deepEqual(pages.rootIds, [PAGE]);
  const imported = instance.to("/api/import/source")[0].body.toString("latin1");
  assert.match(imported, /name="source"\r\n\r\nobsidian\r\n/);
  assert.match(imported, /name="mode"\r\n\r\npages\r\n/);
  assert.ok(imported.includes("PK\u0003\u0004"));
  // What went wrong, told apart.
  instance.state.signedOut = true;
  await assert.rejects(api.createInstanceApi({ origin: instance.origin, fetch }).capture({ text: "x" }), (e) => e.kind === "signed-out");
  instance.state.signedOut = false;
  instance.state.capture = { databases: [], default: null };
  await assert.rejects(api.createInstanceApi({ origin: instance.origin, fetch }).capture({ text: "x" }), (e) => e.kind === "no-inbox");
  instance.state.capture = null;
  instance.state.status["/api/command"] = 413;
  await assert.rejects(client.capture({ text: "x" }), (e) => e.kind === "too-large");
  delete instance.state.status["/api/command"];
  // Another origin is never asked, a redirect elsewhere is refused.
  const seen = [];
  const spy = api.createInstanceApi({ origin: instance.origin, fetch: async (url, init) => (seen.push(url), { ok: true, url: "https://evil.example/", status: 200, json: async () => ({}) }) });
  await assert.rejects(spy.request("/api/bootstrap"), (e) => e.kind === "server");
  await assert.rejects(spy.request("https://evil.example/api/x"), (e) => e.kind === "server");
  assert.deepEqual(seen, [`${instance.origin}/api/bootstrap`]);
  await instance.stop();
  // Without a connection: "offline", the text stays (capture.js).
  await assert.rejects(api.createInstanceApi({ origin: instance.origin, fetch }).capture({ text: "x" }), (e) => e.kind === "offline");
  assert.match(messageFor({ kind: "offline" }, { t, host: "flowplan.example.com" }), /^No connection to flowplan\.example\.com\. The text stays here/);
  assert.equal(messageFor({ kind: "rejected", detail: "Diese Seite ist gesperrt." }, { t }), "Diese Seite ist gesperrt.");
  assert.equal(messageFor(new Error("boom"), { t }), t("capture.failed"));
  assert.deepEqual(api.todayTasks({ tasks: [{ pageId: "bad", due: "2000-01-01" }, { pageId: PAGE, due: "2000-01-01", checked: true }, { pageId: TASK_PAGE, due: "2000-01-01", text: "x\u0000y" }] }, "2026-01-01").tasks.map((x) => x.text), ["x y"], "only the fields used, cleaned");
  console.log("✔ Anfragen an die Instanz");
}

// Quick capture: where it goes – the inbox first, recently used next, never
// encrypted pages; remembered per profile (ids only).
{
  const list = targetRules.normalizeTargets({
    inbox: { id: INBOX, name: "Eingang" },
    targets: [
      { id: INBOX, kind: "database", name: "Eingang", fills: { date: "Fällig", tags: true, person: null }, templates: [{ id: PAGE, name: "Besprechung" }, { id: "bad", name: "x" }] },
      { id: PROJECTS, kind: "database", name: "Projekte\u0000", space: "Arbeit" },
      { id: PAGE, kind: "document", name: "Notizen" },
      { id: JOURNAL, kind: "journal", name: "Tagebuch" },
      { id: TASK_PAGE, kind: "document", name: "", encrypted: true },
      { id: USER, kind: "whiteboard", name: "Board" },
      { id: "../x", kind: "database", name: "evil" },
    ],
    encryptedExcluded: 3,
    voice: true,
    suggest: { server: false, device: true, prefer: "device" },
  });
  assert.deepEqual(list.targets.map((x) => x.name), ["Eingang", "Projekte", "Notizen", "Tagebuch"], "encrypted, unknown kinds and odd ids fall away");
  assert.deepEqual(list.targets[0].templates, [{ id: PAGE, name: "Besprechung", default: false }]);
  assert.equal(list.encryptedExcluded, 3);
  assert.deepEqual(list.suggest, { server: false, device: true, prefer: "device" });
  assert.equal(targetRules.normalizeTargets({ suggest: { server: false, device: false } }).suggest, null, "AI off: no suggestion");
  // "Text verbessern" (#172): only where the instance offers it.
  assert.deepEqual(targetRules.normalizeTargets({ improve: { server: true, device: "yes" } }).improve, { server: true, device: false });
  assert.equal(targetRules.normalizeTargets({ improve: { server: false, device: false } }).improve, null, "AI off: no button");
  assert.equal(targetRules.normalizeTargets({}).improve, null, "an older instance: no button");
  let recent = targetRules.rememberTarget({}, "a1", JOURNAL);
  recent = targetRules.rememberTarget(recent, "a1", PROJECTS);
  recent = targetRules.rememberTarget(recent, "a1", JOURNAL);
  recent = targetRules.rememberTarget(recent, "a1", "../evil");
  assert.deepEqual(recent, { a1: [JOURNAL, PROJECTS] }, "newest first, once, only ids");
  const ordered = targetRules.orderTargets(list, targetRules.recentOf(recent, "a1"));
  assert.deepEqual(ordered.map((x) => x.id), ["inbox", JOURNAL, PROJECTS, PAGE], "the inbox, the recent, then databases, journals, pages");
  assert.equal(ordered[0].pageId, INBOX);
  // The inbox offers the record templates of its database (flowplan#1937).
  const inboxTemplates = (inbox, targets) => targetRules.orderTargets(targetRules.normalizeTargets({ inbox, targets }))[0].templates;
  const withTemplate = { id: INBOX, kind: "database", name: "Eingang", templates: [{ id: PAGE, name: "NPC", default: true }, { id: "x", name: "no id" }] };
  assert.deepEqual(inboxTemplates({ id: INBOX, name: "Eingang" }, [withTemplate]), [{ id: PAGE, name: "NPC", default: true }]);
  assert.deepEqual(inboxTemplates({ id: INBOX, name: "Eingang" }, []), [], "its database not in the list: no choice");
  assert.deepEqual(inboxTemplates(null, [withTemplate]), [], "no inbox: no choice");
  assert.equal(targetRules.initialTarget(ordered, [JOURNAL]), JOURNAL, "the last one used");
  assert.equal(targetRules.initialTarget(ordered, ["11111111-1111-4111-8111-000000000000"]), "inbox", "gone: the inbox");
  assert.deepEqual(targetRules.filterTargets(ordered, "tag").map((x) => x.id), [JOURNAL]);
  assert.deepEqual(targetRules.filterTargets(ordered, "arbeit proj").map((x) => x.id), [PROJECTS], "the space counts too");
  assert.equal(targetRules.pageOf(ordered, "inbox"), INBOX);
  assert.equal(targetRules.pageOf(ordered, "x"), null);
  // "As a task" per target: the ids where it is ticked, per profile.
  let task = targetRules.rememberTask({}, "a1", JOURNAL, true);
  task = targetRules.rememberTask(task, "a1", PAGE, true);
  task = targetRules.rememberTask(task, "b2", JOURNAL, true);
  task = targetRules.rememberTask(task, "a1", JOURNAL, true);
  task = targetRules.rememberTask(task, "a1", "../evil", true);
  assert.deepEqual(task, { a1: [JOURNAL, PAGE], b2: [JOURNAL] }, "newest first, once, only ids, per profile");
  task = targetRules.rememberTask(task, "a1", PAGE, false);
  assert.deepEqual(targetRules.taskTargetsOf(task, "a1"), [JOURNAL], "unticked: forgotten");
  assert.deepEqual(targetRules.rememberTask(task, "b2", JOURNAL, false), { a1: [JOURNAL] }, "nothing left: the profile goes");
  assert.deepEqual(targetRules.taskTargetsOf({ a1: ["inbox", "../x", JOURNAL] }, "a1"), ["inbox", JOURNAL]);
  assert.deepEqual(targetRules.taskTargetsOf("nonsense", "a1"), []);
  assert.deepEqual(targetRules.rememberTask(["x"], "a1", "inbox", true), { a1: ["inbox"] }, "a broken entry starts again");
  let many = {};
  for (let i = 0; i < 60; i++) many = targetRules.rememberTask(many, "a1", `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`, true);
  assert.equal(many.a1.length, targetRules.MAX_TASK_TARGETS, "bounded");
  assert.deepEqual(targetRules.forgetProfileIn({ a1: [JOURNAL], b2: [PAGE] }, "a1"), { b2: [PAGE] }, "a removed profile: nothing kept");
  assert.deepEqual(targetRules.forgetProfileIn(undefined, "a1"), {});
  console.log("✔ Ziele beim Erfassen");
}

// An entry as the target (flowplan#1930): the instance's answer checked, only
// what it offered is sent, `rowId` never dropped on the way, nothing of it in
// config.json.
{
  assert.equal(targetRules.entryQuery(" a "), null, "two characters at least");
  assert.equal(targetRules.entryQuery("🌌"), null, "characters, not code units");
  assert.equal(targetRules.entryQuery(" 項目\u0000 "), "項目");
  assert.equal(targetRules.entryQuery("x".repeat(500)).length, 200);
  const row = (n) => `12345678-1234-4123-8123-${String(n).padStart(12, "0")}`;
  const list = targetRules.normalizeEntries({
    entries: [
      { pageId: PROJECTS, rowId: HOJKANT.toUpperCase(), name: "Højkant\u0007", database: "Projekte", space: "Arbeit", workspace: "Team", icon: "<svg>", evil: 1 },
      { pageId: PROJECTS, rowId: HOJKANT, name: "again" },
      { pageId: "inbox", rowId: NORDLYS, name: "no database" },
      { pageId: PROJECTS, rowId: "../x", name: "odd" },
      { pageId: PROJECTS, rowId: [NORDLYS], name: "a list" },
      { pageId: PROJECTS, rowId: NORDLYS, name: "locked", locked: true },
      null,
      { pageId: PROJECTS, rowId: NORDLYS, name: 7 },
    ],
  });
  assert.deepEqual(list, [
    { id: `entry:${HOJKANT}`, kind: "entry", pageId: PROJECTS, rowId: HOJKANT, name: "Højkant", database: "Projekte", space: "Arbeit", workspace: "Team" },
    { id: `entry:${NORDLYS}`, kind: "entry", pageId: PROJECTS, rowId: NORDLYS, name: "…", database: "", space: "", workspace: "" },
  ]);
  assert.equal(targetRules.normalizeEntries({ entries: Array.from({ length: 50 }, (_, i) => ({ pageId: PROJECTS, rowId: row(i), name: "x" })) }).length, 20);
  for (const bad of [null, {}, { entries: "x" }]) assert.deepEqual(targetRules.normalizeEntries(bad), []);
  // Only what was offered, with its own database.
  const offered = targetRules.offerEntries(new Map(), list);
  assert.equal(targetRules.offeredEntry(offered, PROJECTS, HOJKANT.toUpperCase()).name, "Højkant");
  assert.equal(targetRules.offeredEntry(offered, INBOX, HOJKANT), null, "another database");
  assert.equal(targetRules.offeredEntry(offered, PROJECTS, row(1)), null, "never offered");
  assert.equal(targetRules.offeredEntry(undefined, PROJECTS, HOJKANT), null, "another profile");
  assert.equal(targetRules.offeredEntry(offered, PROJECTS, ""), null);
  // Bounded; the one just used stays.
  targetRules.offeredEntry(offered, PROJECTS, HOJKANT);
  targetRules.offerEntries(offered, [{ ...list[0], rowId: row(1) }], 2);
  assert.deepEqual([...offered.keys()], [HOJKANT, row(1)]);
  // Never remembered: the picker's id is no target id.
  assert.deepEqual(targetRules.rememberTarget({}, "a1", list[0].id), {});
  assert.deepEqual(targetRules.rememberTask({}, "a1", list[0].id, true), {});
  // To the instance: `rowId`, without what only a new record has. An odd one
  // stays (as ""), so it is refused instead of making a new record.
  const env = { today: "2026-10-26", timeZone: "Europe/Berlin", locale: "de" };
  const input = cleanInput({ text: "Farbe kaufen", task: true, targetId: PROJECTS, rowId: HOJKANT.toUpperCase(), templateId: PAGE, cells: { prio: "Hoch" }, fields: { done: true } });
  const sent = saveFields(input, env);
  assert.deepEqual([sent.targetId, sent.rowId, sent.task, sent.dueToday], [PROJECTS, HOJKANT, true, false]);
  for (const key of ["templateId", "cells", "fields"]) assert.equal(key in sent, false, key);
  assert.equal(cleanInput({ targetId: PROJECTS, rowId: "x" }).rowId, "");
  assert.equal(cleanInput({ targetId: PROJECTS, rowId: 5 }).rowId, "");
  assert.equal("rowId" in cleanInput({ targetId: PROJECTS }), false);
  assert.equal("rowId" in saveFields(cleanInput({ targetId: PROJECTS, text: "x" }), env), false, "a database: no rowId");
  assert.match(messageFor({ kind: "entry-unknown" }, { t }), /Choose the target again/);
  for (const lang of [...strings.LOCALES, "context"]) {
    const catalogue = JSON.parse(readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), "utf8"));
    for (const key of ["capture.kind.entry", "capture.entryUnknown"]) assert.ok(catalogue[key], `${lang}: ${key}`);
  }
  console.log("✔ Einträge als Ziel");
}

// What the capture window sends is checked again; chips the person removed
// travel as their ids (the instance keeps them as text).
{
  const input = cleanInput({ text: "x".repeat(30_000), task: "yes", targetId: "../x", literal: ["date:morgen", 42, "x".repeat(400)], attachments: ["not-an-id"], link: { url: "javascript:alert(1)" }, cells: { prio: "Hoch", big: "x".repeat(5000) } });
  assert.equal(input.text.length, 20_000);
  assert.equal(input.task, false);
  assert.equal(input.targetId, "inbox");
  assert.deepEqual(input.literal, ["date:morgen"]);
  assert.deepEqual(input.attachments, []);
  assert.equal(input.link, null, "only http(s) links");
  assert.deepEqual(input.cells, { prio: "Hoch" });
  // "+ Eigenschaft" (Flowplan #821): plain JSON values by property id, bounded.
  const set = cleanInput({ fields: { proj: [HOJKANT], budget: 12.5, done: true, due: "2026-10-27T09:30", none: null, nan: Number.NaN, obj: { a: 1 }, "../x": "y", big: "x".repeat(30_000), mixed: ["a", 1] } }).fields;
  assert.deepEqual(set, { proj: [HOJKANT], budget: 12.5, done: true, due: "2026-10-27T09:30", none: null });
  assert.deepEqual(cleanInput({ fields: ["x"] }).fields, {});
  // "As a task" (Flowplan #1032): no date of its own – the instance takes
  // one only from the text; a note says nothing about it.
  const env = { today: "2026-10-26", timeZone: "Europe/Berlin", locale: "de" };
  const asTask = saveFields(cleanInput({ text: "Angebot schreiben", task: true }), env);
  assert.equal(asTask.task, true);
  assert.equal(asTask.dueToday, false);
  assert.equal(asTask.today, "2026-10-26", "the day still goes along: \"heute\" and \"morgen\" in the text count from it");
  const note = saveFields(cleanInput({ text: "Ein Gedanke", task: false }), env);
  assert.equal(note.task, false);
  assert.equal("dueToday" in note, false);
  // The switch says so in every language: no "today" in its label any more.
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]) {
    const catalogue = JSON.parse(readFileSync(new URL(`../locales/${lang}.json`, import.meta.url), "utf8"));
    assert.doesNotMatch(catalogue["capture.asTask"], /heute|today|hoy|aujourd|आज|dziś|hoje|сегодня|今天/i, lang);
    assert.ok(catalogue["capture.chipDue"], `${lang}: capture.chipDue`);
  }
  assert.equal(Object.keys(fieldRules.cleanValues(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}`, i])))).length, fieldRules.MAX_VALUES);
  assert.equal(cleanInput({ link: { url: "https://example.org/a", title: "T", image: "http://x/i.png" } }).link.image, "", "images over https only");
  assert.equal(clipboardLink("  https://example.org/a?b=1 "), "https://example.org/a?b=1");
  for (const bad of ["https://example.org/a b", "ftp://x", "https://u:p@x.org/", "Text https://x.org", ""]) assert.equal(clipboardLink(bad), null, bad);
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40)]);
  assert.equal(audioOk(webm, "audio/webm;codecs=opus"), true);
  assert.equal(audioOk(webm, "text/html"), false);
  assert.equal(audioOk(Buffer.from("<script>alert(1)</script>"), "audio/webm"), false, "the content must look like audio");
  console.log("✔ Eingaben des Erfassen-Fensters geprüft");
}

// This computer's key per profile (device-key.js, #133 in Flowplan): made
// once, kept encrypted (or 0600 without a key store), the same afterwards,
// replaced when it cannot be read, gone with the profile.
{
  const dir = mkdtempSync(join(tmpdir(), "flowplan-device-keys-"));
  const cipher = { available: true, encrypt: (text) => Buffer.from(text).map((b) => b ^ 0x5a), decrypt: (buffer) => Buffer.from(buffer).map((b) => b ^ 0x5a).toString() };
  const keys = createDeviceKeys({ dir, cipher });
  const first = keys.get("a1");
  assert.ok(validDeviceKey(first));
  assert.match(first.id, /^[A-Za-z0-9_-]{22}$/);
  assert.match(first.secret, /^[A-Za-z0-9_-]{43}$/);
  const raw = readFileSync(join(dir, "a1.json"), "utf8");
  assert.doesNotMatch(raw, new RegExp(first.secret), "encrypted at rest");
  assert.deepEqual(createDeviceKeys({ dir, cipher, random: () => { throw new Error("not again"); } }).get("a1"), first, "the next start reads it");
  assert.notEqual(keys.get("b2").secret, first.secret, "every profile has its own");
  assert.equal(keys.get("../x"), null, "profile ids are checked");
  // Without a key store: plain, but readable only by the user.
  const plainDir = mkdtempSync(join(tmpdir(), "flowplan-device-keys-plain-"));
  const plain = createDeviceKeys({ dir: plainDir, cipher: { available: false } });
  const key = plain.get("a1");
  assert.equal(JSON.parse(readFileSync(join(plainDir, "a1.json"), "utf8")).encrypted, false);
  if (process.platform !== "win32") assert.equal(statSync(join(plainDir, "a1.json")).mode & 0o777, 0o600);
  assert.deepEqual(plain.get("a1"), key);
  // Encrypted, the key store gone: a new key (a new device for the instance).
  const replaced = createDeviceKeys({ dir, cipher: { available: false } }).get("a1");
  assert.ok(validDeviceKey(replaced));
  assert.notEqual(replaced.secret, first.secret);
  plain.forget("a1");
  assert.equal(existsSync(join(plainDir, "a1.json")), false, "gone with the profile");
  console.log("✔ Geräteschlüssel pro Profil");
}

// Custom HTTP headers per profile (custom-headers.js, flowplan#860): kept
// encrypted (or 0600 without a key store), read back checked, a saved value
// kept by a form row that only names it, gone with the profile.
{
  const { createHeaderStore, checkHeaders } = require("../custom-headers.js");
  const dir = mkdtempSync(join(tmpdir(), "flowplan-headers-"));
  const cipher = { available: true, encrypt: (text) => Buffer.from(text).map((b) => b ^ 0x5a), decrypt: (buffer) => Buffer.from(buffer).map((b) => b ^ 0x5a).toString() };
  const secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const headers = [
    { name: "CF-Access-Client-Id", value: "abc123.access" },
    { name: "CF-Access-Client-Secret", value: secret },
  ];
  const store = createHeaderStore({ dir, cipher });
  assert.deepEqual(store.get("a1"), [], "none at first");
  store.set("a1", headers);
  const raw = readFileSync(join(dir, "a1.json"), "utf8");
  assert.doesNotMatch(raw, new RegExp(secret), "encrypted at rest");
  assert.doesNotMatch(raw, /CF-Access/, "the names too");
  assert.equal(JSON.parse(raw).encrypted, true);
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "a1.json")).mode & 0o777, 0o600);
  assert.deepEqual(store.get("a1"), headers);
  assert.deepEqual(createHeaderStore({ dir, cipher }).get("a1"), headers, "the next start reads them");
  assert.deepEqual(store.get("b2"), [], "every profile has its own");
  assert.deepEqual(store.get("../a1"), [], "profile ids are checked");
  assert.throws(() => store.set("a1", [{ name: "Authorization", value: "Basic x" }]), "only checked headers are kept");
  assert.deepEqual(store.get("a1"), headers);
  // A form row that names a saved header without a value keeps its value;
  // another value replaces it.
  const kept = checkHeaders([{ name: "CF-Access-Client-Id", keep: true }, { name: "CF-Access-Client-Secret", value: "new-secret" }], store.get("a1"));
  assert.deepEqual(kept.headers, [{ name: "CF-Access-Client-Id", value: "abc123.access" }, { name: "CF-Access-Client-Secret", value: "new-secret" }]);
  assert.deepEqual(checkHeaders([{ name: "X-Other", keep: true }], store.get("a1")).problems, ["valueEmpty"], "keep only for a saved name");
  // The key store gone: nothing is read (not a wrong value).
  assert.deepEqual(createHeaderStore({ dir, cipher: { available: false } }).get("a1"), []);
  // Without a key store: plain, but readable only by the user.
  const plainDir = mkdtempSync(join(tmpdir(), "flowplan-headers-plain-"));
  const plain = createHeaderStore({ dir: plainDir, cipher: { available: false } });
  assert.equal(plain.encrypted(), false);
  plain.set("a1", headers);
  assert.equal(JSON.parse(readFileSync(join(plainDir, "a1.json"), "utf8")).encrypted, false);
  if (process.platform !== "win32") assert.equal(statSync(join(plainDir, "a1.json")).mode & 0o777, 0o600);
  assert.deepEqual(plain.get("a1"), headers);
  // A tampered file: bad entries are dropped.
  writeFileSync(join(plainDir, "b2.json"), JSON.stringify({ v: 1, encrypted: false, data: JSON.stringify([{ name: "Host", value: "evil" }, { name: "X-Ok", value: "1" }, { name: "X-Bad", value: "a\r\nb" }]) }));
  assert.deepEqual(plain.get("b2"), [{ name: "X-Ok", value: "1" }]);
  // An empty list and a removed profile take the file along.
  plain.set("a1", []);
  assert.equal(existsSync(join(plainDir, "a1.json")), false);
  store.forget("a1");
  assert.equal(existsSync(join(dir, "a1.json")), false, "gone with the profile");
  assert.deepEqual(store.get("a1"), []);
  console.log("✔ Eigene HTTP-Header pro Profil gespeichert");
}

// The offline queue: kept encrypted (or said plainly that it is not), sent
// later with the same key and body, backing off; refused ones stay.
{
  const dir = mkdtempSync(join(tmpdir(), "flowplan-queue-"));
  // A stand-in for safeStorage: reversible, not plain.
  const cipher = { available: true, encrypt: (text) => Buffer.from(text).map((b) => b ^ 0x5a), decrypt: (buffer) => Buffer.from(buffer).map((b) => b ^ 0x5a).toString() };
  const store = captureStore.createStore({ dir, cipher });
  const item = queueRules.newItem({ fields: { text: "Geheimer Gedanke", targetId: "inbox" }, files: [] }, { profileId: "a1", title: "Geheimer Gedanke", now: 1000 });
  store.save("a1", { queue: [item], history: [] });
  const raw = readFileSync(join(dir, "a1.json"), "utf8");
  assert.doesNotMatch(raw, /Geheimer/, "encrypted at rest");
  assert.equal(JSON.parse(raw).encrypted, true);
  assert.deepEqual(store.load("a1").queue[0], item, "read back unchanged: the same key and boundary");
  assert.equal(store.encrypted(), true);
  // Without a key store: plain, and the settings say so.
  const plain = captureStore.createStore({ dir, cipher: { available: false } });
  plain.save("b2", { queue: [item] });
  assert.equal(JSON.parse(readFileSync(join(dir, "b2.json"), "utf8")).encrypted, false);
  assert.equal(plain.encrypted(), false);
  // An encrypted file without the key store is kept aside, never overwritten.
  assert.deepEqual(plain.load("a1"), { queue: [], history: [] });
  assert.ok(readdirSync(dir).some((f) => f.startsWith("a1.json.") && f.endsWith(".unreadable")), "kept for later");
  assert.throws(() => store.save("../x", { queue: [] }), /invalid profile id/);
  // Due, backoff, wake-up.
  assert.deepEqual(queueRules.dueItems([item], 999), []);
  assert.deepEqual(queueRules.dueItems([item], 1000), [item]);
  assert.deepEqual(queueRules.BACKOFF.slice(0, 3), [5_000, 15_000, 30_000]);
  assert.equal(queueRules.backoff(99), 900_000, "at most every 15 minutes");
  let queue = queueRules.afterFailure([item], item.id, { kind: "offline" }, 2000);
  assert.equal(queue[0].nextAt, 7000);
  assert.equal(queue[0].attempts, 1);
  assert.equal(queueRules.wakeUp(queue, 3000)[0].nextAt, 3000, "back online: due now");
  const refused = queueRules.afterFailure([item], item.id, { kind: "rejected", status: 404, detail: "Seite nicht gefunden." }, 2000);
  assert.equal(refused[0].failed, true, "refused for good: needs attention, stays");
  assert.equal(refused[0].lastError, "Seite nicht gefunden.");
  assert.deepEqual(queueRules.dueItems(refused, 1e12), []);
  assert.deepEqual(queueRules.summary(refused), { waiting: 0, failed: 1 });
  for (const kind of ["offline", "server", "signed-out", "in-progress"]) assert.equal(queueRules.retryable({ kind }), true, kind);
  assert.equal(queueRules.retryable({ kind: "rejected", status: 429 }), true);
  assert.equal(queueRules.retryable({ kind: "too-large" }), false);
  // Draining: a lost answer is retried with the same key and body; the
  // instance (lib/idempotency.ts) answers the retry from its store.
  const seen = [];
  const applied = new Map();
  let lose = true;
  const send = async (i) => {
    seen.push([i.key, JSON.stringify(i.payload)]);
    if (!applied.has(i.key)) applied.set(i.key, { kind: "record", pageId: INBOX, rowId: PAGE });
    if (lose) {
      lose = false;
      throw Object.assign(new Error("socket hang up"), { kind: "offline" });
    }
    return applied.get(i.key);
  };
  // A record template (flowplan#1937): an id or "none", sent and queued as chosen.
  for (const [templateId, sent] of [[PAGE, PAGE], ["none", "none"], [undefined, undefined], ["None", undefined], ["nonexistent", undefined], ["../x", undefined], [null, undefined]]) {
    const fields = saveFields(cleanInput({ text: "x", templateId }), { today: "2026-10-26", timeZone: "Europe/Berlin", locale: "de" });
    assert.equal(fields.templateId, sent, String(templateId));
    assert.equal(JSON.parse(JSON.stringify(queueRules.newItem({ fields, files: [] }, { profileId: "a1", now: 1 }))).payload.fields.templateId, sent, `queued: ${templateId}`);
  }
  const second = queueRules.newItem({ fields: { text: "Zweite" }, files: [] }, { profileId: "a1", now: 1500 });
  let result = await queueRules.drain([item, second], send, { now: () => 5000 });
  assert.equal(result.sent.length, 0, "a connection error stops the round");
  assert.equal(result.queue.length, 2);
  result = await queueRules.drain(queueRules.wakeUp(result.queue, 6000), send, { now: () => 6000 });
  assert.deepEqual(result.sent.map((s) => s.item.id), [item.id, second.id], "oldest first");
  assert.deepEqual(result.queue, []);
  assert.equal(seen.filter(([key]) => key === item.key).length, 2, "the first was sent twice");
  assert.equal(new Set(seen.filter(([key]) => key === item.key).map(([, body]) => body)).size, 1, "with the same body");
  assert.equal(applied.size, 2, "and saved once each");
  // While a send waits for its answer the stored queue moves on
  // (flowplan-desktop#8): a new capture, an undo, a wake-up. The round's
  // outcome is merged by id instead of replacing the queue.
  {
    const a = queueRules.newItem({ fields: { text: "A" }, files: [] }, { profileId: "a1", now: 100 });
    const b = queueRules.newItem({ fields: { text: "B" }, files: [] }, { profileId: "a1", now: 200 });
    const c = queueRules.newItem({ fields: { text: "C" }, files: [] }, { profileId: "a1", now: 300 });
    const late = queueRules.newItem({ fields: { text: "Während des Sendens" }, files: [] }, { profileId: "a1", now: 400 });
    let stored = [a, b, c];
    const started = stored;
    const sentIds = [];
    let answer;
    const sendSlow = async (i) => {
      sentIds.push(i.id);
      if (i.id === a.id) {
        await new Promise((done) => (answer = done));
        return { kind: "record" };
      }
      if (i.id === c.id) throw Object.assign(new Error("gone"), { kind: "rejected", status: 404, detail: "Seite nicht gefunden." });
      return { kind: "record" };
    };
    const round = queueRules.drain(started, sendSlow, { now: () => 1000, stillQueued: (i) => stored.some((x) => x.id === i.id) });
    await new Promise((done) => setImmediate(done));
    // During A's send: a new capture is queued and B is undone.
    stored = queueRules.enqueue(stored, late);
    stored = queueRules.remove(stored, b.id);
    answer();
    const { queue: drained, sent } = await round;
    assert.deepEqual(sentIds, [a.id, c.id], "B, undone meanwhile, is not sent");
    assert.deepEqual(sent.map((x) => x.item.id), [a.id]);
    const merged = queueRules.merge(stored, started, drained);
    assert.deepEqual(merged.map((i) => i.id), [c.id, late.id], "sent A gone, undone B stays gone, the new capture stays");
    assert.equal(merged[0].failed, true, "C's refusal is kept");
    assert.equal(merged[0].attempts, 1);
    assert.equal(merged[0].lastError, "Seite nicht gefunden.");
    assert.equal(merged[1], late, "the new one unchanged");
    // The old assignment would have lost the new capture and brought B back.
    assert.deepEqual(drained.map((i) => i.id), [b.id, c.id]);
    // Discarded while its failure was being recorded: stays discarded.
    assert.deepEqual(queueRules.merge(queueRules.remove(merged, c.id), merged, queueRules.afterFailure(merged, c.id, { kind: "offline" }, 2000)), [late]);
    // A wake-up meanwhile is kept for what the round did not touch.
    const waiting = [{ ...late, nextAt: 9e9 }];
    assert.equal(queueRules.merge(queueRules.wakeUp(waiting, 5000), waiting, waiting)[0].nextAt, 5000);
    // Nothing changed meanwhile: the same as the round's own result.
    const plain = await queueRules.drain([a, c], async (i) => (i.id === a.id ? { kind: "record" } : Promise.reject(Object.assign(new Error("x"), { kind: "server" }))), { now: () => 1000 });
    assert.deepEqual(queueRules.merge([a, c], [a, c], plain.queue), plain.queue);
  }
  // Limits: refused rather than dropping something older.
  const big = queueRules.newItem({ fields: {}, files: [{ name: "a", type: "image/png", data: "x".repeat(queueRules.MAX_QUEUED_BYTES + 1) }] }, { profileId: "a1" });
  assert.throws(() => queueRules.enqueue([], big), (e) => e.kind === "queue-full");
  assert.match(messageFor({ kind: "queue-full" }, { t }), /queue is full/);
  console.log("✔ Warteschlange ohne Verbindung: verschlüsselt, ohne Doppel");
}

// "Zuletzt erfasst" and "Rückgängig": a minute at most (the window shows it
// for ten seconds, longer while the keyboard is there).
{
  let history = [];
  for (let i = 0; i < 25; i++) history = historyRules.addEntry(history, { id: `e${i}`, title: `Notiz ${i}\u0007`, target: "Eingang", at: 1000 + i, url: `${server}/#page=${PAGE}`, undo: { kind: "record", pageId: PAGE, rowId: INBOX } });
  assert.equal(history.length, 20, "the last twenty");
  assert.equal(history[0].title, "Notiz 24", "newest first, cleaned");
  assert.equal(historyRules.canUndo(history[0], 1024 + 59_999), true);
  assert.equal(historyRules.canUndo(history[0], 1024 + 60_001), false, "a minute");
  // The window's own limit stays below it: "Undo" it still shows works.
  const longest = Number(readFileSync(new URL("../pages/capture-page.js", import.meta.url), "utf8").match(/UNDO_LONGEST = ([\d_]+)/)[1].replaceAll("_", ""));
  assert.equal(historyRules.canUndo(history[0], 1024 + longest), true);
  history = historyRules.markUndone(history, "e24");
  assert.equal(historyRules.canUndo(history[0], 1024), false, "once");
  assert.equal(historyRules.visible(history)[0].id, "e23", "undone ones are not listed");
  // A queued one: undone by leaving the queue; sent, it gets its place.
  let queued = historyRules.addEntry([], { id: "q", title: "Offline", target: "Eingang", at: 5000, queued: true });
  assert.equal(historyRules.canUndo(queued[0], 5000), true);
  queued = historyRules.settle(queued, "q", { url: `${server}/#page=${INBOX}`, undo: { kind: "record", pageId: INBOX, rowId: PAGE } });
  assert.deepEqual([queued[0].queued, !!queued[0].url], [false, true]);
  assert.deepEqual(historyRules.markUndone(historyRules.addEntry([], { id: "q", title: "x", queued: true }), "q"), [], "a queued one undone is gone");
  console.log("✔ Zuletzt erfasst und Rückgängig");
}

// Quick actions: none active by default; checked; one shortcut, one action.
{
  assert.deepEqual(settings.settingsOf({}).captureActions, [], "only the main shortcut by default");
  const presets = actionRules.presets(t);
  assert.deepEqual(presets.map((p) => [p.name, p.shortcut]), [["Task", null], ["Journal entry", null], ["Bookmark", null], ["Meeting note", null]]);
  const list = actionRules.cleanActions(
    [
      { id: "task", kind: "task", name: "Aufgabe", shortcut: "Alt+Shift+T" },
      { id: "task", kind: "task", name: "Doppelt" },
      { id: "j", kind: "journal", name: "Journal", shortcut: "Alt+Shift+T", target: JOURNAL },
      { id: "m", kind: "template", name: "Besprechung", shortcut: "CmdOrCtrl+Shift+Space", target: PROJECTS, template: PAGE, prefix: "Besprechung: " },
      { id: "x", kind: "exec", name: "rm -rf" },
      { id: "BAD ID", kind: "note" },
      { id: "b", kind: "bookmark", shortcut: "Shift+B", target: "../x" },
    ],
    "CommandOrControl+Shift+Space",
  );
  assert.deepEqual(list.map((a) => [a.id, a.shortcut, a.target]), [["task", "Alt+Shift+T", "inbox"], ["j", null, JOURNAL], ["m", null, PROJECTS], ["b", null, "inbox"]], "a shortcut stays with the first, never the main one");
  assert.equal(actionRules.normalize("CmdOrCtrl+Shift+Space"), actionRules.normalize("Shift+CommandOrControl+Space"));
  assert.equal(actionRules.problemOf({ kind: "journal", target: null }), "journal", "a journal must be chosen");
  assert.equal(actionRules.problemOf({ kind: "template", target: null }), "database");
  assert.deepEqual(actionRules.presetFor(list[2]), { actionId: "m", kind: "template", name: "Besprechung", target: PROJECTS, template: PAGE, task: false, prefix: "", paste: false }, "renamed: without the meeting prefix");
  // The prefix stays while the action has its default name, in any language (flowplan#1937).
  const prefix = (raw) => actionRules.presetFor(actionRules.cleanAction({ id: "m", kind: "template", target: PROJECTS, ...raw })).prefix;
  for (const [i, lang] of strings.LOCALES.entries()) {
    const own = { name: strings.STRINGS["actions.meeting"][i], prefix: strings.STRINGS["actions.meetingPrefix"][i] };
    assert.equal(prefix(own), own.prefix, `${lang}: untouched`);
    assert.equal(prefix({ ...own, name: "Crestvale NPC" }), "", `${lang}: renamed`);
  }
  assert.equal(prefix({ name: "Crestvale NPC", prefix: "NPC: " }), "NPC: ", "another prefix is kept");
  assert.equal(actionRules.presetFor({ ...list[3] }).paste, true, "a bookmark starts with the clipboard");
  assert.equal(actionRules.newActionId("task", list), "task-2");
  // The settings keep them; a new main shortcut wins over an action's.
  const saved = settings.applyPatch({ settings: { captureActions: [{ id: "a", kind: "note", shortcut: "Alt+Shift+N" }] } }, { captureShortcut: "Alt+Shift+N" });
  assert.equal(saved.captureActions[0].shortcut, null);
  console.log("✔ Schnellaktionen");
}

// First run and the one-time hint.
{
  assert.deepEqual(onboarding.setupDefaults("darwin"), { capture: true, captureShortcut: "CommandOrControl+Shift+Space", tray: true, launchAtLogin: false, startHidden: false });
  assert.deepEqual(onboarding.setupDefaults("win32"), { capture: true, captureShortcut: "CommandOrControl+Shift+Space", tray: false, launchAtLogin: false, startHidden: false }, "as today's settings defaults");
  assert.deepEqual(onboarding.setupPatch({ capture: false, tray: true, launchAtLogin: false, startHidden: true }, {}), { tray: true, launchAtLogin: false, startHidden: false, captureShortcut: null }, "hidden only with launch at login");
  assert.deepEqual(onboarding.setupPatch({ capture: true }, { captureShortcut: null }), { captureShortcut: "CommandOrControl+Shift+Space" });
  assert.deepEqual(onboarding.setupPatch({}, {}), {}, "skipped: nothing changes");
  // A new installation: the step after the first profile, then never the hint.
  let config = { profiles: [] };
  config = { ...config, onboarding: onboarding.afterFirstProfile(config, 0), profiles: [{ id: "a" }] };
  assert.equal(onboarding.showSetupStep(config), true);
  assert.equal(onboarding.showHint(config, { captureShortcut: "x" }), false);
  config = { ...config, onboarding: onboarding.setupFinished(config) };
  assert.equal(onboarding.showSetupStep(config), false);
  assert.equal(onboarding.showHint(config, { captureShortcut: "x" }), false);
  assert.equal(onboarding.afterFirstProfile({ onboarding: {} }, 1).setupPending, false, "a second profile: no step");
  // Someone from before: the hint, once; not after a capture or without a shortcut.
  const old = { profiles: [{ id: "a" }] };
  assert.equal(onboarding.showHint(old, { captureShortcut: "x" }), true);
  assert.equal(onboarding.showHint(old, { captureShortcut: null }), false);
  assert.equal(onboarding.showHint({ ...old, onboarding: onboarding.hintDismissed(old) }, { captureShortcut: "x" }), false);
  assert.equal(onboarding.showHint({ ...old, onboarding: onboarding.captureUsed(old) }, { captureShortcut: "x" }), false);
  assert.equal(onboarding.showHint({ server: "https://x.example" }, { captureShortcut: "x" }), true, "a single address of an old version counts");
  assert.equal(onboarding.showHint({}, { captureShortcut: "x" }), false, "nothing set up yet");
  console.log("✔ Einrichtung und einmaliger Hinweis");
}

// Screen regions and what the capture window's session may.
{
  assert.deepEqual(screenRules.screencaptureArgs("/tmp/x.png"), ["-i", "-x", "-t", "png", "/tmp/x.png"]);
  assert.equal(screenRules.permissionVerdict("granted"), "ok");
  assert.equal(screenRules.permissionVerdict("not-determined"), "ok", "the system asks");
  assert.equal(screenRules.permissionVerdict("denied"), "denied");
  assert.equal(screenRules.permissionVerdict("restricted"), "denied");
  assert.deepEqual(screenRules.regionFromDrag({ x: 300, y: 200 }, { x: 100, y: 50 }, { width: 1000, height: 800 }), { x: 100, y: 50, width: 200, height: 150 });
  assert.deepEqual(screenRules.regionFromDrag({ x: -20, y: 10 }, { x: 2000, y: 900 }, { width: 1000, height: 800 }), { x: 0, y: 10, width: 1000, height: 790 }, "inside the screen");
  assert.equal(screenRules.regionFromDrag({ x: 1, y: 1 }, { x: 3, y: 90 }, { width: 100, height: 100 }), null, "a click is no region");
  assert.deepEqual(screenRules.imageRect({ x: 10, y: 20, width: 100, height: 50 }, { width: 2000, height: 1600 }, { width: 1000, height: 800 }), { x: 20, y: 40, width: 200, height: 100 }, "at the display's scale");
  assert.match(screenRules.fileName(new Date(2026, 9, 26, 9, 5, 3)), /^Bildschirm 2026-10-26 09\.05\.03\.png$/);
  assert.equal(guards.capturePermissionAllowed("media", { mediaTypes: ["audio"] }, true), true, "the microphone for a voice note");
  assert.equal(guards.capturePermissionAllowed("media", { mediaTypes: ["video"] }, true), false, "never the camera");
  assert.equal(guards.capturePermissionAllowed("media", { mediaTypes: ["audio", "video"] }, true), false);
  assert.equal(guards.capturePermissionAllowed("display-capture", {}, true), false);
  assert.equal(guards.capturePermissionAllowed("notifications", {}, true), false);
  assert.equal(guards.capturePermissionAllowed("media", { mediaTypes: ["audio"] }, false), false, "only the capture window");
  console.log("✔ Bildschirmausschnitt und Mikrofon");
}

// The tray: captures waiting, recently captured.
{
  const items = trayItems({ capture: { queue: { waiting: 2, failed: 1 }, history: [{ id: "e1", title: "Angebot schreiben", target: "Eingang", queued: false }, { id: "e2", title: "x".repeat(80), target: "Projekte", queued: true }] }, profiles: [] }, t);
  assert.deepEqual(items.slice(0, 4).map((i) => i.id), ["tray-capture", "tray-capture-queue", "tray-capture-failed", "tray-captured"]);
  assert.equal(items[1].label, "2 waiting for a connection – send now");
  assert.equal(items[1].action, "send-queue");
  const recent = items[3].submenu;
  assert.deepEqual(recent.map((e) => [e.label.length <= 50, e.sublabel, e.value]), [[true, "Eingang", "e1"], [true, "Projekte", "e2"]]);
  assert.match(recent[1].label, /^⏳ /, "waiting ones marked");
  assert.ok(!trayItems({ capture: { queue: { waiting: 0, failed: 0 }, history: [] }, profiles: [] }, t).some((i) => i.id?.startsWith("tray-capture-") || i.id === "tray-captured"));
  console.log("✔ Symbol: Warteschlange und zuletzt erfasst");
}

// Quick capture against the stand-in: targets, preview, save with its key
// (JSON and multipart, the same bytes on a retry), undo, link preview,
// transcription, AI suggestion; an older instance without the endpoints.
{
  const instance = await standIn();
  const client = api.createInstanceApi({ origin: instance.origin, fetch });
  const targets = targetRules.normalizeTargets(await client.captureTargets());
  assert.deepEqual(targets.targets.map((x) => x.kind), ["database", "database", "document", "journal"]);
  const preview = await client.capturePreview({ targetId: "inbox", text: "Angebot morgen #kunde", today: "2026-10-26", literal: ["tag:#kunde"] });
  assert.deepEqual(preview.chips.map((c) => c.kind), ["date"], "a removed chip stays text");
  const item = queueRules.newItem({ fields: { targetId: PROJECTS, text: "Mit Bild", literal: ["date:morgen"], task: false, today: "2026-10-26" }, files: [{ name: "a.png", type: "image/png", data: PNG.toString("base64") }] }, { profileId: "a1" });
  const first = await client.captureSave(item);
  const again = await client.captureSave(item);
  assert.deepEqual(again, first, "a retry gets the stored answer");
  assert.equal(instance.state.saved.length, 1, "saved once");
  const [a, b] = instance.to("/api/capture/save");
  assert.equal(a.headers["idempotency-key"], item.key);
  assert.ok(a.body.equals(b.body), "byte for byte the same body");
  assert.equal(a.headers["content-type"], `multipart/form-data; boundary=${item.boundary}`);
  assert.deepEqual(instance.state.saved[0].fields.literal, '["date:morgen"]', "lists as JSON in multipart");
  assert.deepEqual(instance.state.saved[0].files.map((f) => f.name), ["a.png"]);
  const json = queueRules.newItem({ fields: { targetId: "inbox", text: "Nur Text", today: "2026-10-26" }, files: [] }, { profileId: "a1" });
  await client.captureSave(json);
  assert.match(instance.to("/api/capture/save").at(-1).headers["content-type"], /^application\/json/);
  assert.deepEqual(await client.captureUndo({ kind: "record", pageId: PROJECTS, rowId: first.rowId }), { undone: true });
  assert.deepEqual(await client.linkPreview("https://example.org/a"), { url: "https://example.org/a", title: "Ein guter Artikel", provider: "Example News", description: "Worum es geht", image: "" });
  assert.equal(instance.to("/api/embed")[0].query.url, "https://example.org/a", "the instance fetches, not the app");
  assert.deepEqual(await client.transcribe(INBOX, { name: "a.webm", type: "audio/webm", bytes: Buffer.alloc(10) }), { text: "Diktierter Gedanke" });
  await assert.rejects(client.transcribe("../x", { name: "a", type: "audio/webm", bytes: Buffer.alloc(1) }), (e) => e.kind === "no-inbox");
  assert.equal((await client.captureSuggest({ text: "Angebot", today: "2026-10-26" })).suggestion.targetId, PROJECTS);
  // "Text verbessern" (#172): the improved text and the shorthand it lost;
  // the prompt for the Mac's model, and its answer checked the same way.
  assert.deepEqual(targets.improve, { server: true, device: false });
  const asked = { pageId: INBOX, text: "angebot morgen #kunde @anna", today: "2026-10-26", locale: "de" };
  assert.deepEqual(await client.captureImprove(asked), { text: "Angebot morgen #kunde Anna", lost: ["@anna"] });
  assert.deepEqual(JSON.parse(instance.to("/api/ai/capture/improve")[0].body), asked, "pageId, text, today, locale – nothing else");
  assert.deepEqual(await client.captureImprove({ ...asked, device: true }), { device: { prompt: "angebot morgen #kunde @anna", instructions: "Korrigiere", maxTokens: 300, temperature: 0.1 } });
  assert.deepEqual(await client.captureImprove({ ...asked, answer: "Angebot: morgen #kunde @anna" }), { text: "Angebot: morgen #kunde @anna", lost: [] });
  assert.equal(JSON.parse(instance.to("/api/ai/capture/improve").at(-1).body).answer, "Angebot: morgen #kunde @anna");
  await assert.rejects(client.captureImprove({ ...asked, pageId: "../x" }), (e) => e.kind === "no-inbox", "only a page id");
  instance.state.status["/api/ai/capture/improve"] = 403;
  await assert.rejects(client.captureImprove(asked), (e) => e.kind === "rejected" && e.detail === "forced 403", "AI off for this page: the instance's words");
  delete instance.state.status["/api/ai/capture/improve"];
  // 409 of a key still running: again shortly.
  instance.state.status["/api/capture/save"] = 409;
  await assert.rejects(client.captureSave(json), (e) => e.kind === "rejected" && e.status === 409);
  delete instance.state.status["/api/capture/save"];
  // "+ Eigenschaft" (Flowplan #821): the target's properties, checked – known
  // types only –, the members for a person, a relation's records by title.
  const offered = fieldRules.cleanFields(await client.captureFields("inbox"));
  assert.deepEqual(offered.fields.map((f) => [f.name, f.type]), [["Projekt", "relation"], ["Priorität", "select"], ["Zuständig", "person"], ["Budget", "number"], ["Erledigt", "checkbox"], ["Tags", "multiselect"]], "no formula");
  assert.deepEqual(offered.fields[0], { id: "proj", name: "Projekt", type: "relation", multiple: true, database: "Projekte" });
  assert.deepEqual(offered.members, [{ id: ANNA, name: "Anna Schmidt" }]);
  // What the instance's shorthand takes as a "#tag" travels along.
  assert.equal(offered.fields[1].shorthand, "priority");
  assert.deepEqual(offered.shorthand, { tags: ["tags"], options: 200 });
  assert.equal(instance.to("/api/capture/fields")[0].query.target, "inbox");
  assert.deepEqual(fieldRules.cleanFields(await client.captureFields(PAGE)), { fields: [], members: [] }, "a page has none");
  assert.deepEqual(fieldRules.cleanRecords(await client.captureRecords("inbox", "proj", "hojkant")), [{ id: HOJKANT, title: "094 - Højkant" }]);
  assert.deepEqual(instance.to("/api/capture/records")[0].query, { target: "inbox", field: "proj", q: "hojkant" });
  assert.deepEqual(fieldRules.cleanRecords({ records: [{ id: "../x", title: "x" }, { id: HOJKANT, title: "a\u0000b" }] }), [{ id: HOJKANT, title: "a b" }]);
  assert.equal(fieldRules.cleanFields(null), null);
  assert.equal(fieldRules.cleanFields({ fields: "x" }), null);
  // `shorthand`: only known uses on selects, only tag properties that are listed.
  const marked = fieldRules.cleanFields({
    fields: [
      { id: "a", name: "A", type: "select", options: ["x"], shorthand: "tag" },
      { id: "b", name: "B", type: "multiselect", options: ["y"], shorthand: "<b>" },
      { id: "c", name: "C", type: "select", options: ["z"], shorthand: null },
      { id: "d", name: "D", type: "text", shorthand: "tag" },
    ],
    shorthandTags: ["a", "b", "c", "d", "zz", 7, "a"],
    shorthandOptions: 9999,
  });
  assert.deepEqual(marked.fields.map((f) => f.shorthand), ["tag", undefined, null, undefined]);
  assert.deepEqual(marked.shorthand, { tags: ["a"], options: 500 });
  assert.equal(fieldRules.cleanFields({ fields: [], shorthandTags: [] }).shorthand.options, 200, "the parser's cap when none is said");
  assert.equal(fieldRules.cleanFields({ fields: [] }).shorthand, undefined, "an older instance");
  // "#" (Flowplan #1122): a page's preview names its headings, a database's none.
  const intoPage = await client.capturePreview({ targetId: PAGE, text: "Joggen #routinen-am-abend", today: "2026-10-26", literal: [] });
  assert.deepEqual(hashRules.cleanHeadings(intoPage.headings), HEADINGS);
  assert.deepEqual(intoPage.chips.map((c) => [c.kind, c.field?.name, c.label]), [["heading", "Unter", "Routinen am Abend"]]);
  assert.equal(hashRules.cleanHeadings((await client.capturePreview({ targetId: "inbox", text: "#", today: "2026-10-26", literal: [] })).headings), null, "a database: tags");
  assert.deepEqual(hashRules.tagItems(offered).map((i) => i.word), ["#Kunde", "#Intern", "#Rückruf-nötig"], "the tags of the inbox");
  // Values travel with the save.
  const withFields = queueRules.newItem({ fields: { targetId: "inbox", text: "Mit Projekt", today: "2026-10-26", fields: { proj: [HOJKANT], done: true } }, files: [] }, { profileId: "a1" });
  await client.captureSave(withFields);
  assert.deepEqual(instance.state.saved.at(-1).fields.fields, { proj: [HOJKANT], done: true });
  // An entry (flowplan#1930): found by title, appended to, from the queue with
  // its rowId – as JSON and as multipart.
  assert.deepEqual(targetRules.normalizeEntries(await client.captureEntries("hoj & kant")), []);
  assert.deepEqual(instance.to("/api/capture/entries").at(-1).query, { q: "hoj & kant" });
  assert.deepEqual(targetRules.normalizeEntries(await client.captureEntries("hojk")).map((e) => [e.pageId, e.rowId, e.name]), [[PROJECTS, HOJKANT, "094 - Højkant"]]);
  const intoEntry = await client.capturePreview({ targetId: PROJECTS, rowId: HOJKANT, text: "Joggen #ideen", today: "2026-10-26", literal: [] });
  assert.deepEqual(intoEntry.target, { id: PROJECTS, kind: "entry", rowId: HOJKANT });
  assert.deepEqual(hashRules.cleanHeadings(intoEntry.headings), HEADINGS);
  const entryFields = { targetId: PROJECTS, rowId: HOJKANT, text: "Farbe kaufen", task: true, today: "2026-10-26" };
  for (const files of [[], [{ name: "a.png", type: "image/png", data: PNG.toString("base64") }]]) {
    let queue = queueRules.enqueue([], queueRules.newItem({ fields: entryFields, files }, { profileId: "a1", target: "094 - Højkant" }));
    // Not reachable once, kept on disk, sent later: the rowId is still there.
    queue = queueRules.wakeUp(JSON.parse(JSON.stringify(queueRules.afterFailure(queue, queue[0].id, { kind: "offline" }))));
    const { sent } = await queueRules.drain(queue, (i) => client.captureSave(i));
    assert.equal(instance.state.saved.at(-1).fields.rowId, HOJKANT);
    assert.deepEqual([sent[0].result.kind, sent[0].result.pageId, sent[0].result.rowId, sent[0].result.target], ["append", PROJECTS, HOJKANT, "094 - Højkant"]);
  }
  instance.state.entries = null;
  assert.equal(await client.captureEntries("hojk"), null, "an instance before 0.17.1");
  instance.state.status["/api/capture/entries"] = 500;
  await assert.rejects(client.captureEntries("hojk"), (e) => e.kind === "server", "a failure is not an older instance");
  delete instance.state.status["/api/capture/entries"];
  instance.state.legacy = true;
  assert.equal(await client.captureTargets(), null, "an older instance: only the inbox");
  assert.equal(await client.captureFields("inbox"), null, "an older instance: no \"+ Eigenschaft\"");
  await instance.stop();
  await assert.rejects(client.captureSave(json), (e) => e.kind === "offline" && queueRules.retryable(e));
  console.log("✔ Schnell erfassen gegen die Instanz");
}
// "#" in quick capture (Flowplan #1122, capture-hash.js): the token at the
// caret, the headings or tags that fit as the instance compares them, the
// word that replaces it.
{
  const h = hashRules;
  // Compared as the instance does: case, accents, "-"/"_" and spaces aside.
  assert.equal(h.norm("Été_2026-Plan"), "ete 2026 plan");
  assert.equal(h.norm("Højkant ß"), "hojkant ss");
  // The token: the "#word" the caret is in, after a space, "(", "," or ";" or at the start.
  assert.deepEqual(h.hashToken("Joggen #rou", 11), { start: 7, end: 11, query: "rou", firstLine: true });
  assert.deepEqual(h.hashToken("#", 1), { start: 0, end: 1, query: "", firstLine: true });
  assert.deepEqual(h.hashToken("a #rou-ti x", 5), { start: 2, end: 9, query: "ro", firstLine: true }, "the caret inside: the whole word goes");
  assert.deepEqual(h.hashToken("(#x", 3), { start: 1, end: 3, query: "x", firstLine: true });
  assert.equal(h.hashToken("a#rou", 5), null, "inside a word: no tag");
  assert.equal(h.hashToken("Joggen rou", 10), null);
  assert.equal(h.hashToken("Joggen #rou x", 13), null, "behind the word: none");
  assert.equal(h.hashToken("##x", 3), null);
  assert.equal(h.hashToken("#-x", 3), null);
  assert.equal(h.hashToken("x", 0), null);
  assert.equal(h.hashToken("Titel\nmehr #ro", 14).firstLine, false);
  // The word the instance reads as the heading.
  assert.equal(h.hashWord("Morning routines"), "#Morning-routines");
  assert.equal(h.hashWord("Ideen & Notizen"), "#Ideen-Notizen");
  assert.equal(h.hashWord("Été 2026"), "#Été-2026");
  assert.equal(h.hashWord("  (Entwurf) "), "#Entwurf");
  assert.equal(h.hashWord("2026"), null, "only digits: an issue number");
  assert.equal(h.hashWord("…"), null);
  // Headings from the preview: plain text, bounded; null for an older instance.
  assert.equal(h.cleanHeadings(undefined), null);
  assert.equal(h.cleanHeadings("x"), null);
  assert.deepEqual(h.cleanHeadings(["A\u0000b", "A b", "", 3, "  c  ", "x".repeat(300)]), ["A b", "c", "x".repeat(200)]);
  assert.equal(h.cleanHeadings(Array.from({ length: 500 }, (_, i) => `H${i}`)).length, 200);
  // Filtering: a part of the name, the start first; without spaces too.
  const items = h.headingItems(HEADINGS);
  const words = (q) => h.filterSuggestions(items, q).map((i) => i.label);
  assert.deepEqual(words("rou"), ["Routinen am Abend", "Routine-Check", "Morning routines"]);
  assert.deepEqual(words("ROUTINEN"), ["Routinen am Abend"]);
  assert.deepEqual(words("morning-rou"), ["Morning routines"]);
  assert.deepEqual(words("morningrou"), ["Morning routines"], "without spaces");
  assert.deepEqual(words("ete"), ["Été 2026"], "accents aside");
  assert.deepEqual(words("routine_check"), ["Routine-Check"]);
  assert.deepEqual(words("xyz"), []);
  assert.equal(words("").length, HEADINGS.length);
  assert.deepEqual(h.headingItems(["Plan", "plan", "2026", "Été"]).map((i) => i.word), ["#Plan", "#Été"], "once each; none for digits");
  // What the list shows: headings in the first line only, tags anywhere.
  assert.deepEqual(h.suggestionsFor({ text: "Joggen #rou", caret: 11, headings: HEADINGS }).items.map((i) => i.word), ["#Routinen-am-Abend", "#Routine-Check", "#Morning-routines"]);
  assert.equal(h.suggestionsFor({ text: "Joggen #rou", caret: 11, headings: HEADINGS }).kind, "heading");
  assert.equal(h.suggestionsFor({ text: "Titel\n#rou", caret: 10, headings: HEADINGS }), null, "a heading only in the first line");
  assert.equal(h.suggestionsFor({ text: "Joggen #rou", caret: 11, headings: null, fieldInfo: null }), null, "an older instance or offline: nothing");
  assert.equal(h.suggestionsFor({ text: "Joggen #rou", caret: 11, headings: [] }), null, "a page without headings");
  assert.equal(h.suggestionsFor({ text: "#Routine-Check", caret: 14, headings: HEADINGS }), null, "typed exactly: no list");
  assert.equal(h.suggestionsFor({ text: "Neu #routine_check", caret: 18, headings: HEADINGS }), null, "typed as the instance reads it: no list");
  assert.equal(h.suggestionsFor({ text: "Neu #routine", caret: 12, headings: HEADINGS }).items.length, 3, "more than one: the list");
  const fieldInfo = {
    fields: [
      { id: "prio", name: "Priorität", type: "select", options: ["Hoch", "Niedrig"] },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Kunde"] },
      { id: "area", name: "Bereich", type: "multiselect", options: ["Vertrieb"] },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Rückruf nötig", "1234"] },
      { id: "n", name: "Zahl", type: "number" },
    ],
  };
  assert.deepEqual(h.tagItems(fieldInfo).map((i) => [i.word, i.sub]), [["#Kunde", "Tags"], ["#Rückruf-nötig", "Tags"], ["#Vertrieb", "Bereich"], ["#Offen", "Status"]], "an older instance: multi-selects named like tags first, never the priority");
  // An instance that says which properties its shorthand takes as tags:
  // exactly those, in its order, only the options it matches – a select
  // that is the priority by its options ("Stufe") is never suggested.
  const said = {
    fields: [
      { id: "level", name: "Stufe", type: "select", options: ["Hoch", "Niedrig"], shorthand: "priority" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Kunde"], shorthand: "tag" },
      { id: "area", name: "Bereich", type: "multiselect", options: ["Vertrieb"], shorthand: "tag" },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Rückruf nötig", "Spät"], shorthand: "tag" },
      { id: "n", name: "Zahl", type: "number" },
    ],
    shorthand: { tags: ["tags", "area", "status"], options: 2 },
  };
  assert.ok(h.tagItems({ ...said, shorthand: undefined }).some((i) => i.word === "#Hoch"), "the old guess would offer the priority");
  assert.deepEqual(h.tagItems(said).map((i) => [i.word, i.sub]), [["#Kunde", "Tags"], ["#Rückruf-nötig", "Tags"], ["#Vertrieb", "Bereich"], ["#Offen", "Status"]], "the instance's tag properties, its order and cap");
  assert.equal(h.suggestionsFor({ text: "x #spä", caret: 6, headings: null, fieldInfo: said }), null, "past the cap: not offered");
  assert.equal(h.suggestionsFor({ text: "x #hoc", caret: 6, headings: null, fieldInfo: said }), null, "the priority: not offered");
  assert.equal(h.tagItems({ ...said, shorthand: { tags: [], options: 200 } }).length, 0, "no tag properties: nothing");
  const tags = h.suggestionsFor({ text: "Anruf\nmorgen #rü", caret: 16, headings: null, fieldInfo });
  assert.equal(tags.kind, "tag");
  assert.deepEqual(tags.items.map((i) => i.label), ["Rückruf nötig"], "tags in any line");
  // Picked: the typed part replaced, a space after it, the caret behind.
  assert.deepEqual(h.applySuggestion("Joggen #rou", { start: 7, end: 11 }, "#Routinen-am-Abend"), { text: "Joggen #Routinen-am-Abend ", caret: 26 });
  assert.deepEqual(h.applySuggestion("a #ro-ti x", { start: 2, end: 8 }, "#Routine-Check"), { text: "a #Routine-Check x", caret: 17 });
  assert.deepEqual(h.applySuggestion("#r\nmehr", { start: 0, end: 2 }, "#Ideen"), { text: "#Ideen\nmehr", caret: 7 });
  console.log("✔ Schnell erfassen: „#“ schlägt Überschriften und Tags vor");
}
// Passkeys (#165): in the window on Windows (Windows Hello), in the browser
// on macOS and Linux; FLOWPLAN_PASSKEYS decides instead. Several passkeys:
// one picked, only for the instance.
{
  assert.equal(passkeyWay({ platform: "win32", env: {} }), "window");
  assert.equal(passkeyWay({ platform: "darwin", env: {} }), "browser");
  assert.equal(passkeyWay({ platform: "linux", env: {} }), "browser");
  assert.equal(passkeyWay({ platform: "linux", env: { FLOWPLAN_PASSKEYS: "Window" } }), "window");
  assert.equal(passkeyWay({ platform: "win32", env: { FLOWPLAN_PASSKEYS: "browser" } }), "browser");
  assert.equal(passkeyWay({ platform: "win32", env: { FLOWPLAN_PASSKEYS: "elsewhere" } }), "window", "anything else: the platform decides");
  // "Passkey hinzufügen" in the default browser (the iCloud Keychain): on macOS.
  assert.equal(passkeyLinkOffered({ platform: "darwin", env: {} }), true);
  assert.equal(passkeyLinkOffered({ platform: "win32", env: {} }), false);
  assert.equal(passkeyLinkOffered({ platform: "linux", env: {} }), false);
  assert.equal(passkeyLinkOffered({ platform: "linux", env: { FLOWPLAN_PASSKEY_LINK: "1" } }), true);
  assert.equal(passkeyLinkOffered({ platform: "darwin", env: { FLOWPLAN_PASSKEY_LINK: "0" } }), false);
  const accounts = [{ credentialId: "one", name: "alex@example.org" }, { credentialId: "two", displayName: "Alex" }, { credentialId: "three" }, { name: "no id" }];
  const asked = [];
  const ask = (answer) => async (labels) => (asked.push(labels), answer);
  assert.equal(await chooseWebAuthnAccount({ accounts }, { allowed: true, ask: ask(1) }), "two");
  assert.deepEqual(asked.pop(), ["alex@example.org", "Alex", t("passkey.unnamed")]);
  assert.equal(await chooseWebAuthnAccount({ accounts }, { allowed: true, ask: ask(-1) }), null, "cancelled");
  assert.equal(await chooseWebAuthnAccount({ accounts }, { allowed: true, ask: ask(7) }), null, "no such account");
  assert.equal(await chooseWebAuthnAccount({ accounts: accounts.slice(0, 1) }, { allowed: true, ask: ask(0) }), "one");
  assert.equal(await chooseWebAuthnAccount({ accounts }, { allowed: false, ask: ask(0) }), null, "another site");
  assert.equal(await chooseWebAuthnAccount({}, { allowed: true, ask: ask(0) }), null);
  assert.equal(asked.length, 2, "one passkey, another site, none: nothing asked");
  console.log("✔ Passkeys im Fenster (Windows) oder im Browser");
}
// Touch ID on macOS (#356): off until the release embeds a provisioning
// profile. Only a build whose build/update.json names the keychain group,
// on a Mac, where Electron took configureWebAuthn, signs in in the window.
{
  const group = "ABCDE12345.app.flowplan.desktop.webauthn";
  // The repository's own build info: no Touch ID (the workflow adds it).
  const repoInfo = JSON.parse(readFileSync(new URL("../build/update.json", import.meta.url), "utf8"));
  assert.equal(repoInfo.touchID, undefined, "build/update.json in the repository names no keychain group");
  assert.equal(touchIdGroup(repoInfo), null);
  assert.equal(touchIdGroup({ touchID: group }), group);
  for (const bad of [undefined, null, "", true, "ABCDE12345.app.flowplan.desktop", "abcde12345.app.flowplan.desktop.webauthn", "ABCDE12345.com.example.webauthn", `${group}\n`])
    assert.equal(touchIdGroup({ touchID: bad }), null, `not a keychain group: ${JSON.stringify(bad)}`);
  assert.equal(touchIdGroup(null), null);

  const fakeApp = (fails) => {
    const calls = [];
    return { calls, configureWebAuthn: (options) => { calls.push(options); if (fails) throw new Error("no entitlement"); } };
  };
  // Not entitled, not a Mac, no such API: nothing is called, the browser stays.
  for (const [platform, info] of [["darwin", repoInfo], ["darwin", {}], ["linux", { touchID: group }], ["win32", { touchID: group }]]) {
    const mac = fakeApp(false);
    assert.equal(enableTouchId({ app: mac, platform, info, promptReason: "use your passkey for $1" }), false, `${platform} ${JSON.stringify(info)}`);
    assert.deepEqual(mac.calls, [], `${platform}: configureWebAuthn not called`);
    assert.equal(passkeyWay({ platform: "darwin", env: {} }), "browser");
  }
  assert.equal(enableTouchId({ app: {}, platform: "darwin", info: { touchID: group } }), false, "an Electron without configureWebAuthn");
  // Entitled Mac: configured with the group and the prompt, remembered.
  const mac = fakeApp(false);
  assert.equal(enableTouchId({ app: mac, platform: "darwin", info: { touchID: group }, promptReason: "use your passkey for $1" }), true);
  assert.deepEqual(mac.calls, [{ touchID: { keychainAccessGroup: group, promptReason: "use your passkey for $1" } }]);
  assert.equal(passkeyWay({ platform: "darwin", env: {} }), "window", "Touch ID on: the window");
  assert.equal(passkeyWay({ platform: "linux", env: {} }), "browser", "Linux unchanged");
  assert.equal(passkeyWay({ platform: "win32", env: {} }), "window", "Windows unchanged");
  assert.equal(passkeyWay({ platform: "darwin", env: { FLOWPLAN_PASSKEYS: "browser" } }), "browser", "the override still wins");
  // configureWebAuthn throws (e.g. the entitlement missing): the browser.
  const refusing = fakeApp(true);
  const warn = console.warn;
  console.warn = () => {};
  assert.equal(enableTouchId({ app: refusing, platform: "darwin", info: { touchID: group }, promptReason: "x" }), false);
  console.warn = warn;
  assert.equal(refusing.calls.length, 1);
  assert.equal(passkeyWay({ platform: "darwin", env: {} }), "browser", "failed: the browser, as before");
  assert.equal(passkeyWay({ platform: "darwin", env: {}, touchID: true }), "window");
  assert.equal(passkeyWay({ platform: "darwin", env: {}, touchID: false }), "browser");
  assert.equal(passkeyWay({ platform: "darwin", env: { FLOWPLAN_PASSKEYS: "window" }, touchID: false }), "window", "the override on a Mac");
  // The prompt: a lowercase fragment with the relying party, in every language.
  for (const lang of strings.LOCALES) {
    strings.setLocale(lang);
    const reason = strings.t("passkey.touchIdReason");
    assert.match(reason, /\$1/, `${lang}: names the host`);
    assert.doesNotMatch(reason, /[.。]$/, `${lang}: no final period`);
  }
  strings.setLocale("en");

  // The release workflow's part (scripts/touchid.mjs): the profile checked,
  // the entitlements of the main app, the keychain group in the build info.
  const touchid = await import("../scripts/touchid.mjs");
  const team = "ABCDE12345";
  assert.equal(touchid.keychainGroup(team), group);
  const profile = { "com.apple.application-identifier": `${team}.app.flowplan.desktop`, "com.apple.developer.team-identifier": team, "keychain-access-groups": [`${team}.*`] };
  assert.deepEqual(touchid.profileProblems(profile, team), []);
  assert.deepEqual(touchid.profileProblems({ ...profile, "keychain-access-groups": [group] }, team), []);
  assert.equal(touchid.profileProblems({ ...profile, "keychain-access-groups": undefined }, team).length, 1, "no Keychain Sharing");
  assert.equal(touchid.profileProblems({ ...profile, "keychain-access-groups": ["OTHER12345.*"] }, team).length, 1, "another team's group");
  assert.equal(touchid.profileProblems({ ...profile, "com.apple.application-identifier": `${team}.com.example.app` }, team).length, 1, "another App ID");
  assert.equal(touchid.profileProblems({ ...profile, "com.apple.developer.team-identifier": "OTHER12345" }, team).length, 1, "another team");
  assert.equal(touchid.profileProblems(profile, "").length, 1, "no team id");
  const base = readFileSync(new URL("../build/entitlements.mac.plist", import.meta.url), "utf8");
  assert.doesNotMatch(base, /keychain-access-groups|application-identifier|team-identifier/, "the default entitlements: no Touch ID");
  const entitled = touchid.touchIdEntitlements(base, team);
  assert.ok(entitled.startsWith(base.slice(0, base.lastIndexOf("  </dict>"))), "the base entitlements kept");
  assert.match(entitled, new RegExp(`<key>keychain-access-groups</key>\\s*<array>\\s*<string>${group.replace(/\./g, "\\.")}</string>\\s*</array>`));
  assert.match(entitled, new RegExp(`<key>com\\.apple\\.application-identifier</key>\\s*<string>${team}\\.app\\.flowplan\\.desktop</string>`));
  assert.match(entitled, new RegExp(`<key>com\\.apple\\.developer\\.team-identifier</key>\\s*<string>${team}</string>`));
  assert.match(entitled, /<\/dict>\s*<\/plist>\s*$/);
  assert.throws(() => touchid.touchIdEntitlements(entitled, team), /already/);
  assert.throws(() => touchid.touchIdEntitlements(base, "not a team"));
  if (process.platform === "darwin") execFileSync("plutil", ["-lint", "-"], { input: entitled });
  assert.deepEqual(touchid.withTouchId({ macSigned: true }, team), { macSigned: true, touchID: group });
  assert.equal(touchIdGroup(touchid.withTouchId({ macSigned: true }, team)), group, "what the workflow writes is what the app reads");
  // The workflow: the profile and these entitlements only with the secret.
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /if \[ -z "\$SECRET_MAC_PROVISIONING_PROFILE" \]; then[\s\S]*?exit 0/, "without the secret: nothing");
  assert.match(workflow, /if \[ "\$RUNNER_OS" = macOS \] && \[ -n "\$\{TOUCHID_PROFILE:-\}" \]; then/, "the profile only when prepared");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(pkg.build.mac.provisioningProfile, undefined, "no profile in package.json");
  assert.equal(pkg.build.mac.entitlementsInherit, "build/entitlements.mac.plist", "the helpers keep the default entitlements");
  assert.ok(!pkg.build.files.some((f) => f.startsWith("scripts")), "the build script stays out of the app");
  console.log("✔ Touch ID für Passkeys nur mit Provisioning-Profil");
}
// The window's browser cache (#182): cleared once after an update of the
// app, and when the instance's page asks – HTTP and code cache only, never
// the sign-in or the offline copy, at most once a minute per session.
{
  const webCache = require("../web-cache.js");
  assert.equal(webCache.clearOnStart({}, "1.3.5"), true, "first start with it");
  assert.equal(webCache.clearOnStart({ webCacheVersion: "1.3.4" }, "1.3.5"), true, "after an update");
  assert.equal(webCache.clearOnStart({ webCacheVersion: "1.3.5" }, "1.3.5"), false, "the same version: kept");
  assert.equal(webCache.clearOnStart(null, ""), false);
  const calls = [];
  const ses = {
    clearCache: async () => calls.push("cache"),
    clearCodeCaches: async (options) => calls.push(["code", options]),
    clearStorageData: async () => calls.push("storage"),
  };
  assert.equal(await webCache.clearWebCache(ses), true);
  assert.deepEqual(calls, ["cache", ["code", {}]], "storage, cookies and the offline copy stay");
  // A failing or hanging clear never holds up the window.
  assert.equal(await webCache.clearWebCache({ clearCache: async () => { throw new Error("busy"); } }), true);
  assert.equal(await webCache.clearWebCache({ clearCache: () => new Promise(() => {}) }, 20), false);
  let now = 0;
  const allowed = webCache.createLimiter(60_000, () => now);
  const a = {}, b = {};
  assert.equal(allowed(a), true);
  assert.equal(allowed(a), false, "again within a minute");
  assert.equal(allowed(b), true, "another session");
  now = 61_000;
  assert.equal(allowed(a), true);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.build.files.includes("web-cache.js"), "packaged");
  console.log("✔ Browser-Zwischenspeicher nach Updates");
}
// System audio for meeting notes (#199, system-audio.js): what each
// computer offers, arming once for ten seconds, the answer to the armed
// request.
{
  const cap = (platform, version, status, soundServer = false) => {
    const proc = { platform, getSystemVersion: () => version };
    const os = { release: () => version };
    const systemPreferences = { getMediaAccessStatus: (what) => (what === "screen" ? status : "granted") };
    return systemAudio.currentCapability({ proc, os, systemPreferences, soundServer: () => soundServer });
  };
  assert.deepEqual(cap("win32", "10.0.19045"), { supported: true, platform: "win32" }, "Windows 10: WASAPI loopback");
  assert.deepEqual(cap("win32", "10.0.22631"), { supported: true, platform: "win32" }, "Windows 11");
  assert.deepEqual(cap("win32", "6.3.9600"), { supported: false, platform: "win32", reason: "os-version" }, "Windows 8.1");
  assert.deepEqual(cap("darwin", "15.1.0", "granted"), { supported: true, platform: "darwin", needsPermission: false });
  assert.deepEqual(cap("darwin", "14.2.1", "denied"), { supported: true, platform: "darwin", needsPermission: true });
  assert.deepEqual(cap("darwin", "13.0.0", "not-determined"), { supported: true, platform: "darwin", needsPermission: true }, "macOS 13: ScreenCaptureKit");
  assert.deepEqual(cap("darwin", "12.7.6", "granted"), { supported: false, platform: "darwin", reason: "os-version" }, "macOS 12 has no loopback");
  assert.deepEqual(cap("linux", "6.8.0", undefined, true), { supported: true, platform: "linux" }, "Linux with a PulseAudio server (PipeWire's too)");
  assert.deepEqual(cap("linux", "6.8.0"), { supported: false, platform: "linux", reason: "no-sound-server" }, "Linux without one (ALSA or JACK only)");
  // Where the server is: PULSE_SERVER, else $XDG_RUNTIME_DIR/pulse/native.
  const pulse = (env, ...present) => systemAudio.pulseServerPresent({ env, exists: (path) => present.includes(path) });
  assert.equal(pulse({ XDG_RUNTIME_DIR: "/run/user/1000" }, "/run/user/1000/pulse/native"), true);
  assert.equal(pulse({ XDG_RUNTIME_DIR: "/run/user/1000" }), false);
  assert.equal(pulse({}), false, "no runtime dir");
  assert.equal(pulse({ PULSE_SERVER: "unix:/tmp/pa.sock" }, "/tmp/pa.sock"), true);
  assert.equal(pulse({ PULSE_SERVER: "unix:/tmp/pa.sock", XDG_RUNTIME_DIR: "/run/user/1000" }, "/run/user/1000/pulse/native"), false, "PULSE_SERVER wins");
  assert.equal(pulse({ PULSE_SERVER: "tcp:audio.lan:4713" }), true, "a network server: Chromium tries");
  const frame = { processId: 1, routingId: 2 };
  assert.deepEqual(systemAudio.frameAnswer(frame), { video: frame, audio: "loopback" }, "Linux: the frame is the video, no picker");
  assert.equal(systemAudio.frameAnswer(null), null);
  assert.deepEqual(cap("freebsd", "14.0"), { supported: false, platform: "freebsd", reason: "platform" });
  // The real process of this test run (Linux in CI).
  const here = systemAudio.currentCapability({ systemPreferences: { getMediaAccessStatus: () => "granted" } });
  assert.equal(here.platform, process.platform);
  // What armSystemAudio() answers.
  assert.deepEqual(systemAudio.armVerdict(cap("win32", "10.0.19045")), { ok: true });
  assert.deepEqual(systemAudio.armVerdict(cap("darwin", "14.5", "granted"), { screenVerdict: "ok" }), { ok: true });
  assert.deepEqual(systemAudio.armVerdict(cap("darwin", "14.5", "not-determined"), { screenVerdict: "ok" }), { ok: true }, "the system asks itself");
  assert.deepEqual(systemAudio.armVerdict(cap("darwin", "14.5", "denied"), { screenVerdict: "denied" }), { ok: false, reason: "permission" });
  assert.deepEqual(systemAudio.armVerdict(cap("darwin", "12.6", "granted")), { ok: false, reason: "os-version" });
  assert.deepEqual(systemAudio.armVerdict(cap("linux", "6.8.0", undefined, true)), { ok: true });
  assert.deepEqual(systemAudio.armVerdict(cap("linux", "6.8.0")), { ok: false, reason: "no-sound-server" });
  assert.deepEqual(systemAudio.armVerdict(cap("freebsd", "14.0")), { ok: false, reason: "platform" });
  assert.deepEqual(systemAudio.armVerdict(null), { ok: false, reason: "platform" });
  // Armed per window (webContents id), taken once, ten seconds.
  let now = 1000;
  const arming = systemAudio.createArming({ now: () => now });
  assert.equal(systemAudio.ARM_MS, 10_000);
  assert.equal(arming.isArmed(7), false, "unarmed");
  assert.equal(arming.take(7), false);
  arming.arm(7);
  assert.equal(arming.isArmed(8), false, "another window is not armed");
  assert.equal(arming.isArmed(7), true, "the permission request does not take it");
  assert.equal(arming.isArmed(7), true);
  assert.equal(arming.take(7), true, "the armed request");
  assert.equal(arming.take(7), false, "once: the next one is not");
  assert.equal(arming.isArmed(7), false);
  arming.arm(7);
  now += 9_999;
  assert.equal(arming.isArmed(7), true, "within ten seconds");
  now += 1;
  assert.equal(arming.take(7), false, "expired");
  arming.arm(9);
  arming.clear(9);
  assert.equal(arming.take(9), false, "a closed window");
  arming.arm(1);
  now += 20_000;
  arming.arm(2);
  assert.equal(arming.size(), 1, "expired entries go");
  // The answer: the window's screen (or the first) with loopback audio.
  const sources = [{ id: "screen:1:0", display_id: "1" }, { id: "screen:2:0", display_id: "2" }];
  assert.deepEqual(systemAudio.displayMediaAnswer(sources, 2), { video: sources[1], audio: "loopback" });
  assert.deepEqual(systemAudio.displayMediaAnswer(sources, 5), { video: sources[0], audio: "loopback" });
  assert.deepEqual(systemAudio.displayMediaAnswer(sources), { video: sources[0], audio: "loopback" });
  assert.equal(systemAudio.displayMediaAnswer([], 1), null, "no screen: refused");
  assert.equal(systemAudio.displayMediaAnswer(undefined), null);
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.build.files.includes("system-audio.js"), "packaged");
  console.log("✔ Systemton für Besprechungsnotizen");
}
// Where the app keeps its data (data-folder.js, #7): the choice in a file
// outside the chosen folder (next to the executable for the portable
// target), a missing folder reported, the checks before a move (writable,
// empty or Flowplan's, room), the mover's start (the old folder's lock, a
// throwaway profile), the async copy with its progress, checked and undone
// on failure or cancel, the old copy removed only after a start from the new
// folder.
{
  const dataFolder = require("../data-folder.js");
  const fs = require("node:fs");
  const path = require("node:path");
  const base = mkdtempSync(join(tmpdir(), "flowplan-data-"));
  const make = (...parts) => {
    const dir = join(base, ...parts);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const put = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  // A Flowplan data folder as the app leaves it.
  const fill = (dir) => {
    put(join(dir, "config.json"), JSON.stringify({ profiles: [{ id: "a1", server: "https://flowplan.example" }] }));
    put(join(dir, "Local State"), '{"os_crypt":{"encrypted_key":"x"}}');
    put(join(dir, "device-keys", "a1.json"), '{"v":1,"encrypted":true,"data":"AAAA"}');
    put(join(dir, "Partitions", "profile-a1", "Service Worker", "CacheStorage", "offline", "copy.bin"), "x".repeat(5000));
    put(join(dir, "Partitions", "profile-a1", "IndexedDB", "db", "000003.log"), "y".repeat(300));
    put(join(dir, "Partitions", "profile-a1", "Cache", "Cache_Data", "data_1"), "z".repeat(9000));
    put(join(dir, "Code Cache", "js", "index"), "c".repeat(700));
    put(join(dir, "SingletonCookie"), "1");
    try {
      fs.symlinkSync("somewhere-1234", join(dir, "SingletonLock"));
    } catch {}
  };

  // Every file of a folder with a hash of its content (the file with the
  // choice left out): the old data must stay as it was.
  const snapshot = (dir) => {
    const out = {};
    const walk = (rel) => {
      for (const entry of fs.readdirSync(join(dir, rel), { withFileTypes: true })) {
        const r = join(rel, entry.name);
        if (!rel && entry.name.startsWith("data-location.json")) continue;
        if (entry.isDirectory()) walk(r);
        else if (entry.isFile()) out[r] = require("node:crypto").createHash("sha256").update(fs.readFileSync(join(dir, r))).digest("hex");
        else out[r] = "link";
      }
    };
    walk("");
    return out;
  };

  // The file with the choice: in the default folder; next to the executable
  // for electron-builder's portable target only (an absolute folder).
  assert.equal(dataFolder.locationFile({ defaultDir: "/home/a/.config/Flowplan", env: {} }), "/home/a/.config/Flowplan/data-location.json");
  assert.equal(dataFolder.locationFile({ defaultDir: "/home/a/.config/Flowplan", env: { PORTABLE_EXECUTABLE_DIR: "/media/stick/Flowplan" } }), "/media/stick/Flowplan/Flowplan-data-location.json");
  assert.equal(dataFolder.locationFile({ defaultDir: "/d", env: { PORTABLE_EXECUTABLE_DIR: "relative/dir" } }), "/d/data-location.json");
  assert.equal(dataFolder.locationFile({ defaultDir: "C:\\Users\\a\\AppData\\Roaming\\Flowplan", env: { PORTABLE_EXECUTABLE_DIR: "E:\\Apps" }, path: path.win32 }), "E:\\Apps\\Flowplan-data-location.json");

  // Parsed with care: anything odd counts as the default.
  const empty = { path: null, pending: null, cleanup: null, notice: null, scratch: null };
  for (const bad of [null, "x", [], 7, { path: "relative/dir" }, { path: 5 }, { pending: { mode: "delete", from: "/a", to: "/b" } }, { pending: { mode: "move", to: "/b" } }, { cleanup: { path: "/old", entries: ["../etc", "a/b", ""] } }])
    assert.deepEqual(dataFolder.parseLocation(bad), empty, JSON.stringify(bad));
  assert.deepEqual(dataFolder.parseLocation({ path: "D:\\Flowplan", extra: 1 }, path.win32), { path: "D:\\Flowplan", pending: null, cleanup: null, notice: null, scratch: null });
  assert.deepEqual(dataFolder.parseLocation({ pending: { mode: "move", from: "/a", to: "/b", toDefault: "yes" } }).pending, { mode: "move", from: "/a", to: "/b", toDefault: false });
  assert.deepEqual(dataFolder.parseLocation({ cleanup: { path: "/old", entries: ["config.json", "..", "Partitions"] } }).cleanup, { path: "/old", entries: ["config.json", "Partitions"] });
  const fileDir = make("file");
  const file = join(fileDir, "data-location.json");
  assert.deepEqual(dataFolder.readLocation(file, { fs }), empty, "no file: the default");
  put(file, "{not json");
  assert.deepEqual(dataFolder.readLocation(file, { fs }), empty, "a broken file: the default");
  dataFolder.writeLocation(file, { path: "/data/Flowplan" }, { fs });
  assert.equal(dataFolder.readLocation(file, { fs }).path, "/data/Flowplan");
  assert.deepEqual(fs.readdirSync(fileDir), ["data-location.json"], "no temporary file left");
  dataFolder.writeLocation(file, { path: null }, { fs });
  assert.ok(!existsSync(file), "back to the default: the file goes");

  // Which folder a start uses; a missing one is said, not replaced quietly.
  const there = make("there");
  assert.deepEqual(dataFolder.resolve({ defaultDir: "/def", location: empty, fs }), { dir: "/def", custom: false, missing: null });
  assert.deepEqual(dataFolder.resolve({ defaultDir: "/def", location: { ...empty, path: there }, fs }), { dir: there, custom: true, missing: null });
  assert.deepEqual(dataFolder.resolve({ defaultDir: "/def", location: { ...empty, path: join(base, "unplugged") }, fs }), { dir: "/def", custom: true, missing: join(base, "unplugged") });

  // What a move copies: no caches Chromium fills again, no locks, no links.
  const def = make("default");
  fill(def);
  put(join(def, "data-location.json"), "{}");
  const listed = (await dataFolder.listData(def, { fs })).files.map((f) => f.path.split(path.sep).join("/")).sort();
  assert.deepEqual(listed, ["Local State", "Partitions/profile-a1/IndexedDB/db/000003.log", "Partitions/profile-a1/Service Worker/CacheStorage/offline/copy.bin", "config.json", "device-keys/a1.json"]);
  const needed = (await dataFolder.listData(def, { fs })).bytes;
  assert.ok(needed > 5300 && needed < 6000, "the size without the caches");

  // The checks before a move.
  const plan = (target, extra = {}) => dataFolder.planMove({ from: def, target, defaultDir: def, fs, home: join(base, "home"), ...extra });
  assert.equal((await plan(def)).reason, "same");
  assert.equal((await plan(make("default", "inner"))).reason, "inside", "inside the current folder");
  fs.rmSync(join(def, "inner"), { recursive: true });
  assert.equal((await plan(base)).reason, "inside", "around the current folder");
  assert.equal((await plan(path.parse(base).root)).reason, "root");
  const custom = make("custom");
  fill(custom);
  assert.equal((await dataFolder.planMove({ from: custom, target: make("default", "sub"), defaultDir: def, fs })).reason, "inside", "inside the default folder (which keeps the choice)");
  fs.rmSync(join(def, "sub"), { recursive: true });
  assert.equal((await dataFolder.planMove({ from: custom, target: "/", defaultDir: def, fs })).reason, "root", "never a drive's root");
  assert.equal((await dataFolder.planMove({ from: custom, target: "D:\\", defaultDir: "C:\\Users\\a\\AppData\\Roaming\\Flowplan", fs, path: path.win32, platform: "win32" })).reason, "root");
  assert.equal((await dataFolder.planMove({ from: custom, target: make("home"), defaultDir: def, fs, home: join(base, "home") })).reason, "root", "never the home folder");
  assert.equal((await plan(join(base, "nope"))).reason, "not-folder");
  assert.equal((await plan("relative")).reason, "not-folder");
  const busy = make("busy");
  put(join(busy, "holiday.jpg"), "photo");
  assert.equal((await plan(busy)).reason, "not-empty", "a folder with other files");
  const target = make("target");
  put(join(target, ".DS_Store"), "");
  put(join(target, "desktop.ini"), "");
  const ok = await plan(target);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.kind, "move");
  assert.equal(ok.needed, needed);
  assert.equal(typeof ok.free, "number");
  assert.deepEqual(await plan(custom), { ok: true, kind: "switch", to: custom }, "an earlier Flowplan data folder: used as it is");
  // Room for the data and a margin; writable.
  const tight = { ...fs, statfsSync: () => ({ bavail: needed + 1000, bsize: 1 }) };
  assert.deepEqual(await plan(target, { fs: tight }), { ok: false, reason: "space", to: target, needed, free: needed + 1000 });
  const roomy = { ...fs, statfsSync: () => ({ bavail: 10 ** 12, bsize: 1 }) };
  assert.equal((await plan(target, { fs: roomy })).ok, true);
  const refuse = () => {
    throw Object.assign(new Error("EACCES"), { code: "EACCES" });
  };
  const readOnly = { ...fs, writeFileSync: refuse };
  assert.equal((await plan(target, { fs: readOnly })).reason, "not-writable");
  // Back to the default folder, which holds the choice alone.
  const back = await dataFolder.planMove({ from: custom, target: def, defaultDir: def, fs });
  assert.equal(back.kind, "switch", "the default folder still holds Flowplan data: offered as it is (asked first)");
  const def2 = make("default2");
  put(join(def2, "data-location.json"), "{}");
  assert.equal((await dataFolder.planMove({ from: custom, target: def2, defaultDir: def2, fs })).kind, "move");
  // What the settings write for the next start.
  assert.deepEqual(dataFolder.requestMove({ path: null, pending: null, cleanup: null }, ok, def, def), { path: null, pending: { mode: "move", from: def, to: target, toDefault: false }, cleanup: null });
  assert.equal(dataFolder.requestMove({ path: custom }, { kind: "move", to: def2 }, custom, def2).pending.toDefault, true);
  assert.equal(dataFolder.requestMove({}, { kind: "switch", to: custom }, def, def).pending.mode, "switch");

  // A fake app: the paths set and the single instance lock.
  const fakeApp = (defaultDir, { locked = false } = {}) => {
    const calls = [];
    return {
      calls,
      paths: {},
      getPath: () => defaultDir,
      setPath(name, value) {
        this.paths[name] = value;
        calls.push(`set ${name} ${value}`);
      },
      requestSingleInstanceLock: () => (calls.push("lock"), !locked),
      releaseSingleInstanceLock: () => calls.push("release"),
    };
  };

  // No choice: the default folder, nothing written.
  const plain = make("plain");
  let app = fakeApp(plain);
  let started = dataFolder.start({ app, fs, env: {} });
  assert.equal(started.dir, plain);
  assert.equal(app.paths.userData, plain);
  assert.equal(app.paths.sessionData, plain);
  assert.equal(started.missing, null);
  assert.ok(!existsSync(join(plain, "data-location.json")));
  // The chosen folder is missing: the default folder, and said so.
  put(join(plain, "data-location.json"), JSON.stringify({ path: join(base, "unplugged") }));
  started = dataFolder.start({ app: (app = fakeApp(plain)), fs, env: {} });
  assert.equal(started.dir, plain);
  assert.equal(started.missing, join(base, "unplugged"));
  assert.equal(dataFolder.readLocation(join(plain, "data-location.json"), { fs }).path, join(base, "unplugged"), "the choice stays for the next start");
  // Portable: the choice next to the executable.
  const exeDir = make("exe");
  put(join(exeDir, "Flowplan-data-location.json"), JSON.stringify({ path: there }));
  started = dataFolder.start({ app: (app = fakeApp(plain)), fs, env: { PORTABLE_EXECUTABLE_DIR: exeDir } });
  assert.equal(started.dir, there);
  assert.equal(app.paths.userData, there);

  // A move asked for: this start is the mover – no folder set, no lock yet.
  const moveFrom = make("move-default");
  fill(moveFrom);
  const moveTo = make("move-target");
  const locFile = join(moveFrom, "data-location.json");
  const scratchBase = make("tmp");
  dataFolder.writeLocation(locFile, { pending: { mode: "move", from: moveFrom, to: moveTo } }, { fs });
  started = dataFolder.start({ app: (app = fakeApp(moveFrom)), fs, env: {} });
  assert.deepEqual(started.move, { mode: "move", from: moveFrom, to: moveTo, toDefault: false });
  assert.deepEqual(app.calls, [], "the mover sets the folders itself");
  // Another copy of the app still uses the old folder: nothing copied, the
  // move waits.
  let begun = dataFolder.beginMove({ app: (app = fakeApp(moveFrom, { locked: true })), move: started.move, defaultDir: moveFrom, fs, tmpdir: scratchBase });
  assert.equal(begun.abort, true);
  assert.deepEqual(fs.readdirSync(scratchBase), [], "no throwaway folder");
  assert.deepEqual(fs.readdirSync(moveTo), []);
  assert.ok(dataFolder.readLocation(locFile, { fs }).pending, "the move waits for the next start");
  // The old folder's lock, then Chromium in a throwaway folder in the
  // system's temporary folder – never the real profile.
  begun = dataFolder.beginMove({ app: (app = fakeApp(moveFrom)), move: started.move, defaultDir: moveFrom, fs, tmpdir: scratchBase });
  assert.equal(begun.abort, false);
  assert.equal(path.dirname(begun.scratch), scratchBase);
  assert.match(path.basename(begun.scratch), /^flowplan-move-[A-Za-z0-9]{6}$/);
  assert.deepEqual(app.calls, ["lock", `set userData ${begun.scratch}`, `set sessionData ${begun.scratch}`], "the lock first, then the throwaway folder");
  // A chosen old folder: its own lock (the default folder's is another).
  const otherApp = fakeApp(moveFrom);
  const other = dataFolder.beginMove({ app: otherApp, move: { mode: "move", from: custom, to: moveTo }, defaultDir: moveFrom, fs, tmpdir: scratchBase });
  assert.deepEqual(otherApp.calls.slice(0, 3), [`set userData ${custom}`, `set sessionData ${custom}`, "lock"]);
  fs.rmSync(other.scratch, { recursive: true });
  // No throwaway folder possible: the lock released, the default folder again.
  const noTmpApp = fakeApp(moveFrom);
  assert.throws(() => dataFolder.beginMove({ app: noTmpApp, move: { mode: "move", from: custom, to: moveTo }, defaultDir: moveFrom, fs, tmpdir: join(base, "no-tmp") }));
  assert.deepEqual(noTmpApp.calls.slice(-3), ["release", `set userData ${moveFrom}`, `set sessionData ${moveFrom}`]);
  // The copy with its progress: after every file, then the check.
  const seen = [];
  const sourceBefore = snapshot(moveFrom);
  let moved = await dataFolder.moveData({ move: started.move, file: locFile, scratch: begun.scratch, fs, onProgress: (p) => seen.push(p) });
  assert.equal(moved.ok, true, JSON.stringify(moved));
  assert.deepEqual(seen[0], { phase: "copy", files: 0, totalFiles: 5, bytes: 0, totalBytes: needed });
  const lastCopy = seen.filter((p) => p.phase === "copy").at(-1);
  assert.deepEqual(lastCopy, { phase: "copy", files: 5, totalFiles: 5, bytes: needed, totalBytes: needed });
  assert.ok(seen.every((p, i) => i === 0 || p.bytes >= seen[i - 1].bytes), "the bytes only grow");
  assert.equal(seen.at(-1).phase, "verify", "then every copy is checked");
  assert.deepEqual(snapshot(moveFrom), sourceBefore, "the old data untouched");
  assert.equal(readFileSync(join(moveTo, "Partitions", "profile-a1", "Service Worker", "CacheStorage", "offline", "copy.bin"), "utf8"), "x".repeat(5000), "the offline copy moved");
  assert.equal(readFileSync(join(moveTo, "device-keys", "a1.json"), "utf8"), readFileSync(join(moveFrom, "device-keys", "a1.json"), "utf8"), "the encrypted key, byte for byte");
  assert.ok(existsSync(join(moveTo, "Local State")), "Local State (Windows keeps safeStorage's key there)");
  assert.ok(!existsSync(join(moveTo, "Code Cache")) && !existsSync(join(moveTo, "Partitions", "profile-a1", "Cache")), "no caches");
  assert.ok(!existsSync(join(moveTo, "SingletonCookie")) && !existsSync(join(moveTo, "data-location.json")), "no locks, not the choice");
  let saved = dataFolder.readLocation(locFile, { fs });
  assert.equal(saved.path, moveTo);
  assert.equal(saved.pending, null);
  assert.equal(saved.cleanup.path, moveFrom);
  assert.ok(saved.cleanup.entries.includes("config.json") && saved.cleanup.entries.includes("Code Cache") && !saved.cleanup.entries.includes("data-location.json"));
  assert.deepEqual(saved.notice, { kind: "moved", dir: moveTo }, "said by the next start");
  assert.equal(saved.scratch, begun.scratch, "removed by the next start");
  assert.ok(existsSync(join(moveFrom, "config.json")), "the old copy stays until the app ran from the new folder");
  // The start after the mover: the new folder, "moved" said once, the
  // throwaway folder handed on to be removed.
  started = dataFolder.start({ app: (app = fakeApp(moveFrom)), fs, env: {} });
  assert.equal(started.dir, moveTo);
  assert.equal(app.paths.userData, moveTo);
  assert.ok(!app.calls.includes("lock"), "no lock taken without a move");
  assert.deepEqual(started.notice, { kind: "moved", dir: moveTo });
  assert.equal(started.scratch, begun.scratch);
  saved = dataFolder.readLocation(locFile, { fs });
  assert.equal(saved.notice, null);
  assert.equal(saved.scratch, null);
  assert.equal(saved.cleanup.path, moveFrom, "the cleanup stays for later");
  started = dataFolder.start({ app: (app = fakeApp(moveFrom)), fs, env: {} });
  assert.equal(started.notice, null, "said once");
  assert.equal(started.scratch, null);
  // The throwaway folder: only one of the mover's name, right in the
  // temporary folder.
  assert.equal(await dataFolder.removeScratch(moveFrom, { fs, tmpdir: path.dirname(moveFrom) }), "kept", "not the mover's name");
  const lookalike = join(make("elsewhere"), path.basename(begun.scratch));
  fs.mkdirSync(lookalike);
  assert.equal(await dataFolder.removeScratch(lookalike, { fs, tmpdir: scratchBase }), "kept", "not in the temporary folder");
  assert.ok(existsSync(lookalike) && existsSync(moveFrom));
  assert.equal(await dataFolder.removeScratch(begun.scratch, { fs, tmpdir: scratchBase }), "removed");
  assert.ok(!existsSync(begun.scratch));
  // The old copy removed: only what the copy took; something the person put
  // there meanwhile stays, and so do the default folder and the choice.
  put(join(moveFrom, "notes.txt"), "mine");
  assert.equal(await dataFolder.removeOld(saved.cleanup, { current: moveTo, defaultDir: moveFrom, fs }), "removed");
  assert.deepEqual(fs.readdirSync(moveFrom).sort(), ["data-location.json", "notes.txt"]);
  // Refused: the current folder, one that is not Flowplan's.
  assert.equal(await dataFolder.removeOld({ path: moveTo, entries: ["config.json"] }, { current: moveTo, defaultDir: moveFrom, fs }), "kept");
  assert.equal(await dataFolder.removeOld({ path: busy, entries: ["holiday.jpg"] }, { current: moveTo, defaultDir: moveFrom, fs }), "kept");
  assert.ok(existsSync(join(busy, "holiday.jpg")));
  assert.equal(await dataFolder.removeOld({ path: join(base, "gone"), entries: ["config.json"] }, { current: moveTo, defaultDir: moveFrom, fs }), "removed", "already gone");

  // Back to the default folder: the choice goes, the custom folder too.
  dataFolder.writeLocation(locFile, { ...saved, cleanup: null, pending: { mode: "move", from: moveTo, to: moveFrom, toDefault: true } }, { fs });
  fs.rmSync(join(moveFrom, "notes.txt"));
  started = dataFolder.start({ app: (app = fakeApp(moveFrom)), fs, env: {} });
  assert.equal(started.move.toDefault, true);
  moved = await dataFolder.moveData({ move: started.move, file: locFile, fs });
  assert.equal(moved.ok, true);
  started = dataFolder.start({ app: (app = fakeApp(moveFrom)), fs, env: {} });
  assert.equal(started.dir, moveFrom);
  assert.equal(started.notice.kind, "moved");
  saved = dataFolder.readLocation(locFile, { fs });
  assert.equal(saved.path, null);
  assert.equal(saved.cleanup.path, moveTo);
  assert.equal(await dataFolder.removeOld(saved.cleanup, { current: moveFrom, defaultDir: moveFrom, fs }), "removed");
  assert.ok(!existsSync(moveTo), "the emptied custom folder goes");

  // A copy that fails is undone – a file it had begun too; the app keeps
  // its folder.
  const failFrom = make("fail-default");
  fill(failFrom);
  const failTo = make("fail-target");
  put(join(failTo, ".DS_Store"), "mine");
  const failFile = join(failFrom, "data-location.json");
  const failBefore = snapshot(failFrom);
  const withCopy = (copyFile) => ({ ...fs, promises: { ...fs.promises, copyFile } });
  let copies = 0;
  const full = withCopy(async (from, to, mode) => {
    await fs.promises.copyFile(from, to, mode);
    // The third file only partly written, then the drive is full.
    if (++copies === 3) {
      fs.truncateSync(to, 1);
      throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    }
  });
  dataFolder.writeLocation(failFile, { pending: { mode: "move", from: failFrom, to: failTo } }, { fs });
  started = dataFolder.start({ app: (app = fakeApp(failFrom)), fs, env: {} });
  moved = await dataFolder.moveData({ move: started.move, file: failFile, fs: full });
  assert.deepEqual(moved, { ok: false, reason: "space", needed: undefined, free: undefined, retry: false });
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"], "only what was there before");
  assert.deepEqual(dataFolder.readLocation(failFile, { fs }), empty, "no move pending, the default folder");
  started = dataFolder.start({ app: (app = fakeApp(failFrom)), fs, env: {} });
  assert.equal(started.dir, failFrom);
  assert.equal(started.move, null);
  // A copy that does not match is undone too.
  const short = withCopy(async (from, to, mode) => {
    await fs.promises.copyFile(from, to, mode);
    if (from.endsWith("copy.bin")) fs.truncateSync(to, 10);
  });
  assert.deepEqual(await dataFolder.copyData(failFrom, failTo, { fs: short }), { ok: false, reason: "verify" });
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"]);
  // Not enough room when the move runs.
  assert.equal((await dataFolder.copyData(failFrom, failTo, { fs: tight })).reason, "space");
  // Never over a file that is there already: refused, and that file stays.
  put(join(failTo, "config.json"), "theirs");
  assert.equal((await dataFolder.copyData(failFrom, failTo, { fs })).reason, "copy");
  assert.deepEqual(fs.readdirSync(failTo).sort(), [".DS_Store", "config.json"]);
  assert.equal(readFileSync(join(failTo, "config.json"), "utf8"), "theirs");
  fs.rmSync(join(failTo, "config.json"));

  // Cancelled (the mover's button): stops after the current file and
  // undoes the copy like a failure – no trace in the new folder, the old
  // data untouched, no move pending.
  dataFolder.writeLocation(failFile, { pending: { mode: "move", from: failFrom, to: failTo } }, { fs });
  started = dataFolder.start({ app: fakeApp(failFrom), fs, env: {} });
  let controller = new AbortController();
  const cancelSeen = [];
  moved = await dataFolder.moveData({
    move: started.move,
    file: failFile,
    fs,
    signal: controller.signal,
    onProgress: (p) => {
      cancelSeen.push(p);
      if (p.files === 2) controller.abort();
    },
  });
  assert.deepEqual(moved, { ok: false, reason: "cancelled", needed: undefined, free: undefined, retry: false });
  assert.equal(Math.max(...cancelSeen.map((p) => p.files)), 2, "no file after the cancel");
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"], "no trace in the new folder");
  assert.deepEqual(snapshot(failFrom), failBefore, "the old data untouched");
  assert.deepEqual(dataFolder.readLocation(failFile, { fs }), empty, "no move pending");
  // Cancelled before it began.
  controller = new AbortController();
  controller.abort();
  assert.equal((await dataFolder.copyData(failFrom, failTo, { fs, signal: controller.signal })).reason, "cancelled");
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"]);
  // Large files in chunks: the progress moves within the file, and a cancel
  // in the middle of one removes the part written.
  const chunkSeen = [];
  let copied = await dataFolder.copyData(failFrom, failTo, { fs, chunkedFrom: 1000, chunk: 1024, onProgress: (p) => chunkSeen.push(p) });
  assert.equal(copied.ok, true);
  assert.equal(readFileSync(join(failTo, "Partitions", "profile-a1", "Service Worker", "CacheStorage", "offline", "copy.bin"), "utf8"), "x".repeat(5000), "byte for byte");
  const withinFile = (p, i, all) => i > 0 && p.phase === "copy" && p.files === all[i - 1].files && p.bytes > all[i - 1].bytes;
  assert.ok(chunkSeen.some(withinFile), "progress within a file");
  assert.equal(fs.statSync(join(failTo, "device-keys")).mode & 0o777, fs.statSync(join(failFrom, "device-keys")).mode & 0o777);
  await copied.undo();
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"], "undo() removes the copy again");
  controller = new AbortController();
  const midSeen = [];
  copied = await dataFolder.copyData(failFrom, failTo, {
    fs,
    chunkedFrom: 1000,
    chunk: 1024,
    signal: controller.signal,
    onProgress: (p) => {
      midSeen.push(p);
      if (withinFile(p, midSeen.length - 1, midSeen)) controller.abort();
    },
  });
  assert.equal(copied.reason, "cancelled");
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"], "the part of the file written removed");
  // The new folder cannot be named in the file: the copy is of no use and
  // goes again; the move is still pending, so the mover quits instead of
  // restarting into it.
  const stuck = { ...fs, writeFileSync: refuse };
  dataFolder.writeLocation(failFile, { pending: started.move }, { fs });
  moved = await dataFolder.moveData({ move: started.move, file: failFile, fs: stuck });
  assert.deepEqual(moved, { ok: false, reason: "not-writable", needed: undefined, free: undefined, retry: true });
  assert.deepEqual(fs.readdirSync(failTo), [".DS_Store"]);
  assert.deepEqual(snapshot(failFrom), failBefore);
  // The target went away in the meantime (a drive unplugged).
  moved = await dataFolder.moveData({ move: { mode: "move", from: failFrom, to: join(base, "unplugged") }, file: failFile, fs });
  assert.equal(moved.reason, "target-missing");
  started = dataFolder.start({ app: fakeApp(failFrom), fs, env: {} });
  assert.equal(started.dir, failFrom);
  // Switching to an earlier data folder copies nothing (no mover).
  dataFolder.writeLocation(failFile, { pending: { mode: "switch", to: custom } }, { fs });
  started = dataFolder.start({ app: (app = fakeApp(failFrom)), fs, env: {} });
  assert.equal(started.move, null);
  assert.equal(started.dir, custom);
  assert.equal(started.notice.kind, "switched");
  assert.ok(!app.calls.includes("lock"));
  assert.ok(existsSync(join(failFrom, "config.json")), "the other folder stays as it was");

  assert.equal(dataFolder.formatBytes(17.8 * 1024 * 1024, "en"), "18 MB");
  assert.equal(dataFolder.formatBytes(3.25 * 1024 ** 3, "de"), "3,3 GB");
  assert.equal(dataFolder.formatBytes(0), "0 B");
  fs.rmSync(base, { recursive: true, force: true });
  console.log("✔ Speicherort der App-Daten");
}
// "Stummschalten im Anruf" (call-mute.js): a global shortcut, registered
// only while a call runs, pressed: the page whose call started last.
{
  const { createCallMute } = require("../call-mute.js");
  assert.equal(settings.defaults("linux").callMuteShortcut, null);
  assert.equal(settings.applyPatch({}, { callMuteShortcut: "CommandOrControl+Alt+M" }).callMuteShortcut, "CommandOrControl+Alt+M");
  assert.equal(settings.applyPatch({}, { callMuteShortcut: "M" }).callMuteShortcut, null, "a single key would swallow typing");
  assert.equal(settings.applyPatch({}, { callMuteShortcut: settings.DEFAULT_SHORTCUT }).callMuteShortcut, null, "not quick capture's");
  assert.equal(settings.applyPatch({ settings: { callMuteShortcut: "Alt+Shift+M" } }, { callMuteShortcut: null }).callMuteShortcut, null);
  const registered = new Map();
  let taken = false;
  const globalShortcut = {
    register: (key, fn) => (taken ? false : (registered.set(key, fn), true)),
    unregister: (key) => registered.delete(key),
  };
  const page = (name) => ({ name, sent: [], destroyed: false, isDestroyed() { return this.destroyed; }, send(channel) { this.sent.push(channel); } });
  const mute = createCallMute({ globalShortcut });
  assert.equal(mute.setAccelerator("Alt+Shift+M"), "waiting");
  assert.equal(registered.size, 0, "nothing taken without a call");
  const a = page("a"), b = page("b");
  assert.equal(mute.setActive(a, true), "ok");
  assert.ok(registered.has("Alt+Shift+M"));
  mute.setActive(b, true);
  registered.get("Alt+Shift+M")();
  assert.deepEqual([a.sent, b.sent], [[], ["flowplan:call-mute"]]);
  // The latest call closed: the one before gets it.
  b.destroyed = true;
  registered.get("Alt+Shift+M")();
  assert.deepEqual(a.sent, ["flowplan:call-mute"]);
  mute.setActive(b, false);
  mute.setActive(a, false);
  assert.equal(registered.size, 0, "the keys go back once no call runs");
  assert.equal(mute.status(), "waiting");
  // Taken by another app; another combination; off.
  taken = true;
  assert.equal(mute.setActive(a, true), "conflict");
  taken = false;
  assert.equal(mute.setAccelerator("Control+Alt+K"), "ok");
  assert.deepEqual([...registered.keys()], ["Control+Alt+K"]);
  assert.equal(mute.setAccelerator(null), "off");
  assert.equal(registered.size, 0);
  mute.stop();
}
// Calls (flowplan#955): the ring's notification, its answer, the screen picker, the tray.
{
  const CALL = "11111111-1111-4111-8111-111111111111";
  const DM = "22222222-2222-4222-8222-222222222222";
  const now = 1_000_000;
  const ring = calls.parseRing(JSON.stringify({ call: CALL.toUpperCase(), context: `direct:${DM}`, by: "Anna\u0007 Muster", at: now - 1000, quiet: false }), now);
  assert.deepEqual(ring, { call: CALL, context: `direct:${DM}`, by: "Anna  Muster", at: now - 1000, quiet: false });
  assert.equal(calls.parseRing("{nope"), null);
  assert.equal(calls.parseRing(JSON.stringify({ call: "x", context: `direct:${DM}` })), null);
  assert.equal(calls.parseRing(JSON.stringify({ call: CALL, context: `space:${DM}` })), null);
  assert.ok(calls.shouldNotify(ring, { focused: false, quiet: false }, now));
  assert.ok(!calls.shouldNotify(ring, { focused: true, quiet: false }, now), "the page shows its own ring in front");
  assert.ok(!calls.shouldNotify(ring, { focused: false, quiet: true }, now), "the app's Do Not Disturb");
  assert.ok(!calls.shouldNotify({ ...ring, quiet: true }, { focused: false, quiet: false }, now), "a silent ring");
  assert.ok(!calls.shouldNotify(ring, { focused: false, quiet: false, enabled: false }, now));
  assert.ok(!calls.shouldNotify(ring, { focused: false, quiet: false }, now + calls.RING_MS), "over");
  strings.setLocale("de");
  const texts = calls.ringTexts(ring, strings.t);
  assert.equal(texts.title, "Anna  Muster ruft dich an");
  assert.equal(texts.accept, "Annehmen");
  const xml = calls.toastXml({ ...ring, by: "<b>&" }, calls.ringTexts({ ...ring, by: "<b>&" }, strings.t));
  assert.ok(!xml.includes("<b>&"), "escaped");
  assert.match(xml, /flowplan:\/\/call-answer\?call=11111111-1111-4111-8111-111111111111&amp;accept=1/);
  assert.match(xml, /scenario="incomingCall"/);
  assert.deepEqual(calls.parseAnswerLink(`flowplan://call-answer?call=${CALL}&accept=1`), { call: CALL, accept: true });
  assert.deepEqual(calls.parseAnswerLink(`flowplan://call-answer?call=${CALL}&accept=0`), { call: CALL, accept: false });
  assert.equal(calls.parseAnswerLink(`flowplan://open?path=/`), null);
  assert.equal(calls.parseAnswerLink(`https://call-answer?call=${CALL}`), null);
  assert.equal(calls.parseAnswerLink("flowplan://call-answer?call=x"), null);
  assert.equal(calls.answerDetail(CALL, true), JSON.stringify({ call: CALL, accept: true }));
  assert.equal(deepLinks.parseLink(`flowplan://call-answer?call=${CALL}&accept=1`)?.kind === "open", false, "never opened as a page");

  // The screen picker: screens first, windows by name, never the app's own, nothing unlisted.
  const listed = picker.pickerSources(
    [
      { id: "window:22:0", name: "Zeta", thumbnail: "data:image/png;base64,x" },
      { id: "screen:1:0", name: "", thumbnail: "" },
      { id: "window:7:0", name: "Alpha" },
      { id: "window:9:0", name: "Flowplan" },
      { id: "window:10:0", name: "" },
      { id: "javascript:alert(1)", name: "x" },
    ],
    { ownTitles: ["Flowplan"] },
  );
  assert.deepEqual(listed.map((s) => s.id), ["screen:1:0", "window:7:0", "window:22:0"]);
  assert.equal(picker.chosenSource("window:7:0", listed), "window:7:0");
  assert.equal(picker.chosenSource("window:9:0", listed), null, "only what was offered");
  assert.equal(picker.chosenSource(null, listed), null);
  // Previews and app icons only as image data URLs of a bounded size.
  const [withImages] = picker.pickerSources([
    { id: "window:3:0", name: "Mail", thumbnail: "data:image/png;base64,AAAA", icon: "data:image/png;base64,BBBB" },
  ]);
  assert.equal(withImages.thumbnail, "data:image/png;base64,AAAA");
  assert.equal(withImages.icon, "data:image/png;base64,BBBB");
  const [noImages] = picker.pickerSources([{ id: "window:4:0", name: "Mail", thumbnail: "https://example.com/x.png", icon: `data:image/png;base64,${"A".repeat(500_000)}` }]);
  assert.equal(noImages.thumbnail, "", "no remote image");
  assert.equal(noImages.icon, "", "no oversized image");
  assert.equal(picker.THUMBNAIL.width * 9, picker.THUMBNAIL.height * 16, "16:9 previews");
  // "Share sound": only when offered and switched on.
  assert.equal(picker.shareSound(true, true), true);
  assert.equal(picker.shareSound(true, false), false, "not offered: never");
  assert.equal(picker.shareSound("true", true), false);
  assert.equal(picker.shareSound(false, true), false);
  assert.ok(picker.portalChose("linux", [{ id: "screen:1:0" }], { XDG_SESSION_TYPE: "wayland" }));
  assert.ok(!picker.portalChose("linux", [{ id: "screen:1:0" }], { XDG_SESSION_TYPE: "x11" }), "X11: the app's own picker");
  assert.ok(!picker.portalChose("win32", [{ id: "screen:1:0" }], { WAYLAND_DISPLAY: "wayland-0" }));

  // The tray: a ringing call first; one's status only when something is set.
  const items = trayItems({ ring: { call: CALL, by: "Anna" }, status: { emoji: "🎧", text: "Fokus", dndUntil: null, silenced: true }, unread: 0, tasks: { tasks: [], more: 0 } }, strings.t);
  assert.deepEqual(items.slice(0, 3).map((i) => i.id), ["tray-ring", "tray-ring-accept", "tray-ring-decline"]);
  assert.equal(items.find((i) => i.id === "tray-ring-accept").value, CALL);
  assert.equal(items.find((i) => i.id === "tray-status").label, "🎧 Fokus · Ruhezeit");
  assert.equal(statusLabel({ emoji: "", text: "", dndUntil: 0, silenced: false }, strings.t), "Kein Status");
  assert.match(statusLabel({ emoji: "", text: "Urlaub", dndUntil: Date.UTC(2026, 0, 1, 13), silenced: false }, strings.t, () => "14:00"), /^Urlaub · Nicht stören bis 14:00$/);
  assert.equal(parseStatus({ emoji: null, text: null, dndUntil: null, silenced: false }), null, "nothing set: no line");
  assert.deepEqual(parseStatus({ emoji: "🎧", text: "a\nb", dndUntil: "x", silenced: 1 }), { emoji: "🎧", text: "a b", dndUntil: null, silenced: false });
  assert.ok(!trayItems({ unread: 0, tasks: { tasks: [], more: 0 } }, strings.t).some((i) => i.id === "tray-ring" || i.id === "tray-status"));
  strings.setLocale("en");
  console.log("✔ Anrufe: Benachrichtigung, Antwort, Bildschirmauswahl, Tray");
}
{
  // Ctrl + wheel zooms like the View menu, within Chromium's range (#980).
  assert.equal(zoom.zoomStep(0, "in"), zoom.ZOOM_STEP);
  assert.equal(zoom.zoomStep(0, "out"), -zoom.ZOOM_STEP);
  assert.equal(zoom.zoomStep(zoom.ZOOM_MAX, "in"), zoom.ZOOM_MAX);
  assert.equal(zoom.zoomStep(zoom.ZOOM_MIN, "out"), zoom.ZOOM_MIN);
  assert.equal(zoom.zoomStep(1, "sideways"), 1);
  const handlers = {};
  let level = 0;
  zoom.attachWheelZoom({ on: (name, fn) => (handlers[name] = fn), getZoomLevel: () => level, setZoomLevel: (l) => (level = l) });
  handlers["zoom-changed"]({}, "in");
  handlers["zoom-changed"]({}, "in");
  handlers["zoom-changed"]({}, "out");
  assert.equal(level, zoom.ZOOM_STEP);
  // The shortcuts by character: Swiss German + is Shift + 1 (key "+").
  const key = (k, o = {}) => ({ key: k, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...o });
  assert.equal(zoom.zoomKey(key("+", { shiftKey: true }), false), "in");
  assert.equal(zoom.zoomKey(key("="), false), "in");
  assert.equal(zoom.zoomKey(key("-"), false), "out");
  assert.equal(zoom.zoomKey(key("0"), false), "reset");
  assert.equal(zoom.zoomKey(key("0", { altKey: true }), false), null, "Ctrl + Alt is Flowplan's own");
  assert.equal(zoom.zoomKey(key("k"), false), null);
  assert.equal(zoom.zoomKey(key("+", { ctrlKey: false, metaKey: true }), true), "in", "⌘ on a Mac");
  assert.equal(zoom.zoomKey(key("+"), true), null, "Ctrl on a Mac is not ⌘");
  const contents = { getZoomLevel: () => level, setZoomLevel: (l) => (level = l) };
  zoom.stepZoom(contents, "reset");
  assert.equal(level, 0);
  zoom.stepZoom(contents, "sideways");
  assert.equal(level, 0, "unknown directions do nothing");
  // preload.js holds a copy of zoomKey (a sandboxed preload loads no files).
  const preloadSource = readFileSync(new URL("../preload.js", import.meta.url), "utf8");
  assert.match(preloadSource, /flowplan:zoom/);
  assert.match(preloadSource, /defaultPrevented/);
  console.log("✔ Zoom mit Strg + Mausrad und Tastenkürzeln");
}
// "Über Flowplan" (about.js): the window's contents, "Infos kopieren", the
// beta label, the licence, the links by id and every word in every language.
{
  const about = require("../about.js");
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const tr = (key, ...args) => {
    strings.setLocale("de");
    return strings.t(key, ...args);
  };
  const en = (key, ...args) => {
    strings.setLocale("en");
    return strings.t(key, ...args);
  };
  // The licence: the AGPL of LICENSE, as package.json names it.
  assert.match(readFileSync(new URL("../LICENSE", import.meta.url), "utf8"), /GNU AFFERO GENERAL PUBLIC LICENSE\s+Version 3/);
  assert.equal(pkg.license, "AGPL-3.0-only");
  assert.equal(about.licenseLabel(pkg.license), "AGPL-3.0");
  assert.equal(about.licenseLabel("GPL-3.0-or-later"), "GPL-3.0+");
  assert.equal(about.licenseLabel("<b>"), "");
  // The host alone: no path, no user, no query.
  assert.equal(about.hostOf("https://user:pw@app.flowplan.org/some/path?x=1"), "app.flowplan.org");
  assert.equal(about.hostOf("http://localhost:3000/"), "localhost:3000");
  assert.equal(about.hostOf("file:///etc/passwd"), "");
  assert.equal(about.hostOf("nonsense"), "");
  assert.equal(about.cleanServerVersion("0.14.3"), "0.14.3");
  assert.equal(about.cleanServerVersion("0.15.0-beta.1"), "0.15.0-beta.1");
  for (const bad of ["", " 0.14", "<b>1</b>", "1.0\n2", 14, null, "x".repeat(41)]) assert.equal(about.cleanServerVersion(bad), null, String(bad));

  const work = { id: "a", name: "Arbeit", server: "https://app.flowplan.org/" };
  const home = { id: "b", name: "Zuhause", server: "https://flowplan.example.com:8443/path" };
  const base = { version: "1.5.0-beta.2", beta: true, license: pkg.license, profile: work, others: [home, { id: "c", server: "https://app.flowplan.org" }] };
  // A beta: "Version 1.5.0-beta.2 (Beta)"; the instance with its version.
  let model = about.aboutModel({ ...base, server: { version: "0.14.3" }, translate: tr });
  assert.equal(model.name, "Flowplan");
  assert.equal(model.version, "Version 1.5.0-beta.2 (Beta)");
  assert.equal(model.beta, true);
  assert.equal(model.instance, "Verbunden mit app.flowplan.org · Flowplan 0.14.3");
  assert.equal(model.others, "Weitere Profile: flowplan.example.com:8443", "other hosts once, never the active one, no names");
  assert.equal(model.copyright, "© 2027 Yannic Schuller · Open Source (AGPL-3.0)");
  assert.ok(!/Flowplan/.test(model.copyright), "no second \"Flowplan\" line");
  assert.deepEqual(model.links.map((l) => l.id), ["whats-new", "docs", "report", "website"]);
  assert.deepEqual(model.links.map((l) => l.label), ["Was ist neu?", "Dokumentation", "Fehler melden", "Website"]);
  assert.equal(model.copy, "Infos kopieren");
  assert.equal(model.copied, "Kopiert");
  assert.ok(!JSON.stringify(model).includes("Arbeit") && !JSON.stringify(model).includes("Zuhause"), "no profile names");
  // A release, while the version is asked, unknown, no instance.
  model = about.aboutModel({ ...base, version: "1.5.0", beta: false, server: undefined, translate: en });
  assert.equal(model.version, "Version 1.5.0");
  assert.equal(model.beta, false);
  assert.equal(model.instance, "Connected to app.flowplan.org");
  assert.equal(about.aboutModel({ ...base, server: { version: null }, translate: tr }).instance, "Verbunden mit app.flowplan.org · Server-Version unbekannt");
  assert.equal(about.aboutModel({ ...base, server: { version: "<script>" }, translate: en }).instance, "Connected to app.flowplan.org · server version unknown");
  assert.equal(about.aboutModel({ ...base, profile: null, others: [], server: undefined, translate: tr }).instance, "Mit keiner Instanz verbunden");
  assert.equal(about.aboutModel({ ...base, others: [], translate: tr }).others, "");
  // The links: fixed addresses, the docs in German or English.
  assert.equal(about.LINKS.docs("de"), "https://docs.flowplan.org/de/desktop-app");
  assert.equal(about.LINKS.docs("fr"), "https://docs.flowplan.org/en/desktop-app");
  assert.equal(about.LINKS.report(), "https://github.com/yannicschuller/flowplan/issues/new/choose");
  assert.equal(about.LINKS.website(), "https://flowplan.org");

  // "Infos kopieren": plain English lines, the host alone.
  const versions = { electron: "45.6.1", chrome: "142.0.7444.59", node: "22.20.0" };
  const text = about.detailsText({ version: "1.5.0-beta.2", beta: true, betaUpdates: true, versions, platform: "darwin", osVersion: "15.1.0", arch: "arm64", packaging: about.packagingLabel({ kind: "mac-signed" }), profile: home, server: { version: "0.14.3" } });
  assert.equal(
    text,
    ["Flowplan Desktop 1.5.0-beta.2 (beta)", "Electron 45.6.1 · Chromium 142.0.7444.59 · Node 22.20.0", "OS: macOS 15.1.0 · arm64", "Packaging: macOS app (signed)", "Instance: flowplan.example.com:8443 · Flowplan 0.14.3"].join("\n"),
  );
  assert.ok(!/path|Zuhause|https?:/.test(text), "no path, name or address");
  const stable = about.detailsText({ version: "1.5.0", beta: false, betaUpdates: false, versions, platform: "linux", osVersion: "6.8.0", distro: about.distroOf('NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n'), arch: "x64", packaging: about.packagingLabel({ kind: "appimage" }), profile: work, server: { version: null } });
  assert.match(stable, /^Flowplan Desktop 1\.5\.0 \(stable\)\n/);
  assert.match(stable, /\nOS: Ubuntu 24\.04\.1 LTS \(Linux 6\.8\.0\) · x64\n/);
  assert.match(stable, /\nPackaging: AppImage\n/);
  assert.match(stable, /\nInstance: app\.flowplan\.org · server version unknown$/);
  assert.match(about.detailsText({ version: "1.5.0", beta: false, betaUpdates: true, versions, platform: "win32", osVersion: "10.0.26100", arch: "x64", packaging: about.packagingLabel({ kind: "portable" }), profile: null }), /\(stable \(beta updates on\)\)[\s\S]*OS: Windows 10\.0\.26100 · x64\nPackaging: Windows ZIP \(portable\)\nInstance: none$/);
  assert.equal(about.packagingLabel({ kind: "installer" }), "Windows setup");
  assert.equal(about.packagingLabel({ kind: "tar" }), "Linux .tar.gz");
  assert.equal(about.packagingLabel({ kind: "appimage", managedBy: "Nix" }), "Nix (package manager)");
  assert.equal(about.packagingLabel({ kind: "appimage", packaged: false }), "development (npm start)");
  assert.equal(about.distroOf('PRETTY_NAME="Fedora <Linux> 41"'), "Fedora Linux 41");
  assert.equal(about.distroOf("ID=arch"), "");

  // "Was ist neu?" from the window: this version's own notes (a beta: its release's).
  strings.setLocale("de");
  const card = updates.currentNotes({ current: "1.5.0-beta.2" });
  assert.equal(card.title, "Neu in Flowplan 1.5.0-beta.2");
  assert.equal(card.notes.length, 1);
  assert.ok(card.notes[0].sections.some((s) => s.key === "features" && s.items.length > 3));
  assert.equal(updates.currentNotes({ current: "0.0.1", bundled: {} }), null, "no file: the release page instead");
  assert.equal(updates.currentNotes({ current: "nonsense" }), null);
  strings.setLocale("en");

  // The instance's version comes with the bootstrap the app reads anyway.
  {
    const instance = await standIn();
    const boot = await api.createInstanceApi({ origin: instance.origin, fetch }).bootstrap();
    assert.equal(boot.version, "0.14.3");
    await instance.stop();
  }

  // Every word of the window in every language, translated (French "vous" has no place here).
  const root = new URL("..", import.meta.url).pathname;
  const html = readFileSync(join(root, "pages", "about.html"), "utf8");
  const keys = new Set(["menu.about", "menu.help", "updates.version", "updates.versionBeta", "updates.whatsNew", "updates.buttonReady"]);
  for (const [, key] of readFileSync(join(root, "about.js"), "utf8").matchAll(/translate\("(about\.[A-Za-z]+)"/g)) keys.add(key);
  for (const [, key] of html.matchAll(/data-i18n(?:-\w+)?="([^"]+)"/g)) keys.add(key);
  for (const id of about.LINK_IDS) if (id !== "whats-new") keys.add(`about.${id}`);
  assert.ok(keys.size >= 18, [...keys].join());
  const catalogues = Object.fromEntries(strings.LOCALES.map((lang) => [lang, JSON.parse(readFileSync(join(root, "locales", `${lang}.json`), "utf8"))]));
  const context = JSON.parse(readFileSync(join(root, "locales", "context.json"), "utf8"));
  const same = { de: ["about.links", "about.website", "updates.version", "updates.versionBeta"], es: [], fr: ["about.docs", "updates.version"], hi: [], pl: [], pt: [], "pt-BR": ["about.links"], ru: [], zh: [], "zh-Hant": [] };
  for (const key of keys) {
    assert.ok(typeof context[key] === "string" && context[key], `context.json: ${key}`);
    for (const lang of strings.LOCALES) {
      assert.ok(typeof catalogues[lang][key] === "string" && catalogues[lang][key].trim(), `${lang}.json: ${key}`);
      if (lang !== "en" && !same[lang].includes(key) && !key.startsWith("menu.about")) assert.notEqual(catalogues[lang][key], catalogues.en[key], `${lang}.json: ${key} is translated`);
      // The placeholders stay.
      for (const n of ["{0}", "{1}"]) assert.equal(catalogues[lang][key].includes(n), catalogues.en[key].includes(n), `${lang}.json: ${key} ${n}`);
    }
  }
  assert.equal(catalogues.de["updates.buttonReady"], "Update bereit – neu starten");
  assert.equal(catalogues.en["updates.buttonReady"], "Update ready – restart");
  console.log("✔ Über Flowplan: Inhalt, Infos kopieren, Beta, Lizenz");
}

// Recording a new shortcut (shortcut-recording.js): the keys from the
// window's input, the app's shortcuts paused meanwhile, every way out
// brings them back.
{
  const { createShortcutRecording } = require("../shortcut-recording.js");
  const { EventEmitter } = require("node:events");
  const log = [];
  const contentsOf = () => Object.assign(new EventEmitter(), { sent: [], send(channel, m) { this.sent.push(m); }, isDestroyed: () => false });
  const win = new EventEmitter();
  const label = (v) => require("../settings.js").shortcutLabel(v, "darwin");
  const rec = createShortcutRecording({ mac: true, label, windowOf: () => win, pause: () => log.push("pause"), resume: () => log.push("resume") });
  const key = (contents, input) => {
    let prevented = false;
    contents.emit("before-input-event", { preventDefault: () => (prevented = true) }, { type: "keyDown", meta: false, control: false, alt: false, shift: false, ...input });
    return prevented;
  };
  const c = contentsOf();
  assert.equal(rec.set(c, true), true);
  assert.deepEqual(log, ["pause"]);
  assert.equal(key(c, { key: "Meta", code: "MetaLeft", meta: true }), true, "taken before the menu and the page");
  assert.deepEqual(c.sent.pop(), { preview: "⌘…" });
  key(c, { key: " ", code: "Space", alt: true });
  assert.deepEqual(c.sent.pop(), { accelerator: "Alt+Space" }, "the app's own shortcut can be recorded");
  assert.deepEqual(log, ["pause", "resume"]);
  assert.equal(key(c, { key: "a", code: "KeyA" }), false, "nothing is taken after the recording");
  // Escape, the window losing focus, the page stopping it, the window closing.
  rec.set(c, true);
  key(c, { key: "Escape", code: "Escape" });
  assert.deepEqual(c.sent.pop(), { cancelled: true });
  rec.set(c, true);
  win.emit("blur");
  assert.deepEqual(c.sent.pop(), { cancelled: true });
  rec.set(c, true);
  rec.set(c, false);
  assert.equal(c.sent.length, 0, "stopped by the page: nothing to tell it");
  rec.set(c, true);
  c.emit("destroyed");
  assert.equal(rec.active(), false);
  assert.deepEqual(log.filter((x) => x === "pause").length, log.filter((x) => x === "resume").length, "every pause has its resume");
  assert.equal(win.listenerCount("blur") + c.listenerCount("before-input-event"), 0, "no listeners left");
  console.log("✔ Tastenkürzel aufzeichnen: im Hauptprozess, eigene Kürzel pausiert");
}
// The Windows ZIP's Start menu shortcut (flowplan#1241, start-menu.js).
{
  const exe = "D:\\Apps\\Flowplan\\Flowplan.exe";
  assert.equal(startMenu.shortcutPath({ APPDATA: "C:\\Users\\a\\AppData\\Roaming" }), "C:\\Users\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Flowplan.lnk");
  assert.equal(startMenu.shortcutPath({}), null, "no %APPDATA%: nothing");
  assert.equal(startMenu.shortcutPath({ APPDATA: "relative" }), null);
  const action = (existing, more = {}) => startMenu.shortcutAction({ existing, execPath: exe, ...more });
  assert.equal(action(null), "create", "missing");
  assert.equal(action({ target: "d:\\apps\\flowplan\\Flowplan.exe", appUserModelId: "app.flowplan.desktop" }), null, "this copy already, case does not matter");
  assert.equal(action({ target: exe, appUserModelId: "" }), "replace", "without the id");
  assert.equal(action({ target: "D:\\Old\\Flowplan.exe", appUserModelId: "app.flowplan.desktop" }, { exists: () => false }), "replace", "a copy that is gone");
  assert.equal(action({ target: "D:\\Old\\Flowplan.exe", appUserModelId: "app.flowplan.desktop" }, { exists: () => true }), "replace", "another ZIP copy: the one started last");
  const installed = "C:\\Users\\a\\AppData\\Local\\Programs\\Flowplan\\Flowplan.exe";
  assert.equal(action({ target: installed, appUserModelId: "app.flowplan.desktop" }, { exists: () => true, installed: (t) => t === installed }), null, "the setup's shortcut stays");
  assert.equal(action({ target: installed }, { exists: () => false, installed: () => true }), "replace", "unless that copy is gone");
  assert.equal(action("unreadable"), null, "an unreadable shortcut is left alone");
  assert.deepEqual(startMenu.shortcutOptions(exe), { target: exe, cwd: "D:\\Apps\\Flowplan", description: "Flowplan", icon: exe, iconIndex: 0, appUserModelId: "app.flowplan.desktop" });
  // apply() with a stand-in shell.
  const writes = [];
  const shell = (link) => ({ readShortcutLink: () => link, writeShortcutLink: (file, op, options) => (writes.push({ file, op, target: options.target }), true) });
  const env = { APPDATA: "C:\\Users\\a\\AppData\\Roaming" };
  assert.equal(startMenu.apply({ shell: shell({ target: exe, appUserModelId: "app.flowplan.desktop" }), execPath: exe, env, existsSync: () => true }), null);
  assert.equal(startMenu.apply({ shell: shell({ target: "D:\\Old\\Flowplan.exe" }), execPath: exe, env, existsSync: () => true }), "replace");
  assert.deepEqual(writes, [{ file: startMenu.shortcutPath(env), op: "replace", target: exe }]);
  assert.equal(startMenu.apply({ shell: { readShortcutLink() { throw new Error("x"); }, writeShortcutLink: () => assert.fail("never written") }, execPath: exe, env, existsSync: () => true }), null);
  assert.equal(startMenu.apply({ shell: { writeShortcutLink() { throw new Error("x"); } }, execPath: exe, env: {}, existsSync: () => false }), null, "never throws");
  console.log("✔ Startmenü-Verknüpfung der Windows-ZIP");
}
{
  // The person's time format (flowplan#1276): GET /api/me/clock and PUT
  // /api/me/device-clock through the instance API, person-clock.js on top.
  const personClock = require("../person-clock.js");
  const origin = "https://flowplan.example.com";
  const calls = [];
  let answers = {};
  const fakeFetch = async (url, init = {}) => {
    calls.push({ url, method: init.method || "GET", body: init.body, origin: init.headers?.Origin });
    const path = new URL(url).pathname;
    const answer = answers[`${init.method || "GET"} ${path}`] ?? { status: 404, json: { error: "Not found" } };
    if (answer === "offline") throw new TypeError("fetch failed");
    return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, url, body: null, json: async () => (answer.json === undefined ? Promise.reject(new SyntaxError("no body")) : answer.json) };
  };
  const client = api.createInstanceApi({ origin, fetch: fakeFetch });
  answers = { "GET /api/me/clock": { status: 200, json: { clock: "12", hours24: false } }, "PUT /api/me/device-clock": { status: 204 } };
  assert.deepEqual(await client.clock(), { clock: "12", hours24: false });
  assert.equal(await client.reportDeviceClock(true), true, "204 without a body is fine");
  const put = calls.at(-1);
  assert.equal(put.method, "PUT");
  assert.equal(put.url, `${origin}/api/me/device-clock`);
  assert.deepEqual(JSON.parse(put.body), { hours24: true });
  assert.equal(put.origin, origin, "the instance checks the origin of a change");
  await assert.rejects(client.reportDeviceClock("yes"), (e) => e.kind === "rejected");
  answers = {};
  assert.equal(await client.clock(), null, "an older instance: 404 → null");
  await assert.rejects(client.reportDeviceClock(true), (e) => e.kind === "rejected" && e.status === 404);
  answers = { "GET /api/me/clock": { status: 401, json: { error: "Bitte anmelden" } } };
  await assert.rejects(client.clock(), (e) => e.kind === "signed-out");

  // The answer, checked.
  assert.deepEqual(personClock.parseClock({ clock: "auto", hours24: true }), { clock: "auto", hours24: true });
  assert.deepEqual(personClock.parseClock({ clock: "24", hours24: "x" }), { clock: "24", hours24: null });
  assert.equal(personClock.parseClock({ clock: "13" }), null);
  assert.equal(personClock.parseClock(null), null);
  // 12 or 24 always; "automatic": this computer's clock, else the instance's.
  assert.equal(personClock.resolveClock({ clock: "12", hours24: false }, true), false);
  assert.equal(personClock.resolveClock({ clock: "24", hours24: true }, false), true);
  assert.equal(personClock.resolveClock({ clock: "auto", hours24: false }, true), true);
  assert.equal(personClock.resolveClock({ clock: "auto", hours24: false }, null), false);
  assert.equal(personClock.resolveClock({ clock: "auto", hours24: null }, null), null);
  assert.equal(personClock.resolveClock(null, false), false, "no answer: the device's");
  assert.equal(personClock.resolveClock(null, "x"), null);

  // Per profile: cached, asked again after the TTL, 404 never again.
  let now = 1_000_000;
  let device = true;
  const asked = [];
  const reported = [];
  const changed = [];
  const settingOf = new Map([["a", { clock: "12", hours24: false }], ["b", null]]);
  const failing = new Set();
  const clock = personClock.createPersonClock({
    now: () => now,
    device: () => device,
    changed: (id) => changed.push(id),
    apiFor: (profile) => ({
      clock: async () => {
        asked.push(profile.id);
        if (failing.has(profile.id)) throw Object.assign(new Error("offline"), { kind: "offline" });
        return settingOf.get(profile.id);
      },
      reportDeviceClock: async (value) => {
        reported.push([profile.id, value]);
        if (profile.id === "b") throw Object.assign(new Error("404"), { kind: "rejected", status: 404 });
        if (failing.has(profile.id)) throw Object.assign(new Error("offline"), { kind: "offline" });
        return true;
      },
    }),
  });
  const A = { id: "a", server: "https://a.example" };
  const B = { id: "b", server: "https://b.example" };
  assert.equal(clock.hours24For(A), true, "before any answer: the device's");
  assert.equal(await clock.refresh(A), false, "the person chose 12 hours");
  assert.deepEqual(changed, ["a"]);
  assert.equal(clock.hours24For(A), false);
  await clock.refresh(A);
  assert.deepEqual(asked, ["a"], "cached");
  now += personClock.TTL;
  await clock.refresh(A);
  assert.deepEqual(asked, ["a", "a"], "asked again after the TTL");
  await clock.refresh(A, { force: true });
  assert.equal(asked.length, 3);
  // A different server under the same profile id: not the old answer.
  assert.equal(clock.hours24For({ id: "a", server: "https://other.example" }), true);
  // An older instance: the device's clock, never asked again.
  assert.equal(await clock.refresh(B), true);
  now += 10 * personClock.TTL;
  await clock.refresh(B, { force: true });
  assert.deepEqual(asked.filter((id) => id === "b"), ["b"]);
  device = false;
  assert.equal(clock.hours24For(B), false, "follows the device");
  device = true;
  // Offline: what was known stays.
  failing.add("a");
  now += personClock.TTL;
  assert.equal(await clock.refresh(A), false);
  failing.delete("a");
  // "automatic": this computer's clock.
  settingOf.set("a", { clock: "auto", hours24: false });
  assert.equal(await clock.refresh(A, { force: true }), true);
  device = false;
  assert.equal(clock.hours24For(A), false);
  device = true;
  // Two refreshes at once: one request.
  const before = asked.length;
  await Promise.all([clock.refresh(A, { force: true }), clock.refresh(A, { force: true })]);
  assert.equal(asked.length, before + 1);
  // Reporting: once per value and start; 404 is let be; an error tried again.
  assert.equal(await clock.report(A), true);
  assert.equal(await clock.report(A), false, "the same value: not again");
  assert.equal(await clock.report(B), false);
  assert.equal(await clock.report(B), false);
  assert.deepEqual(reported, [["a", true], ["b", true]], "404: not asked again");
  device = false;
  changed.length = 0;
  clock.deviceChanged([A, B]);
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(reported.slice(2), [["a", false], ["b", false]], "a new value: reported again");
  assert.deepEqual(changed, ["a", "b"]);
  failing.add("a");
  device = true;
  assert.equal(await clock.report(A), false);
  failing.delete("a");
  assert.equal(await clock.report(A), true, "after an error: again");
  device = null;
  assert.equal(await clock.report(A), false, "nothing to report without a clock");
  clock.forget("a");
  assert.equal(clock.hours24For(A), null);
  assert.equal(await clock.refresh(null), null);

  // The tray's line in the person's clock.
  const at = new Date(2026, 0, 1, 15, 0).getTime();
  const tray12 = trayItems({ status: { emoji: "", text: "Urlaub", dndUntil: at, silenced: false }, hours24: false, unread: 0, tasks: { tasks: [], more: 0 } }, strings.t);
  assert.match(tray12.find((i) => i.id === "tray-status").label, /3:00\s?PM|3:00\s?nachm\./i);
  const tray24 = trayItems({ status: { emoji: "", text: "Urlaub", dndUntil: at, silenced: false }, hours24: true, unread: 0, tasks: { tasks: [], more: 0 } }, strings.t);
  assert.match(tray24.find((i) => i.id === "tray-status").label, /15:00$/);
  console.log("✔ Uhrzeitformat der Person: Abfrage, Gerätemeldung, Tray (flowplan#1276)");
}
{
  // One download per processor (Mac and Windows): electron-updater – also the
  // one in the apps installed before, which had one file for both – takes the
  // file of its own processor by the "x64"/"arm64" in the names.
  const { build } = require("../package.json");
  const { MacUpdater } = require("electron-updater/out/MacUpdater.js");
  const { findFile } = require("electron-updater/out/providers/Provider.js");
  const name = (pattern, arch, ext) => pattern.replace("${version}", "9.9.9").replace("${arch}", arch).replace("${ext}", ext);
  const offered = (pattern, arches, exts) =>
    arches.flatMap((arch) => exts.map((ext) => name(pattern, arch, ext))).map((file) => ({ url: new URL(`https://example.invalid/${file}`), info: { url: file } }));
  const target = (platform, kind) => build[platform].target.find((t) => t.target === kind).arch;
  const onArch = (arch, run) => {
    const own = Object.getOwnPropertyDescriptor(process, "arch");
    Object.defineProperty(process, "arch", { ...own, value: arch });
    try {
      return run();
    } finally {
      Object.defineProperty(process, "arch", own);
    }
  };
  assert.deepEqual([...target("mac", "zip")].sort(), ["arm64", "x64"]);
  assert.deepEqual([...target("win", "nsis")].sort(), ["arm64", "x64"]);
  assert.equal(build.nsis.buildUniversalInstaller, false);
  // Whatever order the update file lists them in.
  for (const arches of [["x64", "arm64"], ["arm64", "x64"]]) {
    const mac = offered(build.mac.artifactName, arches, ["dmg", "zip"]);
    // An app under Rosetta runs as x64 on an Apple silicon Mac.
    for (const [apple, arch, wanted] of [[true, "arm64", "arm64"], [true, "x64", "arm64"], [false, "x64", "x64"]])
      assert.equal(onArch(arch, () => findFile(MacUpdater.filterFilesForArch(mac, apple), "zip", ["pkg", "dmg"])).info.url, `Flowplan-9.9.9-mac-${wanted}.zip`);
    const windows = offered(build.nsis.artifactName, arches, ["exe"]);
    for (const arch of ["x64", "arm64"]) assert.equal(onArch(arch, () => findFile(windows, "exe")).info.url, `Flowplan-9.9.9-windows-${arch}-setup.exe`);
  }
  console.log("✔ Mac und Windows: jeder Prozessor bekommt sein eigenes Update");
}
{
  // English: British in locales/en.json, American for English (US)
  // (scripts/english-us.mjs, `npm run english-us`).
  execFileSync(process.execPath, [new URL("../scripts/english-us.mjs", import.meta.url).pathname, "--check"], { stdio: "inherit" });
  const british = JSON.parse(readFileSync(new URL("../locales/en.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.entries(british).filter(([, text]) => /\b(colors?|favorites?|canceled|center|gray|behavior|(?:recogn|organ|summar|synchron|custom|optim|minim)iz\w+)\b/i.test(text)), [], "the English source is British");
  const before = strings.locale();
  for (const [system, colour] of [["en-US", "Color"], ["en-GB", "Colour"], ["it", "Colour"], ["en_US", "Color"], ["en", "Colour"]]) {
    strings.setLocale(system);
    assert.equal(strings.locale(), "en");
    assert.equal(strings.t("tile.color"), colour, system);
    // What the app's own pages are handed (main.js).
    assert.equal(strings.CATALOGUES.en["tile.color"], colour, system);
  }
  strings.setLocale(before);
  console.log("✔ Englisch: britisch, auf Systemen in English (US) amerikanisch");
}

// The keyboard between the views of a window (window-panes.js): F6 in a
// circle, only where there is more than the page.
{
  const { isPaneKey, nextPane } = require("../window-panes.js");
  assert.equal(isPaneKey({ type: "keyDown", key: "F6", shift: true }), true);
  for (const input of [{ type: "keyUp", key: "F6" }, { type: "keyDown", key: "F6", control: true }, { type: "keyDown", key: "F6", alt: true }, { type: "keyDown", key: "F6", meta: true }, { type: "keyDown", key: "F5" }, undefined]) assert.equal(isPaneKey(input), false);
  const [page, card, rail] = ["page", "card", "rail"].map((contents) => ({ contents }));
  const round = (back) => [page, card, rail].map(({ contents }) => nextPane([page, card, rail], contents, back).contents);
  assert.deepEqual(round(false), ["card", "rail", "page"]);
  assert.deepEqual(round(true), ["rail", "page", "card"]);
  assert.equal(nextPane([page], "page"), null, "the page alone keeps the key");
  assert.equal(nextPane([page, card], "elsewhere"), null);
  console.log("✔ F6 zwischen den Ansichten eines Fensters");
}

// Contrast (WCAG AA) of the pages' colours, light and dark, from the tokens
// themselves: text 4.5:1 on every surface it stands on, a switch that is
// off 3:1 against the page.
{
  const read = (name) => readFileSync(new URL(`../pages/${name}`, import.meta.url), "utf8");
  const tokens = (css, dark) => {
    const roots = [...css.matchAll(/:root \{([^}]*)\}/g)].slice(0, dark ? 2 : 1).map((m) => m[1]);
    return Object.fromEntries(roots.flatMap((block) => [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])));
  };
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const light = (rgb) => rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => {
    const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
  };
  const mixed = (a, b, part) => channels(a).map((c, i) => c * part + channels(b)[i] * (1 - part));
  const css = read("style.css");
  for (const dark of [false, true]) {
    const look = dark ? "dark" : "light";
    const c = tokens(css, dark);
    const atLeast = (min, a, b, what) => assert.ok(contrast(a, b) >= min, `${look}: ${what} ${contrast(a, b).toFixed(2)}:1`);
    for (const name of ["text", "muted", "danger", "success", "warning"]) for (const on of ["bg", "hover", "overlay"]) atLeast(4.5, channels(c[name]), channels(c[on]), `${name} on ${on}`);
    atLeast(4.5, channels("#ffffff"), channels(c["danger-solid"]), "white on danger-solid");
    atLeast(4.5, channels(c.warning), mixed(c.warning, c.bg, 0.1), "the number of waiting captures");
    for (const on of ["bg", "overlay"]) atLeast(3, channels(c["toggle-off"]), channels(c[on]), `a switch that is off on ${on}`);
    const rail = tokens(read("rail.css"), dark);
    for (const on of ["bg", "hover"]) atLeast(4.5, channels(rail.muted), channels(rail[on]), `the rail's grey on ${on}`);
    atLeast(4.5, channels("#ffffff"), channels(rail.badge), "white on the rail's badge");
  }
  assert.doesNotMatch(css, /[^-]color: #2f9e44/, "green text from the token");
  console.log("✔ Kontrast der Farben, hell und dunkel");
}

// Flowplan's own notifications are "Benachrichtigungen", as in the web app;
// "Mitteilungen" are only the Mac's own settings of that name.
{
  const own = Object.entries(require("../locales/de.json")).map(([key, text]) => [key, text.replace(/Systemeinstellungen → Mitteilungen/g, "")]);
  assert.deepEqual(own.filter(([, text]) => /mitteilung/i.test(text)), []);
  console.log("✔ Deutsch: ein Wort für Benachrichtigungen");
}

// Mac words in the edit menus on a Mac only, the settings' words elsewhere.
{
  const german = require("../locales/de.json");
  const words = (platform) => contextMenuItems({ isEditable: true, editFlags: {} }, { t: (key) => german[key], platform }).map((i) => i.label);
  for (const platform of ["win32", "linux"]) {
    assert.ok(words(platform).includes("Einfügen") && words(platform).includes("Als reinen Text einfügen"), platform);
    assert.ok(!words(platform).some((label) => /einsetzen/i.test(label)), platform);
  }
  assert.ok(words("darwin").includes("Einsetzen") && words("darwin").includes("Als reinen Text einsetzen"));
  console.log("✔ Bearbeiten-Menü: Wörter des Macs nur auf dem Mac");
}
console.log("features: ok");
