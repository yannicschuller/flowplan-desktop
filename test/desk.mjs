// The search window, the "Heute" window and the notification buttons (#10,
// #13) – the decisions with Node alone, no Electron: shortcuts and their
// conflicts, ranking and merging hits of several instances, the tasks and
// meetings of Today, which button a notification gets, what a press does
// and whether it shows during quiet hours. What the app asks an instance
// (desk-api.js) runs against a stand-in fetch – an instance with the
// notification actions of Flowplan 0.14.3 and an older one without them.
// Usage: node test/desk.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shortcuts = require("../shortcuts.js");

// ⌘, is the settings' key on a Mac (flowplan#1840), nothing else is.
{
  const key = { type: "keyDown", key: ",", meta: true, control: false, alt: false, shift: false };
  assert.equal(shortcuts.isMacSettingsKey(key), true);
  for (const other of [{ type: "keyUp" }, { key: "." }, { meta: false, control: true }, { shift: true }, { alt: true }])
    assert.equal(shortcuts.isMacSettingsKey({ ...key, ...other }), false, JSON.stringify(other));
}
const settings = require("../settings.js");
const switcher = require("../switcher.js");
const today = require("../today.js");
const actions = require("../notification-actions.js");
const notifications = require("../notifications.js");
const deskApi = require("../desk-api.js");
const { createInstanceApi } = require("../instance-api.js");
const strings = require("../strings.js");
const pageIcons = require("../page-icons.js");
const rail = require("../rail.js");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const R = "44444444-4444-4444-8444-444444444444";
const W = "55555555-5555-4555-8555-555555555555";
const W2 = "66666666-6666-4666-8666-666666666666";

// ---- Shortcuts ----
{
  assert.equal(shortcuts.DEFAULT_SWITCHER_SHORTCUT, "Alt+Space");
  for (const platform of ["darwin", "win32", "linux"]) assert.equal(settings.defaults(platform).switcherShortcut, "Alt+Space", `⌥Space / Alt+Space on ${platform}`);
  assert.equal(settings.defaults("darwin").todayWindow, false, "Today is off by default");
  assert.equal(settings.defaults("linux").mentionsBreakThrough, false);
  // One spelling per combination, per platform.
  assert.equal(shortcuts.canonical("CmdOrCtrl+Shift+K", "darwin"), "Command+Shift+K");
  assert.equal(shortcuts.canonical("CommandOrControl+Shift+K", "win32"), "Control+Shift+K");
  assert.equal(shortcuts.canonical("Option+Space", "darwin"), "Alt+Space");
  assert.equal(shortcuts.canonical("Shift+Alt+k", "linux"), null, "a lower-case key is no accelerator");
  assert.ok(shortcuts.same("Ctrl+Shift+Space", "CommandOrControl+Shift+Space", "linux"));
  assert.ok(!shortcuts.same("Ctrl+Shift+Space", "CommandOrControl+Shift+Space", "darwin"), "⌃ is not ⌘ on a Mac");
  assert.ok(shortcuts.same("Super+Space", "Meta+Space", "win32"));
  assert.equal(shortcuts.parse("Shift+Space"), null, "Shift alone is no modifier");
  assert.equal(shortcuts.parse("Space"), null);
  // Checked against the app's own …
  const own = shortcuts.ownShortcuts({ captureShortcut: "CommandOrControl+Shift+Space", callMuteShortcut: "CommandOrControl+Shift+M", switcherShortcut: "Alt+Space", captureActions: [{ id: "task", name: "Aufgabe", shortcut: "CommandOrControl+Shift+T" }] }, "switcher");
  assert.deepEqual(own.map((s) => s.id), ["capture", "callMute", "action:task"], "not itself");
  assert.deepEqual(shortcuts.check("CmdOrCtrl+Shift+Space", { own, platform: "darwin" }), { ok: false, problem: "app", owner: "capture", note: null });
  assert.equal(shortcuts.check("Ctrl+Shift+T", { own, platform: "linux" }).owner, "action:task");
  // … and the system's.
  assert.deepEqual(shortcuts.check("Command+Space", { own, platform: "darwin" }), { ok: false, problem: "system", owner: "spotlight", note: null });
  assert.equal(shortcuts.check("CmdOrCtrl+Space", { own, platform: "darwin" }).owner, "spotlight");
  assert.equal(shortcuts.check("Control+Space", { own, platform: "darwin" }).owner, "inputSource");
  assert.equal(shortcuts.check("Alt+Tab", { own, platform: "win32" }).owner, "appSwitcher");
  assert.equal(shortcuts.check("Super+L", { own, platform: "linux" }).owner, "lockScreen");
  assert.equal(shortcuts.check("CmdOrCtrl+Space", { own, platform: "win32" }).ok, true, "Ctrl+Space is free on Windows");
  // The default is free, with a note per system.
  assert.deepEqual(shortcuts.check("Alt+Space", { own, platform: "darwin" }), { ok: true, problem: null, owner: null, note: "nbsp" });
  assert.equal(shortcuts.check("Alt+Space", { own, platform: "win32" }).note, "windowMenu");
  assert.equal(shortcuts.check("Alt+Shift+Space", { own, platform: "linux" }).note, null);
  assert.equal(shortcuts.check("nonsense", { own }).problem, "invalid");
  // Every system's reason has words.
  for (const table of Object.values(shortcuts.SYSTEM)) for (const owner of Object.values(table)) assert.ok(strings.STRINGS[`switcher.system.${owner}`], owner);
  for (const table of Object.values(shortcuts.NOTES)) for (const note of Object.values(table)) assert.ok(strings.STRINGS[`switcher.note.${note}`], note);
  // settings.js keeps it apart from quick capture's.
  const patched = settings.applyPatch({}, { switcherShortcut: "CommandOrControl+Shift+Space" }, "linux");
  assert.equal(patched.switcherShortcut, "Alt+Space", "not quick capture's combination");
  assert.equal(settings.applyPatch({}, { switcherShortcut: "Ctrl+Alt+K" }, "linux").switcherShortcut, "Ctrl+Alt+K");
  assert.equal(settings.applyPatch({}, { switcherShortcut: null }, "linux").switcherShortcut, null, "off");
  assert.equal(settings.applyPatch({}, { todayWindow: "yes", mentionsBreakThrough: true }, "linux").todayWindow, false, "only true is on");
  assert.equal(settings.settingsOf({ settings: { switcherShortcut: "Ctrl+Shift+Space", captureShortcut: "Ctrl+Shift+Space" } }, "linux").switcherShortcut, "Alt+Space", "from the file: checked against the saved capture shortcut");
  console.log("✔ Kurzbefehl der Suche und Konflikte");
}

// ---- Ranking and merging ----
{
  const s = switcher.textScore;
  assert.ok(s("Meeting notes", "meeting notes") > s("Meeting notes 2024", "meeting notes"), "the whole title first");
  assert.ok(s("Meeting notes", "meet") > s("Team meeting", "meet"), "its start before a word inside");
  assert.ok(s("Team meeting", "meet") > s("Teammeeting", "meet"), "a word's start before inside a word");
  assert.ok(s("Réunion d'équipe", "reunion") > 0, "without accents");
  assert.ok(s("Ölwechsel", "olw") > 0);
  assert.equal(s("Roadmap", "xyz"), 0);
  assert.ok(s("Meeting", "mtg") > 0 && s("Meeting", "mtg") < 20, "letters in order, weakly");
  // The instance's answer, checked: comments and files out, marks gone.
  const raw = [
    { id: A, kind: "document", title: "Roadmap \u0002Q3\u0003", icon: "🗺️", snippet: "the \u0002plan\u0003", space_id: W, updatedAt: "2026-12-01T10:00:00Z" },
    { id: B, rowId: R, kind: "row", title: "Launch", pageTitle: "Projects", space_id: W },
    { id: C, kind: "comment", title: "x" },
    { id: "nope", kind: "document", title: "y" },
    { id: B, kind: "row", title: "no row id" },
  ];
  const clean = switcher.cleanResults(raw);
  assert.deepEqual(clean.map((r) => [r.kind, r.title]), [["document", "Roadmap Q3"], ["row", "Launch"]]);
  assert.equal(clean[0].snippet, "the plan");
  assert.equal(clean[1].parent, "Projects");
  assert.equal(clean[1].rowId, R);
  // Two instances: the exact title of the second beats a weak hit of the first.
  const sources = [
    { profileId: "work", profileName: "Work", active: true, results: [{ id: A, kind: "document", title: "Budget planning 2027", rowId: null }, { id: B, kind: "document", title: "Notes", rowId: null }], tasks: [] },
    { profileId: "home", profileName: "Home", active: false, results: [{ id: A, kind: "document", title: "Budget", rowId: null, journal: false }], tasks: [{ pageId: C, rowId: null, index: 0, text: "Pay budget invoice", page: "Admin", due: "2026-12-13", score: switcher.textScore("Pay budget invoice", "budget") }] },
  ];
  const merged = switcher.merge("budget", sources, []);
  assert.deepEqual(merged.slice(0, 3).map((i) => `${i.profileId}:${i.title}`), ["home:Budget", "work:Budget planning 2027", "home:Pay budget invoice"]);
  assert.equal(merged[0].profileName, "Home", "with several profiles: the profile's name");
  assert.equal(merged.at(-1).id, "search-web", "one line to search on in Flowplan");
  // The same page twice (both workspaces of one instance): once.
  const twice = switcher.merge("notes", [{ profileId: "p", profileName: "P", active: true, results: [{ id: B, kind: "document", title: "Notes" }, { id: B, kind: "document", title: "Notes" }] }], []);
  assert.equal(twice.filter((i) => i.kind === "document").length, 1);
  assert.equal(twice[0].profileName, "", "one profile: no name");
  // Commands: by their name and their English name; ">" lists commands only.
  const t = (key, ...args) => ({ "switcher.cmd.newPage": "Neue Seite", "switcher.cmd.tasks": "Meine Aufgaben", "switcher.cmd.profile": `Zu „${args[0]}“ wechseln` })[key] || key;
  const tEn = (key, ...args) => ({ "switcher.cmd.newPage": "New page", "switcher.cmd.tasks": "My tasks", "switcher.cmd.profile": `Switch to “${args[0]}”` })[key] || key;
  const cmds = switcher.commands({ t, tEn, available: { journal: true, capture: true, today: false, profiles: [{ id: "work", name: "Work" }, { id: "home", name: "Home" }] } });
  assert.ok(cmds.some((c) => c.id === "journal-today") && !cmds.some((c) => c.id === "today-window"), "the Today window only when on");
  assert.ok(cmds.some((c) => c.id === "profile:home"), "switching profiles with several");
  assert.equal(switcher.merge("neue", sources, cmds)[0].id, "new-page", "German");
  assert.equal(switcher.merge("new pa", sources, cmds)[0].id, "new-page", "English");
  assert.ok(!switcher.merge("e", [], cmds).some((i) => i.kind === "command"), "one letter is not enough for a command");
  const onlyCommands = switcher.merge(">", sources, cmds);
  assert.ok(onlyCommands.length && onlyCommands.every((i) => i.kind === "command"));
  assert.equal(switcher.merge(">home", sources, cmds)[0].id, "profile:home");
  // Nothing typed: the recent pages (in their order), then the commands.
  const recent = switcher.merge("", [{ profileId: "p", profileName: "P", active: true, results: [{ id: A, kind: "document", title: "Last" }, { id: B, kind: "document", title: "Before" }] }], cmds);
  assert.deepEqual(recent.slice(0, 2).map((i) => i.title), ["Last", "Before"]);
  assert.equal(recent[2].kind, "command");
  // Where an item leads: an address of its own instance.
  const origin = "https://flowplan.example.com";
  assert.equal(switcher.itemAddress({ kind: "document", id: A }, origin), `${origin}/#page=${A}`);
  assert.equal(switcher.itemAddress({ kind: "row", id: B, rowId: R }, origin), `${origin}/#page=${B}&row=${R}`);
  assert.equal(switcher.itemAddress({ kind: "command", id: "new-page", hash: "#new" }, origin), `${origin}/#new`);
  assert.equal(switcher.itemAddress({ kind: "command", id: "search-web", title: "a&b=c" }, origin), `${origin}/#search=a%26b%3Dc`);
  assert.equal(switcher.itemAddress({ kind: "document", id: "javascript:alert(1)" }, origin), `${origin}/`);
  // The page gets no address, only a reference.
  const shown = switcher.publicItem(merged[0], "h1");
  assert.equal(shown.ref, "h1");
  assert.ok(!("url" in shown) && !("profileId" in shown) && shown.id === undefined);
  console.log("✔ Treffer mehrerer Instanzen gewichtet und zusammengeführt");
}

// ---- Page icons (page-icons.js) ----
{
  const plan = pageIcons.iconPlan;
  const symbol = (name, weight = "regular", color = null) => ({ type: "symbol", weight, name, color });
  // Emoji: as text.
  for (const e of ["⁉️", "🏭", "📱", "🇩🇪", "👩🏽‍💻", "1️⃣"]) assert.deepEqual(plan(e), { type: "emoji", text: e }, e);
  // Named icons (components/ui.tsx): the same Phosphor symbol, regular – never the word.
  assert.deepEqual(plan("hand"), symbol("HandWaving"));
  assert.deepEqual(plan("file"), symbol("FileText"));
  assert.deepEqual(plan("whiteboard", "whiteboard"), symbol("PresentationChart"));
  assert.deepEqual(plan("rocket"), symbol("Rocket"));
  assert.deepEqual(plan("journal"), symbol("Notebook"));
  assert.deepEqual(plan("dashboard"), symbol("Gauge"), "a dashboard page");
  assert.deepEqual(plan("file", "database"), symbol("Table"), "a kind's name: the hit's kind decides");
  assert.deepEqual(plan("file", "row"), symbol("Rows"));
  for (const name of Object.keys(pageIcons.NAMED)) assert.equal(plan(name).type, "symbol", name);
  // The icon library: duotone, in its colour (the library's ten only).
  assert.deepEqual(plan("icon:Rocket:#d44c47"), symbol("Rocket", "duotone", "#d44c47"));
  assert.deepEqual(plan("icon:Rocket:#D44C47"), symbol("Rocket", "duotone", "#d44c47"));
  assert.deepEqual(plan("icon:Rocket:#123456"), symbol("Rocket", "duotone", null), "another colour: muted");
  assert.deepEqual(plan("icon:Rocket"), symbol("Rocket", "duotone", null));
  assert.deepEqual(plan("icon:NoSuchIcon:#d44c47"), symbol("FileText"), "not in the library: the kind's default");
  assert.deepEqual(plan("icon:Rocket:red", "database"), symbol("Table"));
  for (const name of pageIcons.LIBRARY) assert.equal(plan(`icon:${name}:#337ea9`).name, name);
  // Uploaded images: fetched by the app, the kind's default meanwhile.
  assert.deepEqual(plan("/api/files/f-1", "row"), { type: "image", path: "/api/files/f-1", fallback: symbol("Rows") });
  for (const bad of ["/api/files/../x", "https://evil.example/api/files/x", "/api/share/t/files/x", "//evil.example/api/files/x"]) assert.equal(plan(bad).type, "symbol", bad);
  // Anything else: the kind's default, never the text.
  for (const bad of ["garbage", "<svg onload=x>", "", null, undefined, 42, "x".repeat(300), "javascript:alert(1)"]) assert.deepEqual(plan(bad), symbol("FileText"), String(bad).slice(0, 20));
  assert.deepEqual(plan("", "whiteboard"), symbol("PresentationChart"));
  // The page checks a plan again: known files and colours only.
  assert.deepEqual(pageIcons.cleanPlan(symbol("Rocket", "duotone", "#d44c47")), symbol("Rocket", "duotone", "#d44c47"));
  assert.equal(pageIcons.cleanPlan(symbol("../../x", "duotone")), null);
  assert.equal(pageIcons.cleanPlan(symbol("Rocket", "bold")), null);
  assert.equal(pageIcons.cleanPlan(symbol("HandWaving", "duotone")), null, "a weight the app does not ship");
  assert.deepEqual(pageIcons.cleanPlan(symbol("Rocket", "duotone", "red;background:url(x)")), symbol("Rocket", "duotone", null));
  assert.deepEqual(pageIcons.cleanPlan({ type: "image", path: "/api/files/x", fallback: symbol("FileText") }), { type: "image", fallback: symbol("FileText") });
  assert.equal(pageIcons.cleanPlan({ type: "emoji", text: "hand" }), null);
  // Every symbol a plan can name is a file of the app, with its class.
  const css = readFileSync(join(root, "pages", "page-icons.css"), "utf8");
  for (const [weight, name] of pageIcons.symbolFiles()) {
    const svg = readFileSync(join(root, "pages", "page-icons", weight, `${name}.svg`), "utf8");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 256 256">/, name);
    assert.doesNotMatch(svg, /script|href|url\(|style|\son[a-z]+=|<image|<use|foreignObject/i, name);
    assert.ok(css.includes(`.${pageIcons.symbolClass({ weight, name })} {`), `${weight} ${name}: class`);
  }
  for (const color of pageIcons.COLORS) assert.ok(css.includes(`.page-icon.${pageIcons.colorClass(color)} {`), color);
  assert.match(readFileSync(join(root, "pages", "page-icons", "LICENSE"), "utf8"), /MIT License[\s\S]*Phosphor Icons/);
  // The search's hits: the stored value whole, the page gets the plan.
  const [hit] = switcher.cleanResults([{ id: A, kind: "document", title: "X", icon: "icon:Handshake:#9065b0" }]);
  assert.equal(hit.icon, "icon:Handshake:#9065b0", "not cut off");
  const hits = [
    { kind: "document", icon: "⁉️" },
    { kind: "document", icon: "hand" },
    { kind: "whiteboard", icon: "whiteboard" },
    { kind: "document", icon: "icon:Rocket:#d44c47" },
    { kind: "row", icon: "/api/files/abc" },
    { kind: "document", icon: "", journal: true },
    { kind: "task", icon: "" },
    { kind: "command", id: "new-page" },
  ].map((item, i) => switcher.publicItem(item, `h${i}`).icon);
  assert.deepEqual(hits, [
    { type: "emoji", text: "⁉️" },
    symbol("HandWaving"),
    symbol("PresentationChart"),
    symbol("Rocket", "duotone", "#d44c47"),
    { type: "image", fallback: symbol("Rows") },
    symbol("Notebook"),
    null,
    null,
  ]);
  assert.equal(switcher.imagePath({ kind: "row", icon: "/api/files/abc" }), "/api/files/abc");
  assert.equal(switcher.imagePath({ kind: "document", icon: "hand" }), null);
  assert.equal(switcher.imagePath({ kind: "task", icon: "/api/files/abc" }), null);
  console.log("✔ Seitensymbole: Emoji, benannt, Bibliothek, Bild, unbekannt");
}

// An uploaded page icon: from the profile's own instance, a small raster
// image by its bytes, nothing else.
{
  const origin = "https://flowplan.example.com";
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const seen = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    seen.push({ path: u.pathname, redirect: init.redirect });
    const body = (bytes, type, headers = {}) => new Response(bytes, { headers: { "Content-Type": type, ...headers } });
    if (u.pathname === "/api/files/png") return body(png, "image/png");
    if (u.pathname === "/api/files/svg") return body(new TextEncoder().encode("<svg onload=alert(1)></svg>"), "image/svg+xml");
    if (u.pathname === "/api/files/lie") return body(new TextEncoder().encode("<html>"), "image/png");
    if (u.pathname === "/api/files/big") return body(new Uint8Array(rail.MAX_LOOK_IMAGE + 1).fill(0x89), "image/png");
    if (u.pathname === "/api/files/moved") return Object.defineProperty(body(png, "image/png"), "url", { value: "https://evil.example/x.png" });
    return new Response("{}", { status: 404 });
  };
  const api = createInstanceApi({ origin, fetch });
  assert.equal(await deskApi.pageImage(api, "/api/files/png"), `data:image/png;base64,${Buffer.from(png).toString("base64")}`);
  assert.ok(seen.every((c) => c.redirect === "error"), "no redirects");
  assert.equal(await deskApi.pageImage(api, "/api/files/svg"), null, "no SVG from the network");
  assert.equal(await deskApi.pageImage(api, "/api/files/lie"), null, "the kind by its bytes");
  await assert.rejects(deskApi.pageImage(api, "/api/files/big"), /too-large/);
  await assert.rejects(deskApi.pageImage(api, "/api/files/moved"));
  await assert.rejects(deskApi.pageImage(api, "/api/files/gone"));
  await assert.rejects(deskApi.pageImage(api, "https://evil.example/api/files/png"));
  console.log("✔ Hochgeladene Seitensymbole: eigener Ursprung, Rasterbild, begrenzt");
}

// ---- Today ----
{
  const answer = {
    tasks: [
      { pageId: A, rowId: null, index: 0, text: "Write report", title: "Q4", due: "2026-12-13", checked: false },
      { pageId: A, rowId: null, index: 1, text: "Old one", title: "Q4", due: "2026-12-10", checked: false },
      { pageId: A, rowId: null, index: 2, text: "Done", due: "2026-12-13", checked: true },
      { pageId: B, rowId: R, index: 0, text: "Later", due: "2026-12-20" },
      { pageId: "x", index: 0, text: "bad" },
      { pageId: C, index: -1, text: "bad index" },
    ],
    others: [{ tasks: [{ pageId: A, rowId: null, index: 0, text: "Write report", due: "2026-12-13" }, { pageId: C, index: 3, text: "No date" }] }],
  };
  const open = today.openTasks(answer);
  assert.deepEqual(open.map((t) => t.raw), ["Write report", "Old one", "Later", "No date"], "open, checked, once");
  const due = today.dueToday(open, "2026-12-13");
  assert.deepEqual(due.tasks.map((t) => [t.raw, t.overdue]), [["Old one", true], ["Write report", false]], "the oldest first");
  // The command as My tasks sends it – with the whole text.
  const long = { ...open[0], raw: "x".repeat(400), text: "x".repeat(160) };
  assert.deepEqual(today.taskCommand(long, { checked: true }, "2026-12-13"), { action: "task.update", pageId: A, index: 0, text: "x".repeat(400), checked: true, today: "2026-12-13" });
  assert.deepEqual(today.taskCommand(open[2], { due: "2026-12-14" }, "2026-12-13"), { action: "task.update", pageId: B, rowId: R, index: 0, text: "Later", due: "2026-12-14" });
  // "Rückgängig": what My tasks sends, with the state and the rule from before.
  const [plain, monthly] = today.openTasks({ tasks: [{ pageId: A, index: 0, text: "Call", status: "in_progress", repeat: null }, { pageId: B, rowId: R, index: 2, text: "Rent", repeat: "monthly/1/d=1" }] });
  assert.deepEqual(today.undoCommand(plain), { action: "tasks.batch.undo", undo: [{ kind: "task.update", pageId: A, rowId: null, index: 0, text: "Call", status: "in_progress" }] });
  assert.deepEqual(
    today.undoCommand(monthly),
    {
      action: "tasks.batch.undo",
      undo: [
        { kind: "task.delete", pageId: B, rowId: R, index: 3, text: "Rent" },
        { kind: "task.update", pageId: B, rowId: R, index: 2, text: "Rent", status: "open", repeat: "monthly/1/d=1" },
      ],
    },
    "the next occurrence goes, the rule comes back",
  );
  // "Morgen": never back.
  assert.equal(today.postponed("2026-12-13", "2026-12-13"), "2026-12-14");
  assert.equal(today.postponed("2026-12-10", "2026-12-13"), "2026-12-14", "an overdue task: tomorrow");
  assert.equal(today.postponed("2026-12-20", "2026-12-13"), "2026-12-21", "further ahead: one day on");
  assert.equal(today.postponed(null, "2026-12-31"), "2027-01-01");
  assert.equal(today.nextDay("2028-02-28"), "2028-02-29");
  // The next meeting of all profiles: a running one first, declined ones never.
  const now = Date.UTC(2026, 11, 13, 9, 0);
  const meeting = (id, startMin, len, extra = {}) => ({ id, title: id === A ? "Standup" : "Review", start: now + startMin * 60_000, end: now + (startMin + len) * 60_000, status: "scheduled", response: "accepted", ...extra });
  const answers = [
    { profileId: "work", profileName: "Work", data: { meetings: [meeting(A, 30, 15), meeting(C, -5, 30, { response: "declined" })] } },
    { profileId: "home", profileName: "Home", data: { meetings: [meeting(B, -10, 30), { id: R, status: "poll", start: now, end: now + 1 }] } },
  ];
  const next = today.nextMeeting(answers, now);
  assert.equal(next.id, B);
  assert.equal(next.running, true);
  assert.equal(next.profileId, "home");
  assert.equal(today.nextMeeting([answers[0]], now).id, A);
  assert.equal(today.nextMeeting([answers[0]], now + 60 * 60_000), null, "over");
  assert.equal(today.joinable(today.nextMeeting([answers[0]], now), now), false, "in 30 minutes: open, not join");
  assert.equal(today.joinable(today.nextMeeting([answers[0]], now + 26 * 60_000), now + 26 * 60_000), true, "from five minutes before");
  assert.equal(today.meetingAddress("https://f.example", A), `https://f.example/#meeting/${A}`);
  assert.equal(today.meetingAddress("https://f.example", A.toUpperCase(), { join: true }), `https://f.example/#meeting/${A}?join=1`, "Beitreten: joined at once (Flowplan 0.14.3)");
  assert.equal(today.meetingAddress("https://f.example", "x?join=1", { join: true }), "https://f.example/", "only a meeting's id");
  assert.equal(today.journalTodayAddress("https://f.example"), "https://f.example/#journal/today", "Heute im Journal: the web app's own");
  // The journal of a quick note: the last one used, else the first.
  const targets = { targets: [{ id: A, kind: "database" }, { id: B, kind: "journal", name: "Work log" }, { id: C, kind: "journal", name: "Diary" }] };
  assert.equal(today.journalFor(targets, [A, C]).id, C);
  assert.equal(today.journalFor(targets, []).id, B);
  assert.equal(today.journalFor({ targets: [] }, []), null);
  console.log("✔ Heute: Aufgaben, nächstes Meeting, Journal");
}

// ---- Notification buttons and quiet hours ----
{
  const chat = { id: "n1", kind: "chat", subtype: "", url: `/#chat/${A}/${B}`, text: "Anna: lunch?", detail: "" };
  const chatMention = { id: "n2", kind: "mention", subtype: "chat_mention", url: `/#chat/${A}/${B}`, text: "Anna mentioned you" };
  const due = { id: "n3", kind: "task_due", url: `/#page=${A}`, text: "Due today: Write report (“Q4”)", detail: "" };
  const assignment = { id: "n4", kind: "mention", url: `/#page=${B}&row=${R}`, text: "Anna gave you a task in “Launch”: Call the printer" };
  const comment = { id: "n5", kind: "comment", url: `/#page=${A}`, text: "Ben commented" };
  assert.deepEqual(actions.targetOf(chat.url), { type: "chat", channelId: A, messageId: B });
  assert.deepEqual(actions.targetOf(`https://x.example/#page=${A}&row=${R}`), { type: "page", pageId: A, rowId: R });
  assert.equal(actions.targetOf("/#inbox"), null);
  assert.equal(actions.targetOf("/no-hash"), null);
  // Mentions: by subtype where the instance names it, else by kind.
  assert.equal(actions.isMention(chatMention), true);
  assert.equal(actions.isMention({ kind: "mention", subtype: "assignment" }), false);
  assert.equal(actions.isMention({ kind: "mention" }), true);
  assert.equal(actions.isMention(chat), false);
  // Quiet hours, "Nicht stören", the system's Do Not Disturb.
  assert.equal(actions.showDecision(chat, {}), "show");
  for (const quiet of [{ server: true }, { app: true }, { system: true }]) {
    assert.equal(actions.showDecision(chat, quiet), "hold", JSON.stringify(quiet));
    assert.equal(actions.showDecision(chatMention, quiet), "hold", "mentions too, unless wanted");
    assert.equal(actions.showDecision(chat, { ...quiet, mentions: true }), "hold", "a chat message is no mention");
  }
  assert.equal(actions.showDecision(chatMention, { server: true, mentions: true }), "show");
  assert.equal(actions.showDecision(chatMention, { system: true, mentions: true }), "urgent", "through the system's Do Not Disturb as urgent");
  assert.equal(actions.showDecision(chatMention, { system: null, mentions: true }), "show", "unknown is not quiet");
  // The task a notification is about.
  const tasks = today.openTasks({
    tasks: [
      { pageId: A, index: 0, text: "Write report", due: "2026-12-13" },
      { pageId: A, index: 1, text: "Plan next week", due: "2026-12-15" },
      { pageId: B, rowId: R, index: 0, text: "Call the printer", due: null },
      { pageId: B, rowId: R, index: 1, text: "Order paper", due: null },
    ],
  });
  assert.equal(actions.taskOf(due, tasks, "2026-12-13").raw, "Write report", "quoted");
  assert.equal(actions.taskOf({ ...due, text: "Heute fällig: …" }, tasks, "2026-12-13").raw, "Write report", "the only one due on the page");
  assert.equal(actions.taskOf(assignment, tasks, "2026-12-13").raw, "Call the printer", "an assignment by its quoted text");
  assert.equal(actions.taskOf({ ...assignment, text: "Anna mentioned you in “Launch”" }, tasks, "2026-12-13"), null, "a mention without a task's text: none");
  assert.equal(actions.taskOf({ ...assignment, subtype: "mention", text: assignment.text }, tasks, "2026-12-13"), null, "a page mention is no task");
  assert.equal(actions.taskOf(comment, tasks, "2026-12-13"), null);
  assert.equal(actions.taskOf({ ...due, url: `/#page=${C}` }, tasks, "2026-12-13"), null, "no task there");
  // The buttons per system.
  const tt = (key) => key;
  const task = tasks[0];
  assert.deepEqual(actions.actionsFor(chat, { platform: "darwin", t: tt }), { reply: true, buttons: [], replyPlaceholder: "notifications.replyPlaceholder" });
  assert.equal(actions.actionsFor(chatMention, { platform: "win32", t: tt }).reply, true, "a mention in the chat: reply too");
  assert.deepEqual(actions.actionsFor(due, { platform: "win32", task, t: tt }).buttons.map((b) => b.id), ["done", "hour", "tomorrow"]);
  assert.deepEqual(actions.actionsFor(chat, { platform: "linux", t: tt }), { reply: false, buttons: [], replyPlaceholder: "" }, "Linux: a click opens it");
  assert.deepEqual(actions.actionsFor(comment, { platform: "darwin", t: tt }).buttons, []);
  // What a press does.
  const taskButtons = actions.actionsFor(due, { platform: "darwin", task, t: tt });
  assert.deepEqual(actions.route(taskButtons, { type: "action", index: 0 }), { op: "done" });
  assert.deepEqual(actions.route(taskButtons, { type: "action", index: 1 }), { op: "hour" });
  assert.deepEqual(actions.route(taskButtons, { type: "action", index: 2 }), { op: "tomorrow" });
  assert.deepEqual(actions.route(taskButtons, { type: "action", index: 7 }), { op: "open" });
  const replyButtons = actions.actionsFor(chat, { platform: "darwin", t: tt });
  assert.deepEqual(actions.route(replyButtons, { type: "reply", text: "  Sure!\r\n12:30  " }), { op: "reply", text: "Sure!\n12:30" });
  assert.deepEqual(actions.route(replyButtons, { type: "reply", text: "   " }), { op: "open" }, "nothing typed: opens");
  assert.deepEqual(actions.route(taskButtons, { type: "reply", text: "hi" }), { op: "open" }, "no reply field: opens");
  assert.equal(actions.route(replyButtons, { type: "reply", text: "x".repeat(9000) }).text.length, actions.MAX_REPLY);
  // "In 1 Stunde": kept, due in an hour, once per notification.
  const t0 = 1_000_000;
  let list = actions.snooze([], { profileId: "p", id: "n3", kind: "task_due", title: "Due", body: "", url: due.url }, t0);
  list = actions.snooze(list, { profileId: "p", id: "n3", kind: "task_due", title: "Due", body: "", url: due.url }, t0 + 10);
  assert.equal(list.length, 1);
  assert.equal(list[0].at, t0 + 10 + actions.HOUR);
  assert.deepEqual(actions.dueSnoozed(list, t0 + actions.HOUR).due, []);
  assert.equal(actions.dueSnoozed(list, t0 + 10 + actions.HOUR).due.length, 1);
  assert.deepEqual(actions.cleanSnoozed([null, { profileId: "p" }, { profileId: "p", id: "x", at: "soon" }]), []);
  for (let i = 0; i < 30; i++) list = actions.snooze(list, { profileId: "p", id: `x${i}`, title: "t", url: "" }, t0 + i);
  assert.equal(list.length, 20, "at most 20");
  // The system's Do Not Disturb on Linux.
  assert.equal(actions.gnomeDnd("false\n"), true);
  assert.equal(actions.gnomeDnd("true"), false);
  assert.equal(actions.gnomeDnd(""), null);
  assert.equal(actions.inhibitedDnd("(<true>,)\n"), true);
  assert.equal(actions.inhibitedDnd("(<false>,)"), false);
  assert.equal(actions.inhibitedDnd("Error: no such property"), null);
  // The feed keeps what the buttons need; present() carries it.
  const feed = notifications.cleanFeed({ notifications: [{ id: "a", kind: "task_due", subtype: "task_due", text: "x", url: "/#page=1", push: true }, { id: "b", kind: "<script>", subtype: 7 }] });
  assert.deepEqual(feed.notifications.map((n) => [n.kind, n.subtype]), [["task_due", "task_due"], ["", ""]]);
  const shown = notifications.present([{ ...feed.notifications[0], urgent: true }]);
  assert.equal(shown[0].kind, "task_due");
  assert.equal(shown[0].urgent, true);
  assert.equal(shown[0].actions, null, "an older instance names no buttons");
  assert.equal(feed.actionsApi, false, "items without `actions`: an older instance");
  assert.equal(notifications.cleanFeed({ notifications: [] }).actionsApi, null, "nothing to tell by");
  console.log("✔ Knöpfe an Mitteilungen und Ruhezeiten");
}

// ---- Buttons the instance names (Flowplan 0.14.3) ----
{
  const tt = (key) => key;
  // The feed: `actions` and `subtype` kept, unknown actions dropped.
  const feed = notifications.cleanFeed({
    notifications: [
      { id: "t1", kind: "mention", subtype: "assignment", text: "Anna gave you a task", url: `/#page=${A}`, push: true, actions: ["done", "tomorrow", "read"] },
      { id: "c1", kind: "comment", subtype: "comment_mention", text: "Ben mentioned you", url: `/#page=${A}&thread=x`, push: true, actions: ["reply", "read", "approve", 7] },
      { id: "s1", kind: "share", subtype: null, text: "Shared", url: "/#inbox", push: true, actions: ["read"] },
      { id: "m1", kind: "meeting", subtype: "meeting_reminder", text: "Gleich: Standup", url: `/#meeting/${B.toUpperCase()}`, push: true, actions: ["read"] },
    ],
  });
  assert.equal(feed.actionsApi, true);
  const [taskN, commentN, shareN, meetingN] = feed.notifications.map((n) => notifications.present([n])[0]);
  assert.deepEqual(taskN.actions, ["done", "tomorrow", "read"]);
  assert.deepEqual(commentN.actions, ["reply", "read"], "approvals are the phone's");
  assert.equal(shareN.subtype, "");
  const taken = notifications.takeNew({ primed: true, seen: [] }, { notifications: [{ id: "x", kind: "share", text: "y", push: true, createdAt: "2026-12-13T09:00:00Z", actions: ["read"] }] });
  assert.equal(taken.actionsApi, true);
  assert.deepEqual(taken.fresh[0].actions, ["read"]);
  // Mentions by subtype: an assignment is none, a comment mention is.
  assert.equal(actions.isMention(taskN), false);
  assert.equal(actions.isMention(commentN), true);
  // Exactly the buttons allowed, "In 1 Stunde" next to a task's.
  assert.deepEqual(actions.actionsFor(taskN, { platform: "darwin", t: tt }).buttons.map((b) => b.id), ["done", "hour", "tomorrow", "read"]);
  assert.equal(actions.actionsFor(taskN, { platform: "darwin", t: tt }).buttons[3].label, "notifications.markRead");
  assert.deepEqual(actions.actionsFor({ ...taskN, actions: ["tomorrow"] }, { platform: "win32", t: tt }).buttons.map((b) => b.id), ["hour", "tomorrow"]);
  const commentButtons = actions.actionsFor(commentN, { platform: "win32", t: tt });
  assert.equal(commentButtons.reply, true, "a reply field on a comment too");
  assert.deepEqual(commentButtons.buttons.map((b) => b.id), ["read"]);
  assert.deepEqual(actions.actionsFor(shareN, { platform: "darwin", t: tt }), { reply: false, buttons: [{ id: "read", label: "notifications.markRead" }], replyPlaceholder: "" });
  assert.deepEqual(actions.actionsFor({ ...shareN, actions: [] }, { platform: "darwin", t: tt }).buttons, [], "none allowed: none");
  assert.deepEqual(actions.actionsFor(taskN, { platform: "linux", t: tt }).buttons, [], "Linux: a click opens it");
  // The task is the instance's business: no guessing, also without open tasks.
  assert.deepEqual(actions.actionsFor({ ...taskN, url: "/#inbox" }, { platform: "darwin", task: null, t: tt }).buttons.map((b) => b.id), ["done", "hour", "tomorrow", "read"]);
  // What each press sends (POST /api/notifications/action).
  const taskButtons = actions.actionsFor(taskN, { platform: "darwin", t: tt });
  const op = (index) => actions.route(taskButtons, { type: "action", index });
  assert.deepEqual(actions.serverRequest(taskN, op(0), "2026-12-13"), { action: "done", notificationId: "t1" });
  assert.equal(actions.serverRequest(taskN, op(1), "2026-12-13"), null, "In 1 Stunde: the app's own");
  assert.deepEqual(actions.serverRequest(taskN, op(2), "2026-12-13"), { action: "tomorrow", notificationId: "t1", today: "2026-12-13" }, "with the computer's day");
  assert.deepEqual(actions.serverRequest(taskN, op(2), "13.12.2026"), { action: "tomorrow", notificationId: "t1" });
  assert.deepEqual(actions.serverRequest(taskN, op(3)), { action: "read", notificationId: "t1" });
  const replied = actions.route(commentButtons, { type: "reply", text: "  On it\r\n" });
  assert.deepEqual(actions.serverRequest(commentN, replied), { action: "reply", notificationId: "c1", text: "On it" });
  assert.equal(actions.serverRequest(commentN, { op: "reply", text: "   " }), null);
  assert.equal(actions.serverRequest(commentN, { op: "done" }), null, "not allowed for it");
  assert.equal(actions.serverRequest({ ...taskN, actions: null }, { op: "done" }), null, "an older instance: the commands");
  assert.equal(actions.serverRequest(taskN, { op: "open" }), null);
  // A refused press: 409 says the task changed; the rest failed.
  assert.equal(actions.failureOf({ kind: "rejected", status: 409 }), "changed");
  assert.equal(actions.failureOf({ kind: "in-progress", status: 409 }), "failed");
  for (const status of [400, 403, 404, 422, 429, 500]) assert.equal(actions.failureOf({ kind: "rejected", status }), "failed", String(status));
  assert.equal(actions.failureOf(new Error("x")), "failed");
  // A meeting's reminder joins it (device check in the web app); an older
  // instance's and every other notification open their address.
  assert.equal(actions.clickUrl(meetingN), `/#meeting/${B}?join=1`);
  assert.equal(actions.clickUrl({ ...meetingN, actions: null }), meetingN.url);
  assert.equal(actions.clickUrl({ ...meetingN, subtype: "meeting_update" }), meetingN.url);
  assert.equal(actions.clickUrl({ ...meetingN, url: `/#meeting/${B}?join=1` }), `/#meeting/${B}?join=1`);
  assert.equal(actions.clickUrl(taskN), taskN.url);
  // "In 1 Stunde" comes again with the instance's buttons.
  const kept = actions.snooze([], { profileId: "p", id: "t1", kind: "mention", subtype: "assignment", title: "x", body: "", url: taskN.url, actions: taskN.actions }, 0);
  assert.deepEqual(kept[0].actions, ["done", "tomorrow", "read"]);
  assert.equal(actions.snooze([], { profileId: "p", id: "o", title: "x", url: "" }, 0)[0].actions, null);
  console.log("✔ Knöpfe, die die Instanz nennt (Flowplan 0.14.3)");
}

// ---- What the app asks an instance ----
{
  const origin = "https://flowplan.example.com";
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname, query: Object.fromEntries(u.searchParams), method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null, origin: init.headers?.Origin, key: init.headers?.["Idempotency-Key"] });
    const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json", ...headers } });
    if (u.pathname === "/api/bootstrap") return json({ workspace: { id: W }, user: { id: A, name: "Ann" }, workspaces: [{ id: W, name: "One" }, { id: W2, name: "Two" }], spaces: [], pages: [] });
    if (u.pathname === "/api/search") {
      const ws = u.searchParams.get("workspace");
      return json(ws === W ? [{ id: A, kind: "document", title: "A1" }, { id: B, kind: "document", title: "A2" }] : [{ id: C, kind: "database", title: "B1" }]);
    }
    if (u.pathname === "/api/search/recent") return json([{ id: A, kind: "document", title: "Recent", visitedAt: 1 }]);
    if (u.pathname === "/api/tasks") return json({ tasks: [{ pageId: A, index: 0, text: "T", due: "2026-12-13" }], others: [] });
    if (u.pathname === "/api/scheduling/meetings") return u.searchParams.get("workspace") === W2 ? (meetingsDown ? json({ error: "Service unavailable" }, 503) : json({ error: "Keine Berechtigung" }, 403)) : json({ meetings: [{ id: A, title: "M", start: 1, end: 2, status: "scheduled" }] });
    if (u.pathname === "/api/command" && JSON.parse(init.body).action === "tasks.batch.undo" && undoAnswer) return json(...undoAnswer);
    if (u.pathname === "/api/command") return json({ ok: true });
    // Flowplan 0.14.3 (lib/notification-actions.ts): the instance's Origin,
    // an Idempotency-Key replayed, the task changed meanwhile.
    if (u.pathname === "/api/notifications/action" && init.method === "POST" && newer) {
      if (init.headers?.Origin !== origin) return json({ error: "Ungültiger Ursprung." }, 403);
      const body = JSON.parse(init.body);
      const key = init.headers["Idempotency-Key"];
      if (key && answered.has(key)) return json(answered.get(key), 200, { "Idempotent-Replayed": "true" });
      if (body.notificationId === "gone") return json({ error: "Notification not found." }, 404);
      if (body.notificationId === "changed") return json({ error: "The task no longer exists as it was. Please open it in Flowplan." }, 409);
      const answer = { ok: true, action: body.action, ...(body.action === "tomorrow" ? { due: "2026-12-14" } : {}), unread: 2 };
      if (key) answered.set(key, answer);
      return json(answer);
    }
    return json({ error: "Nicht gefunden." }, 404);
  };
  const answered = new Map();
  let newer = true;
  let meetingsDown = false;
  let undoAnswer = null;
  const api = createInstanceApi({ origin, fetch });
  const found = await deskApi.search(api, "a", { timeZone: "Europe/Berlin" });
  assert.deepEqual(found.map((r) => r.title), ["A1", "B1", "A2"], "the workspaces' best in turns");
  const searches = calls.filter((c) => c.path === "/api/search");
  assert.deepEqual(searches.map((c) => c.query.workspace), [W, W2]);
  assert.equal(searches[0].query.q, "a");
  assert.equal(searches[0].query.tz, "Europe/Berlin");
  assert.deepEqual((await deskApi.search(api, "", { recent: true })).map((r) => r.title), ["Recent", "Recent"], "recently visited of each workspace (merge() keeps one)");
  const tasks = await deskApi.openTasks(api);
  assert.equal(tasks[0].raw, "T");
  await deskApi.updateTask(api, tasks[0], { checked: true }, "2026-12-13");
  const tick = calls.at(-1);
  assert.equal(tick.method, "POST");
  assert.equal(tick.origin, origin, "with the instance's Origin");
  assert.deepEqual(tick.body, { action: "task.update", pageId: A, index: 0, text: "T", checked: true, today: "2026-12-13" });
  // Open again, under the key of this one tick. An instance before 0.14.0 does
  // not know the command: unticked, but never a task that comes again – its
  // next occurrence would stay.
  await deskApi.reopenTask(api, tasks[0], "k1");
  assert.deepEqual([calls.at(-1).body, calls.at(-1).key], [today.undoCommand(tasks[0]), "k1"]);
  undoAnswer = [{ error: "Unbekannte Aktion." }, 400];
  await deskApi.reopenTask(api, tasks[0], "k2");
  assert.deepEqual(calls.at(-1).body, { action: "task.update", pageId: A, index: 0, text: "T", checked: false });
  const asked = calls.length;
  await assert.rejects(deskApi.reopenTask(api, { ...tasks[0], repeat: "monthly/1/d=1" }, "k3"), (e) => e.status === 400);
  assert.equal(calls.length, asked + 1, "nothing else is sent");
  // Refused, or left as it was with a reason: said, not taken for done.
  for (undoAnswer of [[{ error: "Changed." }, 409], [{ ok: true, skipped: 1, reason: "Changed." }]]) await assert.rejects(deskApi.reopenTask(api, tasks[0], "k4"), (e) => e.detail === "Changed.");
  undoAnswer = null;
  const m = await deskApi.meetings(api, 1000);
  assert.equal(m.meetings.length, 1, "a workspace without scheduling rights is left out");
  assert.equal(m.failed, null, "it said so, nothing is missing");
  // A workspace that could not be asked: what the others have, and why.
  meetingsDown = true;
  const partly = await deskApi.meetings(api, 1000);
  assert.deepEqual([partly.meetings.length, partly.failed?.kind], [1, "server"]);
  meetingsDown = false;
  await deskApi.replyInChat(api, { channelId: A, messageId: B }, "Sure");
  const reply = calls.at(-1);
  assert.equal(reply.body.action, "chat.send");
  assert.equal(reply.body.channelId, A);
  assert.equal(reply.body.text, "Sure");
  assert.match(reply.body.messageId, /^[0-9a-f-]{36}$/, "a message id of its own: sent once");
  await deskApi.markRead(api, "n1");
  assert.deepEqual(calls.at(-1).body, { action: "notification.mark", notificationId: "n1", read: true });
  // A notification's button (Flowplan 0.14.3).
  const done = await deskApi.notificationAction(api, { action: "done", notificationId: "t1" });
  const press = calls.at(-1);
  assert.equal(press.path, "/api/notifications/action");
  assert.equal(press.method, "POST");
  assert.equal(press.origin, origin, "with the instance's Origin (its CSRF check)");
  assert.match(press.key, /^[0-9a-f-]{36}$/, "an Idempotency-Key per press");
  assert.deepEqual(press.body, { action: "done", notificationId: "t1" });
  assert.deepEqual(done, { ok: true, action: "done", unread: 2 });
  const later = await deskApi.notificationAction(api, { action: "tomorrow", notificationId: "t1", today: "2026-12-13" }, "k-1");
  assert.equal(later.due, "2026-12-14");
  assert.deepEqual(await deskApi.notificationAction(api, { action: "tomorrow", notificationId: "t1", today: "2026-12-13" }, "k-1"), later, "the same press again: done once");
  assert.notEqual(calls.at(-1).key, press.key);
  await deskApi.notificationAction(api, { action: "reply", notificationId: "c1", text: "On it" });
  assert.deepEqual(calls.at(-1).body, { action: "reply", notificationId: "c1", text: "On it" });
  // Refused: 409 – the task changed (the notice opens it) –, 404 not yours.
  const changed = await deskApi.notificationAction(api, { action: "done", notificationId: "changed" }).then(() => null, (e) => e);
  assert.equal(changed.status, 409);
  assert.equal(actions.failureOf(changed), "changed");
  const gone = await deskApi.notificationAction(api, { action: "read", notificationId: "gone" }).then(() => null, (e) => e);
  assert.equal(gone.status, 404);
  assert.equal(actions.failureOf(gone), "failed");
  // An older instance: no `actions` in its feed, so the buttons go the
  // old way (task.update, chat.send, notification.mark above) – and its
  // answer to the new path is a 404 that never crashes anything.
  newer = false;
  const old = await deskApi.notificationAction(api, { action: "read", notificationId: "t1" }).then(() => null, (e) => e);
  assert.equal(old.status, 404);
  assert.equal(actions.serverRequest({ id: "t1", kind: "task_due", actions: null }, { op: "done" }), null, "not asked of an older instance");
  console.log("✔ Anfragen an die Instanz");
}

// ---- The pages ----
{
  for (const name of ["switcher.html", "today.html", "settings.html"]) {
    const html = readFileSync(join(root, "pages", name), "utf8");
    for (const [, key] of html.matchAll(/data-i18n(?:-\w+)?="([^"]+)"/g)) assert.ok(strings.STRINGS[key], `${name}: ${key}`);
    assert.match(html, /script-src 'self'/, `${name}: CSP without inline scripts`);
    assert.doesNotMatch(html, /<script>|\sstyle="|\son[a-z]+="/, `${name}: no inline script or style`);
  }
  for (const name of ["switcher-page.js", "today-page.js", "settings-desk.js"]) {
    const source = readFileSync(join(root, "pages", name), "utf8");
    for (const [, key] of source.matchAll(/\bt\("([a-zA-Z.]+)"/g)) assert.ok(strings.STRINGS[key], `${name}: ${key}`);
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|\.style\./, `${name}: text only, no inline styles`);
  }
  // The windows' bridge: only their channels.
  const preload = readFileSync(join(root, "pages", "desk-preload.js"), "utf8");
  assert.deepEqual([...preload.matchAll(/"(flowplan:[a-z-]+)"/g)].map((m) => m[1]).filter((c) => !/^flowplan:(switcher|today)-/.test(c)), ["flowplan:strings"]);
  const desk = readFileSync(join(root, "desk.js"), "utf8");
  for (const [, channel] of desk.matchAll(/deps\.handle\("(flowplan:[a-z-]+)"/g)) assert.match(desk, new RegExp(`deps\\.handle\\("${channel}", [^\\n]*, from(Switcher|Today)\\);`), `${channel}: its own window only`);
  // Every key of the catalogue the code names exists.
  for (const file of ["desk.js", "switcher.js", "notification-actions.js", "tray.js"]) {
    const source = readFileSync(join(root, file), "utf8");
    for (const [, key] of source.matchAll(/"((?:switcher|today|notifications|tray|settings)\.[a-zA-Z.]+)"/g)) if (!key.endsWith(".") && !key.endsWith(".html")) assert.ok(strings.STRINGS[key], `${file}: ${key}`);
  }
  console.log("✔ Seiten ohne Inline-Skripte, Wörter vorhanden");
}

// ---- The search window's answers arriving out of order ----
// A slow instance answers an older query after a newer one: the page shows
// the newer answer, and its hits must still open (they did nothing before).
{
  const { EventEmitter } = require("node:events");
  const anything = () => new Proxy(function () {}, { get: (t, k) => (k === "then" ? undefined : anything()), apply: () => anything() });
  const app = Object.assign(new EventEmitter(), { focus() {}, isPackaged: false });
  const fake = { app, BrowserWindow: { getAllWindows: () => [] }, Notification: anything(), globalShortcut: anything(), nativeTheme: anything(), screen: anything(), session: anything() };
  const electronPath = require.resolve("electron");
  require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: fake };
  const deskApiModule = require("../desk-api.js");
  const realSearch = deskApiModule.search;
  const waits = new Map();
  deskApiModule.search = (_api, text) =>
    new Promise((resolve) => waits.set(text, () => resolve([{ id: text === "slow" ? A : B, kind: "document", title: text }])));
  const handlers = new Map();
  const opened = [];
  const switched = [];
  const profiles = [
    { id: "p1", name: "Beta", server: "https://beta.example.test" },
    { id: "p2", name: "App", server: "https://app.example.test" },
  ];
  const { setupDesk } = require("../desk.js");
  setupDesk({
    t: (key, ...a) => [key, ...a].join(" "),
    locale: () => "en",
    handle: (channel, fn) => handlers.set(channel, fn),
    settings: () => ({ switcherShortcut: null, todayWindow: false }),
    profiles: () => [profiles[0]],
    activeProfile: () => profiles[0],
    profileName: (p) => p.name,
    apiFor: () => ({}),
    open: (id, url) => opened.push([id, url]),
    switchProfile: (id) => switched.push(id),
    capture: () => null,
    readConfig: () => ({}),
    writeConfig: () => {},
  });
  const search = handlers.get("flowplan:switcher-search");
  const open = handlers.get("flowplan:switcher-open");
  const older = search({}, "slow");
  const newer = search({}, "fast");
  waits.get("fast")();
  const shown = await newer;
  waits.get("slow")();
  await older;
  const hit = shown.items.find((i) => i.kind === "document");
  assert.equal(await open({}, hit.ref, {}), true, "the hit the page shows still opens");
  assert.deepEqual(opened, [["p1", `https://beta.example.test/#page=${B}`]]);
  deskApiModule.search = realSearch;
  delete require.cache[electronPath];
  console.log("✔ Suchfenster: Antworten in anderer Reihenfolge, Treffer öffnen trotzdem");
}
