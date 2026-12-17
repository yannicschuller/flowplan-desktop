// The tray icon (Windows, Linux) or menu bar icon (macOS) – a setting, on
// by default in the macOS menu bar, off on Windows and Linux. Its menu:
// quick capture (with captures waiting for the connection and "Zuletzt
// erfasst", capture-history.js), today's tasks of the active profile (from its instance's
// "My tasks", instance-api.js), the unread notifications, open Flowplan, the
// profiles, "Nach Updates suchen …" or "Restart to Update" once an update is
// ready, settings and quit.
// On macOS the icon is a template image (black with alpha, build/
// trayTemplate.png) that the system draws light or dark to match the menu
// bar; elsewhere the app icon.
//
// trayItems() decides what the menu holds – plain data without Electron,
// for test/features.mjs; setupTray() shows it and keeps it current.
const path = require("node:path");
const { formatTime } = require("./clock");

// data: { tasks: {tasks, more} | null, tasksError, unread, profiles, active,
// captureLabel, updateReady, updateCheck ({ label, enabled }), signedOut, capture: { queue, history },
// todayWindow, search, searchLabel, hours24 (the person's clock, person-clock.js) }
function trayItems(data, t = (key) => key) {
  const items = [];
  // A call ringing (flowplan#955, calls.js): Accept and Decline first.
  if (data.ring) {
    items.push({ id: "tray-ring", label: data.ring.by ? t("call.incoming", data.ring.by) : t("call.incomingSomeone"), enabled: false });
    items.push({ id: "tray-ring-accept", label: t("call.accept"), action: "accept-call", value: data.ring.call });
    items.push({ id: "tray-ring-decline", label: t("call.decline"), action: "decline-call", value: data.ring.call });
    items.push({ type: "separator" });
  }
  // One's own status in the chat (emoji, text, do not disturb) – set in the window.
  if (data.status) items.push({ id: "tray-status", label: statusLabel(data.status, t, (ms) => formatTime(ms, undefined, data.hours24)), action: "open" });
  // The "Heute" window (#10, desk.js) when it is on; the search window.
  if (data.todayWindow) items.push({ id: "tray-today-window", label: t("tray.todayWindow"), action: "today-window" });
  if (data.search) items.push({ id: "tray-search", label: t("tray.search"), accelerator: data.searchLabel || undefined, action: "search" });
  items.push({ id: "tray-capture", label: t("tray.capture"), accelerator: data.captureLabel || undefined, action: "capture" });
  const queue = data.capture?.queue;
  if (queue?.waiting) items.push({ id: "tray-capture-queue", label: t("tray.queued", queue.waiting), action: "send-queue" });
  if (queue?.failed) items.push({ id: "tray-capture-failed", label: t("tray.queueFailed", queue.failed), action: "capture" });
  const recent = data.capture?.history || [];
  if (recent.length)
    items.push({
      id: "tray-captured",
      label: t("tray.recent"),
      submenu: recent.slice(0, 8).map((e) => {
        const label = `${e.queued ? "⏳ " : ""}${e.title}`;
        return { id: "tray-captured-entry", label: label.length > 50 ? `${label.slice(0, 49)}…` : label, sublabel: e.target, action: "open-captured", value: e.id };
      }),
    });
  items.push({ type: "separator" });
  items.push({ id: "tray-today", label: t("tray.today"), enabled: false });
  const list = data.tasks?.tasks || [];
  if (data.tasksError) items.push({ id: "tray-tasks-error", label: t(data.tasksError === "signed-out" ? "tray.signedOut" : "tray.tasksUnavailable"), enabled: false });
  else if (!data.tasks) items.push({ id: "tray-tasks-loading", label: t("tray.loading"), enabled: false });
  else if (!list.length) items.push({ id: "tray-no-tasks", label: t("tray.noTasks"), enabled: false });
  for (const task of list) {
    const label = `${task.overdue ? "⚠ " : "☐ "}${task.text}`;
    items.push({ id: "tray-task", label: label.length > 60 ? `${label.slice(0, 59)}…` : label, sublabel: task.page, action: "open-task", value: task });
  }
  if (data.tasks?.more) items.push({ id: "tray-more-tasks", label: t("tray.moreTasks", data.tasks.more), action: "open-tasks" });
  items.push({ type: "separator" });
  items.push({ id: "tray-inbox", label: data.unread ? t("tray.unread", data.unread) : t("tray.noUnread"), action: "open-inbox" });
  items.push({ id: "tray-open", label: t("tray.open"), action: "open" });
  if (data.profiles && data.profiles.length > 1)
    items.push({
      id: "tray-profiles",
      label: t("menu.profiles"),
      submenu: data.profiles.map((p) => ({ id: `tray-profile-${p.id}`, label: p.label, type: "radio", checked: p.id === data.active, action: "profile", value: p.id })),
    });
  items.push({ type: "separator" });
  if (data.updateReady) items.push({ id: "tray-update", label: t("menu.restartToUpdate", data.updateReady), action: "update" });
  // "Nach Updates suchen …" – "Suche nach Updates …" and disabled while a
  // check runs (updates.js checkItem()); the answer shows in the window.
  else if (data.updateCheck) items.push({ id: "tray-check-updates", label: data.updateCheck.label, enabled: data.updateCheck.enabled !== false, action: "check-updates" });
  items.push({ id: "tray-settings", label: t("menu.settings"), action: "settings" });
  items.push({ id: "tray-quit", label: t("menu.quit"), action: "quit" });
  return items;
}

// GET /api/chat/status → the line of the menu: "🎧 Focus time · Do not
// disturb until 14:00" (the time in the person's clock, flowplan#1276;
// without one as the system's language shows it).
function statusLabel(status, t, time = (ms) => formatTime(ms, undefined, null)) {
  const own = [status.emoji, status.text].filter(Boolean).join(" ") || t("tray.statusNone");
  const quiet = status.dndUntil ? t("tray.dndUntil", time(status.dndUntil)) : status.silenced ? t("tray.silenced") : "";
  const label = quiet ? `${own} · ${quiet}` : own;
  return label.length > 60 ? `${label.slice(0, 59)}…` : label;
}
// The answer of GET /api/chat/status, checked; null without chat or
// without anything set.
function parseStatus(data) {
  if (!data || typeof data !== "object") return null;
  const clean = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
  const until = Number(data.dndUntil);
  const status = { emoji: clean(data.emoji, 32), text: clean(data.text, 100), dndUntil: Number.isFinite(until) && until > 0 ? until : null, silenced: data.silenced === true };
  // Nothing set (also where chat is switched off): no line.
  return status.emoji || status.text || status.dndUntil || status.silenced ? status : null;
}

// deps: t, data() → the menu's data without tasks, loadTasks() → promise of
// {tasks, more}, actions: { capture, openTask(task), openTasks, openInbox,
// open, profile(id), update, settings, quit }, changedEvent (app event to
// refresh on).
function setupTray(deps) {
  const { Tray, Menu, nativeImage, app } = require("electron");
  let tray = null;
  let menu = null;
  let tasks = null;
  let tasksError = null;
  let status = null;
  let timer = null;
  let loading = false;
  let loadedAt = 0;

  function icon() {
    if (process.platform === "darwin") {
      const image = nativeImage.createFromPath(path.join(__dirname, "build", "trayTemplate.png"));
      image.setTemplateImage(true);
      return image;
    }
    const size = process.platform === "win32" ? 16 : 24;
    // The icon without the macOS margin (#1002): at tray size the margin made it
    // look smaller than the other icons.
    return nativeImage.createFromPath(path.join(__dirname, "build", "icon-full.png")).resize({ width: size, height: size, quality: "best" });
  }
  function build() {
    if (!tray) return;
    const items = trayItems({ ...deps.data(), tasks, tasksError, status }, deps.t);
    const run = (item) => {
      const a = deps.actions;
      switch (item.action) {
        case "capture":
          return a.capture();
        case "open-task":
          return a.openTask(item.value);
        case "open-tasks":
          return a.openTasks();
        case "open-inbox":
          return a.openInbox();
        case "open":
          return a.open();
        case "profile":
          return a.profile(item.value);
        case "update":
          return a.update();
        case "check-updates":
          return a.checkUpdates?.();
        case "settings":
          return a.settings();
        case "quit":
          return a.quit();
        case "open-captured":
          return a.openCaptured(item.value);
        case "send-queue":
          return a.sendQueue();
        case "accept-call":
          return a.answerCall?.(item.value, true);
        case "decline-call":
          return a.answerCall?.(item.value, false);
        case "today-window":
          return a.todayWindow?.();
        case "search":
          return a.search?.();
      }
    };
    const native = (item) => {
      if (item.type === "separator") return { type: "separator" };
      const entry = { label: item.label, enabled: item.enabled !== false };
      if (item.id) entry.id = item.id;
      if (item.sublabel) entry.sublabel = item.sublabel;
      if (item.type) entry.type = item.type;
      if (item.checked !== undefined) entry.checked = item.checked;
      if (item.accelerator) {
        entry.accelerator = item.accelerator;
        entry.registerAccelerator = false;
      }
      if (item.submenu) entry.submenu = item.submenu.map(native);
      else if (item.action) entry.click = () => run(item);
      return entry;
    };
    menu = Menu.buildFromTemplate(items.map(native));
    // With the "Heute" window (#10) a click opens it and the menu is on
    // right-click – on macOS, where a menu set here would open on every
    // click, by hand (Windows and Linux keep it on right-click anyway).
    tray.setContextMenu(process.platform === "darwin" && deps.todayWindow?.() ? null : menu);
    const unread = deps.data().unread;
    tray.setToolTip(unread ? `Flowplan – ${deps.t("tray.unread", unread)}` : "Flowplan");
    // For test/app.mjs.
    app.emit("flowplan-tray", items);
  }
  async function loadTasks() {
    if (!tray || loading) return;
    loading = true;
    // One's chat status beside the tasks (null: no chat, an older instance).
    if (deps.loadStatus) status = parseStatus(await deps.loadStatus().catch(() => null));
    try {
      tasks = await deps.loadTasks();
      tasksError = null;
      loadedAt = Date.now();
    } catch (e) {
      tasksError = e?.kind || "error";
      if (tasksError === "no-profile") tasksError = "error";
    } finally {
      loading = false;
    }
    build();
  }
  function start() {
    if (tray) return;
    tray = new Tray(icon());
    // Windows and Linux: a click opens the window, the menu is on right-click.
    // With the "Heute" window a click opens that one (macOS too).
    tray.on("click", () => {
      if (deps.todayWindow?.()) deps.actions.todayWindow?.();
      else if (process.platform !== "darwin") deps.actions.open();
    });
    if (process.platform === "darwin")
      tray.on("right-click", () => {
        if (deps.todayWindow?.() && menu) tray.popUpContextMenu(menu);
      });
    build();
    void loadTasks();
    // Today's tasks every five minutes (and on every change of the app).
    timer = setInterval(() => void loadTasks(), 5 * 60_000);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    if (tray) tray.destroy();
    tray = null;
    tasks = null;
    tasksError = null;
  }
  return {
    // On or off, as the setting says.
    apply(on) {
      if (on) start();
      else stop();
    },
    // The menu again (profiles, unread count, update); with reload, the
    // tasks too (another profile, something captured).
    // With reload "soft" (a window came to the front) only when the tasks
    // are older than a minute or could not be read.
    refresh({ reload = false } = {}) {
      if (!tray) return;
      if (reload === "soft") reload = !!tasksError || Date.now() - loadedAt > 60_000;
      if (reload) {
        tasks = null;
        tasksError = null;
        void loadTasks();
      }
      build();
    },
    active: () => !!tray,
    // Where the icon is (the "Heute" window opens beside it; empty on Linux).
    bounds: () => (tray ? tray.getBounds() : null),
  };
}

module.exports = { trayItems, setupTray, statusLabel, parseStatus };
