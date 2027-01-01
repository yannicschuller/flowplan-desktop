// Quick capture from anywhere: a global shortcut (Ctrl+Shift+Space, ⇧⌘Space
// on macOS; changed or switched off in the settings) opens a small window
// above every other app – also while Flowplan's window is hidden or closed.
// Enter saves, Shift+Enter starts a new line, Esc closes (the text stays as
// a draft). Around that:
//
// - where it goes: the inbox (default), a database, today's journal entry or
//   a page – Tab to the picker, ↑↓, typing filters; recently used first,
//   remembered per profile (capture-targets.js); typing also finds entries
//   (records) to add to, for the running window (flowplan#1930);
// - "Als Aufgabe" / "As a task": an open task without a date of its own –
//   due only when the text names one ("heute", "morgen 15 Uhr": a 📅 chip,
//   Flowplan #1032); remembered per target (ticked once for the
//   journal, it stays ticked there; capture-targets.js), and always on – shown
//   ticked and disabled – where the instance's preview says the target is
//   always a task (the person's own task page);
// - shorthand: "morgen 15 Uhr #kunde @anna !hoch >Projekt" as chips under
//   the text, read by the instance (POST /api/capture/preview), each
//   removable; ">" links a record by its title;
// - "+ Eigenschaft": any property of the target database set with a small
//   picker, a chip like the shorthand's (capture-fields.js, Flowplan #821);
// - the clipboard (Mod+Shift+V), a link with its title from the instance's
//   own link preview; files dropped on the window; a screen region
//   (screen-capture.js); a voice note held to talk (transcribed by the
//   instance, or attached);
// - an optional AI suggestion (the instance's AI, or Apple's model on a
//   Mac) as chips to accept or ignore;
// - "Text verbessern" (#172): the text corrected by the AI (the same two
//   ways) as a preview to take or not, with the shorthand it would lose –
//   nothing is saved until the normal save;
// - without a connection the capture waits in an encrypted queue and is sent
//   later, with an Idempotency-Key, so nothing arrives twice
//   (capture-queue.js, capture-store.js);
// - after saving: "Öffnen" and "Rückgängig" (ten seconds or more), and "Zuletzt
//   erfasst" (capture-history.js);
// - quick actions: more shortcuts that open the window preset
//   (capture-actions.js).
//
// It saves with the active profile's own session through instance-api.js.
// A shortcut another app already holds cannot be registered: the settings
// page, the menu and a notification say so. messageFor() turns what went
// wrong into words – plain, for test/features.mjs.
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { shortcutLabel } = require("./settings");
const { captureCommand, localDay, pageAddress } = require("./instance-api");
const targetRules = require("./capture-targets");
const queueRules = require("./capture-queue");
const historyRules = require("./capture-history");
const actionRules = require("./capture-actions");
const fieldRules = require("./capture-fields");
const { serverLocale } = require("./strings");

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
const AUDIO_TYPES = /^audio\/(webm|ogg|mp4|mpeg|wav)(;.*)?$/;
const PARTITION = "flowplan-capture";

// An ApiError (instance-api.js) → a message for the capture window.
function messageFor(error, { t, host = "" }) {
  switch (error && error.kind) {
    case "offline":
      return t("capture.offline", host);
    case "signed-out":
      return t("capture.signedOut", host);
    case "no-inbox":
      return t("capture.noInbox");
    case "no-profile":
      return t("capture.noProfile");
    case "empty":
      return t("capture.empty");
    case "too-long":
    case "too-large":
      return t("capture.tooLong");
    case "queue-full":
      return t("capture.queueFull");
    case "screen-permission":
      return t("capture.screenPermission");
    case "screen-unavailable":
      return t("capture.screenUnavailable");
    case "rejected":
      return error.detail || t("capture.failed");
    case "entry-unknown":
      return t("capture.entryUnknown");
    default:
      return t("capture.failed");
  }
}
// The link on the clipboard: one http(s) address and nothing else.
function clipboardLink(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 2000 || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
// A recording from the page: its type and that it looks like one.
function audioOk(bytes, type) {
  if (!AUDIO_TYPES.test(String(type)) || !bytes || bytes.length < 16 || bytes.length > MAX_AUDIO_BYTES) return false;
  const head = Buffer.from(bytes.subarray(0, 12));
  return head.readUInt32BE(0) === 0x1a45dfa3 || head.toString("latin1", 0, 4) === "OggS" || head.toString("latin1", 4, 8) === "ftyp" || head.toString("latin1", 0, 4) === "RIFF";
}
// The fields of POST /api/capture/save for a capture (cleanInput()) – plain,
// for test/features.mjs. `env`: the computer's day and time zone, the
// language the instance reads the shorthand in.
function saveFields(input, env) {
  return {
    targetId: input.targetId,
    // An entry (flowplan#1930): appended to like a page, so without what
    // only a new record has (template, properties).
    ...(input.rowId ? { rowId: input.rowId } : {}),
    text: input.text,
    parse: true,
    literal: input.literal,
    task: input.task,
    // "As a task" sets no date by itself (Flowplan #1032); instances
    // before 0.14.2 ignore the field and make the task due today.
    ...(input.task ? { dueToday: false } : {}),
    today: env.today,
    timeZone: env.timeZone,
    // The instance reads shorthand in de, en or fr only.
    locale: env.locale,
    ...(input.templateId && !input.rowId ? { templateId: input.templateId } : {}),
    ...(Object.keys(input.cells).length && !input.rowId ? { cells: input.cells } : {}),
    ...(Object.keys(input.fields).length && !input.rowId ? { fields: input.fields } : {}),
    ...(input.link
      ? { url: input.link.url, linkTitle: input.link.title || undefined, linkDescription: input.link.description || undefined, linkProvider: input.link.provider || undefined, linkImage: input.link.image || undefined }
      : {}),
  };
}
// What the window sends to save, checked: only known fields of known types.
function cleanInput(input) {
  const list = (value, max, check) => (Array.isArray(value) ? value.filter(check).slice(0, max) : []);
  const link = input?.link && typeof input.link === "object" ? input.link : null;
  const url = link ? clipboardLink(link.url) : null;
  const cells = input?.cells && typeof input.cells === "object" && !Array.isArray(input.cells) ? input.cells : {};
  return {
    text: typeof input?.text === "string" ? input.text.slice(0, 20_000) : "",
    task: input?.task === true,
    targetId: targetRules.isTargetId(input?.targetId) ? input.targetId : "inbox",
    // "" for one that is no id: refused, never dropped (it would make a new
    // record of what was meant for an entry).
    ...(input?.rowId === undefined || input.rowId === null ? {} : { rowId: targetRules.isId(input.rowId) ? input.rowId.toLowerCase() : "" }),
    literal: list(input?.literal, 50, (v) => typeof v === "string" && v.length <= 300),
    attachments: list(input?.attachments, MAX_ATTACHMENTS, (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v)),
    // A record template, or "none": without the database's default one.
    templateId: typeof input?.templateId === "string" && /^([0-9a-f-]{36}|none)$/.test(input.templateId) ? input.templateId : undefined,
    cells: Object.fromEntries(Object.entries(cells).slice(0, 30).filter(([k, v]) => k.length <= 200 && JSON.stringify(v ?? null).length <= 2000)),
    // Properties set with "+ Eigenschaft", by property id.
    fields: fieldRules.cleanValues(input?.fields),
    link: url
      ? {
          url,
          title: typeof link.title === "string" ? link.title.slice(0, 300) : "",
          description: typeof link.description === "string" ? link.description.slice(0, 500) : "",
          provider: typeof link.provider === "string" ? link.provider.slice(0, 100) : "",
          image: typeof link.image === "string" && /^https:\/\//.test(link.image) ? link.image.slice(0, 2000) : "",
        }
      : null,
  };
}

// deps: t, locale(), preload, settings(), activeProfile(), profileById(id),
// api(profile), isOnline(), notify(title, body), decorate(window),
// store (capture-store.js), open(profileId, url), changed() (tray, menu),
// readConfig(), writeConfig(patch), deviceAi() (or null), screen
// (screen-capture.js), inspectFile(path), fileRules (files.js),
// prepareSession(ses) (spell checker), isOwnPage(url).
function setupCapture(deps) {
  const { app, BrowserWindow, globalShortcut, nativeTheme, screen, session, clipboard, net, powerMonitor, systemPreferences } = require("electron");
  const fs = require("node:fs");
  let window = null;
  let registered = null;
  let status = "off";
  // Quick actions: id → { accelerator, status }.
  let actionShortcuts = new Map();
  // While saving, recording or picking a screen region, a click elsewhere
  // does not put the window away.
  let busy = 0;
  let preset = null;
  // Files, screenshots and recordings of the capture being written.
  const attachments = new Map();
  // Per profile: { queue, history } (capture-store.js), loaded once.
  const data = new Map();
  // Per profile: the target list and when it was read.
  const targetCache = new Map();
  // Per profile: the entries its instance offered (capture-targets.js).
  const offeredEntries = new Map();
  let draining = false;
  let round = null; // the running pass over the queues
  // Queued captures being sent right now: id → a promise that settles once
  // the send is over and the history knows its outcome.
  const inFlight = new Map();
  // A wake (resume, unlock, "send now") while a send is running: done
  // again right after it, so it is not lost to the running pass.
  let wakeAgain = false;
  let wasOnline = true;
  let timer = null;

  // ---- Queue and history, per profile ----
  function load(profileId) {
    if (!data.has(profileId)) data.set(profileId, deps.store.load(profileId));
    return data.get(profileId);
  }
  function persist(profileId) {
    try {
      deps.store.save(profileId, load(profileId));
    } catch (e) {
      console.warn(`capture store: ${e.message}`);
    }
    send("flowplan:capture-state", stateFor(deps.activeProfile()));
    deps.changed?.();
  }
  // The clock of the profile's person (flowplan#1276, person-clock.js): a
  // boolean (true: 24 hours) or null (unknown: the language's).
  function clockOf(profile) {
    const value = typeof deps.hours24 === "function" ? deps.hours24(profile || null) : null;
    return typeof value === "boolean" ? value : null;
  }
  function stateFor(profile) {
    if (!profile) return { queue: { waiting: 0, failed: 0 }, history: [], hours24: clockOf(null) };
    const own = load(profile.id);
    return { queue: queueRules.summary(own.queue), history: historyRules.visible(own.history).map(publicEntry), encrypted: deps.store.encrypted(), hours24: clockOf(profile) };
  }
  const publicEntry = (e) => ({ id: e.id, title: e.title, target: e.target, at: e.at, queued: !!e.queued, open: !!e.url, undo: historyRules.canUndo(e) });
  function send(channel, value) {
    if (window && !window.isDestroyed() && !window.webContents.isLoading()) window.webContents.send(channel, value);
  }

  // ---- The window ----
  function captureSession() {
    const ses = session.fromPartition(PARTITION);
    if (!ses.flowplanPrepared) {
      ses.flowplanPrepared = true;
      deps.prepareSession?.(ses);
      // The microphone alone for its own page (voice notes); nothing else.
      const allowed = (wc, permission, details) => require("./guards").capturePermissionAllowed(permission, details, !!window && wc === window.webContents && deps.isOwnPage(wc.getURL()));
      ses.setPermissionRequestHandler((wc, permission, done, details) => done(allowed(wc, permission, details)));
      ses.setPermissionCheckHandler((wc, permission, _origin, details) => !!wc && allowed(wc, permission, { mediaTypes: details?.mediaType ? [details.mediaType] : ["audio"] }));
    }
    return ses;
  }
  function create() {
    window = new BrowserWindow({
      width: 620,
      height: 420,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      title: deps.t("capture.title"),
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1f1e25" : "#ffffff",
      webPreferences: { preload: deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true, session: captureSession() },
    });
    window.setAlwaysOnTop(true, "floating");
    if (process.platform === "darwin") window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Only its own page: nothing navigates or opens from here.
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    // Clicking elsewhere puts it away; the draft stays in the page.
    window.on("blur", () => {
      if (!busy) hide();
    });
    window.on("closed", () => (window = null));
    deps.decorate?.(window);
    const hours24 = clockOf(deps.activeProfile());
    void window.loadFile(path.join(__dirname, "pages", "capture.html"), { query: { lang: deps.locale(), platform: process.platform, ...(typeof hours24 === "boolean" ? { clock: hours24 ? "24" : "12" } : {}) } });
  }
  // On the screen with the pointer, in its upper third.
  function place() {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    const [width] = window.getSize();
    window.setPosition(Math.round(area.x + (area.width - width) / 2), Math.round(area.y + area.height / 5));
  }
  function show(withPreset = null) {
    if (!window || window.isDestroyed()) create();
    preset = withPreset;
    place();
    const reveal = () => {
      if (process.platform === "darwin") app.focus({ steal: true });
      window.show();
      window.focus();
      window.webContents.focus();
      send("flowplan:capture-preset", preset);
      app.emit("flowplan-capture-shown", window);
    };
    if (window.webContents.isLoading()) window.webContents.once("did-finish-load", reveal);
    else reveal();
  }
  function hide() {
    if (!window || window.isDestroyed() || !window.isVisible()) return;
    window.hide();
    // macOS: back to the app that was in front, unless Flowplan's own window is.
    if (process.platform === "darwin" && !BrowserWindow.getAllWindows().some((w) => w !== window && w.isVisible() && !w.isMinimized())) app.hide();
  }
  async function whileBusy(fn) {
    busy++;
    try {
      return await fn();
    } finally {
      busy--;
    }
  }

  // ---- Shortcuts ----
  // The shortcut from the settings; a taken one is reported, not forced.
  function register(accelerator = deps.settings().captureShortcut) {
    if (registered) {
      try {
        globalShortcut.unregister(registered);
      } catch {}
      registered = null;
    }
    if (!accelerator) {
      status = "off";
    } else {
      let ok = false;
      try {
        ok = globalShortcut.register(accelerator, () => show());
      } catch {
        ok = false;
      }
      status = ok ? "ok" : "conflict";
      if (ok) registered = accelerator;
    }
    app.emit("flowplan-shortcut", { status, accelerator });
    return status;
  }
  // A new shortcut from the settings page: kept only when it could be
  // registered; otherwise the previous one stays.
  function trySet(accelerator) {
    const previous = registered;
    const result = register(accelerator);
    if (result === "conflict" && previous) register(previous);
    return result === "conflict" ? "conflict" : result;
  }
  // Quick actions: each with its shortcut; a taken one is reported per action.
  function registerActions(actions = deps.settings().captureActions) {
    for (const [, entry] of actionShortcuts)
      if (entry.status === "ok")
        try {
          globalShortcut.unregister(entry.accelerator);
        } catch {}
    actionShortcuts = new Map();
    for (const action of actions) {
      if (!action.shortcut || actionRules.problemOf(action)) {
        actionShortcuts.set(action.id, { accelerator: action.shortcut, status: action.shortcut ? "incomplete" : "off" });
        continue;
      }
      let ok = false;
      try {
        ok = globalShortcut.register(action.shortcut, () => show(actionRules.presetFor(action)));
      } catch {
        ok = false;
      }
      actionShortcuts.set(action.id, { accelerator: action.shortcut, status: ok ? "ok" : "conflict" });
    }
    app.emit("flowplan-action-shortcuts", Object.fromEntries(actionShortcuts));
    return Object.fromEntries([...actionShortcuts].map(([id, e]) => [id, e.status]));
  }

  // ---- Targets ----
  const profileOr = () => {
    const profile = deps.activeProfile();
    if (!profile) throw Object.assign(new Error("no-profile"), { kind: "no-profile" });
    return profile;
  };
  // The list from the instance (kept five minutes); offline the last one.
  async function targetsFor(profile, { refresh = false } = {}) {
    const cached = targetCache.get(profile.id);
    if (cached && !refresh && Date.now() - cached.at < 5 * 60_000) return cached;
    if (!deps.isOnline() && cached) return cached;
    try {
      const raw = await deps.api(profile).captureTargets();
      const entry = raw
        ? { at: Date.now(), legacy: false, list: targetRules.normalizeTargets(raw) }
        : { at: Date.now(), legacy: true, list: targetRules.normalizeTargets({ inbox: await deps.api(profile).inbox().then((i) => ({ id: i.pageId, name: i.title })).catch(() => null), targets: [] }) };
      targetCache.set(profile.id, entry);
      return entry;
    } catch (e) {
      if (cached) return cached;
      return { at: 0, legacy: false, offline: true, error: e.kind, list: targetRules.normalizeTargets({}) };
    }
  }
  const recent = (profile) => targetRules.recentOf(deps.readConfig().captureRecent, profile.id);
  const taskTargets = (profile) => targetRules.taskTargetsOf(deps.readConfig().captureTask, profile.id);
  // "As a task" ticked or unticked for a target: kept for the next capture
  // there (not cleared after saving). The targets where it is on.
  function rememberTask(targetId, on) {
    const profile = profileOr();
    if (!targetRules.isTargetId(targetId)) return taskTargets(profile);
    deps.writeConfig({ captureTask: targetRules.rememberTask(deps.readConfig().captureTask, profile.id, targetId, on === true) });
    return taskTargets(profile);
  }
  // Entries by title for the picker; none, quietly, without a connection or
  // from an instance without them (not asked again until the targets are).
  async function entries(query) {
    const profile = profileOr();
    const q = targetRules.entryQuery(query);
    if (!q || !deps.isOnline()) return [];
    const cached = await targetsFor(profile);
    if (cached.legacy || cached.noEntries) return [];
    try {
      const raw = await deps.api(profile).captureEntries(q);
      if (raw === null) cached.noEntries = true;
      const list = targetRules.normalizeEntries(raw);
      offeredEntries.set(profile.id, targetRules.offerEntries(offeredEntries.get(profile.id) || new Map(), list));
      return list;
    } catch {
      return [];
    }
  }
  // The entry a capture (cleanInput()) goes to, null for another target;
  // throws for one this profile's instance did not offer.
  function entryFor(profile, input) {
    if (input.rowId === undefined) return null;
    const entry = targetRules.offeredEntry(offeredEntries.get(profile.id), input.targetId, input.rowId);
    if (!entry) throw Object.assign(new Error("entry-unknown"), { kind: "entry-unknown" });
    return entry;
  }
  async function info({ refresh = false } = {}) {
    const profile = deps.activeProfile();
    const base = { profile: profile ? profile.name : "", profileId: profile ? profile.id : "", host: profile ? new URL(profile.server).host : "", shortcut: registered ? shortcutLabel(registered) : "", platform: process.platform, preset };
    if (!profile) return { ...base, targets: [], target: "inbox", taskTargets: [], ...stateFor(null) };
    const entry = await targetsFor(profile, { refresh });
    const ordered = targetRules.orderTargets(entry.list, recent(profile));
    const target = preset?.target && ordered.some((t) => t.id === preset.target) ? preset.target : targetRules.initialTarget(ordered, recent(profile));
    return {
      ...base,
      targets: ordered,
      target,
      taskTargets: taskTargets(profile),
      legacy: entry.legacy,
      offline: !!entry.offline || !deps.isOnline(),
      voice: entry.list.voice,
      suggest: entry.list.suggest ? { ...entry.list.suggest, device: entry.list.suggest.device && !!deps.deviceAi?.() } : null,
      improve: improveMode(entry.list),
      encryptedExcluded: entry.list.encryptedExcluded,
      ...stateFor(profile),
    };
  }

  // ---- Shorthand ----
  async function preview(input) {
    const profile = profileOr();
    const entry = targetCache.get(profile.id);
    if (!deps.isOnline() || entry?.legacy) return null;
    const clean = cleanInput(input);
    try {
      entryFor(profile, clean);
      const hours24 = clockOf(profile);
      // The person's clock (#1267, flowplan#1276; the device's where the
      // instance does not say): the instance words the reminder chip in it.
      return await deps.api(profile).capturePreview({ targetId: clean.targetId, text: clean.text, today: localDay(), literal: clean.literal, task: clean.task, locale: serverLocale(deps.locale()), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", ...(clean.rowId ? { rowId: clean.rowId } : {}), ...(typeof hours24 === "boolean" ? { hours24 } : {}) });
    } catch {
      return null;
    }
  }

  // ---- "+ Eigenschaft" (Flowplan #821) ----
  // The properties a capture into the target can set, with what the pickers
  // need; null offline, from an older instance, or when it fails (no button).
  async function fields(targetId) {
    const profile = profileOr();
    const entry = targetCache.get(profile.id);
    if (!deps.isOnline() || entry?.legacy) return null;
    try {
      return fieldRules.cleanFields(await deps.api(profile).captureFields(targetRules.isTargetId(targetId) ? targetId : "inbox"));
    } catch {
      return null;
    }
  }
  // Records of a relation property's database by title (the instance shows
  // only those the person may read).
  async function records(input) {
    const profile = profileOr();
    const targetId = targetRules.isTargetId(input?.targetId) ? input.targetId : "inbox";
    const field = typeof input?.field === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(input.field) ? input.field : null;
    if (!field) return [];
    const q = typeof input?.q === "string" ? input.q.slice(0, 200) : "";
    try {
      return fieldRules.cleanRecords(await deps.api(profile).captureRecords(targetId, field, q));
    } catch (e) {
      throw new Error(messageFor(e, { t: deps.t, host: new URL(profile.server).host }));
    }
  }

  // ---- Attachments ----
  function addAttachment(file) {
    if (attachments.size >= MAX_ATTACHMENTS) throw Object.assign(new Error("too-many"), { kind: "rejected", detail: deps.t("capture.tooManyFiles", MAX_ATTACHMENTS) });
    const id = randomUUID();
    attachments.set(id, { id, ...file });
    return { id, name: file.name, type: file.type, size: file.bytes.length, kind: file.kind };
  }
  function dropFiles(paths) {
    const added = [];
    const refused = [];
    for (const file of deps.fileRules.droppedPaths(paths)) {
      const checked = deps.inspectFile(file);
      if (checked.error) {
        refused.push({ name: checked.name, reason: deps.t(`files.refused.${checked.error}`) });
        continue;
      }
      try {
        added.push(addAttachment({ name: checked.name, type: checked.mime, kind: checked.kind, bytes: fs.readFileSync(checked.path) }));
      } catch (e) {
        refused.push({ name: checked.name, reason: e.detail || deps.t("files.refused.missing") });
      }
    }
    return { added, refused };
  }
  // Handed to the app from outside (flowplan-desktop#11): files dropped on
  // its icon or opened with it, "Mit Flowplan teilen" and flowplan://share.
  // The window opens with them – the files attached (checked like a drop;
  // files of another type are named as refused), the text and the link
  // filled in – on the inbox, the recent targets and the search one Tab away.
  // Nothing is saved before the person does.
  async function share({ paths = [], text = "", url = null, title = "" } = {}) {
    const list = Array.isArray(paths) ? paths : [];
    const files = list.length ? dropFiles(list) : { added: [], refused: [] };
    const taken = new Set(deps.fileRules.droppedPaths(list));
    for (const file of list) if (!taken.has(file)) files.refused.push({ name: path.basename(String(file)), reason: deps.t("files.refused.type") });
    let link = null;
    const address = url ? clipboardLink(url) : null;
    if (address) {
      // The instance's own link preview, as for a pasted link – briefly.
      const plain = { url: address, title: "", description: "", provider: new URL(address).hostname, image: "" };
      link = (await Promise.race([linkPreview(address).catch(() => null), new Promise((done) => setTimeout(done, 1500))])) || plain;
      if (title && !link.title) link = { ...link, title: String(title).slice(0, 300) };
    }
    show({
      kind: "share",
      name: "",
      label: deps.t(list.length ? "share.files" : "share.title", files.added.length),
      target: "inbox",
      added: files.added,
      refused: files.refused,
      text: String(text || "").slice(0, 20_000),
      link,
    });
    app.emit("flowplan-capture-share", { added: files.added.map((a) => a.name), refused: files.refused.map((r) => r.name), text: !!text, link: link?.url || null });
    return files;
  }
  // "Anhängen …": the same files as a drop, chosen in the system's dialog.
  async function pickFiles() {
    const { dialog } = require("electron");
    return whileBusy(async () => {
      const result = await dialog.showOpenDialog(window, {
        properties: ["openFile", "multiSelections"],
        filters: [{ name: deps.t("capture.attachFilter"), extensions: ["png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "pdf", "md", "markdown", "txt"] }],
      });
      if (result.canceled) return { added: [], refused: [] };
      return dropFiles(result.filePaths);
    });
  }
  async function screenRegion() {
    return whileBusy(async () => {
      // The window steps aside while the region is chosen.
      const wasVisible = window && window.isVisible();
      if (wasVisible) window.hide();
      try {
        const shot = await deps.screen.capture();
        return shot ? { added: addAttachment({ ...shot, kind: "image" }) } : { cancelled: true };
      } catch (e) {
        return { error: messageFor(e, { t: deps.t }), permission: e.kind === "screen-permission" };
      } finally {
        if (wasVisible && window && !window.isDestroyed()) {
          window.show();
          window.focus();
        }
      }
    });
  }
  async function microphone() {
    if (process.platform !== "darwin") return { granted: true };
    const current = systemPreferences.getMediaAccessStatus("microphone");
    if (current === "granted") return { granted: true };
    if (current === "not-determined") return whileBusy(async () => ({ granted: await systemPreferences.askForMediaAccess("microphone") }));
    return { granted: false };
  }
  // A voice note: the instance's transcript becomes the text, and the
  // recording stays attached beside it (#941, like the phone app: a
  // transcript can mishear names and numbers) unless "Aufnahme behalten" is
  // off – not marked for transcription, so the instance does not transcribe
  // it twice. Without a service, offline or when it fails, the recording is
  // attached (and the instance tries again when it is sent).
  async function addAudio(bytes, type, targetId) {
    const buffer = Buffer.from(bytes || []);
    if (!audioOk(buffer, type)) throw new Error(deps.t("capture.voiceFailed"));
    const profile = profileOr();
    const entry = await targetsFor(profile);
    const kind = String(type).split("/")[1].split(";")[0];
    const file = { name: `${deps.t("capture.voiceName")}.${kind === "mp4" ? "m4a" : kind}`, type: String(type).split(";")[0], bytes: buffer, kind: "audio" };
    const ordered = targetRules.orderTargets(entry.list, []);
    const pageId = targetRules.pageOf(ordered, targetRules.isTargetId(targetId) ? targetId : "inbox");
    if (deps.isOnline() && entry.list.voice && pageId) {
      let transcript = "";
      try {
        transcript = String((await deps.api(profile).transcribe(pageId, file)).text || "").trim();
      } catch {}
      if (transcript) {
        if (deps.settings().captureKeepVoice === false) return { transcript };
        // At the attachment limit the text still counts; the person is told.
        if (attachments.size >= MAX_ATTACHMENTS) return { transcript, notKept: deps.t("capture.voiceNotKept", MAX_ATTACHMENTS) };
        return { transcript, added: addAttachment(file) };
      }
    }
    return { added: addAttachment({ ...file, transcribe: true }), queuedTranscript: !!entry.list.voice || !deps.isOnline() };
  }

  // ---- Clipboard and links ----
  async function fromClipboard() {
    // Electron's clipboard answers asynchronously (like navigator.clipboard).
    const text = String((await clipboard.readText()) ?? "").slice(0, 20_000);
    const url = clipboardLink(text);
    if (!url) return { text };
    return { text: "", link: await linkPreview(url) };
  }
  async function linkPreview(raw) {
    const url = clipboardLink(raw);
    if (!url) return null;
    const profile = deps.activeProfile();
    if (!profile || !deps.isOnline()) return { url, title: "", description: "", provider: new URL(url).hostname, image: "" };
    try {
      return await deps.api(profile).linkPreview(url);
    } catch {
      return { url, title: "", description: "", provider: new URL(url).hostname, image: "" };
    }
  }

  // ---- AI suggestion ----
  async function suggest(input) {
    const profile = profileOr();
    const entry = await targetsFor(profile);
    const mode = entry.list.suggest;
    if (!mode) throw new Error(deps.t("capture.suggestOff"));
    const text = typeof input?.text === "string" ? input.text.slice(0, 4000) : "";
    if (text.trim().length < 3) throw new Error(deps.t("capture.empty"));
    const targets = entry.list.targets.filter((t) => t.kind === "database").map((t) => t.id);
    const api = deps.api(profile);
    const device = mode.device ? deps.deviceAi?.() : null;
    return whileBusy(async () => {
      if (device && (mode.prefer === "device" || !mode.server)) {
        try {
          const { device: prompt } = await api.captureSuggest({ text, today: localDay(), targets, device: true });
          const answer = await device.generate({ id: `capture-${randomUUID()}`, ...prompt }, { owner: "capture" });
          const checked = await api.captureCheck({ answer: answer.json, targets });
          return { ...checked.suggestion, source: "device" };
        } catch (e) {
          if (!mode.server) throw new Error(deps.t("capture.suggestFailed"));
        }
      }
      try {
        const checked = await api.captureSuggest({ text, today: localDay(), targets });
        return { ...checked.suggestion, source: "server" };
      } catch (e) {
        throw new Error(e.detail || deps.t("capture.suggestFailed"));
      }
    });
  }

  // ---- "Text verbessern" (#172) ----
  // The Mac's model only where this app has it; null when neither way is left.
  function improveMode(list) {
    const mode = list.improve;
    if (!mode) return null;
    const device = mode.device && !!deps.deviceAi?.();
    return mode.server || device ? { server: mode.server, device } : null;
  }
  // The Mac first, as for the suggestion – unless the person chose the
  // instance's AI first ("fallback": the suggestion's prefer says server
  // although the Mac could). If the Mac fails, the instance's AI if allowed.
  async function improve(input) {
    const profile = profileOr();
    if (!deps.isOnline()) throw new Error(messageFor({ kind: "offline" }, { t: deps.t, host: new URL(profile.server).host }));
    const entry = await targetsFor(profile);
    const mode = improveMode(entry.list);
    if (!mode) throw new Error(deps.t("capture.suggestOff"));
    const text = typeof input?.text === "string" ? input.text.slice(0, 20_000) : "";
    if (!text.trim()) throw new Error(deps.t("capture.empty"));
    const ordered = targetRules.orderTargets(entry.list, []);
    const pageId = targetRules.pageOf(ordered, targetRules.isTargetId(input?.targetId) ? input.targetId : "inbox");
    if (!pageId) throw new Error(deps.t("capture.noInbox"));
    const body = { pageId, text, today: localDay(), locale: serverLocale(deps.locale()) };
    const api = deps.api(profile);
    const suggest = entry.list.suggest;
    const serverFirst = mode.server && suggest?.device && suggest.prefer === "server";
    const device = mode.device ? deps.deviceAi?.() : null;
    return whileBusy(async () => {
      if (device && !serverFirst) {
        try {
          const { device: prompt } = await api.captureImprove({ ...body, device: true });
          const answer = await device.generate({ id: `improve-${randomUUID()}`, ...prompt }, { owner: "capture" });
          return { ...(await api.captureImprove({ ...body, answer: answer.text })), source: "device" };
        } catch (e) {
          if (!mode.server) throw new Error(e.detail || deps.t("capture.improveFailed"));
        }
      }
      try {
        return { ...(await api.captureImprove(body)), source: "server" };
      } catch (e) {
        throw new Error(e.kind === "offline" ? messageFor(e, { t: deps.t, host: new URL(profile.server).host }) : e.detail || deps.t("capture.improveFailed"));
      }
    });
  }

  // ---- Saving ----
  function payloadOf(input, profile) {
    const fields = saveFields(input, { today: localDay(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", locale: serverLocale(deps.locale()) });
    const files = input.attachments.map((id) => attachments.get(id)).filter(Boolean);
    if (files.some((f) => f.transcribe)) fields.transcribe = true;
    for (const key of Object.keys(fields)) if (fields[key] === undefined) delete fields[key];
    return { fields, files: files.map((f) => ({ name: f.name, type: f.type, data: f.bytes.toString("base64") })), profileId: profile.id };
  }
  // One queued item to the instance: the new endpoint, or capture.record of
  // an older instance (its inbox looked up when it is sent).
  async function sendItem(profile, item) {
    const api = deps.api(profile);
    if (item.payload.legacy) {
      const inbox = await api.inbox();
      const { user } = await api.bootstrap();
      const command = captureCommand({ text: item.payload.text, task: item.payload.task }, { pageId: inbox.pageId, rowId: item.payload.rowId, today: item.payload.today, user });
      const result = await api.request("/api/command", { method: "POST", json: command, key: item.key });
      return { kind: "record", pageId: inbox.pageId, rowId: result?.rowId || command.rowId, title: command.title, target: inbox.title };
    }
    return api.captureSave(item);
  }
  // The answer → the history entry's place and undo; appended to an entry,
  // both name it.
  function placeOf(profile, result, item) {
    const rowId = result.kind === "append" ? item.payload.fields?.rowId : undefined;
    const url = pageAddress(profile.server, result.pageId, rowId || result.rowId);
    const undo = result.kind === "record" && result.rowId ? { kind: "record", pageId: result.pageId, rowId: result.rowId } : result.kind === "append" && result.undo ? { kind: "append", pageId: result.pageId, ...result.undo, ...(rowId ? { rowId } : {}) } : null;
    return { url, undo };
  }
  async function save(raw) {
    const profile = profileOr();
    const host = new URL(profile.server).host;
    const input = cleanInput(raw);
    let record = null;
    try {
      record = entryFor(profile, input);
    } catch (e) {
      throw new Error(messageFor(e, { t: deps.t, host }));
    }
    const entry = await targetsFor(profile);
    const ordered = targetRules.orderTargets(entry.list, recent(profile));
    const target = record || ordered.find((t) => t.id === input.targetId) || ordered[0];
    if (!input.text.trim() && !input.link && !input.attachments.length) throw new Error(deps.t("capture.empty"));
    if (entry.legacy && (input.attachments.length || input.link || input.targetId !== "inbox")) throw new Error(deps.t("capture.legacy"));
    const payload = entry.legacy
      ? { legacy: true, text: input.text, task: input.task, today: localDay(), rowId: randomUUID() }
      : payloadOf(input, profile);
    const title = input.text.trim().split("\n")[0].slice(0, 120) || input.link?.title || input.link?.url || deps.t("capture.attachmentsOnly");
    const targetName = target ? (target.id === "inbox" ? target.name || deps.t("capture.inbox") : target.name) : deps.t("capture.inbox");
    const item = queueRules.newItem(payload, { profileId: profile.id, title, target: targetName });
    if (!record) deps.writeConfig({ captureRecent: targetRules.rememberTarget(deps.readConfig().captureRecent, profile.id, input.targetId) });
    deps.used?.();
    const own = load(profile.id);
    const finish = () => {
      for (const id of input.attachments) attachments.delete(id);
    };
    const enqueueIt = () => {
      own.queue = queueRules.enqueue(own.queue, { ...item, attempts: 1, nextAt: Date.now() + queueRules.backoff(1) });
      own.history = historyRules.addEntry(own.history, { id: item.id, title, target: targetName, at: Date.now(), queued: true });
      persist(profile.id);
      finish();
      ensureTimer();
      app.emit("flowplan-capture-queued", { profile: profile.id, id: item.id, key: item.key });
      return { ok: true, queued: true, message: deps.t("capture.queued", host), entry: publicEntry(own.history[0]) };
    };
    if (!deps.isOnline()) return enqueueIt();
    return whileBusy(async () => {
      let result;
      try {
        result = await sendItem(profile, item);
      } catch (e) {
        // Not reachable (or the answer got lost): queued with the same key.
        if (queueRules.retryable(e) && e.kind !== "signed-out") return enqueueIt();
        const message = messageFor(e, { t: deps.t, host });
        if (window && !window.isVisible()) deps.notify?.(deps.t("capture.title"), message);
        throw new Error(message);
      }
      const place = placeOf(profile, result, item);
      own.history = historyRules.addEntry(own.history, { id: item.id, title: result.title || title, target: result.target || targetName, at: Date.now(), ...place });
      persist(profile.id);
      finish();
      deps.saved?.({ profile, result });
      app.emit("flowplan-captured", { profile: profile.id, ...result });
      // Properties the instance did not take (no longer allowed, a record gone).
      const skipped = Array.isArray(result.skipped) ? result.skipped.filter((x) => typeof x === "string").slice(0, 10).map((x) => x.slice(0, 120)) : [];
      const message = deps.t(input.task ? "capture.savedTask" : "capture.saved", result.target || targetName);
      return { ok: true, message: skipped.length ? `${message} · ${deps.t("capture.fieldsSkipped", skipped.join(", "))}` : message, entry: publicEntry(own.history[0]) };
    });
  }

  // ---- The queue: sent when the connection is back ----
  async function drainAll() {
    if (draining) return round;
    if (!deps.isOnline()) return;
    draining = true;
    round = sendRound();
    return round;
  }
  async function sendRound() {
    try {
      for (const profileId of [...data.keys()]) {
        const profile = deps.profileById(profileId);
        const own = load(profileId);
        if (!profile || !own.queue.length) continue;
        // The queue may change while a send waits for its answer (a new
        // capture, undo, discard, a wake-up, the profile removed): the
        // round's outcome is merged into it by id, never assigned over it
        // (flowplan-desktop#8).
        const started = own.queue;
        const current = () => data.get(profileId) === own;
        const sendOne = async (item) => {
          const sending = sendItem(profile, item).then((result) => {
            own.history = historyRules.settle(own.history, item.id, placeOf(profile, result, item));
            return result;
          });
          const done = () => {};
          inFlight.set(item.id, sending.then(done, done));
          try {
            return await sending;
          } finally {
            inFlight.delete(item.id);
          }
        };
        const { queue, sent } = await queueRules.drain(started, sendOne, {
          stillQueued: (item) => current() && own.queue.some((i) => i.id === item.id),
          onSent: (item, result) => app.emit("flowplan-capture-sent", { profile: profileId, id: item.id, key: item.key, result }),
        });
        // Removed during the round: nothing of it is kept or written again.
        if (!current()) continue;
        own.queue = queueRules.merge(own.queue, started, queue);
        if (sent.length) {
          deps.saved?.({ profile, result: sent.at(-1).result });
          if (!window || !window.isVisible()) deps.notify?.(deps.t("capture.title"), deps.t("capture.queueSent", sent.length));
        }
        persist(profileId);
      }
    } finally {
      draining = false;
    }
    if (wakeAgain) {
      wakeAgain = false;
      await wake();
    }
  }
  function ensureTimer() {
    if (timer) return;
    timer = setInterval(() => {
      const online = deps.isOnline();
      // Back online: everything waiting is due now.
      if (online && !wasOnline) for (const [id, own] of data) if (own.queue.length) ((own.queue = queueRules.wakeUp(own.queue)), persist(id));
      wasOnline = online;
      const waiting = [...data.values()].some((own) => own.queue.some((i) => !i.failed));
      if (!waiting) {
        clearInterval(timer);
        timer = null;
        return;
      }
      if (online && [...data.values()].some((own) => queueRules.dueItems(own.queue).length)) void drainAll();
    }, Number(process.env.FLOWPLAN_CAPTURE_TICK) || 5_000);
  }
  function wake() {
    // The running pass only sends what was due when it started: another
    // round right after it.
    if (draining) wakeAgain = true;
    else for (const [id, own] of data) if (own.queue.length) ((own.queue = queueRules.wakeUp(own.queue)), persist(id));
    return drainAll();
  }
  powerMonitor.on("resume", wake);
  powerMonitor.on("unlock-screen", wake);

  // ---- After saving ----
  function findEntry(profile, id) {
    return load(profile.id).history.find((e) => e.id === id);
  }
  async function undo(id) {
    const profile = profileOr();
    const own = load(profile.id);
    let entry = findEntry(profile, String(id));
    if (!historyRules.canUndo(entry)) throw new Error(deps.t("capture.undoTooLate"));
    // Being sent right now: its outcome first – arrived, it is undone on the
    // instance (while still in time); not, it is taken out of the queue.
    if (entry.queued && inFlight.has(entry.id)) {
      await inFlight.get(entry.id);
      const after = findEntry(profile, String(id));
      if (after && !after.queued) {
        entry = after;
        if (!historyRules.canUndo(entry)) throw new Error(deps.t("capture.undoTooLate"));
      }
    }
    if (entry.queued) {
      own.queue = queueRules.remove(own.queue, entry.id);
      own.history = historyRules.markUndone(own.history, entry.id);
      persist(profile.id);
      return { ok: true, message: deps.t("capture.undone") };
    }
    const answer = await deps.api(profile).captureUndo(entry.undo);
    if (!answer.undone) throw new Error(deps.t("capture.undoChanged"));
    own.history = historyRules.markUndone(own.history, entry.id);
    persist(profile.id);
    deps.saved?.({ profile });
    app.emit("flowplan-capture-undone", { profile: profile.id, id: entry.id });
    return { ok: true, message: deps.t("capture.undone") };
  }
  function open(id) {
    const profile = profileOr();
    const entry = findEntry(profile, String(id));
    if (!entry || !entry.url) return false;
    hide();
    deps.open(profile.id, entry.url);
    return true;
  }
  // Queued captures that need attention: their text and link, to copy, or to
  // discard – asked first, nothing else has them.
  const textOf = (item) => [item.payload.text ?? item.payload.fields?.text, item.payload.fields?.url].filter(Boolean).join("\n");
  function attention() {
    const profile = deps.activeProfile();
    if (!profile) return [];
    return load(profile.id)
      .queue.filter((i) => i.failed)
      .map((i) => ({ id: i.id, title: i.title, text: textOf(i), error: i.lastError || "" }));
  }
  async function copy(id) {
    const item = load(profileOr().id).queue.find((i) => i.id === String(id));
    if (item) await clipboard.writeText(textOf(item));
    return !!item;
  }
  async function discard(id) {
    const profile = profileOr();
    const own = load(profile.id);
    const item = own.queue.find((i) => i.id === String(id));
    if (!item) return stateFor(profile);
    const { dialog } = require("electron");
    const { response } = await whileBusy(() =>
      dialog.showMessageBox(window, {
        type: "warning",
        buttons: [deps.t("capture.discard"), deps.t("profiles.cancel")],
        defaultId: 1,
        cancelId: 1,
        message: deps.t("capture.discardConfirm", item.title),
        detail: deps.t("capture.discardDetail"),
      }),
    );
    // Cancelled, or the profile was removed while it was asked.
    if (response !== 0 || data.get(profile.id) !== own) return stateFor(deps.activeProfile());
    own.queue = queueRules.remove(own.queue, String(id));
    own.history = historyRules.markUndone(own.history, String(id));
    persist(profile.id);
    return stateFor(profile);
  }
  function retryNow() {
    void wake();
    return stateFor(deps.activeProfile());
  }
  // The same, and waits for what comes of it: how many of the active
  // profile's went, null when none waited any more.
  async function sendNow() {
    const profile = deps.activeProfile();
    const waiting = profile ? load(profile.id).queue.filter((i) => !i.failed) : [];
    if (!waiting.length) return null;
    await wake();
    const left = new Set(load(profile.id).queue.map((i) => i.id));
    return waiting.filter((i) => !left.has(i.id)).length;
  }

  // Queues of every profile from earlier runs: sent as soon as possible.
  function start(profileIds) {
    for (const id of profileIds) if (load(id).queue.length) ensureTimer();
    wasOnline = deps.isOnline();
    setTimeout(() => void drainAll(), 1500);
  }

  return {
    show,
    share,
    hide,
    register,
    trySet,
    registerActions,
    actionStatus: () => Object.fromEntries([...actionShortcuts].map(([id, e]) => [id, e.status])),
    save,
    info,
    entries,
    preview,
    fields,
    records,
    rememberTask,
    dropFiles,
    pickFiles,
    screenRegion,
    microphone,
    addAudio,
    removeAttachment: (id) => attachments.delete(String(id)),
    fromClipboard,
    linkPreview,
    suggest,
    improve,
    undo,
    open,
    attention,
    copy,
    discard,
    retryNow,
    sendNow,
    start,
    drain: drainAll,
    state: () => stateFor(deps.activeProfile()),
    // The person's clock changed (person-clock.js): the open window shows it.
    clockChanged: () => send("flowplan:capture-state", stateFor(deps.activeProfile())),
    // For the tray: the active profile's queue and recent captures.
    trayData() {
      const profile = deps.activeProfile();
      if (!profile) return { queue: { waiting: 0, failed: 0 }, history: [] };
      const own = load(profile.id);
      return { queue: queueRules.summary(own.queue), history: historyRules.visible(own.history, 8).map((e) => ({ id: e.id, title: e.title, target: e.target, at: e.at, open: !!e.url, queued: !!e.queued })) };
    },
    // Captures of a profile not sent yet (waiting or needing attention):
    // removing the profile deletes them (main.js asks first).
    unsent: (id) => load(id).queue.length,
    forgetProfile(id) {
      data.delete(id);
      targetCache.delete(id);
      offeredEntries.delete(id);
      try {
        const config = deps.readConfig();
        deps.writeConfig({ captureRecent: targetRules.forgetProfileIn(config.captureRecent, id), captureTask: targetRules.forgetProfileIn(config.captureTask, id) });
      } catch {}
      try {
        deps.store.remove(id);
      } catch {}
    },
    status: () => status,
    label: () => (registered ? shortcutLabel(registered) : ""),
    window: () => window,
    dispose() {
      clearInterval(timer);
      timer = null;
      if (registered) globalShortcut.unregister(registered);
      registered = null;
    },
  };
}

module.exports = { messageFor, clipboardLink, audioOk, cleanInput, saveFields, setupCapture, PARTITION };
