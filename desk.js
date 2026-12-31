// The search window, the "Heute" / "Today" window (#10) and the buttons
// on notifications (#13) – the Electron side; the decisions are in
// shortcuts.js, switcher.js, today.js and notification-actions.js, the
// requests to the instances in desk-api.js.
//
// - Search: a global shortcut (⌥Space / Alt+Space, changeable; a taken one
//   is reported, not forced) opens a small frameless window over every
//   app. It searches pages, records and tasks of every profile at once and
//   lists the app's commands; Enter opens the hit in the main window
//   (⌘/Ctrl+Enter in a window of its own), Esc or a click elsewhere puts
//   it away. The page never gets an instance's address: it names a hit by
//   a reference, and only the hits of the last answer can be opened.
// - Today: off by default. With it on, a click on the tray icon opens a
//   small window under it (the menu stays on right-click; on Linux, where
//   tray clicks do not always arrive, also as an entry of the menu).
// - Notifications: buttons where the system has them – the ones the
//   instance names (Flowplan 0.14.3, done by POST /api/notifications/action),
//   else worked out here –, the reply sent with the profile's own session,
//   "In 1 Stunde" kept in config.json; mentions
//   through quiet hours when wanted; the system's Do Not Disturb read on
//   Linux (GNOME, KDE and others over D-Bus) – macOS and Windows hold
//   notifications during Focus / Do Not Disturb themselves.
const path = require("node:path");
const { execFile } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const shortcuts = require("./shortcuts");
const switcherRules = require("./switcher");
const todayRules = require("./today");
const actionRules = require("./notification-actions");
const deskApi = require("./desk-api");
const { pageAddress } = require("./instance-api");

const PARTITION = "flowplan-desk";
const SWITCHER = { width: 640, height: 440 };
const TODAY = { width: 380, height: 520 };
const TASK_CACHE = 60_000;
const IMAGE_CACHE = 10 * 60_000;
const MAX_IMAGES = 64;
// The hits of the last answers the page may still show (desk.js search).
const MAX_HITS = 600;
const DND_CACHE = 60_000;

// deps: t(key, …), locale(),
// handle(channel, fn, { window }) (main.js: only that window may ask),
// settings(), profiles() → state.profiles, activeProfile(), profileName(p),
// apiFor(profile), open(profileId, url), openWindow(profileId, url),
// switchProfile(id), showSettings(), capture() → the quick capture,
// readConfig(), writeConfig(patch), refreshNotifications(id), appQuiet(),
// showNotification(profileId, items) (notifier.js), trayBounds(), changed(),
// hours24(profile) → the person's clock (person-clock.js).
// The English words (commands are also found by their English name).
function englishText(key, ...args) {
  const { STRINGS, LOCALES } = require("./strings");
  const entry = STRINGS[key];
  if (!entry) return key;
  return entry[LOCALES.indexOf("en")].replace(/\{(\d+)\}/g, (match, i) => (i < args.length ? String(args[i]) : match));
}

function setupDesk(deps) {
  const { app, BrowserWindow, Notification, globalShortcut, nativeTheme, screen, session } = require("electron");
  let switcherWindow = null;
  let todayWindow = null;
  let registered = null;
  let status = "off";
  // The hits of the last answer (ref → item) and the Today window's.
  let hits = new Map();
  let todayRefs = new Map();
  let refCounter = 0;
  const taskCache = new Map(); // profile id → { at, tasks }
  const imageCache = new Map(); // "<profile id> <path>" → { at, image: Promise<data URL | null> }
  let dnd = { at: 0, value: null, busy: false };
  let snoozeTimer = null;
  // What each profile's instance is known to have (notifier.js tells from
  // its feed): { actions: true } from Flowplan 0.14.3 – the actions
  // endpoint, "#meeting/<id>?join=1" and "#journal/today" –, false for an
  // older one; nothing while unknown (the new addresses are used then: an
  // older instance just opens its start page with them).
  const features = new Map();
  const olderInstance = (profileId) => features.get(profileId)?.actions === false;

  // ---- Windows ----
  function deskSession() {
    const ses = session.fromPartition(PARTITION);
    if (!ses.flowplanDesk) {
      ses.flowplanDesk = true;
      ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
      ses.setPermissionCheckHandler(() => false);
    }
    return ses;
  }
  function makeWindow(size, page, title) {
    const w = new BrowserWindow({
      ...size,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      title,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1d24" : "#ffffff",
      webPreferences: { preload: path.join(__dirname, "pages", "desk-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: page === "today.html", session: deskSession() },
    });
    w.setAlwaysOnTop(true, "floating");
    if (process.platform === "darwin") w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (event) => event.preventDefault());
    w.on("blur", () => hideWindow(w));
    void w.loadFile(path.join(__dirname, "pages", page), { query: { lang: deps.locale(), platform: process.platform } });
    return w;
  }
  function hideWindow(w, { restoreFocus = true } = {}) {
    if (!w || w.isDestroyed() || !w.isVisible()) return;
    w.hide();
    // macOS: back to the app that was in front, unless a window of Flowplan is.
    if (restoreFocus && process.platform === "darwin" && !BrowserWindow.getAllWindows().some((o) => o !== w && o.isVisible() && !o.isMinimized())) app.hide();
  }
  function reveal(w, channel) {
    const go = () => {
      if (process.platform === "darwin") app.focus({ steal: true });
      w.show();
      w.focus();
      w.webContents.focus();
      w.webContents.send(channel);
      app.emit(`flowplan-${channel.split(":")[1]}`, w);
    };
    if (w.webContents.isLoading()) w.webContents.once("did-finish-load", go);
    else go();
  }

  // ---- Search ----
  function showSwitcher() {
    if (!switcherWindow || switcherWindow.isDestroyed()) {
      switcherWindow = makeWindow(SWITCHER, "switcher.html", deps.t("switcher.title"));
      switcherWindow.on("closed", () => (switcherWindow = null));
    }
    if (switcherWindow.isVisible()) return hideWindow(switcherWindow);
    // On the screen with the pointer, in its upper fifth.
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    switcherWindow.setPosition(Math.round(area.x + (area.width - SWITCHER.width) / 2), Math.round(area.y + area.height / 5));
    reveal(switcherWindow, "flowplan:switcher-shown");
  }
  // The shortcut from the settings; a taken one is reported, not forced.
  function register(accelerator = deps.settings().switcherShortcut) {
    if (registered) {
      try {
        globalShortcut.unregister(registered);
      } catch {}
      registered = null;
    }
    if (!accelerator) status = "off";
    else {
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, showSwitcher);
      } catch {
        ok = false;
      }
      status = ok ? "ok" : "conflict";
      if (ok) registered = accelerator;
    }
    app.emit("flowplan-switcher-shortcut", { status, accelerator });
    return status;
  }
  // A new shortcut from the settings: checked against the app's own and
  // the system's (shortcuts.js), kept only when it could be registered.
  function checkShortcut(accelerator, settings = deps.settings()) {
    if (!accelerator) return null;
    const verdict = shortcuts.check(accelerator, { own: shortcuts.ownShortcuts(settings, "switcher") });
    if (verdict.problem === "app") {
      const other = shortcuts.ownShortcuts(settings, "switcher").find((s) => s.id === verdict.owner);
      const name = verdict.owner === "capture" ? deps.t("settings.shortcutLabel") : verdict.owner === "callMute" ? deps.t("settings.callMuteLabel") : other?.name || verdict.owner;
      return deps.t("switcher.shortcutOwn", label(accelerator), name);
    }
    if (verdict.problem === "system") return deps.t("switcher.shortcutSystem", label(accelerator), deps.t(`switcher.system.${verdict.owner}`));
    if (verdict.problem === "invalid") return deps.t("switcher.shortcutInvalid");
    return null;
  }
  function trySet(accelerator) {
    const previous = registered;
    const result = register(accelerator);
    if (result === "conflict") {
      if (previous) register(previous);
      return "conflict";
    }
    return result;
  }
  const label = (accelerator) => require("./settings").shortcutLabel(accelerator);

  const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const nameOf = (p) => (deps.profileName ? deps.profileName(p) : p.name || new URL(p.server).host);
  const clockOf = (p) => {
    const value = typeof deps.hours24 === "function" ? deps.hours24(p || null) : null;
    return typeof value === "boolean" ? value : null;
  };
  async function tasksOf(profile, { fresh = false } = {}) {
    const cached = taskCache.get(profile.id);
    if (cached && !fresh && Date.now() - cached.at < TASK_CACHE) return cached.tasks;
    const tasks = await deskApi.openTasks(deps.apiFor(profile));
    taskCache.set(profile.id, { at: Date.now(), tasks });
    return tasks;
  }
  const errorKind = (e) => (e?.kind === "signed-out" ? "signed-out" : e?.kind === "offline" ? "offline" : "error");
  function commandList() {
    const s = deps.settings();
    const capture = deps.capture();
    return switcherRules.commands({
      t: deps.t,
      tEn: englishText,
      available: {
        journal: !!deps.activeProfile(),
        capture: !!capture,
        today: s.todayWindow,
        profiles: deps.profiles().map((p) => ({ id: p.id, name: nameOf(p) })),
      },
    });
  }
  async function search(raw) {
    const query = switcherRules.normalizeQuery(raw);
    const text = query.startsWith(">") ? "" : query;
    const active = deps.activeProfile();
    const day = todayRules.localDay();
    const list = query.startsWith(">") ? [] : deps.profiles();
    const sources = await Promise.all(
      list.map(async (p) => {
        const source = { profileId: p.id, profileName: nameOf(p), active: p.id === active?.id, results: [], tasks: [], error: null };
        const api = deps.apiFor(p);
        const [found, tasks] = await Promise.allSettled([deskApi.search(api, text, { timeZone: timeZone(), recent: !text }), text ? tasksOf(p) : Promise.resolve([])]);
        if (found.status === "fulfilled") source.results = found.value;
        else source.error = errorKind(found.reason);
        if (tasks.status === "fulfilled") source.tasks = switcherRules.matchTasks(tasks.value, text, day).map((t) => ({ ...t, overdue: !!t.due && t.due < day }));
        return source;
      }),
    );
    const items = switcherRules.merge(query, sources, commandList());
    // The references of every recent answer stay valid: answers can arrive
    // out of order (a slow instance), and the page shows its latest one, so
    // replacing them here lost what the page showed (a click did nothing).
    const shown = items.map((item) => {
      const ref = `h${++refCounter}`;
      hits.set(ref, item);
      return switcherRules.publicItem(item, ref);
    });
    while (hits.size > MAX_HITS) hits.delete(hits.keys().next().value);
    return {
      items: shown,
      problems: sources.filter((s) => s.error).map((s) => ({ profile: s.profileName, kind: s.error })),
    };
  }
  // A hit's uploaded page icon (page-icons.js): fetched with its profile's
  // own session from its own instance (desk-api.js pageImage – a small
  // raster image, checked by its bytes), kept a while; null when there is
  // none (the page keeps the kind's default).
  function hitImage(ref) {
    const item = hits.get(String(ref));
    const path = item && switcherRules.imagePath(item);
    const profile = path && deps.profiles().find((p) => p.id === item.profileId);
    if (!profile) return Promise.resolve(null);
    const key = `${profile.id} ${path}`;
    const cached = imageCache.get(key);
    if (cached && Date.now() - cached.at < IMAGE_CACHE) return cached.image;
    const image = deskApi.pageImage(deps.apiFor(profile), path).catch(() => null);
    imageCache.delete(key);
    imageCache.set(key, { at: Date.now(), image });
    while (imageCache.size > MAX_IMAGES) imageCache.delete(imageCache.keys().next().value);
    return image;
  }
  async function openHit(ref, { newWindow = false } = {}) {
    const item = hits.get(String(ref));
    if (!item) return false;
    hideWindow(switcherWindow, { restoreFocus: false });
    const active = deps.activeProfile();
    if (item.kind === "command") {
      if (item.id === "capture") return void deps.capture()?.show();
      if (item.id === "settings") return void deps.showSettings();
      if (item.id === "today-window") return void showToday();
      if (item.profileId) {
        // Out of whichever app was in front (macOS), then to that profile.
        if (process.platform === "darwin") app.focus({ steal: true });
        return void deps.switchProfile(item.profileId);
      }
      if (!active) return false;
      if (item.id === "journal-today") return void openJournal(active);
      const url = switcherRules.itemAddress(item, active.server);
      if (url) deps.open(active.id, url);
      return true;
    }
    const profile = deps.profiles().find((p) => p.id === item.profileId);
    if (!profile) return false;
    const url = switcherRules.itemAddress(item, profile.server);
    if (newWindow && deps.openWindow) deps.openWindow(profile.id, url);
    else deps.open(profile.id, url);
    app.emit("flowplan-switcher-opened", { profile: profile.id, url, newWindow });
    return true;
  }
  // "Heute im Journal": today's journal page (Flowplan 0.14.3,
  // "#journal/today"); on an older instance the journal quick capture
  // writes to (the last one used, else the first), opened on its page (its
  // today on top).
  async function journalOf(profile) {
    const raw = await deps.apiFor(profile).captureTargets();
    if (!raw) return null;
    const recent = deps.readConfig().captureRecent?.[profile.id] || [];
    return todayRules.journalFor(require("./capture-targets").normalizeTargets(raw), recent);
  }
  async function openJournal(profile) {
    if (!olderInstance(profile.id)) return void deps.open(profile.id, todayRules.journalTodayAddress(profile.server));
    const journal = await journalOf(profile).catch(() => null);
    if (!journal) return notice(deps.t("switcher.title"), deps.t("switcher.noJournal"));
    deps.open(profile.id, pageAddress(profile.server, journal.id));
  }

  // ---- Today ----
  function placeToday() {
    const bounds = deps.trayBounds?.();
    const near = bounds && bounds.width > 0 ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(near).workArea;
    let x;
    let y;
    if (bounds && bounds.width > 0) {
      x = bounds.x + bounds.width / 2 - TODAY.width / 2;
      // A tray at the bottom (Windows): above it; at the top: below.
      y = bounds.y > area.y + area.height / 2 ? bounds.y - TODAY.height - 6 : bounds.y + bounds.height + 6;
    } else {
      x = area.x + area.width - TODAY.width - 12;
      y = area.y + 12;
    }
    x = Math.min(Math.max(x, area.x + 6), area.x + area.width - TODAY.width - 6);
    y = Math.min(Math.max(y, area.y + 6), area.y + area.height - TODAY.height - 6);
    todayWindow.setPosition(Math.round(x), Math.round(y));
  }
  function showToday() {
    if (!todayWindow || todayWindow.isDestroyed()) {
      todayWindow = makeWindow(TODAY, "today.html", deps.t("today.title"));
      todayWindow.on("closed", () => (todayWindow = null));
    }
    if (todayWindow.isVisible()) return hideWindow(todayWindow);
    placeToday();
    reveal(todayWindow, "flowplan:today-shown");
  }
  async function loadToday() {
    const day = todayRules.localDay();
    const now = Date.now();
    const active = deps.activeProfile();
    const list = deps.profiles();
    const many = list.length > 1;
    todayRefs = new Map();
    const ref = (value) => {
      const id = `t${++refCounter}`;
      todayRefs.set(id, value);
      return id;
    };
    const answers = await Promise.all(
      list.map(async (p) => {
        const api = deps.apiFor(p);
        const [tasks, meetings] = await Promise.allSettled([tasksOf(p, { fresh: true }), deskApi.meetings(api, now)]);
        return { p, tasks, meetings };
      }),
    );
    const tasks = [];
    let more = 0;
    const problems = [];
    // Not every instance answered: an empty list does not mean there is nothing.
    let tasksUnknown = false;
    let meetingsUnknown = !list.length;
    for (const { p, tasks: answer, meetings } of answers) {
      const noTasks = answer.status === "fulfilled" ? null : answer.reason;
      const noMeetings = meetings.status === "fulfilled" ? meetings.value.failed : meetings.reason;
      if (noTasks || noMeetings) problems.push({ profile: nameOf(p), kind: errorKind(noTasks || noMeetings) });
      if (noMeetings) meetingsUnknown = true;
      if (noTasks) {
        tasksUnknown = true;
        continue;
      }
      const due = todayRules.dueToday(answer.value, day);
      more += due.more;
      for (const task of due.tasks) tasks.push({ ref: ref({ type: "task", profileId: p.id, task }), text: task.text, page: task.page, due: task.due, overdue: task.overdue, profile: many ? nameOf(p) : "" });
    }
    const meeting = todayRules.nextMeeting(
      answers.filter((a) => a.meetings.status === "fulfilled").map((a) => ({ profileId: a.p.id, profileName: many ? nameOf(a.p) : "", data: a.meetings.value })),
      now,
    );
    const journal = active ? await journalOf(active).catch(() => null) : null;
    return {
      day,
      tasks,
      more,
      problems,
      tasksUnknown,
      meetingsUnknown,
      meeting: meeting
        ? { ref: ref({ type: "meeting", profileId: meeting.profileId, id: meeting.id, join: todayRules.joinable(meeting, now) }), title: meeting.title, start: meeting.start, end: meeting.end, running: meeting.running, joinable: todayRules.joinable(meeting, now), profile: meeting.profileName }
        : null,
      note: { available: !!journal, journal: journal ? journal.name : "", profile: active && many ? nameOf(active) : "" },
      signedIn: list.length > 0,
      // The person's clock for the times (flowplan#1276, person-clock.js).
      hours24: clockOf(active),
    };
  }
  async function tick(refId) {
    const entry = todayRefs.get(String(refId));
    if (!entry || entry.type !== "task") return { ok: false };
    const profile = deps.profiles().find((p) => p.id === entry.profileId);
    if (!profile) return { ok: false };
    try {
      await deskApi.updateTask(deps.apiFor(profile), entry.task, { checked: true });
    } catch (e) {
      return { ok: false, message: e.detail || deps.t(e.kind === "offline" ? "today.offline" : "today.failed") };
    }
    taskCache.delete(profile.id);
    entry.undo = randomUUID();
    taskCache.delete(profile.id);
    deps.changed?.();
    return { ok: true };
  }
  // "Rückgängig" for a task ticked off in this window.
  async function untick(refId) {
    const entry = todayRefs.get(String(refId));
    const profile = entry?.undo && deps.profiles().find((p) => p.id === entry.profileId);
    if (!profile) return { ok: false };
    try {
      await deskApi.reopenTask(deps.apiFor(profile), entry.task, entry.undo);
    } catch (e) {
      return { ok: false, message: e.detail || deps.t(e.kind === "offline" ? "today.undoOffline" : "today.failed") };
    }
    delete entry.undo;
    deps.changed?.();
    return { ok: true };
  }
  function openToday(refId) {
    const entry = todayRefs.get(String(refId));
    const profile = entry && deps.profiles().find((p) => p.id === entry.profileId);
    if (!profile) return false;
    hideWindow(todayWindow, { restoreFocus: false });
    // "Beitreten": joined at once (after the web app's device check) where
    // the instance can; "Meeting öffnen" and older instances: its card.
    const url =
      entry.type === "meeting"
        ? todayRules.meetingAddress(profile.server, entry.id, { join: entry.join === true && !olderInstance(profile.id) })
        : pageAddress(profile.server, entry.task.pageId, entry.task.rowId);
    deps.open(profile.id, url);
    return true;
  }
  async function note(raw) {
    const active = deps.activeProfile();
    const capture = deps.capture();
    const text = typeof raw === "string" ? raw.slice(0, 20_000) : "";
    if (!active || !capture || !text.trim()) return { ok: false, message: deps.t("capture.empty") };
    const journal = await journalOf(active).catch(() => null);
    if (!journal) return { ok: false, message: deps.t("switcher.noJournal") };
    try {
      const result = await capture.save({ text, targetId: journal.id });
      return { ok: true, message: result.message, queued: !!result.queued };
    } catch (e) {
      return { ok: false, message: String(e.message || e) };
    }
  }

  // ---- Notifications ----
  // A notice of the app itself (a button that could not do its work).
  const notices = new Set();
  function notice(title, body, click) {
    if (Notification.isSupported()) {
      const n = new Notification({ title, body });
      notices.add(n);
      if (click) n.on("click", click);
      n.on("close", () => notices.delete(n));
      n.show();
      if (notices.size > 5) notices.delete(notices.values().next().value);
    }
    app.emit("flowplan-notice", { title, body });
  }
  // The system's Do Not Disturb (Linux only; null elsewhere and when unknown).
  function readSystemDnd() {
    if (process.platform !== "linux" || dnd.busy || Date.now() - dnd.at < DND_CACHE) return;
    dnd.busy = true;
    const done = (value) => {
      dnd = { at: Date.now(), value, busy: false };
    };
    execFile("gsettings", ["get", "org.gnome.desktop.notifications", "show-banners"], { timeout: 1500 }, (error, out) => {
      const gnome = error ? null : actionRules.gnomeDnd(out);
      if (gnome !== null && process.env.XDG_CURRENT_DESKTOP && /gnome|unity|budgie|cinnamon/i.test(process.env.XDG_CURRENT_DESKTOP)) return done(gnome);
      execFile(
        "gdbus",
        ["call", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications", "--method", "org.freedesktop.DBus.Properties.Get", "org.freedesktop.Notifications", "Inhibited"],
        { timeout: 1500 },
        (err, output) => done(err ? gnome : (actionRules.inhibitedDnd(output) ?? gnome)),
      );
    });
  }
  const systemDnd = () => {
    readSystemDnd();
    return process.env.FLOWPLAN_SYSTEM_DND === "1" ? true : dnd.value;
  };
  // Which of the new ones show (notifier.js): quiet hours, "Nicht stören",
  // the system's Do Not Disturb – mentions through when wanted.
  function gate(_profile, fresh, quiet) {
    const flags = { ...quiet, system: systemDnd(), mentions: deps.settings().mentionsBreakThrough };
    const out = [];
    for (const n of fresh) {
      const decision = actionRules.showDecision(n, flags);
      if (decision !== "hold") out.push({ ...n, urgent: decision === "urgent" });
    }
    return out;
  }
  // The buttons of one notification and what pressing them does – and
  // where its click leads (a meeting's reminder joins it).
  async function decorate(profile, item) {
    if (!item.kind || item.summary) return null;
    let task = null;
    const target = actionRules.targetOf(item.url);
    const fromServer = !!actionRules.serverActions(item);
    // Older instances: the task is looked up among the person's open tasks.
    if (!fromServer && target?.type === "page" && ["task_due", "reminder", "mention"].includes(item.kind)) {
      const tasks = await tasksOf(profile).catch(() => []);
      task = actionRules.taskOf(item, tasks, todayRules.localDay());
    }
    const actions = actionRules.actionsFor(item, { task, t: deps.t });
    const options = {};
    if (actions.buttons.length) options.actions = actions.buttons.map((b) => ({ type: "button", text: b.label }));
    if (actions.reply) {
      options.hasReply = true;
      options.replyPlaceholder = actions.replyPlaceholder;
    }
    if (item.urgent && process.platform === "linux") options.urgency = "critical";
    const url = actionRules.clickUrl(item);
    if (!options.actions && !options.hasReply && !options.urgency && url === item.url) return null;
    return { options, actions, url, handle: (event) => void act(profile, item, actions, task, event) };
  }
  async function act(profile, item, actions, task, event) {
    const decision = actionRules.route(actions, event);
    app.emit("flowplan-notification-action", { profile: profile.id, id: item.id, op: decision.op });
    const api = deps.apiFor(profile);
    const url = actionRules.clickUrl(item);
    try {
      if (decision.op === "open") return deps.open(profile.id, url);
      if (decision.op === "hour") {
        writeSnoozed(actionRules.snooze(readSnoozed(), { profileId: profile.id, id: item.id, kind: item.kind, subtype: item.subtype, title: item.title, body: item.body, url: item.url, actions: item.actions }));
        planSnoozed();
      }
      // Flowplan 0.14.3: the instance does it – the task, thread or
      // conversation from the notification itself – and marks it read
      // ("In 1 Stunde" too, as on older instances: it comes again).
      const request = actionRules.serverRequest(item, decision.op === "hour" ? { op: "read" } : decision, todayRules.localDay());
      if (request) {
        const sent = deskApi.notificationAction(api, request);
        // Kept for later all the same, should it not be marked read now.
        await (decision.op === "hour" ? sent.catch(() => {}) : sent);
        if (decision.op === "done" || decision.op === "tomorrow") taskCache.delete(profile.id);
        deps.refreshNotifications?.(profile.id);
        deps.changed?.();
        return;
      }
      if (actionRules.serverActions(item)) return decision.op === "hour" ? undefined : deps.open(profile.id, url);
      if (decision.op === "hour") {
        // Kept above; read below.
      } else if (decision.op === "reply") {
        await deskApi.replyInChat(api, actionRules.targetOf(item.url), decision.text);
      } else if (decision.op === "done" && task) {
        await deskApi.updateTask(api, task, { checked: true });
        taskCache.delete(profile.id);
      } else if (decision.op === "tomorrow" && task) {
        const day = todayRules.localDay();
        await deskApi.updateTask(api, task, { due: todayRules.postponed(task.due, day) });
        taskCache.delete(profile.id);
      } else return deps.open(profile.id, url);
      // Dealt with: read (a chat message's notification may be push-only
      // and not in the inbox – then there is nothing to mark).
      await deskApi.markRead(api, item.id).catch(() => {});
      deps.refreshNotifications?.(profile.id);
      deps.changed?.();
    } catch (e) {
      // Not possible from here (encrypted, offline, refused): said, and a
      // click on that opens it. A task changed meanwhile (409): said in the
      // app's words, and its click opens the task.
      try {
        if (actionRules.failureOf(e) === "changed") notice(deps.t("notifications.taskChanged"), item.title, () => deps.open(profile.id, url));
        else notice(deps.t("notifications.actionFailed"), e?.detail || item.title, () => deps.open(profile.id, url));
      } catch {}
    }
  }
  // "In 1 Stunde": kept in config.json until it is due.
  const readSnoozed = () => actionRules.cleanSnoozed(deps.readConfig().notificationSnoozed);
  const writeSnoozed = (list) => deps.writeConfig({ notificationSnoozed: list });
  function planSnoozed() {
    clearTimeout(snoozeTimer);
    const list = readSnoozed();
    if (!list.length) return;
    const next = Math.min(...list.map((s) => s.at));
    snoozeTimer = setTimeout(fireSnoozed, Math.max(1000, Math.min(next - Date.now(), 2 ** 31 - 1)));
  }
  function fireSnoozed() {
    const { due, rest } = actionRules.dueSnoozed(readSnoozed());
    const quiet = { app: deps.appQuiet?.() || false, system: systemDnd(), mentions: deps.settings().mentionsBreakThrough };
    const later = [];
    for (const s of due) {
      const profile = deps.profiles().find((p) => p.id === s.profileId);
      if (!profile) continue;
      // Still quiet: another quarter of an hour.
      if (actionRules.showDecision(s, quiet) === "hold") {
        later.push({ ...s, at: Date.now() + 15 * 60_000 });
        continue;
      }
      deps.showNotification?.(profile.id, [{ id: s.id, kind: s.kind, subtype: s.subtype, title: s.title, body: s.body, text: s.title, detail: s.body, url: s.url, actions: s.actions }]);
    }
    writeSnoozed([...rest, ...later]);
    planSnoozed();
  deps.handle("flowplan:today-untick", (_event, ref) => untick(ref), fromToday);
  }

  // ---- The pages' channels (each only from its own window) ----
  const fromSwitcher = { window: () => switcherWindow };
  const fromToday = { window: () => todayWindow };
  deps.handle("flowplan:switcher-search", (_event, query) => search(String(query ?? "")), fromSwitcher);
  deps.handle("flowplan:switcher-open", (_event, ref, options) => openHit(ref, { newWindow: options?.newWindow === true }), fromSwitcher);
  deps.handle("flowplan:switcher-image", (_event, ref) => hitImage(ref), fromSwitcher);
  deps.handle("flowplan:switcher-close", () => hideWindow(switcherWindow), fromSwitcher);
  deps.handle("flowplan:switcher-info", () => ({ shortcut: registered ? label(registered) : "", profiles: deps.profiles().length }), fromSwitcher);
  deps.handle("flowplan:today-load", () => loadToday(), fromToday);
  deps.handle("flowplan:today-tick", (_event, ref) => tick(ref), fromToday);
  deps.handle("flowplan:today-open", (_event, ref) => openToday(ref), fromToday);
  deps.handle("flowplan:today-note", (_event, text) => note(text), fromToday);
  deps.handle("flowplan:today-close", () => hideWindow(todayWindow), fromToday);

  return {
    register,
    trySet,
    checkShortcut,
    status: () => status,
    label: () => (registered ? label(registered) : ""),
    showSwitcher,
    showToday,
    gate,
    decorate,
    // The system's Do Not Disturb where the app can read it (Linux; macOS
    // and Windows hold notifications themselves) – also for mail-watch.js.
    systemDnd,
    // What notifier.js learnt of a profile's instance from its feed.
    learn(profileId, found) {
      if (typeof found?.actions === "boolean") features.set(profileId, { actions: found.actions });
    },
    start() {
      register();
      planSnoozed();
      readSystemDnd();
    },
    // For the settings page (main.js publicSettings).
    publicSettings(settings = deps.settings()) {
      const verdict = settings.switcherShortcut ? shortcuts.check(settings.switcherShortcut, { own: shortcuts.ownShortcuts(settings, "switcher") }) : null;
      return {
        switcherStatus: status,
        switcherLabel: label(settings.switcherShortcut),
        switcherNote: verdict?.note ? deps.t(`switcher.note.${verdict.note}`) : "",
        switcherDefault: shortcuts.DEFAULT_SWITCHER_SHORTCUT,
      };
    },
    // A new profile, a removed one: nothing of it is kept here.
    forgetProfile(id) {
      taskCache.delete(id);
      features.delete(id);
      for (const key of [...imageCache.keys()]) if (key.startsWith(`${id} `)) imageCache.delete(key);
      writeSnoozed(readSnoozed().filter((s) => s.profileId !== id));
    },
    windows: () => ({ switcher: switcherWindow, today: todayWindow }),
    // ⌘W / Ctrl+W on one of them: put away like with Esc, what is typed stays.
    putAway(w) {
      if (!w || (w !== switcherWindow && w !== todayWindow)) return false;
      hideWindow(w);
      return true;
    },
    dispose() {
      clearTimeout(snoozeTimer);
      if (registered) globalShortcut.unregister(registered);
      registered = null;
    },
  };
}

module.exports = { setupDesk, PARTITION };
