// Updates of the desktop app (the window around Flowplan – Flowplan itself is
// updated on the server). electron-updater reads the latest release of
// github.com/yannicschuller/flowplan-desktop: at start, every six hours and
// from the menu. Windows and Linux (AppImage) download in the background and
// install when the app quits, or right away with "Restart to Update". macOS
// can only replace a signed app; unsigned builds point to the download page
// instead (build/update.json, written by the release workflow).
// FLOWPLAN_UPDATE_URL points to another update source – https only
// (guards.js), because whoever serves updates serves the whole app; what
// the app shows names the source.
//
// Installed by a package manager (Nix, flowplan#783): the package sets
// FLOWPLAN_UPDATES_MANAGED_BY to its name. The app then never checks, never
// downloads and never replaces itself – its files are read-only there and
// the package manager brings new versions – and "Check for Updates…" says
// where updates come from.
//
// Nothing pops up in the middle of work: no dialog, no window that takes the
// focus. A small toast in the corner of the window (pages/update.html in a
// WebContentsView that never takes the focus by itself) shows the download
// with percent, size and speed, the progress also shows on the Dock icon or
// taskbar button, and once the update is ready the toast, the app menu and
// the tray offer "Restart to Update" – otherwise it installs on quit. A
// check from the menu answers in the same toast. reduce() and view() decide
// what is shown – plain functions, run by test/security.mjs and
// test/features.mjs with Node alone.
//
// "Was ist neu?" (#223): a ready update (or one to download by hand) offers
// the release notes of every version between the installed one and the new
// one, taken from the release feed the updater reads anyway
// (release-notes.js) and shown in the same toast, grown taller. What it
// offers follows "Neuigkeiten nach Updates" in the settings (settings.js):
// all, only breaking changes, never.
//
// The Windows ZIP (portable, #6): unpacked anywhere, e.g. on drive D. It has
// the same app-update.yml as the installed app (electron-builder writes it
// into win-unpacked, which both the setup and the ZIP are made of), so
// electron-updater cannot tell the two apart: it would run the NSIS setup,
// which installs a second copy in the default folder and leaves the ZIP's
// copy old. Only the setup leaves "Uninstall Flowplan.exe" next to
// Flowplan.exe – also on a per-machine install or in a folder chosen in the
// setup – so no uninstaller there means portable. A portable copy never
// downloads or runs the setup: like an unsigned Mac it points to the new
// version by hand, here straight to the release's ZIP for its architecture.
// No in-place swap of the ZIP's files after quitting: a helper replacing a
// running app's folder (antivirus locks, a half-copied folder on a USB
// stick, no rollback) is more risk than the click it saves.
const path = require("node:path");
const fs = require("node:fs");
const { updateFeedUrl } = require("./guards");
const strings = require("./strings");
const releaseNotes = require("./release-notes");

const { t } = strings;
// Electron only when needed: test/security.mjs loads this file with Node alone.
const electron = () => require("electron");
const DOWNLOAD_PAGE = "https://flowplan.org/download";
const RELEASES = "github.com/yannicschuller/flowplan-desktop";
const SIX_HOURS = 6 * 60 * 60 * 1000;
// Wide and tall enough for a title, three lines of detail and the source
// on two lines (pages/update.html), nothing cut off.
const TOAST = { width: 440, height: 168, notesHeight: 460, margin: 16 };

// What the release build says about itself (build/update.json): macSigned,
// and touchID on a Mac build entitled for Touch ID (sign-in.js).
function buildInfo() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "build", "update.json"), "utf8"));
  } catch {
    return {};
  }
}
// Installed by the NSIS setup: its uninstaller sits next to the exe
// ("Uninstall Flowplan.exe", electron-builder's UNINSTALL_FILENAME). The ZIP
// has none. A folder that cannot be read counts as portable: better a
// download by hand than a second installation.
const UNINSTALLER = /^Uninstall .+\.exe$/i;
function windowsInstalled(execPath = process.execPath, listDir = fs.readdirSync) {
  try {
    return listDir(path.win32.dirname(execPath)).some((name) => UNINSTALLER.test(String(name)));
  } catch {
    return false;
  }
}
// How this copy came: "installer" (Windows setup), "portable" (Windows ZIP),
// "appimage", "tar" (Linux .tar.gz), "mac-signed", "mac-unsigned".
function installKind({ platform = process.platform, env = process.env, execPath = process.execPath, listDir, macSigned } = {}) {
  if (platform === "darwin") return (macSigned ?? buildInfo().macSigned) === true ? "mac-signed" : "mac-unsigned";
  if (platform === "linux") return env.APPIMAGE ? "appimage" : "tar";
  return windowsInstalled(execPath, listDir) ? "installer" : "portable";
}
// The app replaces itself: the Windows setup, AppImage, and macOS when signed.
const SELF_UPDATING = new Set(["installer", "appimage", "mac-signed"]);
const canInstall = (kind = installKind()) => SELF_UPDATING.has(kind);
// Where "Herunterladen" leads for a version this app cannot install itself:
// for the Windows ZIP from GitHub, the release's ZIP of the same architecture
// (package.json build.win.artifactName); otherwise the download page – also
// for a mirror (FLOWPLAN_UPDATE_URL), which need not carry the ZIP.
const ZIP_ARCHES = new Set(["x64", "arm64"]);
function downloadUrl({ kind, version, arch = process.arch, feedUrl = feed().url } = {}) {
  const exact = typeof version === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version);
  if (kind !== "portable" || feedUrl || !exact || !ZIP_ARCHES.has(arch)) return DOWNLOAD_PAGE;
  return `https://${RELEASES}/releases/download/v${version}/Flowplan-${version}-windows-${arch}.zip`;
}
// Where updates come from: the release feed, or an https mirror named in
// FLOWPLAN_UPDATE_URL. Anything else in that variable is ignored and said so.
function feed(env = process.env) {
  const wanted = env.FLOWPLAN_UPDATE_URL;
  const url = updateFeedUrl(wanted);
  if (url) return { url, label: url, ignored: null };
  return { url: null, label: t("updates.sourceGithub", RELEASES), ignored: wanted || null };
}
const sourceLine = () => t("updates.source", managedBy() || feed().label);
// Where the source's name in the toast leads: the releases page, or the
// mirror's address (https only, see feed()). Decided here, never by the page.
const sourceUrl = (env = process.env) => feed(env).url || `https://${RELEASES}/releases`;
// The package manager that updates this installation (FLOWPLAN_UPDATES_MANAGED_BY),
// or null. Shown in the toast: a short name, letters, digits and . _ + - only.
function managedBy(env = process.env) {
  const wanted = String(env.FLOWPLAN_UPDATES_MANAGED_BY || "").trim();
  if (!wanted) return null;
  const name = wanted.replace(/[^\p{L}\p{N} ._+-]/gu, "").trim().slice(0, 40);
  return name || "package manager";
}

// ---- What the app knows about updates, and what it shows ----
//
// phase: idle | checking | downloading | ready | manual-download (a new
// version this app cannot install itself; `portable` for the Windows ZIP,
// `download` where its button leads) | up-to-date | error |
// not-installed (`npm start`) | managed (a package manager updates the app,
// `by` names it). `manual` marks a check from the menu: only
// then are "up to date", "checking" and errors of a check shown.
// notes: the release notes of the versions in between (release-notes.js);
// notesOpen: "Was ist neu?" unfolded in the toast.
const INITIAL = { phase: "idle", version: null, portable: false, download: null, manual: false, percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, error: null, dismissed: false, offered: null, notes: [], notesOpen: false };
const notesOf = (event, state) => (Array.isArray(event.notes) ? event.notes : event.version && event.version !== state.version ? [] : state.notes || []);
const number = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
function reduce(state = INITIAL, event = {}) {
  switch (event.type) {
    case "check":
      // A download that runs or waits stays; a check from the menu shows it again.
      if (state.phase === "downloading" || state.phase === "ready") return { ...state, manual: !!event.manual, dismissed: event.manual ? false : state.dismissed };
      // An automatic check does not hide the answer to one from the menu.
      return { ...state, phase: "checking", manual: !!event.manual || (state.phase === "checking" && state.manual), error: null, dismissed: false };
    case "available": {
      const notes = notesOf(event, state);
      if (event.canInstall) return { ...state, phase: "downloading", version: event.version, percent: 0, transferred: 0, total: 0, bytesPerSecond: 0, dismissed: false, notes, notesOpen: false };
      // Pointing to the download page: once per version, unless asked.
      const again = state.offered === event.version && !state.manual;
      return { ...state, phase: "manual-download", version: event.version, portable: !!event.portable, download: typeof event.download === "string" ? event.download : null, offered: event.version, dismissed: again, notes, notesOpen: false };
    }
    case "progress":
      return {
        ...state,
        phase: "downloading",
        percent: Math.min(100, number(event.percent)),
        transferred: number(event.transferred),
        total: number(event.total),
        bytesPerSecond: number(event.bytesPerSecond),
      };
    case "downloaded":
      return { ...state, phase: "ready", version: event.version || state.version, percent: 100, manual: false, dismissed: false, notes: notesOf(event, state), notesOpen: false };
    case "not-available":
      return { ...state, phase: "up-to-date", dismissed: !state.manual };
    case "error":
      // A failed check after a finished download keeps the update.
      if (state.phase === "ready") return state;
      return { ...state, phase: "error", error: String(event.message || "").slice(0, 300), dismissed: !(state.manual || state.phase === "downloading") };
    case "not-installed":
      return { ...state, phase: "not-installed", manual: true, dismissed: false };
    case "managed":
      return { ...state, phase: "managed", by: String(event.by || ""), manual: true, dismissed: false };
    case "dismiss":
      return { ...state, dismissed: true, manual: false, notesOpen: false };
    // "Was ist neu?" and "Weniger": only where the toast offers it.
    case "notes":
      return state.phase === "ready" || state.phase === "manual-download" ? { ...state, notesOpen: true, dismissed: false } : state;
    case "notes-close":
      return state.notesOpen ? { ...state, notesOpen: false } : state;
    default:
      return state;
  }
}
// "12.3 MB" in the app's language.
function formatBytes(bytes, locale = "en") {
  const value = number(bytes);
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = value;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: i >= 2 ? 1 : 0 }).format(n)} ${units[i]}`;
}
// "Was ist neu?" for a ready update: the button, a hint at breaking
// changes, and – unfolded – the notes with their section titles in the
// app's language (other headings as the release has them).
function withNotes(content, state, translate, level) {
  const notes = releaseNotes.notesForLevel(state.notes, level);
  if (!notes.length) return content;
  const detail = releaseNotes.hasBreaking(notes) ? translate("updates.notesBreaking") : content.detail;
  if (!state.notesOpen) return { ...content, detail, actions: [{ id: "notes", label: translate("updates.whatsNew") }, ...content.actions] };
  const titled = notes.map((r) => ({
    version: r.version,
    title: translate("updates.version", r.version),
    sections: r.sections.map((s) => ({ key: s.key, title: s.key === "other" ? s.title : translate(`updates.section.${s.key}`), items: s.items })),
  }));
  return { ...content, detail, notesTitle: translate("updates.notesTitle", state.version || ""), notes: titled, actions: [{ id: "notes-close", label: translate("updates.notesHide") }, ...content.actions] };
}
// The toast's content, or null when nothing is to be shown.
function view(state, { translate = t, locale = "en", current = "", notesLevel = "all" } = {}) {
  if (state.dismissed) return null;
  // The source's name is a link in the toast (`sourceLink`: the part of
  // `source` that is one; "source" in act() opens it).
  const base = { phase: state.phase, version: state.version, source: translate("updates.source", feed().label), sourceLink: feed().label };
  switch (state.phase) {
    case "checking":
      return state.manual ? { ...base, title: translate("updates.checking"), detail: "", progress: null, busy: true, actions: [] } : null;
    case "downloading": {
      const parts = [`${Math.floor(state.percent)} %`];
      if (state.total) parts.push(translate("updates.ofSize", formatBytes(state.transferred, locale), formatBytes(state.total, locale)));
      if (state.bytesPerSecond) parts.push(`${formatBytes(state.bytesPerSecond, locale)}/s`);
      return { ...base, title: translate("updates.downloading", state.version || ""), detail: parts.join(" · "), progress: state.percent / 100, actions: [{ id: "hide", label: translate("updates.hide") }] };
    }
    case "ready":
      return withNotes({ ...base, title: translate("updates.ready", state.version || ""), detail: translate("updates.readyDetail"), progress: null, actions: [{ id: "restart", label: translate("updates.restartNow"), primary: true }, { id: "later", label: translate("updates.later") }] }, state, translate, notesLevel);
    case "manual-download":
      // The Windows ZIP: the new ZIP itself, never the setup (#6).
      if (state.portable)
        return withNotes({ ...base, title: translate("updates.available", state.version || ""), detail: translate("updates.portableDetail", current), progress: null, actions: [{ id: "download", label: translate(state.download && state.download !== DOWNLOAD_PAGE ? "updates.downloadZip" : "updates.download"), primary: true }, { id: "later", label: translate("updates.later") }] }, state, translate, notesLevel);
      return withNotes({ ...base, title: translate("updates.available", state.version || ""), detail: translate("updates.availableDetail", current), progress: null, actions: [{ id: "download", label: translate("updates.download"), primary: true }, { id: "later", label: translate("updates.later") }] }, state, translate, notesLevel);
    case "up-to-date":
      return { ...base, title: translate("updates.upToDate"), detail: translate("updates.version", current), progress: null, autoHide: 6000, actions: [{ id: "ok", label: translate("updates.ok") }] };
    case "error":
      return { ...base, title: translate("updates.failed"), detail: translate("updates.failedDetail", state.error || "", DOWNLOAD_PAGE), progress: null, actions: [{ id: "download", label: translate("updates.download") }, { id: "ok", label: translate("updates.ok"), primary: true }] };
    case "not-installed":
      return { ...base, title: translate("updates.onlyInstalled"), detail: translate("updates.onlyInstalledDetail", DOWNLOAD_PAGE), progress: null, autoHide: 8000, actions: [{ id: "download", label: translate("updates.download") }, { id: "ok", label: translate("updates.ok"), primary: true }] };
    case "managed":
      // No download page: a copy from there would sit next to the package.
      return { ...base, source: translate("updates.source", state.by), sourceLink: null, title: translate("updates.managed", state.by), detail: translate("updates.managedDetail", state.by, current), progress: null, autoHide: 10000, actions: [{ id: "ok", label: translate("updates.ok"), primary: true }] };
    default:
      return null;
  }
}
// The Dock / taskbar progress: 0…1 while downloading, -1 (none) otherwise.
const taskbarProgress = (state) => (state.phase === "downloading" ? Math.max(0.01, Math.min(1, state.percent / 100)) : -1);

// ---- Electron ----

let updater = null;
let state = INITIAL;
let deps = { getWindow: () => null, changed: () => {}, notesLevel: () => "all" };
let toast = null; // { view, window }
let hideTimer = null;
let progressWindow = null;
let kind = null; // installKind(), once the updater is set up

function dispatch(event) {
  const before = state;
  state = reduce(state, event);
  if (before === state) return;
  render();
  if (before.phase !== state.phase) deps.changed?.();
}
function currentView() {
  const { app } = electron();
  return view(state, { translate: t, locale: strings.locale(), current: app.getVersion(), notesLevel: deps.notesLevel?.() || "all" });
}
function layoutToast() {
  if (!toast || toast.window.isDestroyed()) return;
  const [width, height] = toast.window.getContentSize();
  // Taller while "Was ist neu?" is open, never more than the window.
  const tall = toast.notes ? Math.min(TOAST.notesHeight, Math.max(TOAST.height, height - 2 * TOAST.margin)) : TOAST.height;
  toast.view.setBounds({ x: Math.max(0, width - TOAST.width - TOAST.margin), y: Math.max(0, height - tall - TOAST.margin), width: Math.min(TOAST.width, width), height: tall });
}
function detachToast() {
  if (!toast) return;
  if (!toast.window.isDestroyed()) {
    toast.window.contentView.removeChildView(toast.view);
    toast.window.off("resize", layoutToast);
  }
  if (!toast.view.webContents.isDestroyed()) toast.view.webContents.close();
  toast = null;
}
// The toast lives in the window in front (or the main window); it moves
// along when that window changes, e.g. after switching profiles.
function showToast(content) {
  const { WebContentsView, nativeTheme } = electron();
  const target = deps.getWindow();
  if (!target || target.isDestroyed()) return detachToast();
  if (toast && toast.window !== target) detachToast();
  if (!toast) {
    const view = new WebContentsView({
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#16151b" : "#fcfbf8");
    view.setBorderRadius?.(12);
    toast = { view, window: target, loaded: false };
    target.contentView.addChildView(view);
    target.on("resize", layoutToast);
    target.once("closed", () => {
      if (toast && toast.window === target) toast = null;
    });
    view.webContents.once("did-finish-load", () => {
      if (!toast || toast.view !== view) return;
      toast.loaded = true;
      render();
    });
    void view.webContents.loadFile(path.join(__dirname, "pages", "update.html"), { query: { lang: strings.locale() } });
  }
  toast.notes = !!content.notes;
  layoutToast();
  if (toast.loaded) toast.view.webContents.send("flowplan:update-state", content);
}
function render() {
  const { app } = electron();
  const content = currentView();
  clearTimeout(hideTimer);
  if (content) {
    showToast(content);
    // FLOWPLAN_TOAST_AUTOHIDE=<ms> replaces the pause (tests on a busy
    // machine, which click the toast's button themselves).
    if (content.autoHide) hideTimer = setTimeout(() => dispatch({ type: "dismiss" }), Number(process.env.FLOWPLAN_TOAST_AUTOHIDE) || content.autoHide);
  } else detachToast();
  // The progress on the Dock icon or taskbar button.
  const progress = taskbarProgress(state);
  const target = deps.getWindow();
  if (progressWindow && progressWindow !== target && !progressWindow.isDestroyed()) progressWindow.setProgressBar(-1);
  if (target && !target.isDestroyed()) {
    target.setProgressBar(progress);
    progressWindow = target;
  }
  // For test/update.mjs and test/app.mjs.
  app.emit("flowplan-update", { phase: state.phase, version: state.version, view: content });
}

function setupUpdates(options = {}) {
  deps = { ...deps, ...options };
  const { app } = electron();
  // Only packaged apps update (not `npm start`), and not those a package
  // manager updates: electron-updater is never even loaded there.
  if (!app.isPackaged || managedBy()) return;
  ({ autoUpdater: updater } = require("electron-updater"));
  // Another source for updates (a mirror inside a company, or tests):
  // a folder with latest*.yml and the files, e.g. https://example.com/flowplan/.
  const source = feed();
  if (source.ignored) console.warn(t("updates.sourceIgnored", source.ignored));
  if (source.url) updater.setFeedURL({ provider: "generic", url: source.url });
  // Linux outside an AppImage (.tar.gz): electron-updater skips every check
  // there; it may check – to point to the download page – but not install.
  if (process.platform === "linux" && !process.env.APPIMAGE) updater.isUpdaterActive = () => true;
  // The notes of every version since the installed one, from the release
  // feed the check reads anyway (release-notes.js).
  updater.fullChangelog = true;
  // Decided once: a portable copy never downloads or runs the setup (#6).
  kind = installKind();
  const install = canInstall(kind);
  updater.autoDownload = install;
  updater.autoInstallOnAppQuit = install;
  updater.on("checking-for-update", () => {});
  const notesFor = (info) => releaseNotes.notesFromRelease(info?.releaseNotes, { current: app.getVersion(), next: info?.version });
  updater.on("update-available", (info) =>
    dispatch({ type: "available", version: info.version, canInstall: install, portable: kind === "portable", download: install ? null : downloadUrl({ kind, version: info.version }), notes: notesFor(info) }),
  );
  updater.on("download-progress", (p) => dispatch({ type: "progress", percent: p.percent, transferred: p.transferred, total: p.total, bytesPerSecond: p.bytesPerSecond }));
  updater.on("update-not-available", () => dispatch({ type: "not-available" }));
  updater.on("update-downloaded", (info) => dispatch({ type: "downloaded", version: info.version, notes: notesFor(info) }));
  // Offline or GitHub unreachable: quietly try again later, except when asked.
  updater.on("error", (error) => dispatch({ type: "error", message: error?.message || String(error) }));
  const check = () => {
    dispatch({ type: "check", manual: false });
    ask();
  };
  setTimeout(check, 15_000);
  setInterval(check, SIX_HOURS);
}

// Asks the update source. A failed check or download arrives as the
// updater's "error" event (shown in the toast); the promises are caught so
// nothing reaches the app's last-resort error box.
function ask() {
  updater
    .checkForUpdates()
    .then((result) => result?.downloadPromise?.catch(() => {}))
    .catch(() => {});
}
// "Nach Updates suchen …" in the menu: an answer either way, in the toast.
// The updater retries an unreachable source for a long time; a check the
// person asked for answers after half a minute at the latest.
const MANUAL_TIMEOUT = 30_000;
let manualTimer = null;
function checkForUpdatesNow() {
  const by = managedBy();
  if (by) return dispatch({ type: "managed", by });
  if (!updater) return dispatch({ type: "not-installed" });
  dispatch({ type: "check", manual: true });
  clearTimeout(manualTimer);
  manualTimer = setTimeout(() => {
    if (state.phase === "checking" && state.manual) dispatch({ type: "error", message: t("updates.timeout") });
  }, MANUAL_TIMEOUT);
  ask();
}
// A button of the toast (pages/update.html).
function act(id) {
  const { shell } = electron();
  if (id === "restart") return restartToUpdate();
  if (id === "notes" || id === "notes-close") return dispatch({ type: id });
  // The source's name: its page in the browser; the toast stays.
  if (id === "source") return void shell.openExternal(sourceUrl());
  // The ZIP of the new version (Windows portable) or the download page.
  if (id === "download") void shell.openExternal((state.phase === "manual-download" && state.download) || DOWNLOAD_PAGE);
  dispatch({ type: "dismiss" });
}
// "Restart to Update" (toast, menu, tray): only with a downloaded update.
function restartToUpdate() {
  if (!updater || state.phase !== "ready" || !canInstall(kind)) return false;
  // The app quits; electron-updater installs and starts the new version.
  setImmediate(() => updater.quitAndInstall());
  return true;
}
// The window changed (another profile, a window came back): the toast follows.
function refresh() {
  if (currentView() || toast) render();
}

module.exports = {
  setupUpdates,
  checkForUpdatesNow,
  restartToUpdate,
  act,
  refresh,
  currentView,
  status: () => ({ phase: state.phase, version: state.version }),
  feed,
  managedBy,
  buildInfo,
  installKind,
  windowsInstalled,
  canInstall,
  downloadUrl,
  sourceLine,
  sourceUrl,
  reduce,
  view,
  formatBytes,
  taskbarProgress,
  INITIAL,
  DOWNLOAD_PAGE,
};
