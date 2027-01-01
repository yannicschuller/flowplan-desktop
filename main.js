// Flowplan for macOS, Windows and Linux: a window around a Flowplan instance.
// Everything runs on the server; the app remembers the instances (profiles,
// profiles.js), the window and offers native menus, links in the browser, an
// offline page (when the service worker of offline use has no copy,
// fallback.js), updates of itself (updates.js) and system notifications with
// the unread count on the icon (notifier.js, notifications.js – Electron has
// no Web Push). Around that: a right-click menu with spelling suggestions
// (context-menu.js), quick capture from anywhere (capture.js, with its
// queue, history, quick actions and screen regions), a tray or
// menu bar icon (tray.js), flowplan:// links to pages (deep-links.js), pages
// in windows of their own (page-windows.js), files dropped on the app
// (files.js), recent pages in the Dock menu and jump list, the window's
// frame and what the start restores (native-shell.js), where the app keeps
// its data (data-folder.js), launch at
// login (autostart.js), printing and PDFs (print.js)
// and the settings for all of it (settings.js, pages/settings.html). On a
// Mac with Apple Intelligence the instance may use Apple's on-device model
// (device-ai.js, device-ai-rules.js, native/device-ai) – optional, off with
// one switch in the settings. What the app asks an instance itself goes
// through instance-api.js with the profile's own session – every request to an
// instance goes through Chromium's network stack, so the system's trust store
// applies, and a certificate the person trusted for a profile is accepted
// there alone (certificates.js). Its own words come
// in the system language (strings.js); what the window lets through is
// decided in guards.js.
const {
  app,
  BrowserWindow,
  Menu,
  shell,
  ipcMain,
  session,
  dialog,
  nativeTheme,
  net,
  Notification,
  powerMonitor,
  globalShortcut,
  safeStorage,
  desktopCapturer,
  systemPreferences,
  screen,
  webContents,
  WebContentsView,
} = require("electron");
const startup = require("./startup-marks");
const path = require("node:path");
const updates = require("./updates");
const { isPrerelease } = require("./release-notes");
const { setupBrowserSignIn, passkeyWay, passkeyLinkOffered, chooseWebAuthnAccount, enableTouchId } = require("./sign-in");
const { fallbackFor, errorPageFallback } = require("./fallback");
const strings = require("./strings");
const { isOwnPage, isInstancePage, instanceFrame, allowedInWindow, isSignInRedirect, permissionAllowed, permissionCheckAllowed, classifyHealth, defaultPagesDir, sameOrigin: sameOriginAs, instancePageUrl, instanceFileUrl, opensOwnWindow, externalUrl, dictionaryWord, fromWindow, passkeyLinkUrl } = require("./guards");
const profiles = require("./profiles");
const { setupNotifier } = require("./notifier");
const notificationRules = require("./notifications");
const { setupHandoff } = require("./handoff");
const appSettings = require("./settings");
const contextMenu = require("./context-menu");
const { createInstanceApi, pageAddress } = require("./instance-api");
const { setupCapture } = require("./capture");
const { deviceHours24, formatTime } = require("./clock");
const { createPersonClock } = require("./person-clock");
const { createStore: createCaptureStore } = require("./capture-store");
const { createDeviceKeys } = require("./device-key");
const touchIdRules = require("./touch-id");
const onboarding = require("./onboarding");
const { setupHint } = require("./hint");
const { setupPanes } = require("./window-panes");
const { setupAbout } = require("./about");
const { setupScreenCapture } = require("./screen-capture");
const { setupTray } = require("./tray");
const { setupDesk } = require("./desk");
const { setupMailWatch } = require("./mail-watch");
const mailWatchRules = require("./mail-watch-rules");
const deepLinks = require("./deep-links");
const calls = require("./calls");
const { createCallMute } = require("./call-mute");
const { setupScreenPicker } = require("./screen-picker");
const pageWindowRules = require("./page-windows");
const windowRules = require("./window-state");
const { attachCover, MAX_WAIT: COVER_MAX_WAIT } = require("./switch-cover");
const fileRules = require("./files");
const autostart = require("./autostart");
const { storeBuild } = require("./store-build");
// The Mac App Store version: no updater, no data folder to choose.
const inStore = storeBuild({ packaged: app.isPackaged });
const startMenu = require("./start-menu");
const printing = require("./print");
const deviceAiRules = require("./device-ai-rules");
const { createDeviceAi } = require("./device-ai");
const deviceCalendarRules = require("./device-calendars");
const webCache = require("./web-cache");
const systemAudio = require("./system-audio");
const marketplace = require("./marketplace-window");
const { openFileWindow } = require("./file-window");
const certificates = require("./certificates");
const customHeaders = require("./custom-headers");
const dataFolder = require("./data-folder");
const { setupInstanceViews } = require("./instance-views");
const railRules = require("./rail");
const { createTileStore } = require("./rail-tiles");
const { setupOfflineCopy } = require("./offline-copy");
const { runMover } = require("./data-mover");
const { permissionVerdict: screenPermissionVerdict } = require("./screen-capture");
const { attachWheelZoom, stepZoom } = require("./zoom");
const { setupNativeShell } = require("./native-shell");
const { createShortcutRecording } = require("./shortcut-recording");
// Ctrl + wheel zooms every window like the View menu (#980).
app.on("web-contents-created", (_event, contents) => attachWheelZoom(contents));
const fs = require("node:fs");
const os = require("node:os");

const shortcutRules = require("./shortcuts");

const { t } = strings;
const isMac = process.platform === "darwin";
// Linux: Chromium can report no pointer and no hover there (Wayland, remote
// desktops, VMs), or a touch screen beside the mouse, so Flowplan's
// @media (hover: none), (any-pointer: coarse) rules show hover-only buttons
// all the time (#54). A desktop window has a mouse or touchpad: tell Blink the
// pointer is fine and hovers (hover = 2, pointer fine = 4) – primary and
// available alike, so (any-pointer: coarse) is false too.
if (process.platform === "linux")
  app.commandLine.appendSwitch("blink-settings", "primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4");
// ⌘, opens the settings on a Mac, as in every app (flowplan#1840). A page
// gets a key before the menu does, and the web editor writes subscript with
// this one: so the app takes it from Flowplan's pages first. Its own pages
// leave it to the menu.
if (isMac)
  app.on("web-contents-created", (_event, contents) =>
    contents.on("before-input-event", (event, input) => {
      if (!shortcutRules.isMacSettingsKey(input) || !/^https?:/.test(contents.getURL())) return;
      event.preventDefault();
      if (!input.isAutoRepeat) showSettings();
    }),
  );
// F6 goes round the views of a window: its page, the cards over it, the rail.
setupPanes({
  app,
  panesOf(contents) {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed()) continue;
      const page = pageContents(w);
      const panes = [{ contents: page, focus: () => page.focus() }, ...(hint?.panesOf(w) || []), ...updates.panesOf(w), ...(instanceViews?.panesOf(w) || [])];
      if (panes.some((pane) => pane.contents === contents)) return panes;
    }
    return [];
  },
});
const configFile = () => path.join(app.getPath("userData"), "config.json");
function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configFile(), "utf8"));
  } catch {
    return {};
  }
}
function writeConfig(patch) {
  const next = { ...readConfig(), ...patch };
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  // Written next to it and renamed: a crash or a reader never sees half a
  // file (and with it no profiles).
  const temporary = `${configFile()}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(next, null, 2));
  fs.renameSync(temporary, configFile());
  return next;
}
// Quick capture's queue and history are encrypted with the system's key
// store (capture-store.js). Linux without a key store ("basic_text") counts
// as none: the files are then only protected by their permissions.
function captureCipher() {
  try {
    if (!app.isReady() || !safeStorage.isEncryptionAvailable()) return { available: false };
    if (process.platform === "linux" && safeStorage.getSelectedStorageBackend?.() === "basic_text") return { available: false };
    return { available: true, encrypt: (text) => safeStorage.encryptString(text), decrypt: (buffer) => safeStorage.decryptString(buffer) };
  } catch {
    return { available: false };
  }
}
// This computer's key per profile for the instance's sign-in form
// (device-key.js), kept like quick capture's files. Made once the app is
// ready (the key store needs it).
let deviceKeyStore = null;
// The rail tiles' own choices and reported looks (rail-tiles.js, #12).
let tileStore = null;
const railTiles = () => (tileStore ??= createTileStore({ file: path.join(app.getPath("userData"), "rail-tiles.json") }));
// The main window's (or the rail's view's) page of each profile: only its
// report sets the tile's look (instance-views.js identity).
const primaryContents = new WeakSet();
// Touch ID for the mail vault (touch-id.js): the helper of the macOS build
// (Contents/MacOS/Flowplan Touch ID); none on Windows and Linux.
let touchIdInstance = null;
const touchId = () =>
  (touchIdInstance ??= touchIdRules.createTouchId({
    helper: touchIdRules.helperCommand({ platform: process.platform, packaged: app.isPackaged, appDir: __dirname, env: process.env, execPath: process.execPath, exists: (file) => fs.existsSync(file) }),
    dir: path.join(app.getPath("userData"), "touch-id"),
    reason: () => t("touchId.mailReason"),
  }));
const deviceKeys = () => (deviceKeyStore ??= createDeviceKeys({ dir: path.join(app.getPath("userData"), "device-keys"), cipher: captureCipher() }));
// Each profile's custom HTTP headers (custom-headers.js, flowplan#860), kept
// like the device keys; made once the app is ready (the key store needs it).
let headerStoreInstance = null;
const headerStore = () => {
  if (!headerStoreInstance && app.isReady())
    headerStoreInstance = customHeaders.createHeaderStore({ dir: path.join(app.getPath("userData"), "custom-headers"), cipher: captureCipher() });
  return headerStoreInstance;
};
const headersOf = (profile) => (profile ? headerStore()?.get(profile.id) || [] : []);
// The app's own settings (settings.js), checked every time they are read.
// The spell checker's languages follow the app's and the system's languages
// until the person chooses (#989): those the spell checker has (known once
// the app is ready), English else.
let spellSystemKnown = null;
function spellSystem() {
  if (spellSystemKnown) return spellSystemKnown;
  const preferred = [];
  try {
    const system = app.getPreferredSystemLanguages();
    preferred.push(strings.systemLocale(app.getLocale(), system), ...system);
  } catch {}
  let available = null;
  try {
    if (app.isReady()) available = session.defaultSession.availableSpellCheckerLanguages;
  } catch {}
  const result = { preferred: preferred.filter(Boolean), available };
  // Kept once the app is ready: the languages do not change while it runs.
  if (app.isReady()) spellSystemKnown = result;
  return result;
}
const settings = () => appSettings.settingsOf(readConfig(), process.platform, spellSystem());
// Addresses are https (or http only for local development).
function normalizeServer(input) {
  let value = String(input || "").trim();
  if (!value) throw new Error(t("server.empty"));
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !local) throw new Error(t("server.httpsOnly"));
  return url.origin;
}
// Only a Flowplan instance is accepted: its health check names the service
// (older versions are recognised by the fields of their answer), and the
// address must not redirect to another site. The message tells apart an
// unreachable address, an untrusted certificate, a proxy that wants a sign-in
// first, a server error, a web page that is something else and no Flowplan at
// all. Asked with Chromium's network stack (a session of its own, in memory),
// like the windows – never Node's fetch with its own list of CAs (#271).
// `pin`: a certificate the person just trusted for this host. `headers`: the
// custom headers for the address (custom-headers.js, flowplan#860), sent
// with the check – to exactly this origin.
async function checkServer(origin, pin = null, headers = []) {
  const ses = checkSession();
  const host = certificates.hostOf(origin);
  const target = { pin, seen: null };
  checkTargets.set(host, target);
  installCheckProc(ses);
  if (headers.length)
    ses.webRequest.onBeforeSendHeaders((details, callback) => callback({ requestHeaders: customHeaders.withHeaders(details.requestHeaders, details.url, origin, headers) }));
  // A redirect to another site is stopped and named (session.fetch does not
  // tell where a redirect went: response.url stays empty). One that keeps
  // the path is a moved instance; one to another path is a proxy's sign-in
  // (Cloudflare Access to <team>.cloudflareaccess.com, Pangolin to its
  // dashboard, an identity provider).
  let redirectedTo = null;
  let redirectedPath = "";
  ses.webRequest.onBeforeRequest((details, callback) => {
    let other = null;
    try {
      const next = new URL(details.url);
      if (next.origin !== origin) {
        other = next.origin;
        if (!redirectedTo) redirectedPath = next.pathname;
      }
    } catch {
      other = String(details.url);
    }
    if (other) redirectedTo ??= other;
    callback(other ? { cancel: true } : {});
  });
  const redirectError = () => {
    if (redirectedPath.replace(/\/+$/, "") === "/api/health") return new Error(t("server.redirects", redirectedTo));
    const error = new Error(t("server.proxyLogin"));
    error.proxyLogin = true;
    return error;
  };
  let response;
  try {
    response = await ses.fetch(`${origin}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  } catch (e) {
    if (redirectedTo) throw redirectError();
    const reason = certificates.networkReason(e);
    const seen = certificates.isCertificateError(reason) ? target.seen : null;
    const message = certificateProblem(seen, reason);
    const error = new Error(message || t("server.unreachable", reason));
    // Not "no Flowplan found": the address is right, its certificate is not trusted.
    if (message) error.certificateProblem = true;
    if (seen) error.certificate = seen;
    throw error;
  } finally {
    if (checkTargets.get(host) === target) checkTargets.delete(host);
  }
  if (redirectedTo) throw redirectError();
  const data = await response.json().catch(() => null);
  const verdict = classifyHealth({ status: response.status, contentType: response.headers.get("content-type") || "", data });
  if (verdict === "ok") return true;
  if (verdict === "proxy-auth") {
    const error = new Error(t("server.proxyLogin"));
    error.proxyLogin = true;
    throw error;
  }
  if (verdict === "error") throw new Error(t("server.status", response.status));
  if (verdict === "html") throw new Error(t("server.html"));
  throw new Error(t("server.notFlowplan"));
}

// ---- Certificates (certificates.js, #271) ----

// The health check's own session: in memory, with a verify proc that knows
// the host being checked and the certificate the person may just have trusted.
// A new one for every check: the network service keeps its verdicts per
// session, also over a new verify proc.
const checkTargets = new Map(); // host → { pin, seen }
let checkCount = 0;
const checkSession = () => session.fromPartition(`flowplan-server-check-${++checkCount}`);
function installCheckProc(ses) {
  ses.setCertificateVerifyProc((request, callback) => {
    const host = certificates.normalizeHost(request.hostname);
    const target = checkTargets.get(host);
    if (!target) return callback(-3);
    const decision = certificates.verifyDecision(request, { host, pin: target.pin });
    if (decision.untrusted) target.seen = decision;
    callback(decision.result);
  });
}
// The message for a certificate the check did not accept (or null).
function certificateProblem(seen, reason) {
  if (seen?.untrusted === "expired") return t("server.certExpired", shortDate(seen.info.validFrom), shortDate(seen.info.validTo));
  if (seen?.untrusted === "revoked") return t("server.certRevoked");
  if (certificates.isCertificateError(reason)) return t("server.untrusted", reason);
  return null;
}
const shortDate = (iso) => {
  if (!iso) return "?";
  try {
    return new Date(iso).toLocaleDateString(strings.tagOf(strings.locale()), { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return iso.slice(0, 10);
  }
};
// Host, subject, issuer, validity and fingerprint for the dialogs.
function certificateDetails(info, displayHost) {
  const lines = t("cert.details", displayHost, info.subject || "?", info.issuer || "?", shortDate(info.validFrom), shortDate(info.validTo), info.fingerprint);
  return info.nameMatches === false ? `${lines}\n\n${t("cert.nameMismatch", info.host)}` : lines;
}
// Asks whether to trust a certificate – for the first time, or instead of
// the pinned one (`previous`). Cancel is the default.
async function askCertificate(info, displayHost, previous = null, { restart = false } = {}) {
  if (isMac) app.focus({ steal: true });
  const details = certificateDetails(info, displayHost);
  const options = {
    type: "warning",
    message: previous ? t("cert.changed", displayHost) : t("cert.untrusted", displayHost),
    detail: previous ? t("cert.changedDetail", displayHost, previous.fingerprint, details) : t("cert.untrustedDetail", displayHost, details),
    buttons: [restart ? t("cert.trustRestart") : previous ? t("cert.trustNew") : t("cert.trust"), t("cert.cancel")],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const parent = win && !win.isDestroyed() ? win : null;
  const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  app.emit("flowplan-certificate-asked", { host: info.host, fingerprint: info.fingerprint, previous: previous?.fingerprint || null, trusted: response === 0 });
  return response === 0;
}
// The health check while adding an instance: a certificate the system does
// not trust can be trusted once the person confirmed it in the dialog. Returns
// the pin (or null when the system trusts the certificate).
async function checkServerTrusting(origin, headers = []) {
  try {
    await checkServer(origin, null, headers);
    return null;
  } catch (e) {
    if (e.certificate?.untrusted !== "new") throw e;
    if (!(await askCertificate(e.certificate.info, new URL(origin).host))) throw e;
    const pin = certificates.makePin(e.certificate.info);
    await checkServer(origin, pin, headers);
    return pin;
  }
}
// A profile's session accepts its pinned certificate on its own host and
// nothing else (certificates.verifyDecision). Chromium keeps every verdict
// for a while – a new verify proc, closed connections or cleared caches do
// not change that. So a certificate that could be trusted ("new", or
// "changed" from the pinned one) is answered only once the person decided:
// the request waits for the dialog, and the answer is the verdict Chromium
// keeps. A change of trust after that (trusting later, removing the pin)
// restarts the app.
const verifiedSessions = new WeakSet();
function watchCertificates(ses, profile) {
  if (!profile || verifiedSessions.has(ses)) return;
  verifiedSessions.add(ses);
  const profileId = profile.id;
  ses.setCertificateVerifyProc((request, callback) => {
    const owner = profiles.findProfile(state, profileId);
    if (!owner) return callback(-3);
    const decision = certificates.verifyDecision(request, { host: certificates.hostOf(owner.server), pin: owner.certificate || null });
    if (decision.untrusted === "new" || decision.untrusted === "changed")
      return void askForProfile(owner, decision).then((trusted) => callback(trusted ? 0 : decision.result));
    callback(decision.result);
    if (decision.untrusted) reportRefused(owner, decision);
  });
}
// One question per profile and certificate, however many requests wait for it.
const certificateQuestions = new Map(); // "id|fingerprint" → Promise<boolean>
const certificateDeclined = new Map(); // profile id → the decision declined
function askForProfile(profile, decision) {
  const key = `${profile.id}|${decision.info.fingerprint}`;
  if (!certificateQuestions.has(key))
    certificateQuestions.set(
      key,
      (async () => {
        const previous = decision.untrusted === "changed" ? profile.certificate : null;
        const trusted = await askCertificate(decision.info, new URL(profile.server).host, previous);
        const now = profiles.findProfile(state, profile.id);
        if (!now || now.server !== profile.server) return false;
        if (!trusted) {
          certificateDeclined.set(profile.id, decision);
          return false;
        }
        saveProfiles(profiles.setCertificate(state, profile.id, certificates.makePin(decision.info)));
        certificateDeclined.delete(profile.id);
        return true;
      })()
        .catch(() => false)
        .then((trusted) => {
          // Trusted: from now on the pin decides (a "yes" is never reused for
          // a certificate that is no longer pinned). Declined: not asked again
          // in this run, except by "Erneut versuchen".
          if (trusted) certificateQuestions.delete(key);
          return trusted;
        }),
    );
  return certificateQuestions.get(key);
}
// Expired, not yet valid or revoked: refused, and said once per certificate.
const certificateReported = new Set();
function reportRefused(profile, decision) {
  const key = `${profile.id}|${decision.info?.fingerprint}|${decision.untrusted}`;
  if (!decision.info || certificateReported.has(key)) return;
  certificateReported.add(key);
  const displayHost = new URL(profile.server).host;
  app.emit("flowplan-certificate-refused", { host: decision.info.host, why: decision.untrusted });
  const options = {
    type: "warning",
    message: t("cert.untrusted", displayHost),
    detail: `${certificateProblem(decision, "")}\n\n${certificateDetails(decision.info, displayHost)}`,
    buttons: ["OK"],
    noLink: true,
  };
  const parent = win && !win.isDestroyed() ? win : null;
  void (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)).catch(() => {});
}
// Restarts the app: only that empties what Chromium remembers of a certificate.
function restartForTrust() {
  app.emit("flowplan-certificate-restart");
  app.relaunch();
  app.quit();
}
// "Erneut versuchen" after the active profile's certificate was declined:
// asked again; trusting it now restarts the app. True when it was asked.
async function retryDeclinedCertificate() {
  const profile = activeProfile();
  const decision = profile && certificateDeclined.get(profile.id);
  if (!decision) return false;
  const previous = decision.untrusted === "changed" ? profile.certificate : null;
  if (!(await askCertificate(decision.info, new URL(profile.server).host, previous, { restart: true }))) return true;
  const now = profiles.findProfile(state, profile.id);
  if (!now || now.server !== profile.server) return true;
  saveProfiles(profiles.setCertificate(state, profile.id, certificates.makePin(decision.info)));
  certificateDeclined.delete(profile.id);
  restartForTrust();
  return true;
}

// The saved instances and the active one (profiles.js). Read once the app is
// ready (the user data folder may come from --user-data-dir).
let state = { profiles: [], activeProfile: null };
// Notifications of the watched profiles (notifier.js), set up once ready.
let notifier = null;
// Quick capture (capture.js) and the tray icon (tray.js), set up once ready.
let capture = null;
// "Stummschalten im Anruf" (call-mute.js), once the app is ready.
let callMute = null;
let tray = null;
// The search window, the "Heute" window and the notifications' buttons (#10, #13).
let desk = null;
// New mail while Flowplan is closed (mail-watch.js), set up once ready.
let mailWatch = null;
// The tray icon: as the setting says – and on Windows and Linux while mail
// is watched, so closing the window keeps the app (and the watch) running.
const trayWanted = () => settings().tray || (!isMac && !!mailWatch?.any());
// The one-time quick capture hint (hint.js) and screen regions (screen-capture.js).
let hint = null;
const screenShots = setupScreenCapture({ app, preload: path.join(__dirname, "preload.js"), locale: () => strings.locale(), t });
// A call's screen or window (flowplan#955): the person picks it.
const screenPicker = setupScreenPicker({ app, preload: path.join(__dirname, "preload.js"), locale: () => strings.locale() });
let ready = false;
let quitting = false;
function saveProfiles(next) {
  const before = state.activeProfile;
  state = next;
  writeConfig(profiles.toConfig(state));
  refreshProfileMenus();
  notifier?.reconcile();
  tray?.refresh({ reload: before !== state.activeProfile });
  instanceViews?.sync();
}
const activeProfile = () => profiles.activeOf(state);
// The main window belongs to one profile: its session, its instance. A new
// profile gets a new window (the session of a window cannot change).
let win = null;
let winProfile = null;
// The instance rail (#12, instance-views.js) and "Available offline" (#14,
// offline-copy.js), set up once ready.
let instanceViews = null;
let offlineCopy = null;
// What the main window shows of its instance: with the rail, the view in front.
const mainTarget = () => (win && instanceViews ? instanceViews.front(win) : win);
const isMainWindow = (w) => !!w && (w === win || !!instanceViews?.owns(w));
// Suggested on the setup page: the public instance, or for managed
// installations --server=<url> or the environment variable FLOWPLAN_SERVER.
// The first start always asks; only the confirmed address is remembered.
const DEFAULT_SERVER = "https://app.flowplan.org";
function presetServer() {
  const arg = process.argv.find((a) => a.startsWith("--server="));
  const value = arg ? arg.slice("--server=".length) : process.env.FLOWPLAN_SERVER;
  if (!value) return undefined;
  try {
    return normalizeServer(value);
  } catch {
    return undefined;
  }
}
const server = () => activeProfile()?.server;
const preload = path.join(__dirname, "preload.js");
const signIn = setupBrowserSignIn({ server, getWindow: () => win, preload, locale: strings.locale });
const page = (name) => path.join(defaultPagesDir, name);
// The app's own pages get the language in their address.
const loadPage = (name, query = {}, w = mainTarget()) => w.loadFile(page(name), { query: { ...query, lang: strings.locale() } });
const showOffline = (w, server, error) => loadPage("offline.html", { server: server || "", error, ...(askedAgain.delete(w.webContents) ? { again: "1" } : {}) }, w);
// After an update of this app the profiles' browser caches are cleared
// once before an instance page loads (web-cache.js, #182).
let webCacheReady = Promise.resolve();
function clearWebCachesOnStart() {
  const version = app.getVersion();
  if (!webCache.clearOnStart(readConfig(), version)) return Promise.resolve();
  const sessions = new Set([session.defaultSession, ...state.profiles.map((p) => sessionFor(p))]);
  return Promise.all([...sessions].map((ses) => webCache.clearWebCache(ses))).then(() => {
    try {
      writeConfig({ webCacheVersion: version });
    } catch {}
  });
}
const loadInstance = (w, url) =>
  webCacheReady.then(() => {
    if (!w.isDestroyed()) return w.loadURL(url);
  }).catch(() => {});
// The instance's start page, or `target` when it is an address of the same
// instance (a clicked notification, checked by notifications.targetUrl).
// `start`: the window's first page – without a network the last open page
// from the offline copy (#14, offline-pages.js).
function openServer(target, { start = false } = {}) {
  const origin = server();
  if (!win) return;
  if (!origin) return loadPage("setup.html", { server: presetServer() || DEFAULT_SERVER });
  const asked = target && sameOriginAs(target, origin) ? target : null;
  void loadInstance(mainTarget(), (start && offlineCopy?.startUrl(activeProfile(), asked)) || asked || origin);
}
// Windows and Linux menus treat "&" as a mnemonic marker.
const menuText = (text) => (isMac ? text : text.replace(/&/g, "&&"));

// Every session of a profile gets the same rules once: spell checking, the
// permissions of its own instance and the identity hosts of its sign-in.
// Which profile a session belongs to is looked up at the time of a request,
// so a session never acts for another profile's instance.
const sessionOwner = new WeakMap(); // session → profile id (or null)
const prepared = new WeakSet();
const preparedSessions = new Set(); // for a change of the spell checker's languages
// Hosts seen during a profile's sign-in are allowed in its window afterwards.
const identityHosts = new Map(); // profile id → Set of hosts
const hostsOf = (id) => {
  if (!identityHosts.has(id)) identityHosts.set(id, new Set());
  return identityHosts.get(id);
};
const ownerOf = (ses) => profiles.findProfile(state, sessionOwner.get(ses));
// The window's frame, recent pages in the Dock menu and jump list, the
// start's last address (native-shell.js, flowplan-desktop#11 and #15).
const nativeShell = setupNativeShell({
  readConfig,
  writeConfig,
  state: () => state,
  findProfile: (id) => profiles.findProfile(state, id),
  t,
  settings: () => settings(),
  sessionFor: (profile) => sessionFor(profile),
  open: (profileId, url) => openFromNotification(profileId, url),
  changed: () => refreshProfileMenus(),
  ownInstance: (event) => (fromOwnInstance(event) ? ownerOf(event.sender.session) : null),
  overlayChanged: () => updates.relayoutCorner(),
});
// The last main-frame answer per window (webContents → { url, flowplan, contentType }).
const mainFrameAnswers = new WeakMap();
// What a window on the offline page waits for (webContents → { w, url, origin() }).
const waitingFor = new WeakMap();
const responseHeader = (headers, name) => {
  for (const [key, value] of Object.entries(headers || {})) if (key.toLowerCase() === name) return String(Array.isArray(value) ? value[0] : value);
  return "";
};
function prepareSession(ses) {
  if (prepared.has(ses)) return;
  prepared.add(ses);
  preparedSessions.add(ses);
  ses.setSpellCheckerLanguages?.(settings().spellLanguages);
  // The instance gets notifications, clipboard, fullscreen, persistent
  // storage for its offline copy (#417) and the microphone alone (voice
  // notes, meeting notes) – no camera, no screen – and only the instance of
  // the active profile that owns this session.
  // The screen only for the one getDisplayMedia() of a main frame whose
  // window armed system audio (#199, system-audio.js).
  ses.setPermissionRequestHandler((wc, permission, done, details) => {
    const owner = ownerOf(ses);
    const fromInstance = !!owner && owner.id === state.activeProfile && sameOriginAs(wc.getURL(), owner.server);
    const systemAudioArmed =
      permission === "display-capture" && fromInstance && details?.isMainFrame === true && isInstancePage(details?.requestingUrl, owner.server) && systemAudio.arming.isArmed(wc.id);
    done(permissionAllowed(permission, details, fromInstance, { systemAudioArmed }));
  });
  // Checks: persistent storage only for the active profile's own instance
  // (the requesting origin, and the window's page when there is one).
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    const owner = ownerOf(ses);
    const fromInstance =
      !!owner && owner.id === state.activeProfile && sameOriginAs(requestingOrigin, owner.server) && (!wc || sameOriginAs(wc.getURL(), owner.server));
    return permissionCheckAllowed(permission, fromInstance);
  });
  ses.setDisplayMediaRequestHandler((request, callback) => answerDisplayMedia(ses, request, callback));
  // Passkeys in the window (Windows, Touch ID on macOS, sign-in.js): when
  // Chromium itself asks which of several passkeys to use, the person picks
  // one in a dialog – for a page of the active profile's own instance only.
  if (passkeyWay() === "window")
    ses.on("select-webauthn-account", (_event, details, callback) => {
      const owner = ownerOf(ses);
      const frameOrigin = details?.frame?.origin || details?.frame?.url || "";
      const allowed = !!owner && owner.id === state.activeProfile && sameOriginAs(frameOrigin, owner.server);
      const ask = async (labels) => {
        const options = {
          type: "question",
          message: t("passkey.choose"),
          detail: t("passkey.chooseDetail", details?.relyingPartyId || ""),
          buttons: [...labels, t("signIn.cancel")],
          cancelId: labels.length,
          defaultId: 0,
          noLink: true,
        };
        const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
        return response < labels.length ? response : -1;
      };
      chooseWebAuthnAccount(details, { allowed, ask })
        .catch(() => null)
        .then((id) => (id ? callback(id) : callback()));
    });
  // What a window's page answered (#373): whether it came from Flowplan
  // (its build header) – a proxy's error page instead leads back
  // (errorPageFallback in wireWindow).
  ses.webRequest.onResponseStarted((details) => {
    if (details.resourceType !== "mainFrame" || !details.webContents) return;
    mainFrameAnswers.set(details.webContents, {
      url: details.url,
      flowplan: !!responseHeader(details.responseHeaders, "x-flowplan-build"),
      contentType: responseHeader(details.responseHeaders, "content-type"),
    });
  });
  ses.webRequest.onBeforeRedirect((details) => {
    if (details.resourceType !== "mainFrame") return;
    // The marketplace window's own sign-in (GitHub) is no sign-in of the instance.
    if (details.webContents && marketplaceContents.has(details.webContents)) return;
    const owner = ownerOf(ses);
    if (!owner) return;
    let from, next;
    try {
      from = new URL(details.url);
      next = new URL(details.redirectURL);
    } catch {
      return;
    }
    if (next.origin === owner.server) return;
    // From the instance's sign-in to the provider, and from one host of the
    // provider to the next (login.example → account.example).
    const hosts = hostsOf(owner.id);
    if (isSignInRedirect(details.url, owner.server) || hosts.has(from.host)) hosts.add(next.host);
  });
}
// getDisplayMedia() (after the permission above): only an armed window's
// main frame of its own instance is answered – a screen and the system's
// audio (loopback), no picker – and disarmed at once; anything else is
// refused, as without this handler.
function answerDisplayMedia(ses, request, callback) {
  const frame = request?.frame;
  let contents = null;
  try {
    contents = frame ? webContents.fromFrame(frame) : null;
  } catch {}
  const owner = ownerOf(ses);
  const armed =
    !!contents && !frame.parent && !!owner && owner.id === state.activeProfile && instanceFrame(frame, owner.server) && systemAudio.arming.take(contents.id);
  const refuse = () => {
    app.emit("flowplan-display-media", { armed, answered: false });
    callback(null);
  };
  // A call's screen (flowplan#955): the main frame of the active profile's
  // own instance – the person picks a screen or window (screen-picker.js);
  // cancelled, nothing is shared. "Share sound" only when the page asked
  // for audio and this computer can record what it plays (system-audio.js).
  if (!armed) {
    const callFrame = !!contents && !!frame && !frame.parent && !!owner && owner.id === state.activeProfile && instanceFrame(frame, owner.server);
    if (!callFrame) return refuse();
    let offerSound = false;
    try {
      offerSound = request.audioRequested === true && systemAudioCapability().supported === true;
    } catch {}
    return void screenPicker.pick(BrowserWindow.fromWebContents(contents), { audio: offerSound }).then(
      (picked) => {
        if (!picked) return refuse();
        app.emit("flowplan-display-media", { armed: false, answered: true, picked: picked.source.id, ...(picked.audio ? { audio: "loopback" } : {}) });
        try {
          callback(picked.audio ? { video: picked.source, audio: "loopback" } : { video: picked.source });
        } catch {}
      },
      () => refuse(),
    );
  }
  const owned = BrowserWindow.fromWebContents(contents);
  let displayId;
  try {
    displayId = owned ? screen.getDisplayMatching(owned.getBounds()).id : undefined;
  } catch {}
  const answer = (value) => {
    if (!value) return refuse();
    app.emit("flowplan-display-media", { armed, answered: true, audio: value.audio });
    try {
      callback(value);
    } catch {
      // The frame went away in between.
    }
  };
  // Linux: the frame is the video (desktopCapturer would open the desktop's
  // picker under Wayland), the audio is the default output's monitor.
  if (process.platform === "linux") return answer(systemAudio.frameAnswer(frame));
  desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }).then(
    (sources) => answer(systemAudio.displayMediaAnswer(sources, displayId)),
    () => refuse(),
  );
}
// System audio (#199): what this computer offers, for the bridge.
const systemAudioCapability = () => systemAudio.currentCapability({ systemPreferences });
function sessionFor(profile) {
  const partition = profiles.partitionFor(profile);
  const ses = partition ? session.fromPartition(partition) : session.defaultSession;
  // Its pinned certificate, whatever asks the instance (window, API, notifier).
  watchCertificates(ses, profile);
  if (profile) installHeaders(ses, profile.id);
  return ses;
}
// The profile's custom headers (custom-headers.js, flowplan#860) on every
// request of its session to exactly its instance – the window's pages,
// their fetches and WebSockets, quick capture, the tray, notifications,
// signing out. Anything else (the identity provider, other sites) gets
// nothing. Looked up at the time of the request: changed headers count at once.
const headerSessions = new WeakSet();
function installHeaders(ses, profileId) {
  if (headerSessions.has(ses)) return;
  headerSessions.add(ses);
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const owner = profiles.findProfile(state, profileId);
    const headers = headersOf(owner);
    callback({ requestHeaders: headers.length ? customHeaders.withHeaders(details.requestHeaders, details.url, owner.server, headers) : details.requestHeaders });
  });
}
function setSpellLanguages(list) {
  changeSettings({ spellLanguages: list });
}
// The instance of a profile, asked with that profile's session
// (instance-api.js). Kept a few minutes, so its workspaces are asked once.
const apis = new Map(); // profile id → { api, server, at }
function apiFor(profile) {
  const cached = apis.get(profile.id);
  if (cached && cached.server === profile.server && Date.now() - cached.at < 10 * 60_000) return cached.api;
  const ses = sessionFor(profile);
  const api = createInstanceApi({ origin: profile.server, fetch: (url, init) => ses.fetch(url, init) });
  apis.set(profile.id, { api, server: profile.server, at: Date.now() });
  return api;
}

// ---- Times of day (#1267, flowplan#1276) ----
// This computer's clock (clock.js: on macOS the "24-Hour Time" switch, else
// the system's regional format) for the web app's "Automatic"
// (window.FlowplanDesktop.hours24) and the instance (person-clock.js); the
// person's time format for the app's own windows.
const deviceClock = () => deviceHours24(app, { systemPreferences, platform: process.platform });
let knownDeviceClock;
// The instance pages that asked for it: told when it changes.
const clockPages = new Set();
const personClock = createPersonClock({
  apiFor,
  device: deviceClock,
  // Only the active profile's clock shows in quick capture, the tray and the menu.
  changed: (id) => {
    if (id !== state.activeProfile) return;
    capture?.clockChanged();
    tray?.refresh();
    refreshProfileMenus();
  },
});
const activeClock = () => personClock.hours24For(activeProfile());
// The system's clock may have changed (back at the computer, macOS's
// notification): the instance pages hear it, the instances are told.
function checkDeviceClock() {
  const now = deviceClock();
  if (knownDeviceClock === undefined) return void (knownDeviceClock = now);
  if (now === knownDeviceClock) return;
  knownDeviceClock = now;
  for (const contents of clockPages) {
    if (contents.isDestroyed()) clockPages.delete(contents);
    else contents.send("flowplan:clock", now);
  }
  personClock.deviceChanged(state.profiles);
}

// ---- Windows ----

// Every window of a profile – the main window and pages in windows of their
// own – is made the same way and follows the same rules.
const windowProfile = new WeakMap(); // BrowserWindow → profile id
function instancePreferences(profile) {
  const partition = profiles.partitionFor(profile);
  const ses = sessionFor(profile);
  sessionOwner.set(ses, profile ? profile.id : null);
  prepareSession(ses);
  return {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    spellcheck: true,
    ...(partition ? { partition } : {}),
    // The preload offers window.FlowplanDesktop on this instance alone.
    additionalArguments: profile ? [`--flowplan-instance=${profile.server}`, `--flowplan-version=${app.getVersion()}`, `--flowplan-passkeys=${passkeyWay()}`, ...(passkeyLinkOffered() ? ["--flowplan-passkey-link=1"] : [])] : [],
  };
}
// A profile's view in the main window's rail (#12): the same rules.
function makeView(profile) {
  // Electron would give the keyboard to every view that navigates, also to
  // one loading in the background (instance-views.js gives it to the one in front).
  return new WebContentsView({ webPreferences: { ...instancePreferences(profile), focusOnNavigation: false } });
}
function makeWindow(profile, { bounds = {}, title = "Flowplan" } = {}) {
  const w = new BrowserWindow({
    width: bounds.width || 1320,
    height: bounds.height || 860,
    x: bounds.x,
    y: bounds.y,
    minWidth: 380,
    minHeight: 500,
    title,
    show: false,
    autoHideMenuBar: !isMac,
    // The background, and on macOS and Windows 11 the frame the instance
    // opted in to (window-chrome.js).
    ...nativeShell.windowOptions(profile),
    webPreferences: instancePreferences(profile),
  });
  windowProfile.set(w, profile ? profile.id : null);
  return w;
}
// The rules of a window: what may open in it, what goes to the browser, its
// title, the right-click menu, Handoff, files dropped on it.
function wireWindow(w, profileId, { primary }) {
  // The instance of this window's profile – checked at every navigation, so
  // only the active profile's origin stays inside the window.
  const origin = () => (profileId ? profiles.findProfile(state, profileId)?.server : undefined);
  const sameOrigin = (url) => sameOriginAs(url, origin());
  // An uploaded file of the instance in a window of its own (file-window.js).
  const fileWindow = (url) => {
    const child = openFileWindow({ BrowserWindow, parent: w, url, origin: origin(), isMac, dark: nativeTheme.shouldUseDarkColors });
    if (child) app.emit("flowplan-file-window", { url, window: child });
  };
  // With more than one profile the title names the profile.
  w.webContents.on("page-title-updated", (event, title) => {
    const own = profiles.findProfile(state, profileId);
    if (!own || state.profiles.length < 2) return;
    event.preventDefault();
    w.setTitle(`${title} – ${own.name}`);
  });
  // Links to other sites open in the default browser; sign-in pages of the
  // identity provider stay in the window. A page of the instance asked for
  // in another window (Shift-, middle- or Ctrl-click, window.open) gets a
  // window of its own.
  w.webContents.setWindowOpenHandler(({ url, disposition }) => {
    // The marketplace's submit page for the hand-over, armed by the
    // instance's main frame a moment before (marketplace-window.js): a
    // window of the app, with window.opener.
    const armed = marketplaceArming.take(w.webContents.id, url);
    if (armed && isInstancePage(w.webContents.getURL(), origin())) {
      pendingMarketplace.set(w.webContents, armed);
      return { action: "allow", overrideBrowserWindowOptions: marketplace.windowOptions({ isMac, dark: nativeTheme.shouldUseDarkColors, bounds: w.getBounds() }) };
    }
    if (signIn.intercept(url)) return { action: "deny" };
    // An uploaded file: a window of its own, never this one (flowplan#928).
    if (instanceFileUrl(url, origin())) {
      fileWindow(url);
      return { action: "deny" };
    }
    // Into this window only a page of the instance, never one of its
    // endpoints (/api/…).
    const own = instancePageUrl(url, origin());
    if (own && opensOwnWindow(disposition)) openPageWindow(profileId, own);
    else if (!sameOrigin(url) && externalUrl(url))
      void shell.openExternal(externalUrl(url));
    else if (own) w.loadURL(own);
    return { action: "deny" };
  });
  w.webContents.on("did-create-window", (child) => {
    const armed = pendingMarketplace.get(w.webContents);
    pendingMarketplace.delete(w.webContents);
    // Only the armed marketplace window is ever allowed (above).
    if (!armed) return void child.destroy();
    wireMarketplaceWindow(child, armed);
  });
  w.webContents.on("will-navigate", (event, url) => {
    // Passkeys and SSO: sign in through the system browser (sign-in.js).
    if ((isMainWindow(w) || !primary) && profileId === state.activeProfile && signIn.intercept(url)) return event.preventDefault();
    // A plain link to an uploaded file: its own window too (flowplan#928).
    if (instanceFileUrl(url, origin())) {
      event.preventDefault();
      return void fileWindow(url);
    }
    // In the window: the app's own pages, the profile's instance (its
    // /api/auth/… sign-in included) and the identity provider its sign-in
    // redirected to. Any other address – also one that merely contains
    // /api/auth/, also another profile's instance – goes to the browser.
    if (allowedInWindow(url, { server: origin(), pagesDir: defaultPagesDir, identityHosts: profileId ? hostsOf(profileId) : new Set() })) return;
    event.preventDefault();
    // Web addresses to the browser, mailto: and tel: (an e-mail or phone
    // property's link opens in the same window) to the mail or phone app
    // (flowplan#1262).
    const external = externalUrl(url);
    if (external) void shell.openExternal(external);
  });
  w.webContents.on("did-fail-load", (_e, code, description, url, isMain) => {
    if (!isMain || code === -3) return; // -3: navigation replaced
    if (primary && !isMainWindow(w)) return;
    // Offline copies open from the service worker under "/" (fallback.js).
    if (fallbackFor(url, origin()) === "start") return void w.loadURL(origin()).catch(() => {});
    waitingFor.set(w.webContents, { w, url, origin });
    showOffline(w, origin(), description || String(code));
  });
  // A page of the instance that came as the reverse proxy's error page
  // ("404 page not found", #373): back to the start page, or the offline
  // page with "Try again" and "Profiles" – never a dead end.
  w.webContents.on("did-navigate", (_e, url, code) => {
    if (primary && !isMainWindow(w)) return;
    const seen = mainFrameAnswers.get(w.webContents);
    const next = errorPageFallback({ url, origin: origin(), status: code, answer: seen && seen.url === url ? seen : null });
    if (!next) return void askedAgain.delete(w.webContents);
    console.warn(`Flowplan: ${url} answered with an error page not from Flowplan (HTTP ${code})`);
    app.emit("flowplan-error-page", { url, status: code, next });
    if (next === "start") return void w.loadURL(origin()).catch(() => {});
    waitingFor.set(w.webContents, { w, url, origin });
    showOffline(w, origin(), `HTTP ${code}`);
  });
  // First run: the instance is signed in – the setup's last step
  // ("So soll Flowplan auf diesem Computer laufen", onboarding.js).
  if (primary)
    w.webContents.on("did-finish-load", () => {
      const profile = profiles.findProfile(state, profileId);
      if (!profile || !isMainWindow(w) || !onboarding.showSetupStep(readConfig()) || !sameOrigin(w.webContents.getURL())) return;
      apiFor(profile)
        .bootstrap()
        .then(() => {
          if (isMainWindow(w) && !w.isDestroyed() && onboarding.showSetupStep(readConfig()) && sameOrigin(w.webContents.getURL())) loadPage("setup.html", { step: "desktop" }, w);
        })
        .catch(() => {});
    });
  contextMenu.attach(w, {
    t,
    dev: !app.isPackaged,
    settings,
    setSpellLanguages,
    origin,
    openWindow: (url) => openPageWindow(profileId, url),
    openExternal: (url) => void shell.openExternal(url),
  });
  handoff.track(w, origin);
  nativeShell.track(w, profileId, { primary });
  wireHistory(w);
  wireCrashes(w);
  // The pages it opens (#14) and ⌘⌥1–9 / Ctrl+Alt+1–9 (#12).
  const own = profiles.findProfile(state, profileId);
  if (primary && own) offlineCopy?.track(w, own);
  if (primary) instanceViews?.watchKeys(w.webContents);
  if (primary) primaryContents.add(w.webContents);
}
// The marketplace window for the hand-over (marketplace-window.js): its own
// origin and GitHub's sign-in stay inside, everything else goes to the
// browser; no preload, no bridge, no window of its own from it.
const marketplaceArming = marketplace.createArming();
const marketplaceContents = new WeakSet(); // webContents of marketplace windows
const pendingMarketplace = new WeakMap(); // opener webContents → armed origin
function wireMarketplaceWindow(child, mpOrigin) {
  const contents = child.webContents;
  marketplaceContents.add(contents);
  const outside = (url) => {
    const target = marketplace.externalFromMarketplace(url);
    if (target) void shell.openExternal(target);
  };
  contents.setWindowOpenHandler(({ url }) => {
    outside(url);
    return { action: "deny" };
  });
  const keepInside = (event, url, isMainFrame = true) => {
    if (!isMainFrame || marketplace.allowedInMarketplaceWindow(url, mpOrigin)) return;
    event.preventDefault();
    outside(url);
  };
  contents.on("will-navigate", (event, url) => keepInside(event, url));
  contents.on("will-redirect", (event, url, _inPlace, isMainFrame) => keepInside(event, url, isMainFrame));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contextMenu.attach(child, { t, dev: !app.isPackaged, settings, setSpellLanguages, origin: () => undefined, openWindow: () => {}, openExternal: outside });
  wireCrashes(child);
  app.emit("flowplan-marketplace-window", { window: child, origin: mpOrigin });
}
// A page that crashed or stopped answering (#182): never a white window
// without a word – the reason goes to the log and into a dialog that offers
// to load the page again (a crashed page stays white until it is reloaded).
const devToolsKeys = isMac ? "⌥⌘I" : "Ctrl+Shift+I";
function wireCrashes(w) {
  let asking = false;
  const ask = async (options, reload) => {
    if (asking || w.isDestroyed()) return;
    asking = true;
    try {
      const { response } = await dialog.showMessageBox(w.ownerWindow || w, options);
      if (response === reload && !w.isDestroyed()) w.webContents.reload();
    } finally {
      asking = false;
    }
  };
  w.webContents.on("render-process-gone", (_event, { reason, exitCode }) => {
    // A page process that ended normally (the window closing).
    if (reason === "clean-exit") return;
    console.error(`Flowplan: page gone (${reason}, exit code ${exitCode}): ${w.webContents.getURL()}`);
    void ask({ type: "error", message: t("page.gone"), detail: t("page.goneDetail", reason, exitCode, devToolsKeys), buttons: [t("menu.reload"), t("menu.close")], defaultId: 0, cancelId: 1, noLink: true }, 0);
  });
  // Chromium reports a page whose script runs for seconds without a break.
  w.on("unresponsive", () => {
    console.error(`Flowplan: page not responding: ${w.webContents.getURL()}`);
    void ask({ type: "warning", message: t("page.hung"), detail: t("page.hungDetail", devToolsKeys), buttons: [t("page.wait"), t("menu.reload")], defaultId: 0, cancelId: 0, noLink: true }, 1);
  });
}
// ---- Back and forward (#125) ----
//
// The web app has its own back and forward (arrows at the top left, ⌘[ /
// Alt+←): it says through the bridge whether there is a step
// (flowplan:history-state) and goes when the app sends a command – the menu
// items, the trackpad's swipe (macOS), the mouse's side buttons
// (app-command on Windows and Linux). A page that never said anything (the
// app's own pages, an older instance) goes through the window's history.
const historyStates = new WeakMap(); // webContents → { back, forward }
function historyState(w) {
  if (!w || w.isDestroyed()) return { back: false, forward: false };
  const reported = historyStates.get(w.webContents);
  if (reported) return reported;
  const nav = w.webContents.navigationHistory;
  return { back: nav.canGoBack(), forward: nav.canGoForward() };
}
function historyCommand(w, command) {
  if (!w || w.isDestroyed() || (command !== "back" && command !== "forward")) return;
  const contents = w.webContents;
  if (historyStates.has(contents)) return contents.send("flowplan:history-command", command);
  const nav = contents.navigationHistory;
  if (command === "back" && nav.canGoBack()) nav.goBack();
  else if (command === "forward" && nav.canGoForward()) nav.goForward();
}
// The menu items follow the window in front.
function refreshHistoryMenu() {
  const menu = Menu.getApplicationMenu();
  const state = historyState(frontWindow());
  const back = menu?.getMenuItemById("history-back"),
    forward = menu?.getMenuItemById("history-forward");
  if (back) back.enabled = state.back;
  if (forward) forward.enabled = state.forward;
  app.emit("flowplan-history-menu", state);
}
function wireHistory(w) {
  const contents = w.webContents;
  // Another document: it reports again (or not, then the window's history counts).
  contents.on("did-navigate", () => {
    historyStates.delete(contents);
    refreshHistoryMenu();
  });
  contents.on("did-navigate-in-page", refreshHistoryMenu);
  w.on("focus", refreshHistoryMenu);
  // macOS, "Swipe between pages" with two or three fingers: to the left is
  // back (Electron's "left" is a positive deltaX, as Safari reads it).
  w.on("swipe", (_event, direction) => {
    if (direction === "left") historyCommand(w, "back");
    else if (direction === "right") historyCommand(w, "forward");
  });
  // The mouse's side buttons and the keyboard's browser keys (Windows, Linux).
  w.on("app-command", (_event, command) => {
    if (command === "browser-backward") historyCommand(w, "back");
    else if (command === "browser-forward") historyCommand(w, "forward");
  });
}
// The main window's size and place (window-state.js, flowplan#428): its
// normal frame, seen on every resize and move while it is neither
// minimised, maximised nor full screen – what is saved, whatever state the
// window is in when it closes.
const lastNormalBounds = new WeakMap(); // BrowserWindow → bounds
function watchNormalBounds(w) {
  let timer = null;
  const seen = () => {
    if (w.isDestroyed() || !w.isVisible() || !w.isNormal()) return;
    const bounds = w.getBounds();
    if (windowRules.usable(bounds)) lastNormalBounds.set(w, bounds);
  };
  // A moment later: macOS reports the frames of the animation into full
  // screen while the window still counts as normal.
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(seen, 400);
  };
  w.on("resize", later);
  w.on("move", later);
  w.on("show", later);
  w.on("closed", () => clearTimeout(timer));
}
function saveWindowState(w) {
  if (!w || w.isDestroyed()) return null;
  const saved = windowRules.stateToSave(
    {
      bounds: w.getBounds(),
      normal: w.getNormalBounds(),
      last: lastNormalBounds.get(w),
      maximized: w.isMaximized(),
      fullScreen: w.isFullScreen(),
      minimized: w.isMinimized(),
    },
    readConfig().window,
  );
  writeConfig({ window: saved });
  return saved;
}
// The saved (or given) bounds, checked against the screens there are now.
function boundsOnScreen(saved, options) {
  try {
    return windowRules.validBounds(saved, screen.getAllDisplays(), screen.getPrimaryDisplay(), options);
  } catch {
    return windowRules.validBounds(saved, [], undefined, options);
  }
}
// `keep`: the state of the window this one replaces (another profile) –
// its size, place and maximised; otherwise config.json's.
function createWindow(profile = activeProfile(), target, { hidden = false, keep = null } = {}) {
  const profileId = profile ? profile.id : null;
  const windowState = keep || readConfig().window || {};
  // Two profiles or more: the frame with the instance rail (#12).
  const framed = !!profile && !!instanceViews?.wanted();
  const w = framed ? instanceViews.createShell(profile, boundsOnScreen(windowState)) : makeWindow(profile, { bounds: boundsOnScreen(windowState) });
  startup.mark("window");
  win = w;
  winProfile = profileId;
  watchNormalBounds(w);
  if (windowState.maximized) w.maximize();
  let shown = false;
  const show = () => {
    if (shown || w.isDestroyed()) return;
    shown = true;
    // Started hidden at login (Windows and Linux without a tray icon):
    // minimised, not in front.
    if (hidden) {
      w.showInactive();
      w.minimize();
    } else w.show();
    startup.mark("shown");
    // Full screen at the last start (a profile switch takes it over itself).
    if (!hidden && !keep && windowState.fullScreen === true) w.setFullScreen(true);
    // Windows: the dot on the taskbar button belongs to the window.
    if (win === w) notifier?.applyBadge(true);
    if (win === w) updates.refresh();
    // The start window of an update goes; "Was ist neu?" after an update.
    if (win === w) updates.started();
  };
  w.once("ready-to-show", show);
  // The app's start: the window comes at once with the Flowplan mark
  // stacking on the app's background (switch-cover.js, phase "start") until
  // its instance has drawn – not only once it has (flowplan#851). Not when
  // started hidden, not for a profile switch (its own cover), only once.
  // The frame draws its rail at once; its views come without the cover.
  if (framed) startCovered = true;
  if (!hidden && !keep && profile?.server && !startCovered) {
    startCovered = true;
    coverStart(w, show);
    // A faster start (flowplan-desktop#15): the window is there at once in
    // the app's background – the cover's – not only once the cover's own
    // page has loaded in its own process (about half a second).
    show();
  }
  w.on("close", () => saveWindowState(w));
  w.on("closed", () => {
    if (win === w) win = null;
  });
  if (!framed) wireWindow(w, profileId, { primary: true });
  // Without a target: where it was last, when the setting says so.
  openServer(target || nativeShell.startAddress(profile), { start: true });
  if (settings().restoreWindows) restorePageWindows(profileId);
  return w;
}
// The cover of the app's start (createWindow): it comes as the instance's
// page starts loading (so the window's own page is the first one), the
// window shows as soon as the cover has drawn, and the cover goes once the
// page has stopped loading (or a moment after its document is there, at
// most) – also when it failed and the offline page came instead.
let startCovered = false;
function coverStart(w, show) {
  w.webContents.once("did-start-loading", () => {
    if (w.isDestroyed()) return;
    let cover;
    try {
      cover = attachCover(w, { name: "", text: t("setup.connecting"), phase: "start", lang: strings.locale(), dark: nativeTheme.shouldUseDarkColors });
    } catch {
      return;
    }
    app.emit("flowplan-start-cover", { phase: "start" });
    cover.view.webContents.once("did-finish-load", show);
    const reveal = () => {
      startup.mark("cover-out");
      cover.out();
    };
    w.webContents.once("did-stop-loading", reveal);
    w.webContents.once("dom-ready", () => setTimeout(reveal, COVER_MAX_WAIT));
    // …or as soon as the instance has drawn its shell (its first contentful
    // paint, preload.js), not only once every image and font has loaded.
    const painted = (contents) => contents === w.webContents && reveal();
    app.on("flowplan-first-paint", painted);
    w.once("closed", () => app.off("flowplan-first-paint", painted));
  });
}
// Another profile: a new window in its session where the old one was; the
// old one goes once the new one shows (no blank screen in between). Pages in
// windows of their own belong to their profile: they close (and are
// remembered) and the new profile's come back.
// Between the two: the target's name on the app's background, faded in over
// the old window and out of the new one (switch-cover.js).
function replaceWindow(profile, target) {
  // In the frame with the rail: the profile's view, at once (#12).
  if (profile && instanceViews?.isShell(win) && instanceViews.wanted()) {
    instanceViews.select(profile.id, target ? notificationRules.targetUrl(target, profile.server) : null);
    return win;
  }
  const old = win && !win.isDestroyed() ? win : null;
  const keep = old ? saveWindowState(old) : null;
  signIn.reset();
  closePageWindows((id) => id !== (profile ? profile.id : null));
  const cover = {
    name: profile ? profile.name : "Flowplan",
    text: t("profiles.switching"),
    lang: strings.locale(),
    dark: nativeTheme.shouldUseDarkColors,
  };
  if (old && old.isVisible() && !old.isMinimized()) {
    try {
      attachCover(old, { ...cover, phase: "in" });
      app.emit("flowplan-switch-cover", { phase: "in", name: cover.name, text: cover.text });
    } catch {}
  }
  const next = createWindow(profile, target, { keep });
  if (!old) return next;
  let incoming = null;
  try {
    incoming = attachCover(next, { ...cover, phase: "cover" });
    app.emit("flowplan-switch-cover", { phase: "cover", name: cover.name, text: cover.text });
  } catch {}
  let gone = false;
  const close = () => {
    if (gone || old.isDestroyed()) return;
    gone = true;
    if (old.isFullScreen()) next.setFullScreen(true);
    old.destroy();
  };
  // The cover goes once the instance has drawn (or a moment later at most).
  const reveal = () => incoming?.out();
  next.once("ready-to-show", () => {
    close();
    if (next.isDestroyed() || !next.webContents.isLoading()) return reveal();
    next.webContents.once("did-stop-loading", reveal);
    setTimeout(reveal, COVER_MAX_WAIT);
  });
  setTimeout(() => {
    close();
    reveal();
  }, 4000);
  return next;
}
function switchProfile(id) {
  const profile = profiles.findProfile(state, id);
  if (!profile) return;
  void personClock.report(profile).finally(() => personClock.refresh(profile));
  if (state.activeProfile !== id) saveProfiles({ ...state, activeProfile: id });
  if (win && !win.isDestroyed() && winProfile === id) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return openServer();
  }
  // In the frame with the rail the view changes in place: the window comes
  // to the front too (picked from the search window over another app).
  if (instanceViews?.isShell(win) && instanceViews.wanted()) {
    replaceWindow(profile);
    showMainWindow();
    return void instanceViews.front(win)?.webContents?.focus();
  }
  if (win && !win.isDestroyed()) replaceWindow(profile);
  else {
    closePageWindows((other) => other !== id);
    createWindow(profile);
  }
}
// A clicked notification: to the front, to its profile, to its page – an
// address of that profile's instance only (notifications.targetUrl).
function openFromNotification(id, url) {
  const profile = profiles.findProfile(state, id);
  if (!profile) return;
  const target = notificationRules.targetUrl(url, profile.server);
  // macOS: also out of "Hide Flowplan".
  if (isMac) app.focus({ steal: true });
  if (state.activeProfile !== id) saveProfiles({ ...state, activeProfile: id });
  if (win && !win.isDestroyed() && winProfile === id) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return openServer(target);
  }
  if (instanceViews?.isShell(win) && instanceViews.wanted()) {
    replaceWindow(profile, target);
    showMainWindow();
    return void instanceViews.front(win)?.webContents?.focus();
  }
  const next = win && !win.isDestroyed() ? replaceWindow(profile, target) : createWindow(profile, target);
  next.once("ready-to-show", () => next.focus());
}
// The main window back to the front (tray, second start, Dock), or a new one.
function showMainWindow() {
  if (isMac) app.focus({ steal: true });
  if (!win || win.isDestroyed()) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}
// Handoff (macOS, handoff.js): the window offers its page to the iPad and
// iPhone; their pages open here like a clicked notification – on the profile
// of their instance, at an address of that instance only.
const handoff = setupHandoff({
  app,
  profiles: () => state.profiles,
  open: openFromNotification,
  openExternal: (url) => void shell.openExternal(url),
});
// The profile whose window is in front: its notifications show in the
// inbox there, so no system notification pops up for them.
function focusedProfile() {
  const focused = BrowserWindow.getFocusedWindow();
  if (!focused || focused.isDestroyed() || !focused.isVisible() || focused.isMinimized()) return null;
  const id = windowProfile.get(focused);
  return id === undefined ? null : id;
}
// The frame with the rail stands for the instance view in front (#12).
const mainOrSelf = (w) => (instanceViews ? instanceViews.front(w) : w);
// The page of a window: with the rail, the one of the view in front.
function pageContents(w) {
  const front = instanceViews?.front(w);
  return front && front !== w && !front.isDestroyed() ? front.webContents : w.webContents;
}
// The window a command of the menu works on: the one in front, or the main window.
function frontWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && windowProfile.has(focused)) return mainOrSelf(focused);
  return win && !win.isDestroyed() ? mainOrSelf(win) : null;
}

// ---- Pages in windows of their own (page-windows.js) ----

const pageWindows = new Map(); // BrowserWindow → { profileId, keep, url }
function savePageWindows(profileId) {
  if (quitting) return;
  const list = [...pageWindows]
    .filter(([w, entry]) => entry.profileId === profileId && !entry.keep && !w.isDestroyed())
    // A window still loading counts with the page it was opened for.
    .map(([w, entry]) => ({ url: w.webContents.getURL() || entry.url, bounds: w.getNormalBounds() }));
  writeConfig({ pageWindows: pageWindowRules.withPageWindows(readConfig(), state, profileId, list) });
}
function openPageWindow(profileId, url, bounds) {
  const profile = profiles.findProfile(state, profileId);
  const target = profile && instancePageUrl(url, profile.server);
  if (!target) return null;
  // A page cannot open windows without end.
  if ([...pageWindows.values()].filter((e) => e.profileId === profileId && !e.keep).length >= pageWindowRules.MAX_PAGE_WINDOWS) return null;
  // A remembered one where it was, if a screen still shows it (another
  // screen's place otherwise); a new one next to the window in front, a
  // little offset.
  let place = bounds && Number.isInteger(bounds.x) && Number.isInteger(bounds.y) ? boundsOnScreen(bounds, { fallback: { width: 1100, height: 820 } }) : bounds;
  if (!place) {
    const from = frontWindow();
    if (from) {
      const b = from.getBounds();
      place = boundsOnScreen({ x: b.x + 32, y: b.y + 32, width: Math.min(b.width, 1100), height: Math.min(b.height, 820) }, { fallback: { width: 1100, height: 820 } });
    }
  }
  const w = makeWindow(profile, { bounds: place || { width: 1100, height: 820 } });
  pageWindows.set(w, { profileId, keep: false, url: target });
  wireWindow(w, profileId, { primary: false });
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => savePageWindows(profileId), 600);
  };
  w.on("resize", save);
  w.on("move", save);
  w.webContents.on("did-navigate", save);
  w.webContents.on("did-navigate-in-page", save);
  w.once("ready-to-show", () => w.show());
  w.on("closed", () => {
    clearTimeout(timer);
    const entry = pageWindows.get(w);
    pageWindows.delete(w);
    if (entry && !entry.keep) savePageWindows(profileId);
  });
  void loadInstance(w, target);
  savePageWindows(profileId);
  app.emit("flowplan-page-window", { profileId, url: target, window: w });
  return w;
}
// The remembered windows of a profile, unless already open.
function restorePageWindows(profileId) {
  const profile = profiles.findProfile(state, profileId);
  if (!profile) return;
  const open = new Set([...pageWindows].filter(([, e]) => e.profileId === profileId).map(([w]) => (w.isDestroyed() ? "" : w.webContents.getURL())));
  for (const saved of pageWindowRules.savedPageWindows(readConfig(), profile)) if (!open.has(saved.url)) openPageWindow(profileId, saved.url, saved.bounds);
}
// Closes page windows (of the profiles `which` picks) and keeps them in mind.
function closePageWindows(which) {
  for (const [w, entry] of pageWindows) {
    if (!which(entry.profileId) || w.isDestroyed()) continue;
    entry.keep = true;
    w.close();
  }
}

// "Restart to Update" (updates.js): the windows of the instances close
// first – page windows, then the main window – so a page with unsaved work
// (its beforeunload: the editor saving, an upload, a drawing still syncing)
// keeps its window and the app: Electron cancels that close
// (will-prevent-unload, not overridden here). The update then waits, and
// page windows closed meanwhile come back. True once all are closed.
let closingForUpdate = false;
function closeForUpdate(w) {
  return new Promise((resolve) => {
    if (w.isDestroyed()) return resolve(true);
    const finish = (closed) => {
      clearTimeout(timer);
      w.removeListener("closed", onClosed);
      if (!w.isDestroyed()) w.webContents.removeListener("will-prevent-unload", onPrevented);
      resolve(closed);
    };
    const onClosed = () => finish(true);
    const onPrevented = () => finish(false);
    // A page that does not answer keeps its window too.
    const timer = setTimeout(() => finish(w.isDestroyed()), 5000);
    w.once("closed", onClosed);
    w.webContents.once("will-prevent-unload", onPrevented);
    w.close();
  });
}
// A view of the instance rail (#12) the same way: its page's beforeunload
// may keep it (will-prevent-unload, not overridden here).
function closeContentsForUpdate(contents) {
  return new Promise((resolve) => {
    if (contents.isDestroyed()) return resolve(true);
    const finish = (closed) => {
      clearTimeout(timer);
      contents.removeListener("destroyed", onDestroyed);
      contents.removeListener("will-prevent-unload", onPrevented);
      resolve(closed);
    };
    const onDestroyed = () => finish(true);
    const onPrevented = () => finish(false);
    const timer = setTimeout(() => finish(contents.isDestroyed()), 5000);
    contents.once("destroyed", onDestroyed);
    contents.once("will-prevent-unload", onPrevented);
    contents.close({ waitForBeforeUnload: true });
  });
}
async function closeWindowsForUpdate() {
  closingForUpdate = true;
  const pages = [...pageWindows].filter(([w]) => !w.isDestroyed());
  // Kept in mind: they open again after the update (or right away below).
  for (const [, entry] of pages) entry.keep = true;
  for (const w of [...pages.map(([pw]) => pw), win]) {
    if (!w) continue;
    // The frame with the rail: the frame's own page is the rail – the
    // instances' views close first, each with its page's own beforeunload.
    const views = w === win && instanceViews?.isShell(w) ? await instanceViews.closeViews(closeContentsForUpdate) : true;
    if (views && (await closeForUpdate(w))) continue;
    closingForUpdate = false;
    for (const [pw, entry] of pages) if (!pw.isDestroyed()) entry.keep = false;
    for (const id of new Set(pages.map(([, entry]) => entry.profileId))) restorePageWindows(id);
    if (!w.isDestroyed()) {
      if (w.isMinimized()) w.restore();
      w.show();
      w.focus();
    }
    app.emit("flowplan-update-unsaved");
    return false;
  }
  return true;
}
// The update did not start after all: the app comes back.
function reopenAfterUpdate() {
  closingForUpdate = false;
  if (!win || win.isDestroyed()) createWindow();
}

// `id`: the profile to show there (its tile's menu in the rail) – a menu
// item's click passes the item.
function showProfiles(id) {
  const w = showMainWindow();
  if (!w) return;
  loadPage("profiles.html", typeof id === "string" ? { profile: id } : {});
}
function showAddProfile() {
  const w = showMainWindow();
  if (!w) return;
  loadPage("setup.html", { add: "1" });
}
// Signs the profile out of its instance (best effort) and removes what its
// session stored on this computer: cookies, the offline copy, caches.
async function forgetSession(profile) {
  const ses = sessionFor(profile);
  try {
    await ses.fetch(`${profile.server}/api/auth/logout`, {
      method: "POST",
      headers: { Origin: profile.server },
      signal: AbortSignal.timeout(3000),
    });
  } catch {}
  await ses.clearStorageData().catch(() => {});
  await ses.clearCache().catch(() => {});
}
// What removing a profile deletes: said plainly, with the quick captures
// that have not reached the instance yet (flowplan-desktop#8).
function removeDetail(profile) {
  let unsent = 0;
  try {
    unsent = capture?.unsent(profile.id) ?? 0;
  } catch {}
  const detail = t("profiles.removeDetail", new URL(profile.server).host);
  return unsent ? `${t("profiles.removeUnsent", unsent)}\n\n${detail}` : detail;
}
async function removeProfileAsk(id) {
  const profile = profiles.findProfile(state, id);
  if (!profile) return false;
  const options = {
    type: "warning",
    buttons: [t("profiles.remove"), t("profiles.cancel")],
    defaultId: 1,
    cancelId: 1,
    message: t("profiles.removeConfirm", profile.name),
    detail: removeDetail(profile),
  };
  const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (response !== 0) return false;
  const wasActive = state.activeProfile === id;
  closePageWindows((other) => other === id);
  saveProfiles(profiles.removeProfile(state, id));
  writeConfig({ pageWindows: pageWindowRules.withPageWindows(readConfig(), state, null, []) });
  identityHosts.delete(id);
  apis.delete(id);
  notifier?.forgetProfile(id);
  desk?.forgetProfile(id);
  offlineCopy?.forgetProfile(id);
  capture?.forgetProfile(id);
  deviceKeys().forget(id);
  personClock.forget(id);
  touchId().forget(id);
  mailWatch?.forgetProfile(id);
  nativeShell.forgetProfile(id);
  headerStore()?.forget(id);
  if (wasActive || winProfile === id) replaceWindow(activeProfile());
  await forgetSession(profile);
  return true;
}

// ---- Settings (settings.js, pages/settings.html) ----

let settingsWindow = null;
// `section`: a name of settings.js SECTIONS to open at (flowplan#1191) –
// anything else (a menu item's click passes the item) keeps the page as it is.
function showSettings(section) {
  const name = appSettings.cleanSection(section);
  const at = name ? { section: appSettings.SECTIONS[name][0], group: appSettings.SECTIONS[name][1] || "" } : null;
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (at) settingsWindow.webContents.send("flowplan:settings-section", at);
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.show();
    return settingsWindow.focus();
  }
  settingsWindow = new BrowserWindow({
    // Wide enough for the sections beside the content (pages/settings.html);
    // narrower, they move above it.
    width: 820,
    height: 640,
    minWidth: 420,
    minHeight: 420,
    title: t("settings.title"),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#16151b" : "#fcfbf8",
    webPreferences: { preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  settingsWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  settingsWindow.once("ready-to-show", () => settingsWindow.show());
  settingsWindow.on("closed", () => (settingsWindow = null));
  void loadPage("settings.html", at ? { section: at.section, ...(at.group ? { group: at.group } : {}) } : {}, settingsWindow);
}
// "Über Flowplan" (about.js): the app's own small window on every system,
// from the app menu (macOS) or Help (Windows, Linux).
let about = null;
function aboutWindow() {
  if (!about)
    about = setupAbout({
      t,
      locale: strings.locale,
      license: require("./package.json").license,
      activeProfile,
      profiles: () => state.profiles,
      apiFor,
      installKind: () => updates.installKind(),
      managedBy: () => updates.managedBy(),
      betaUpdates: () => !!settings().betaUpdates,
      dark: () => nativeTheme.shouldUseDarkColors,
      showWhatsNew: () => void updates.showCurrentNotes(),
      openExternal: (url) => {
        if (externalUrl(url)) void shell.openExternal(url);
      },
    });
  return about;
}
const showAbout = () => void aboutWindow().show();
// Notifications and "Nicht stören" (notifications.js) as the menu and the
// settings show them; `until`: in the person's clock (flowplan#1276).
function notificationState() {
  const settings = notificationRules.settingsOf(readConfig());
  const dnd = notificationRules.dndChoice(settings);
  const until = dnd === "off" ? "" : formatTime(settings.dndUntil, strings.locale(), activeClock(), { weekday: "short" });
  return { enabled: settings.enabled, allProfiles: settings.allProfiles, dnd, until };
}
// The open settings window follows what a menu (or the end of "Nicht
// stören") changed.
function showSettingsChange(shown) {
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send("flowplan:settings-changed", shown || publicSettings());
}
function publicSettings(extra = {}) {
  return {
    settings: settings(),
    shortcutStatus: capture ? capture.status() : "off",
    shortcutLabel: appSettings.shortcutLabel(settings().captureShortcut),
    callMuteLabel: appSettings.shortcutLabel(settings().callMuteShortcut),
    callMuteStatus: callMute ? callMute.status() : settings().callMuteShortcut ? "waiting" : "off",
    platform: process.platform,
    version: app.getVersion(),
    // A beta is installed (1.5.0-beta.2): "Version … (Beta)", and with the
    // switch off the hint that the next release replaces it.
    beta: isPrerelease(app.getVersion()),
    // "Zur stabilen Version zurück" while a beta is installed (updates.js).
    stable: updates.stableStatus(),
    deviceAiSupported: !!aiHelper,
    actionStatus: capture ? capture.actionStatus() : {},
    actionLabels: Object.fromEntries(settings().captureActions.map((a) => [a.id, appSettings.shortcutLabel(a.shortcut)])),
    captureQueue: capture ? capture.state().queue : { waiting: 0, failed: 0 },
    captureEncrypted: captureCipher().available,
    notifications: notificationState(),
    // Neither a folder to choose nor betas in the Mac App Store version.
    dataFolder: inStore ? null : dataFolderInfo(),
    store: inStore,
    ...(desk ? desk.publicSettings() : {}),
    ...extra,
  };
}
// A change from the menu or the settings page: saved, then applied.
function changeSettings(patch) {
  const before = settings();
  if (patch && "captureShortcut" in patch && capture) {
    const wanted = appSettings.applyPatch(readConfig(), { captureShortcut: patch.captureShortcut }, process.platform, spellSystem()).captureShortcut;
    if (wanted !== before.captureShortcut && capture.trySet(wanted) === "conflict")
      throw new Error(t("settings.shortcutTaken", appSettings.shortcutLabel(wanted)));
  }
  // The search window's shortcut (#10): never one of the app's or the
  // system's, kept only when it could be registered.
  if (patch && "switcherShortcut" in patch && desk) {
    const wanted = appSettings.applyPatch(readConfig(), { switcherShortcut: patch.switcherShortcut }, process.platform, spellSystem()).switcherShortcut;
    const problem = patch.switcherShortcut ? desk.checkShortcut(patch.switcherShortcut, before) : null;
    if (problem) throw new Error(problem);
    if (wanted !== before.switcherShortcut && desk.trySet(wanted) === "conflict") throw new Error(t("settings.shortcutTaken", appSettings.shortcutLabel(wanted)));
  }
  // config.json keeps the person's own spell checking languages only
  // (spellLanguagesChosen); `next` is what the settings are now.
  writeConfig({ settings: appSettings.applyPatch(readConfig(), patch, process.platform, spellSystem()) });
  const next = settings();
  if (capture && JSON.stringify(next.captureActions) !== JSON.stringify(before.captureActions)) capture.registerActions(next.captureActions);
  if (next.callMuteShortcut !== before.callMuteShortcut) callMute?.setAccelerator(next.callMuteShortcut);
  if (next.tray !== before.tray) tray?.apply(trayWanted());
  if (next.instanceRail !== before.instanceRail || next.railUnloadMinutes !== before.railUnloadMinutes) instanceViews?.sync();
  if (next.launchAtLogin !== before.launchAtLogin || next.startHidden !== before.startHidden) applyLoginItem(next);
  if (next.spellLanguages.join() !== before.spellLanguages.join())
    for (const ses of preparedSessions) ses.setSpellCheckerLanguages?.(next.spellLanguages);
  // Off: the helper goes at once; pages loaded from now on have no bridge.
  if (!next.deviceAi) aiInstance?.stop();
  // "Beta-Versionen erhalten": the updater follows and checks again.
  if (next.betaUpdates !== before.betaUpdates) updates.betaChanged();
  buildMenu();
  tray?.refresh();
  app.emit("flowplan-settings", next);
  const shown = publicSettings();
  showSettingsChange(shown);
  return shown;
}
// "Zur stabilen Version zurück (1.4.6)" (pages/settings.html, updates.js):
// asked first – what happens, that the switch goes off, that settings and
// data stay and what only the beta has goes – then the updater brings the
// stable version (or, for a copy installed by hand, its download opens).
async function backToStable() {
  const offer = updates.stableStatus();
  if (!offer) return publicSettings();
  const version = offer.version || (await updates.lookUpStable());
  const manual = offer.action === "download";
  const parent = settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null;
  const options = {
    type: "question",
    noLink: true,
    message: version ? t("settings.stableConfirm", version) : t("settings.stableConfirmAny"),
    detail: t(manual ? "settings.stableConfirmDetailManual" : "settings.stableConfirmDetail"),
    buttons: [t(manual ? "settings.stableConfirmDownload" : "settings.stableConfirmInstall"), t("settings.cancel")],
    defaultId: 0,
    cancelId: 1,
  };
  const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  if (response !== 0) return publicSettings();
  await updates.backToStable({ setBeta: (on) => changeSettings({ betaUpdates: on }) });
  return publicSettings();
}
function applyLoginItem(value) {
  try {
    autostart.apply(value, { app });
  } catch (e) {
    console.warn(`autostart: ${e.message}`);
  }
}

// ---- Where the app keeps its data (data-folder.js, #7) ----

// The folder of this start, read before `ready` (see Start).
function dataFolderInfo() {
  const location = dataFolder.readLocation(dataStart.file, { fs });
  return {
    current: dataStart.dir,
    defaultDir: dataStart.defaultDir,
    isDefault: dataStart.dir === dataStart.defaultDir && !dataStart.missing,
    // The chosen folder this start could not find (a drive unplugged).
    missing: dataStart.missing,
    pending: !!location.pending,
  };
}
const formatBytes = (bytes) => dataFolder.formatBytes(bytes, strings.locale());
async function dataFolderDialog(options) {
  const parent = settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null;
  const result = await (parent ? dialog.showMessageBox(parent, { noLink: true, ...options }) : dialog.showMessageBox({ noLink: true, ...options }));
  app.emit("flowplan-data-folder-dialog", { message: options.message, response: result.response });
  return result.response;
}
// "Anderen Ordner wählen …": the system's folder picker, then the checks.
async function chooseDataFolder() {
  const parent = settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null;
  const options = { title: t("dataFolder.pick"), defaultPath: dataStart.dir, properties: ["openDirectory", "createDirectory", "promptToCreate"] };
  const picked = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
  if (picked.canceled || !picked.filePaths?.[0]) return publicSettings();
  return moveDataTo(picked.filePaths[0]);
}
// "Standardordner": the data back to the system's folder for app data.
async function defaultDataFolder() {
  if (dataStart.missing) {
    // The chosen folder is gone and this start already uses the default:
    // only the choice goes.
    dataFolder.writeLocation(dataStart.file, { ...dataFolder.readLocation(dataStart.file, { fs }), path: null, pending: null }, { fs });
    dataStart = { ...dataStart, missing: null };
    return publicSettings();
  }
  if (dataStart.dir === dataStart.defaultDir) return publicSettings();
  return moveDataTo(dataStart.defaultDir);
}
// Checked (writable, empty or Flowplan's, room for the data), asked, then
// written for the next start and the app restarted: the next start copies,
// with a window that shows the progress, before Chromium opens the folder
// again (data-folder.js, data-mover.js).
async function moveDataTo(target) {
  // Measuring the data can take a while: the settings say so meanwhile.
  const measuring = (on) => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send("flowplan:data-folder-measuring", on);
  };
  measuring(true);
  let plan;
  try {
    plan = await dataFolder.planMove({ from: dataStart.dir, target, defaultDir: dataStart.defaultDir, fs, home: app.getPath("home") });
  } finally {
    measuring(false);
  }
  if (!plan.ok) {
    await dataFolderDialog({
      type: "warning",
      message: t("dataFolder.refused", plan.to),
      detail: t(`dataFolder.refused.${plan.reason}`, formatBytes(plan.needed), formatBytes(plan.free)),
      buttons: ["OK"],
    });
    return publicSettings();
  }
  const move = plan.kind === "move";
  const response = await dataFolderDialog({
    type: "question",
    message: t(move ? "dataFolder.confirmMove" : "dataFolder.confirmSwitch", plan.to),
    detail: move ? t("dataFolder.confirmMoveDetail", formatBytes(plan.needed), plan.free === null ? "?" : formatBytes(plan.free)) : t("dataFolder.confirmSwitchDetail", dataStart.dir),
    buttons: [t("dataFolder.restart"), t("settings.cancel")],
    defaultId: 0,
    cancelId: 1,
  });
  if (response !== 0) return publicSettings();
  dataFolder.writeLocation(dataStart.file, dataFolder.requestMove(dataFolder.readLocation(dataStart.file, { fs }), plan, dataStart.dir, dataStart.defaultDir), { fs });
  app.emit("flowplan-data-folder-restart", { to: plan.to, kind: plan.kind });
  setImmediate(() => {
    app.relaunch();
    app.quit();
  });
  return publicSettings();
}
// The chosen folder is not there at start (a drive unplugged): asked, never
// started empty without a word. True: go on with the default folder this
// time (the choice stays for the next start).
async function askMissingDataFolder() {
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: "warning",
      message: t("dataFolder.missing", dataStart.missing),
      detail: t("dataFolder.missingDetail", dataStart.defaultDir),
      buttons: [t("dataFolder.retry"), t("dataFolder.useDefault"), t("dataFolder.quit")],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (response === 1) return true;
    if (response === 2) {
      app.quit();
      return false;
    }
    try {
      if (fs.statSync(dataStart.missing).isDirectory()) {
        app.relaunch();
        app.exit(0);
        return false;
      }
    } catch {}
  }
}
// Once the app runs: what the move at this start did, and the old copy
// removed after a while from the new folder (data-folder.js removeOld).
function afterDataStart() {
  const notice = dataStart.notice;
  if (notice?.kind === "moved" || notice?.kind === "switched") notify(t("dataFolder.title"), t("dataFolder.moved", notice.dir));
  else if (notice?.kind === "move-failed")
    void dialog
      .showMessageBox({
        type: "warning",
        message: t("dataFolder.moveFailed", notice.dir),
        detail: `${t(`dataFolder.failed.${notice.reason}`, formatBytes(notice.needed), formatBytes(notice.free))}\n\n${t("dataFolder.keptAt", dataStart.dir)}`,
        buttons: ["OK"],
        noLink: true,
      })
      .catch(() => {});
  if (notice) app.emit("flowplan-data-folder-notice", notice);
  // The mover's throwaway profile, where it could not remove it itself.
  if (dataStart.scratch) void dataFolder.removeScratch(dataStart.scratch, { fs, tmpdir: os.tmpdir() }).then((result) => app.emit("flowplan-data-folder-scratch", result));
  const cleanup = dataStart.location.cleanup;
  if (!cleanup || dataStart.missing) return;
  const delay = Math.max(1, Number(process.env.FLOWPLAN_DATA_CLEANUP_DELAY) || 60) * 1000;
  setTimeout(async () => {
    const result = await dataFolder.removeOld(cleanup, { current: dataStart.dir, defaultDir: dataStart.defaultDir, fs, home: app.getPath("home") }).catch(() => "failed");
    // Removed or refused for good: forgotten; failed: tried at the next start.
    if (result !== "failed")
      try {
        dataFolder.writeLocation(dataStart.file, { ...dataFolder.readLocation(dataStart.file, { fs }), cleanup: null }, { fs });
      } catch {}
    app.emit("flowplan-data-folder-cleanup", result);
  }, delay).unref?.();
}

// ---- Apple's on-device model (device-ai.js) ----

// The helper of the macOS build (Contents/MacOS/device-ai), or a
// stand-in outside the packaged app (device-ai-rules.helperCommand). Without
// one – Windows, Linux, a Mac build without it – window.FlowplanDesktop.ai
// does not exist. With the setting off nothing is started and the bridge is
// missing too; the helper only starts when a page asks.
const aiHelper = deviceAiRules.helperCommand({
  platform: process.platform,
  packaged: app.isPackaged,
  appDir: __dirname,
  env: process.env,
  execPath: process.execPath,
  exists: (file) => fs.existsSync(file),
});
let aiInstance = null;
function aiEnabled() {
  return !!aiHelper && settings().deviceAi;
}
function aiService() {
  if (!aiEnabled()) return null;
  if (!aiInstance) aiInstance = createDeviceAi({ ...aiHelper, onEvent: (name, detail) => app.emit("flowplan-device-ai", { name, ...detail }) });
  return aiInstance;
}
// ---- The Mac's calendars (device-calendars.js) ----

// The helper of the macOS build (Contents/MacOS/device-calendars), read-only
// EventKit. Without one – Windows, Linux – the settings only say that this
// is a Mac feature and nothing runs. With calendars chosen it syncs shortly
// after the start, every 15 minutes and when the calendars change, into the
// chosen profile's instance with that profile's session (instance-api.js).
const deviceCalendars = deviceCalendarRules.createDeviceCalendars({
  helper: deviceCalendarRules.helperCommand({
    platform: process.platform,
    packaged: app.isPackaged,
    appDir: __dirname,
    env: process.env,
    execPath: process.execPath,
    exists: (file) => fs.existsSync(file),
  }),
  read: () => readConfig().deviceCalendars,
  write: (value) => void writeConfig({ deviceCalendars: value }),
  profiles: () => state.profiles,
  activeProfile,
  apiFor,
  label: (p) => profiles.profileLabel(p),
  deviceName: () => os.hostname().replace(/\.local$/i, "").slice(0, 120) || "Mac",
  onChange: () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.webContents.send("flowplan:calendars-changed");
  },
  onEvent: (name, detail) => app.emit("flowplan-device-calendars", { name, ...detail }),
});
// Answers cross the bridge as { value } or { error: { code, message } }:
// preload.js turns the latter into an Error with its code.
function aiFailure(error) {
  const code = deviceAiRules.ERROR_CODES.includes(error?.code) ? error.code : "error";
  const text = t(`ai.error.${code}`);
  return { error: { code, message: error?.detail && error.detail !== code ? `${text} (${error.detail})` : text } };
}
async function aiAvailability() {
  const ai = aiService();
  return ai ? ai.availability() : { available: false };
}
// A request of a page: its chunks go to the frame that asked, and it ends
// when that page goes away or loads another document. The answer of a
// stream says how many chunks were sent: they travel apart from it, and
// the preload waits for them before it resolves.
async function aiRequest(event, kind, input) {
  const ai = aiService();
  if (!ai) return aiFailure({ code: "unavailable" });
  const contents = event.sender;
  const frame = event.senderFrame;
  const owner = String(contents.id);
  const pageId = typeof input?.id === "string" ? input.id : "";
  const gone = () => ai.cancelOwner(owner);
  contents.once("destroyed", gone);
  contents.once("did-navigate", gone);
  let sent = 0;
  const onChunk = (text) => {
    try {
      frame.send("flowplan:ai-chunk", pageId, text);
      sent++;
    } catch {}
  };
  try {
    const value = await ai[kind](input, { owner, onChunk: kind === "stream" ? onChunk : undefined });
    return kind === "stream" ? { value, chunks: sent } : { value };
  } catch (error) {
    return aiFailure(error);
  } finally {
    contents.removeListener("destroyed", gone);
    contents.removeListener("did-navigate", gone);
  }
}

// ---- Quick capture, tray, links, files ----

// `click`: what a click on it does. Kept until it closes, or the click would
// be lost with it; at most five.
const notices = new Set();
function notify(title, body, click = null) {
  if (Notification.isSupported()) {
    const note = new Notification({ title, body });
    if (click) {
      notices.add(note);
      note.on("click", click);
      note.on("close", () => notices.delete(note));
      if (notices.size > 5) notices.delete(notices.values().next().value);
    }
    note.show();
  }
  app.emit("flowplan-notice", { title, body, click });
}
// flowplan://open… (deep-links.js): the page in the profile of its
// instance; an instance without a profile only after asking.
const pendingLinks = [];
function handleLink(raw) {
  // Accept / Decline of a call's toast (Windows, calls.js).
  const answer = calls.parseAnswerLink(raw);
  if (answer) return answerCall(answer.call, answer.accept);
  const link = deepLinks.parseLink(raw);
  if (!link || (link.kind !== "open" && link.kind !== "share")) return;
  if (!ready) return void pendingLinks.push(raw);
  // Text or a link shared with the app: quick capture, filled in.
  if (link.kind === "share") {
    if (!activeProfile()) return void dialog.showMessageBox({ type: "info", message: t("files.noProfile") });
    return void capture?.share({ text: link.text, url: link.url, title: link.title });
  }
  const target = deepLinks.linkTarget(link, state);
  if (target.profileId) return openFromNotification(target.profileId, target.url);
  void askAddInstance(target.unknown, target.url);
}
async function askAddInstance(origin, url) {
  if (isMac) app.focus({ steal: true });
  const host = new URL(origin).host;
  const options = {
    type: "question",
    buttons: [t("links.add"), t("links.browser"), t("links.cancel")],
    defaultId: 2,
    cancelId: 2,
    message: t("links.unknown", host),
    detail: t("links.unknownDetail", origin),
  };
  const parent = win && !win.isDestroyed() ? win : null;
  const { response } = await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  app.emit("flowplan-link-asked", { origin, response });
  if (response === 1) {
    if (externalUrl(url)) void shell.openExternal(url);
    return;
  }
  if (response !== 0) return;
  let certificate = null;
  try {
    if (state.profiles.length >= profiles.MAX_PROFILES) throw new Error(t("profiles.tooMany", profiles.MAX_PROFILES));
    certificate = await checkServerTrusting(origin);
  } catch (e) {
    dialog.showErrorBox(t("links.failed"), e.certificateProblem ? e.message : t("server.notFound", origin, e.message));
    return;
  }
  const { state: next, profile } = profiles.addProfile(state, { name: "", server: origin, certificate });
  saveProfiles(next);
  if (win && !win.isDestroyed()) replaceWindow(profile, url);
  else createWindow(profile, url);
}

// Files handed to the app (files.js, flowplan-desktop#11): Markdown is
// imported as new pages at once; images, PDFs and text open quick capture's
// window attached, with its target choice (the inbox first).
let fileQueue = [];
let fileTimer = null;
function takeFiles(paths) {
  fileQueue.push(...paths);
  clearTimeout(fileTimer);
  // macOS reports a drop of several files one by one.
  fileTimer = setTimeout(() => {
    const list = [...new Set(fileQueue)];
    fileQueue = [];
    if (ready) routeFiles(list);
    else pendingFiles.push(...list);
  }, 300);
}
const pendingFiles = [];
function routeFiles(list) {
  const { pages, capture: attach } = fileRules.routeFiles(list);
  if (pages.length) void importFiles(pages);
  if (!attach.length) return;
  if (!activeProfile()) return void dialog.showMessageBox({ type: "info", message: t("files.noProfile") });
  void capture?.share({ paths: attach });
}
function inspectFile(file) {
  const name = path.basename(file);
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { path: file, name, error: "type" };
    const buffer = Buffer.alloc(fileRules.HEAD_BYTES);
    const fd = fs.openSync(file, "r");
    let read = 0;
    try {
      read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    const head = buffer.subarray(0, read);
    const verdict = fileRules.classifyFile({ name, size: stat.size, head });
    return { path: file, name, size: stat.size, ...verdict };
  } catch {
    return { path: file, name, error: "missing" };
  }
}
// Markdown opened with the app: one new page per file, in the space of the
// inbox (or the first space), through the instance's import (a one-note
// Obsidian vault each, POST /api/import/source); the first new page opens.
let importing = false;
async function importFiles(paths) {
  if (importing || !paths.length) return;
  const profile = activeProfile();
  const parent = win && !win.isDestroyed() ? win : null;
  const box = (options) => (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
  if (!profile) return void box({ type: "info", message: t("files.noProfile") });
  const checked = paths.slice(0, fileRules.MAX_FILES).map(inspectFile);
  const accepted = checked.filter((f) => !f.error);
  const refused = checked.filter((f) => f.error);
  const refusedLines = refused.map((f) => `✕ ${f.name} – ${t(`files.refused.${f.error}`)}`);
  if (paths.length > fileRules.MAX_FILES) refusedLines.push(t("files.tooMany", fileRules.MAX_FILES));
  app.emit("flowplan-files", { accepted: accepted.map((f) => f.name), refused: refused.map((f) => [f.name, f.error]) });
  if (!accepted.length) return void box({ type: "warning", message: t("files.none"), detail: refusedLines.join("\n") });
  importing = true;
  parent?.setProgressBar(2);
  try {
    const files = accepted.map((f) => ({ ...f, bytes: fs.readFileSync(f.path) }));
    const api = apiFor(profile);
    const inbox = await api.inbox().catch(() => null);
    const boot = await api.bootstrap(inbox?.workspaceId);
    const workspaceId = inbox?.workspaceId || boot.workspace;
    const spaceId = (inbox && boot.pageSpaces.get(inbox.pageId)) || boot.spaces[0];
    const vault = require("./instance-api").zipStore(fileRules.vaultEntries(files));
    const result = await api.importPages(workspaceId, spaceId, vault);
    const url = pageAddress(profile.server, result.rootIds[0]);
    notify(t("files.done", accepted.length), [t("files.donePages"), ...refusedLines].join("\n"));
    app.emit("flowplan-files-done", { target: "pages", url });
    openFromNotification(profile.id, url);
  } catch (e) {
    const { messageFor } = require("./capture");
    dialog.showErrorBox(t("files.failed"), messageFor(e, { t, host: new URL(profile.server).host }));
  } finally {
    importing = false;
    parent?.setProgressBar(-1);
  }
}

// ---- Menus ----

// Profiles in the menu, the dock (macOS) and the jump list (Windows).
// ⌘⌥1–9 / Ctrl+Alt+1–9 (#12): macOS through the menu; Windows and Linux
// by the character typed (instance-views.js), so AltGr keeps typing.
function profileItems() {
  return state.profiles.map((p, i) => ({
    label: menuText(profiles.profileLabel(p)),
    type: "radio",
    checked: p.id === state.activeProfile,
    ...(railRules.shortcutAccelerator(i) && state.profiles.length > 1 ? { accelerator: railRules.shortcutAccelerator(i), registerAccelerator: isMac } : {}),
    click: () => switchProfile(p.id),
  }));
}
function profileMenu() {
  const items = profileItems();
  return [
    ...items,
    ...(items.length ? [{ type: "separator" }] : []),
    {
      id: "next-profile",
      label: t("menu.nextProfile"),
      accelerator: "CmdOrCtrl+Shift+P",
      enabled: state.profiles.length > 1,
      click: () => {
        const next = profiles.nextProfile(state);
        if (next) switchProfile(next.id);
      },
    },
    { id: "add-profile", label: t("menu.addProfile"), click: showAddProfile },
    { id: "manage-profiles", label: t("menu.manageProfiles"), click: showProfiles },
  ];
}
// Notifications in the app menu: on/off, "Do Not Disturb" for an hour or
// until tomorrow morning, and the active or all profiles.
function notificationMenu() {
  const { enabled, allProfiles, dnd, until } = notificationState();
  return [
    {
      id: "notifications-enabled",
      label: t("menu.notificationsShow"),
      type: "checkbox",
      checked: enabled,
      click: (item) => notifier?.setEnabled(item.checked),
    },
    {
      label: t("menu.doNotDisturb"),
      enabled,
      submenu: [
        ...(until ? [{ label: t("tray.dndUntil", until), enabled: false }, { type: "separator" }] : []),
        { id: "dnd-off", label: t("menu.dndOff"), type: "radio", checked: dnd === "off", click: () => notifier?.setDnd("off") },
        { id: "dnd-hour", label: t("menu.dndHour"), type: "radio", checked: dnd === "hour", click: () => notifier?.setDnd("hour") },
        { id: "dnd-tomorrow", label: t("menu.dndTomorrow"), type: "radio", checked: dnd === "tomorrow", click: () => notifier?.setDnd("tomorrow") },
      ],
    },
    {
      id: "notifications-all-profiles",
      label: t("menu.notificationsAllProfiles"),
      type: "checkbox",
      checked: allProfiles,
      enabled,
      click: (item) => notifier?.setAllProfiles(item.checked),
    },
  ];
}
function refreshProfileMenus() {
  if (!app.isReady()) return;
  buildMenu();
  if (isMac) app.dock?.setMenu(Menu.buildFromTemplate([...nativeShell.dockItems(), ...profileItems(), ...(state.profiles.length ? [{ type: "separator" }] : []), { label: t("menu.addProfile"), click: showAddProfile }]));
  // The jump list: recent pages (their flowplan://open links) and the
  // profiles (--profile=<id>); a running app gets either as second instance.
  nativeShell.applyJumpList(state.profiles.map((p) => ({ id: p.id, name: p.name, label: profiles.profileLabel(p) })));
}
// "Open Page in New Window": the page of the window in front.
function pageInNewWindow() {
  const from = frontWindow();
  if (!from) return;
  const profileId = windowProfile.get(from);
  const profile = profiles.findProfile(state, profileId);
  const url = profile && instancePageUrl(from.webContents.getURL(), profile.server);
  if (url) openPageWindow(profileId, url);
}
// "Nach Updates suchen …" – "Suche nach Updates …" (disabled) while a check
// runs, "Restart to Update" in its place once an update is ready (updates.js
// checkItem(); the tray the same).
function updateItem() {
  const item = updates.menuItem();
  if (!item) return null; // the Mac App Store version
  if (item.id === "restart") return { id: "restart-to-update", label: item.label, click: () => updates.restartToUpdate() };
  return { id: "check-updates", label: item.label, enabled: item.enabled, click: updates.checkForUpdatesNow };
}
// "Close" (⌘W, Ctrl+W) for the window in front. Quick capture, the search
// and "Heute" are put away as with Esc: closed, what is typed there would go.
function closeFront(w) {
  // On a Mac also a panel of the system.
  if (!w) return void (isMac && Menu.sendActionToFirstResponder("performClose:"));
  if (w === capture?.window()) return capture.hide();
  if (!desk?.putAway(w)) w.close();
}
function buildMenu() {
  const closeItem = { id: "close-window", label: t("menu.close"), accelerator: "CmdOrCtrl+W", click: (_item, w) => closeFront(w) };
  const nav = (fn) => () => {
    const w = frontWindow();
    if (w) fn(w.webContents);
  };
  const captureLabel = capture?.label() || "";
  const current = settings();
  const fileItems = [
    { id: "quick-capture", label: t("menu.quickCapture"), ...(captureLabel ? { accelerator: current.captureShortcut, registerAccelerator: false } : {}), click: () => capture?.show() },
    {
      // The global shortcut on or off (another one in the settings).
      id: "capture-shortcut",
      label: t("menu.captureShortcut", appSettings.shortcutLabel(current.captureShortcut || appSettings.DEFAULT_SHORTCUT)),
      type: "checkbox",
      checked: !!current.captureShortcut && capture?.status() === "ok",
      click: (item) => {
        try {
          changeSettings({ captureShortcut: item.checked ? current.captureShortcut || appSettings.DEFAULT_SHORTCUT : null });
        } catch (e) {
          buildMenu();
          notify(t("capture.title"), e.message);
        }
      },
    },
    { id: "page-window", label: t("menu.pageInNewWindow"), accelerator: "CmdOrCtrl+Shift+N", click: pageInNewWindow },
    // "Available offline" (#14): the page in front kept by the instance's
    // offline copy; enabled once its page says it keeps one.
    { id: "offline-keep", label: t("menu.offlineKeep"), type: "checkbox", enabled: false, click: (item) => offlineCopy?.toggleFront(item.checked) },
    { type: "separator" },
    {
      id: "print",
      label: t("menu.print"),
      accelerator: "CmdOrCtrl+P",
      click: () => {
        const w = frontWindow();
        if (w) printing.printPreview(w, { BrowserWindow, locale: app.getLocale(), title: t("print.preview") }).catch((e) => dialog.showErrorBox(t("print.failed"), e.message));
      },
    },
    {
      id: "save-pdf",
      label: t("menu.savePdf"),
      click: () => {
        const w = frontWindow();
        if (!w) return;
        printing
          .savePdf(w, { dialog, locale: app.getLocale(), title: t("menu.savePdf") })
          .then((file) => file && notify(t("print.saved"), t("print.savedShow", path.basename(file)), () => shell.showItemInFolder(file)))
          .catch((e) => dialog.showErrorBox(t("print.failed"), e.message));
      },
    },
  ];
  const template = [
    ...(isMac
      ? [
          {
            label: "Flowplan",
            submenu: [
              { id: "about", label: t("menu.about"), click: showAbout },
              ...(updateItem() ? [updateItem()] : []),
              { type: "separator" },
              { id: "settings", label: t("menu.settings"), accelerator: "Cmd+,", click: showSettings },
              { label: t("menu.profiles"), submenu: profileMenu() },
              { label: t("menu.notifications"), submenu: notificationMenu() },
              { type: "separator" },
              { role: "hide", label: t("menu.hide") },
              { role: "hideOthers", label: t("menu.hideOthers") },
              { role: "unhide", label: t("menu.unhide") },
              { type: "separator" },
              { role: "quit", label: t("menu.quitMac") },
            ],
          },
          { label: t("menu.file"), submenu: [...fileItems, { type: "separator" }, closeItem] },
        ]
      : [
          {
            label: t("menu.file"),
            submenu: [
              ...fileItems,
              { type: "separator" },
              { label: t("menu.profiles"), submenu: profileMenu() },
              { label: t("menu.notifications"), submenu: notificationMenu() },
              { id: "settings", label: t("menu.settings"), click: showSettings },
              ...(updateItem() ? [updateItem()] : []),
              { type: "separator" },
              { role: "quit", label: t("menu.quit") },
            ],
          },
        ]),
    {
      label: t("menu.edit"),
      submenu: [
        { role: "undo", label: t(isMac ? "menu.undoMac" : "menu.undo") },
        { role: "redo", label: t("menu.redo") },
        { type: "separator" },
        { role: "cut", label: t("menu.cut") },
        { role: "copy", label: t("menu.copy") },
        { role: "paste", label: t(isMac ? "menu.pasteMac" : "menu.paste") },
        { role: "pasteAndMatchStyle", label: t(isMac ? "menu.pasteAndMatchStyleMac" : "menu.pasteAndMatchStyle") },
        { role: "selectAll", label: t("menu.selectAll") },
        { type: "separator" },
        {
          label: t("context.spellingLanguages"),
          submenu: appSettings.SPELL_LANGUAGES.map((language) => ({
            id: `menu-spell-${language}`,
            label: t(`spelling.${language}`),
            type: "checkbox",
            checked: current.spellLanguages.includes(language),
            // Spell checking keeps one language at least.
            enabled: !(current.spellLanguages.length === 1 && current.spellLanguages[0] === language),
            click: () => setSpellLanguages(current.spellLanguages.includes(language) ? current.spellLanguages.filter((l) => l !== language) : [...current.spellLanguages, language]),
          })),
        },
      ],
    },
    {
      label: t("menu.view"),
      submenu: [
        { role: "reload", label: t("menu.reload") },
        { role: "forceReload", label: t("menu.forceReload") },
        { type: "separator" },
        // The shortcuts are shown but handled by preload.js and zoom.js
        // (by the character typed, and not when the page uses the key):
        // Electron's own did nothing on some Linux layouts (#980).
        { role: "resetZoom", label: t("menu.resetZoom"), registerAccelerator: false },
        { role: "zoomIn", label: t("menu.zoomIn"), registerAccelerator: false },
        { role: "zoomOut", label: t("menu.zoomOut"), registerAccelerator: false },
        { type: "separator" },
        { role: "togglefullscreen", label: t("menu.fullscreen") },
        // The developer tools of the window in front (Electron's own panel,
        // the app's windows only; no remote debugging port is opened). For
        // reports of a page that breaks: the Console shows what went wrong.
        { id: "dev-tools", role: "toggleDevTools", label: t("menu.devTools"), accelerator: isMac ? "Alt+Cmd+I" : "Ctrl+Shift+I" },
      ],
    },
    {
      label: t("menu.navigation"),
      submenu: [
        // The page's own back and forward (wireHistory); enabled when there
        // is a step. Alt+← does not move by words on Windows and Linux.
        {
          id: "history-back",
          label: t("menu.back"),
          accelerator: isMac ? "Cmd+[" : "Alt+Left",
          enabled: historyState(frontWindow()).back,
          click: () => historyCommand(frontWindow(), "back"),
        },
        {
          id: "history-forward",
          label: t("menu.forward"),
          accelerator: isMac ? "Cmd+]" : "Alt+Right",
          enabled: historyState(frontWindow()).forward,
          click: () => historyCommand(frontWindow(), "forward"),
        },
        {
          label: t("menu.home"),
          accelerator: "CmdOrCtrl+Shift+H",
          click: () => openServer(),
        },
        {
          label: t("menu.openInBrowser"),
          click: nav((w) => {
            const url = w.getURL();
            if (/^https?:/.test(url)) void shell.openExternal(url);
          }),
        },
      ],
    },
    {
      label: t("menu.window"),
      submenu: [
        { role: "minimize", label: t("menu.minimize") },
        { role: "zoom", label: t("menu.zoom") },
        { type: "separator" },
        { id: "window-page-window", label: t("menu.pageInNewWindow"), click: pageInNewWindow },
        ...(isMac ? [{ type: "separator" }, { role: "front", label: t("menu.front") }] : [closeItem]),
      ],
    },
    // Windows and Linux: "Über Flowplan" under Help (on a Mac in the app menu).
    ...(isMac ? [] : [{ label: t("menu.help"), submenu: [{ id: "about", label: t("menu.about"), click: showAbout }] }]),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---- Bridges ----

// The bridges (preload.js): every call is checked against the frame it comes
// from. Most channels answer only the app's own pages – the instance's pages,
// or anything injected there, cannot read or change the profiles or the
// settings. The few `instance` channels (notifications on/off, a word for
// the dictionary, a page of the instance in its own window, files the person
// dropped) answer only the main frame of a page of the instance whose
// profile owns the calling session – and check what they get again.
function fromOwnInstance(event) {
  const frame = event.senderFrame;
  if (!frame || frame.parent) return false;
  const owner = ownerOf(event.sender.session);
  return !!owner && instanceFrame(frame, owner.server);
}
// Incoming calls (flowplan#955, calls.js): the page's ring as a system
// notification with Accept / Decline while its window is not in front.
const rings = new Map(); // call id → { contents, note, timer, by }
function closeRing(call) {
  const entry = rings.get(call);
  if (!entry) return null;
  rings.delete(call);
  clearTimeout(entry.timer);
  try {
    entry.note?.close();
  } catch {}
  tray?.refresh();
  return entry;
}
function answerCall(call, accept) {
  const entry = closeRing(call);
  app.emit("flowplan-call-answer", { call, accept });
  if (!entry || entry.contents.isDestroyed()) return;
  if (accept) {
    const owner = BrowserWindow.fromWebContents(entry.contents);
    if (isMac) app.focus({ steal: true });
    if (owner && !owner.isDestroyed()) {
      if (owner.isMinimized()) owner.restore();
      owner.show();
      owner.focus();
    }
  }
  entry.contents.send("flowplan:call-answer", calls.answerDetail(call, accept));
}
// Zoom shortcuts from preload.js (#980): only the sender's own contents.
ipcMain.on("flowplan:zoom", (event, direction) => stepZoom(event.sender, direction));
// The instance's first contentful paint in the main window (preload.js,
// startup-marks.js), as the epoch time the page measured.
ipcMain.on("flowplan:first-paint", (event, at) => {
  if (win && !win.isDestroyed() && event.sender === win.webContents && fromOwnInstance(event)) {
    startup.mark("instance-paint", Number(at));
    app.emit("flowplan-first-paint", event.sender);
  }
});

// A call runs in a page of this instance, or ended there (call-mute.js).
ipcMain.on("flowplan:call-active", (event, on) => {
  if (!fromOwnInstance(event) || !callMute) return;
  const contents = event.sender;
  if (on === true && !contents.flowplanCallMuteWatched) {
    contents.flowplanCallMuteWatched = true;
    contents.once("destroyed", () => callMute?.setActive(contents, false));
    contents.on("did-start-navigation", (_e, _url, inPlace, mainFrame) => mainFrame && !inPlace && callMute?.setActive(contents, false));
  }
  callMute.setActive(contents, on === true);
});
ipcMain.on("flowplan:call-ring", (event, json) => {
  if (!fromOwnInstance(event)) return;
  const ring = calls.parseRing(json);
  if (!ring || rings.has(ring.call)) return;
  const owner = BrowserWindow.fromWebContents(event.sender);
  const focused = !!owner && !owner.isDestroyed() && owner.isFocused() && owner.isVisible() && !owner.isMinimized();
  const current = notificationRules.settingsOf(readConfig());
  if (!calls.shouldNotify(ring, { focused, quiet: notificationRules.isQuiet(current), enabled: current.enabled })) return;
  const texts = calls.ringTexts(ring, t);
  let note = null;
  if (Notification.isSupported()) {
    note =
      process.platform === "win32"
        ? new Notification({ toastXml: calls.toastXml(ring, texts) })
        : new Notification({
            title: texts.title,
            body: texts.body,
            timeoutType: "never",
            urgency: "critical",
            ...(isMac ? { actions: [{ type: "button", text: texts.accept }], closeButtonText: texts.decline } : {}),
          });
    // macOS: the button accepts, the close button declines; a click (and on
    // Linux the only way) brings the call's window with its own ring.
    note.on("action", () => answerCall(ring.call, true));
    note.on("click", () => (process.platform === "linux" ? answerCall(ring.call, true) : showRingWindow(ring.call)));
    if (isMac) note.on("close", () => rings.has(ring.call) && answerCall(ring.call, false));
    note.show();
  }
  rings.set(ring.call, { contents: event.sender, note, by: ring.by, timer: setTimeout(() => closeRing(ring.call), Math.max(0, calls.RING_MS - (Date.now() - ring.at))) });
  tray?.refresh();
  app.emit("flowplan-call-ring", { ring, texts, notified: !!note });
});
function showRingWindow(call) {
  const entry = rings.get(call);
  const owner = entry && !entry.contents.isDestroyed() ? BrowserWindow.fromWebContents(entry.contents) : null;
  if (isMac) app.focus({ steal: true });
  if (owner && !owner.isDestroyed()) {
    if (owner.isMinimized()) owner.restore();
    owner.show();
    owner.focus();
  }
  closeRing(call);
}
// `window`: channels of one window of the app (quick capture, the screen
// region overlay) answer only that window's own page.
function handle(channel, fn, { instance = false, window = null } = {}) {
  ipcMain.handle(channel, (event, ...args) => {
    const from = event.senderFrame?.url;
    const allowed = instance ? fromOwnInstance(event) : window ? fromWindow(event.sender, from, window(), defaultPagesDir) : isOwnPage(from, defaultPagesDir);
    if (!allowed) throw new Error(`${channel}: not available to ${from || "unknown frame"}`);
    return fn(event, ...args);
  });
}
const publicProfiles = () => ({
  profiles: state.profiles.map(({ id, name, server, certificate }) => ({
    id,
    name,
    server,
    certificate: certificate ? { fingerprint: certificate.fingerprint, subject: certificate.subject, validTo: certificate.validTo } : null,
    // The names of its custom headers – never their values (flowplan#860).
    headers: headersOf({ id }).map((header) => header.name),
    // Its rail tile (#12): the own choice (null: automatic) and how it looks now.
    tile: {
      initials: railRules.initials(name),
      own: railTiles().own(id),
      preview: railRules.tileOf({ own: railTiles().own(id), look: railTiles().look(id), initials: railRules.initials(name), hue: railRules.hueOf(id) }),
      automatic: railRules.tileOf({ look: railTiles().look(id), initials: railRules.initials(name), hue: railRules.hueOf(id) }),
    },
  })),
  tileColors: railRules.TILE_COLORS,
  active: state.activeProfile,
  headersEncrypted: !!headerStore()?.encrypted(),
});
// The rows of a header form (pages/headers-editor.js), checked again here;
// a row marked `keep` without a value keeps the saved one. A wrong row is
// refused with what is wrong (names only).
function headersFromForm(rows, saved = []) {
  const { headers, problems } = customHeaders.checkHeaders(Array.isArray(rows) ? rows.slice(0, 20) : [], saved);
  const index = problems.findIndex(Boolean);
  if (index >= 0) throw new Error(t(`headers.${problems[index]}`, String(rows[index]?.name ?? "").trim() || "–", customHeaders.MAX_HEADERS));
  return headers;
}
// The words of the app's own pages (strings.js, locales/*.json): asked by
// the preload, synchronously, before the page runs – the sandboxed page
// cannot read the catalogues itself. Nothing secret, but only the app's own
// pages get them.
ipcMain.on("flowplan:strings", (event) => {
  let value = null;
  try {
    if (isOwnPage(event.senderFrame?.url, defaultPagesDir)) value = strings.CATALOGUES;
  } catch {}
  event.returnValue = value;
});
handle("flowplan:get-server", () => server() || "");
handle("flowplan:get-profiles", () => publicProfiles());
handle("flowplan:add-profile", async (_event, input) => {
  const origin = normalizeServer(input?.server);
  const headers = headersFromForm(input?.headers);
  let certificate = null;
  try {
    certificate = await checkServerTrusting(origin, headers);
  } catch (e) {
    throw new Error(e.certificateProblem || e.proxyLogin ? e.message : t("server.notFound", origin, e.message));
  }
  if (state.profiles.length >= profiles.MAX_PROFILES) throw new Error(t("profiles.tooMany", profiles.MAX_PROFILES));
  const before = state.profiles.length;
  const { state: next, profile } = profiles.addProfile(state, { name: input?.name, server: origin, certificate });
  // Its headers before its window asks the instance.
  headerStore()?.set(profile.id, headers);
  // The first instance: once signed in, the setup's last step follows.
  writeConfig({ onboarding: onboarding.afterFirstProfile(readConfig(), before) });
  saveProfiles(next);
  replaceWindow(profile);
  return profile.id;
});
handle("flowplan:rename-profile", (_event, id, name) => {
  saveProfiles(profiles.renameProfile(state, String(id), name));
  return publicProfiles();
});
// "Eigene HTTP-Header" of a profile (pages/profiles.html, flowplan#860):
// saved – every later request of the profile's session takes them (the
// window loads the instance with them on "Zurück") – and the instance is
// asked with them: the answer says whether a proxy's sign-in still comes.
handle("flowplan:set-headers", async (_event, id, rows) => {
  const profile = profiles.findProfile(state, String(id));
  if (!profile) throw new Error(`unknown profile: ${id}`);
  const store = headerStore();
  if (!store) throw new Error(t("headers.failed"));
  store.set(profile.id, headersFromForm(rows, store.get(profile.id)));
  let check = null;
  try {
    await checkServer(profile.server, profile.certificate || null, store.get(profile.id));
  } catch (e) {
    check = e.message;
  }
  return { ...publicProfiles(), check };
});
// "Kachel" of a profile (pages/profiles.html, the instance rail #12): an
// emoji, a colour or an own image (made small by the page, checked again
// here); null: automatic again.
handle("flowplan:set-tile", (_event, id, choice) => {
  const profile = profiles.findProfile(state, String(id));
  if (!profile) throw new Error(`unknown profile: ${id}`);
  if (choice !== null && !railRules.cleanOwnTile(choice)) throw new Error(t("tile.invalid"));
  railTiles().setOwn(profile.id, choice);
  instanceViews?.push();
  return publicProfiles();
});
handle("flowplan:remove-profile", async (_event, id) => {
  await removeProfileAsk(String(id));
  return publicProfiles();
});
// "Zertifikat nicht mehr vertrauen" (pages/profiles.html): asked first, then
// the pin goes and the app restarts – only that drops the verdicts Chromium
// keeps for the certificate.
handle("flowplan:remove-certificate", async (_event, id) => {
  const profile = profiles.findProfile(state, String(id));
  if (!profile?.certificate) return publicProfiles();
  const options = {
    type: "warning",
    message: t("cert.unpinConfirm", new URL(profile.server).host),
    detail: t("cert.unpinDetail", profile.certificate.fingerprint),
    buttons: [t("cert.unpinRestart"), t("cert.cancel")],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const { response } = await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  if (response !== 0) return publicProfiles();
  saveProfiles(profiles.setCertificate(state, profile.id, null));
  restartForTrust();
  return publicProfiles();
});
handle("flowplan:switch-profile", (_event, id) => switchProfile(String(id)));
handle("flowplan:show-profiles", () => showProfiles());
handle("flowplan:new-profile", () => showAddProfile());
// `pressed`: "Erneut versuchen" itself. When it does not help, the page says
// so (askedAgain) as it comes anew.
const askedAgain = new WeakSet();
handle("flowplan:retry", async (event, pressed) => {
  // "Erneut versuchen" asks again about a certificate declined before.
  // Declined once more, nothing loads: the page stays as it is (false).
  if (await retryDeclinedCertificate()) return false;
  if (pressed === true) askedAgain.add(event.sender);
  // The page that did not come, in its own window (a page window, a view of
  // the rail); else the instance's start page.
  const waiting = waitingFor.get(event.sender);
  if (waiting && !waiting.w.isDestroyed() && sameOriginAs(waiting.url, waiting.origin())) void loadInstance(waiting.w, waiting.url).catch(() => {});
  else await openServer();
  return true;
});
// The offline page asks every few seconds whether Flowplan itself answers
// again (its health check, in the profile's own session with its certificate
// and headers) and goes on by itself then – after an update of the instance
// nobody has to press anything.
handle("flowplan:instance-up", async (event) => {
  const waiting = waitingFor.get(event.sender);
  const origin = waiting?.origin();
  if (!origin) return false;
  try {
    const response = await event.sender.session.fetch(`${origin}/api/health`, { cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(8000) });
    const data = await response.json().catch(() => null);
    return response.ok && classifyHealth({ status: response.status, contentType: response.headers.get("content-type") || "", data }) === "ok";
  } catch {
    return false;
  }
});
handle("flowplan:sign-in-paste", (_event, text) => signIn.paste(text));
handle("flowplan:sign-in-cancel", () => signIn.cancel());
// The latest stable version for the settings' button, while a beta is installed.
handle("flowplan:settings-get", () => (void updates.lookUpStable(), publicSettings()));
// Recording a new shortcut (shortcut-recording.js): the app's own global
// shortcuts pause meanwhile, so they can be pressed and recorded.
const shortcutRecording = createShortcutRecording({
  mac: isMac,
  label: (value) => appSettings.shortcutLabel(value),
  windowOf: (contents) => BrowserWindow.fromWebContents(contents),
  pause: () => {
    const s = settings();
    const own = [s.captureShortcut, s.switcherShortcut, s.callMuteShortcut, ...(s.captureActions || []).map((a) => a.shortcut)];
    for (const accelerator of own.filter(Boolean))
      try {
        if (globalShortcut.isRegistered(accelerator)) globalShortcut.unregister(accelerator);
      } catch {}
  },
  resume: () => {
    capture?.register();
    capture?.registerActions();
    desk?.register();
    const mute = settings().callMuteShortcut;
    callMute?.setAccelerator(null);
    callMute?.setAccelerator(mute);
  },
});
handle("flowplan:settings-record", (event, on) => shortcutRecording.set(event.sender, on === true));
handle("flowplan:settings-set", (_event, patch) => changeSettings(patch && typeof patch === "object" ? patch : {}));
handle("flowplan:check-updates", () => void (inStore || updates.checkForUpdatesNow()));
handle("flowplan:back-to-stable", () => backToStable(), { window: () => settingsWindow });
handle("flowplan:settings-restart-to-update", () => void updates.restartToUpdate(), { window: () => settingsWindow });
// Quick capture: only the capture window; capture.js checks what comes in.
const captureWindow = { window: () => capture?.window() };
const captured = (fn) => (event, ...args) => {
  if (!capture) throw new Error(t("capture.failed"));
  return fn(...args);
};
handle("flowplan:capture-info", captured((refresh) => capture.info({ refresh: refresh === true })), captureWindow);
handle("flowplan:capture-save", captured((input) => capture.save(input && typeof input === "object" ? input : {})), captureWindow);
handle("flowplan:capture-preview", captured((input) => capture.preview(input && typeof input === "object" ? input : {})), captureWindow);
handle("flowplan:capture-entries", captured((query) => capture.entries(String(query))), captureWindow);
handle("flowplan:capture-fields", captured((targetId) => capture.fields(String(targetId))), captureWindow);
handle("flowplan:capture-records", captured((input) => capture.records(input && typeof input === "object" ? input : {})), captureWindow);
handle("flowplan:capture-task", captured((targetId, on) => capture.rememberTask(String(targetId), on === true)), captureWindow);
handle("flowplan:capture-close", captured(() => capture.hide()), captureWindow);
handle("flowplan:capture-undo", captured((id) => capture.undo(String(id))), captureWindow);
handle("flowplan:capture-open", captured((id) => capture.open(String(id))), captureWindow);
handle("flowplan:capture-clipboard", captured(() => capture.fromClipboard()), captureWindow);
handle("flowplan:capture-link", captured((url) => capture.linkPreview(String(url))), captureWindow);
handle("flowplan:capture-screen", captured(() => capture.screenRegion()), captureWindow);
handle("flowplan:capture-microphone", captured(() => capture.microphone()), captureWindow);
handle("flowplan:capture-audio", captured((bytes, type, targetId) => capture.addAudio(bytes instanceof Uint8Array ? bytes : new Uint8Array(0), String(type), String(targetId))), captureWindow);
handle("flowplan:capture-drop", captured((paths) => capture.dropFiles(Array.isArray(paths) ? paths : [])), captureWindow);
handle("flowplan:capture-pick", captured(() => capture.pickFiles()), captureWindow);
handle("flowplan:capture-remove", captured((id) => capture.removeAttachment(String(id))), captureWindow);
handle("flowplan:capture-suggest", captured((input) => capture.suggest(input && typeof input === "object" ? input : {})), captureWindow);
handle("flowplan:capture-improve", captured((input) => capture.improve(input && typeof input === "object" ? input : {})), captureWindow);
handle("flowplan:capture-attention", captured(() => capture.attention()), captureWindow);
handle("flowplan:capture-copy", captured((id) => capture.copy(String(id))), captureWindow);
handle("flowplan:capture-discard", captured((id) => capture.discard(String(id))), captureWindow);
handle("flowplan:capture-retry", captured(() => capture.retryNow()), captureWindow);
// The privacy pages of System Settings (macOS): screen recording, microphone.
handle("flowplan:capture-open-settings", captured((what) => screenShots.openSettings(what === "microphone" ? "microphone" : "screen")), captureWindow);
// The screen picker of a call: only that window.
handle("flowplan:picker-done", (_event, id, sound) => screenPicker.answer(typeof id === "string" ? id : null, sound === true), { window: () => screenPicker.window() });
// The screen region overlay: only that window.
handle("flowplan:region-done", (_event, rect) => {
  const ok = rect === "all" || (rect && ["x", "y", "width", "height"].every((k) => Number.isFinite(rect[k])));
  screenShots.answer(ok ? (rect === "all" ? "all" : { x: rect.x, y: rect.y, width: rect.width, height: rect.height }) : null);
}, { window: () => screenShots.window() });
// The setup step and the hint (onboarding.js, hint.js).
handle("flowplan:setup-defaults", () => ({ ...publicSettings(), defaults: onboarding.setupDefaults() }));
handle("flowplan:setup-apply", (_event, choices) => changeSettings(onboarding.setupPatch(choices && typeof choices === "object" ? choices : {}, settings())));
handle("flowplan:setup-try", () => capture?.show());
handle("flowplan:setup-finish", () => {
  writeConfig({ onboarding: onboarding.setupFinished(readConfig()) });
  openServer();
});
handle("flowplan:hint-info", () => hint?.info() || {});
handle("flowplan:hint-action", (_event, id) => hint?.act(["try", "settings", "close"].includes(id) ? id : "close"));
handle("flowplan:settings-capture-targets", async () => {
  const profile = activeProfile();
  if (!profile) return { targets: [] };
  const raw = await apiFor(profile).captureTargets().catch(() => null);
  return raw ? require("./capture-targets").normalizeTargets(raw) : { targets: [] };
});
handle("flowplan:settings-capture-try", (_event, id) => {
  const action = settings().captureActions.find((a) => a.id === id);
  capture?.show(action ? require("./capture-actions").presetFor(action) : null);
});
handle("flowplan:settings-send-queue", async () => {
  const queueSent = (await capture?.sendNow()) ?? null;
  return { ...publicSettings(), queueSent };
});
// "Benachrichtigungen": the same three as in the menu (notificationMenu).
handle(
  "flowplan:settings-notifications",
  (_event, patch) => {
    if (typeof patch?.enabled === "boolean") notifier?.setEnabled(patch.enabled);
    if (typeof patch?.allProfiles === "boolean") notifier?.setAllProfiles(patch.allProfiles);
    if (["off", "hour", "tomorrow"].includes(patch?.dnd)) notifier?.setDnd(patch.dnd);
    return publicSettings();
  },
  { window: () => settingsWindow },
);
// The data folder: only the settings window asks (and picks).
handle("flowplan:data-folder-choose", () => (inStore ? publicSettings() : chooseDataFolder()), { window: () => settingsWindow });
handle("flowplan:data-folder-default", () => (inStore ? publicSettings() : defaultDataFolder()), { window: () => settingsWindow });
// The Mac's calendars: only the settings window asks.
handle("flowplan:calendars-view", () => deviceCalendars.view(), { window: () => settingsWindow });
handle("flowplan:calendars-access", () => deviceCalendars.requestAccess(), { window: () => settingsWindow });
handle("flowplan:calendars-set", (_event, patch) => deviceCalendars.set(patch && typeof patch === "object" ? patch : {}), { window: () => settingsWindow });
handle("flowplan:calendars-sync", async () => (await deviceCalendars.sync("manual"), deviceCalendars.view()), { window: () => settingsWindow });
handle("flowplan:calendars-privacy", () => void (isMac && shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars")), { window: () => settingsWindow });
// The update button and the "Was ist neu?" card: each page only its own.
handle("flowplan:update-state", (event) => updates.pageState(event.sender));
handle("flowplan:update-action", (event, id) => updates.act(String(id), event.sender));
handle("flowplan:update-size", (event, width, tip) => updates.resize(Number(width), event.sender, tip && typeof tip === "object" ? { width: Number(tip.width), height: Number(tip.height) } : null));
// The About window (about.js): only its own page; links by id, never an address.
const aboutOnly = { window: () => about?.window() };
handle("flowplan:about-info", () => aboutWindow().page.info(), aboutOnly);
handle("flowplan:about-server", () => aboutWindow().page.server(), aboutOnly);
handle("flowplan:about-open", (_event, id) => aboutWindow().page.open(String(id)), aboutOnly);
handle("flowplan:about-copy", () => aboutWindow().page.copy(), aboutOnly);
handle("flowplan:about-size", (_event, height) => aboutWindow().page.size(Number(height)), aboutOnly);
handle("flowplan:notifications-enabled", () => !!notifier && notifier.settings().enabled, { instance: true });
handle("flowplan:notifications-set-enabled", (_event, on) => !!notifier && notifier.setEnabled(on === true), { instance: true });
handle("flowplan:notifications-refresh", (event) => notifier?.refresh(ownerOf(event.sender.session)?.id), { instance: true });
// One test notification on this computer (flowplan#1241, notifier.js): a
// click leads back to the page that asked (its own instance only).
const noTest = { supported: false, shown: false, enabled: false };
handle("flowplan:notifications-test", (event) => (notifier ? notifier.test(ownerOf(event.sender.session)?.id, event.senderFrame?.url) : noTest), { instance: true });
// New mail while Flowplan is closed (mail-watch.js): only the main frame of
// the profile's own instance (fromOwnInstance), for that profile alone. The
// hand-over is checked field by field (mail-watch-rules.js cleanHandover);
// nothing handed over ever comes back – status() names accounts and states.
const mailProfile = (event) => {
  const profile = ownerOf(event.sender.session);
  if (!profile || !mailWatch) throw new Error("mail watch: not available");
  return profile;
};
handle("flowplan:mail-watch-status", (event, userId) => mailWatch.status(mailProfile(event), typeof userId === "string" ? userId.slice(0, 64) : ""), { instance: true });
handle("flowplan:mail-watch-enable", (event, payload) => mailWatch.enable(mailProfile(event), payload), { instance: true });
handle("flowplan:mail-watch-disable", (event, accountId) => mailWatch.disable(mailProfile(event), accountId), { instance: true });
handle("flowplan:mail-watch-reset", (event) => mailWatch.reset(mailProfile(event)), { instance: true });
handle("flowplan:mail-watch-active", (event, on) => void mailWatch.setActive(mailProfile(event), event.sender, on === true), { instance: true });
handle("flowplan:spelling-add-word", (event, word) => dictionaryWord(word) && event.sender.session.addWordToSpellCheckerDictionary(word), { instance: true });
handle("flowplan:open-window", (event, url) => void openPageWindow(ownerOf(event.sender.session)?.id, url), { instance: true });
// Cut, copy and paste from the editor's own right-click menu: one of three
// words, run as Chromium's edit command on the calling page itself – the
// same as the keys, so the page's own clipboard handlers run.
const EDIT_COMMANDS = new Set(["cut", "copy", "paste"]);
handle("flowplan:edit", (event, command) => EDIT_COMMANDS.has(command) && (event.sender[command](), true), { instance: true });
// "Desktop-Einstellungen öffnen" and the settings search of the web app
// (flowplan#1191): the app's settings window, at one of the known sections
// (settings.js cleanSection) – nothing is read or changed from the page.
handle("flowplan:open-app-settings", (_event, section) => void showSettings(appSettings.cleanSection(section)), { instance: true });
// "Passkey hinzufügen" → "Im Schlüsselbund (iCloud)": the instance's
// one-time link in the default browser (guards.js passkeyLinkUrl) – only its
// own /passkey-add, at most once every two seconds. true when it opened.
let passkeyLinkAt = 0;
async function openPasskeyLink(event, url) {
  if (!passkeyLinkOffered()) return false;
  const target = passkeyLinkUrl(url, ownerOf(event.sender.session)?.server);
  if (!target || Date.now() - passkeyLinkAt < 2000) return false;
  passkeyLinkAt = Date.now();
  try {
    await shell.openExternal(target);
    return true;
  } catch {
    const options = { type: "warning", message: t("passkey.browserFailed"), detail: t("passkey.browserFailedDetail") };
    void (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).catch(() => {});
    return false;
  }
}
handle("flowplan:add-passkey-in-browser", (event, url) => openPasskeyLink(event, url), { instance: true });
// The page loads itself again past an outdated copy (#182, web-cache.js):
// the HTTP and code cache of its own session go first – nothing else.
const clearAllowed = webCache.createLimiter();
handle("flowplan:clear-cache", (event) => (clearAllowed(event.sender.session) ? webCache.clearWebCache(event.sender.session) : false), { instance: true });
handle("flowplan:drop-files", (event, paths) => void takeFiles(fileRules.droppedPaths(paths)), { instance: true });
// System audio for meeting notes (#199, system-audio.js): the instance's
// main frame arms the next getDisplayMedia() of its own window. On a Mac
// without the screen recording permission the page hears why, and System
// Settings opens at that page. Arming ends with the page (a navigation, the
// window closed).
const armWatched = new WeakSet();
function armSystemAudio(event) {
  const owner = ownerOf(event.sender.session);
  const frame = event.senderFrame;
  if (!systemAudio.mayArm({ frameUrl: frame?.url, isMainFrame: !!frame && !frame.parent, origin: owner?.server }, isInstancePage)) return { ok: false, reason: "origin" };
  const capability = systemAudioCapability();
  const screenVerdict = capability.platform === "darwin" ? screenPermissionVerdict(systemPreferences.getMediaAccessStatus("screen")) : "ok";
  const verdict = systemAudio.armVerdict(capability, { screenVerdict });
  if (verdict.ok) {
    const id = event.sender.id;
    systemAudio.arming.arm(id);
    if (!armWatched.has(event.sender)) {
      armWatched.add(event.sender);
      event.sender.once("destroyed", () => systemAudio.arming.clear(id));
      event.sender.on("did-navigate", () => systemAudio.arming.clear(id));
    }
  } else if (verdict.reason === "permission") {
    screenShots.openSettings("screen");
    notify(t("systemAudio.permissionTitle"), t("systemAudio.permission"));
  }
  app.emit("flowplan-system-audio-arm", verdict);
  return verdict;
}
handle("flowplan:system-audio-arm", (event) => armSystemAudio(event), { instance: true });
ipcMain.on("flowplan:system-audio", (event) => {
  let value = null;
  try {
    if (fromOwnInstance(event)) value = systemAudioCapability();
  } catch {}
  event.returnValue = value;
});
handle("flowplan:history-state", (event, back, forward) => void (historyStates.set(event.sender, { back: back === true, forward: forward === true }), refreshHistoryMenu()), { instance: true });
// "Available offline" (#14, offline-copy.js): the instance's page reports
// its offline copy and asks which pages the app wants kept, within the limit.
// The instance rail's tile (#12, instance-views.js): the workspace's look,
// the call and do-not-disturb of the signed-in person, from the instance's
// own top frame.
handle("flowplan:identity-report", (event, value) => !!instanceViews?.identity(ownerOf(event.sender.session), value, event.sender, primaryContents.has(event.sender)), { instance: true });
handle("flowplan:offline-report", (event, value) => !!offlineCopy?.report(ownerOf(event.sender.session), value), { instance: true });
handle("flowplan:offline-pages", (event) => offlineCopy?.pages(ownerOf(event.sender.session)) ?? { version: 1, limit: 0, pages: [] }, { instance: true });
// Apple's on-device model: whether the bridge exists (asked by the preload,
// synchronously, before the page runs), then its calls – the instance's
// main frame only, every request checked again (device-ai-rules.js).
// This computer's clock for the web app's "Automatic" (flowplan#1276,
// window.FlowplanDesktop.hours24): only the main frame of the calling
// session's own instance; that page hears later changes ("flowplan:clock").
ipcMain.on("flowplan:clock", (event) => {
  let value = null;
  try {
    if (fromOwnInstance(event)) {
      value = deviceClock();
      clockPages.add(event.sender);
    }
  } catch {}
  event.returnValue = value;
});
ipcMain.on("flowplan:ai-present", (event) => {
  event.returnValue = fromOwnInstance(event) && aiEnabled();
});
// "Im Marketplace veröffentlichen …" (marketplace-window.js): the instance's
// main frame arms its window's next window.open to its marketplace –
// synchronously, so it is armed before the page calls window.open.
const marketplaceWatched = new WeakSet();
ipcMain.on("flowplan:marketplace-arm", (event, value) => {
  let ok = false;
  try {
    const owner = fromOwnInstance(event) ? ownerOf(event.sender.session) : null;
    const target = owner ? marketplace.marketplaceOrigin(value, owner.server) : null;
    if (target) {
      const contents = event.sender;
      ok = marketplaceArming.arm(contents.id, target);
      if (!marketplaceWatched.has(contents)) {
        marketplaceWatched.add(contents);
        contents.once("destroyed", () => marketplaceArming.clear(contents.id));
        contents.on("did-navigate", () => marketplaceArming.clear(contents.id));
      }
    }
  } catch {}
  event.returnValue = ok;
});
// The device key of the calling page's profile (device-key.js): asked by
// the preload, synchronously, before the page runs – only the main frame of
// the profile's own instance gets it.
ipcMain.on("flowplan:device-key", (event) => {
  let key = null;
  try {
    const owner = fromOwnInstance(event) ? ownerOf(event.sender.session) : null;
    if (owner && app.isReady()) key = deviceKeys().get(owner.id);
  } catch {}
  event.returnValue = key;
});
// Touch ID for the mail vault (touch-id.js): only the main frame of the
// profile's own instance, for its own profile. Errors lose their code on the
// way to the page, so every answer is { ok: true, value } or { ok: false, error }.
ipcMain.on("flowplan:touch-id-present", (event) => {
  event.returnValue = fromOwnInstance(event) && app.isReady() && touchId().present;
});
const touchIdAnswer = async (event, work) => {
  const profile = ownerOf(event.sender.session);
  if (!profile) return { ok: false, error: "refused" };
  try {
    return { ok: true, value: await work(profile.id) };
  } catch (error) {
    return { ok: false, error: touchIdRules.CODES.includes(error?.code) ? error.code : "failed" };
  }
};
handle("flowplan:touch-id-status", (event) => touchIdAnswer(event, (id) => touchId().status(id)), { instance: true });
handle("flowplan:touch-id-save", (event, slot, secret) => touchIdAnswer(event, (id) => touchId().save(id, slot, secret)), { instance: true });
handle("flowplan:touch-id-read", (event, slot) => touchIdAnswer(event, (id) => touchId().read(id, slot)), { instance: true });
handle("flowplan:touch-id-remove", (event, slot) => touchIdAnswer(event, (id) => touchId().remove(id, slot)), { instance: true });
handle("flowplan:ai-availability", async () => ({ value: await aiAvailability() }), { instance: true });
handle("flowplan:ai-generate", (event, input) => aiRequest(event, "generate", input), { instance: true });
handle("flowplan:ai-stream", (event, input) => aiRequest(event, "stream", input), { instance: true });
handle("flowplan:ai-cancel", (event, id) => void aiInstance?.cancel(String(event.sender.id), String(id ?? "")), { instance: true });
// The settings page: is the helper there, is it on, what does it say.
handle("flowplan:ai-status", async () => ({ supported: !!aiHelper, enabled: settings().deviceAi, availability: aiEnabled() ? await aiAvailability() : null }));

// ---- Start ----

// The data folder first (data-folder.js, #7): app.setPath("userData") –
// which only counts before `ready` – names the folder of this start. A move
// the settings asked for makes this start the mover (data-mover.js): under
// the old folder's lock, with Chromium in a throwaway folder, it shows the
// progress, copies, and restarts the app into the folder the file names then.
let dataStart;
const fallbackDataStart = () => {
  const dir = app.getPath("userData");
  return { abort: false, move: null, dir, defaultDir: dir, file: dataFolder.locationFile({ defaultDir: dir, env: process.env }), location: { path: null, pending: null, cleanup: null, notice: null, scratch: null }, missing: null, notice: null, scratch: null };
};
try {
  // The Mac App Store version keeps its data in its container.
  dataStart = inStore ? fallbackDataStart() : dataFolder.start({ app, fs });
} catch (error) {
  console.warn(`data folder: ${error.message}`);
  dataStart = fallbackDataStart();
}
let mover = null;
if (dataStart.move) {
  const move = dataStart.move;
  try {
    mover = dataFolder.beginMove({ app, move, defaultDir: dataStart.defaultDir, fs, tmpdir: os.tmpdir() });
    if (mover.abort) dataStart = { ...dataStart, abort: true };
  } catch (error) {
    // No throwaway folder (the temporary folder full or not writable): the
    // move is given up and said so; this start uses the old folder.
    console.warn(`data folder: ${error.message}`);
    mover = null;
    try {
      dataFolder.writeLocation(dataStart.file, { ...dataFolder.readLocation(dataStart.file, { fs }), pending: null }, { fs });
      dataStart = { ...dataFolder.start({ app, fs }), notice: { kind: "move-failed", reason: "copy", dir: move.to } };
    } catch (again) {
      console.warn(`data folder: ${again.message}`);
      dataStart = { ...fallbackDataStart(), abort: true };
    }
  }
}

if (mover && !mover.abort) runMover({ electron: require("electron"), fs, dataFolder, strings, move: dataStart.move, file: dataStart.file, scratch: mover.scratch, pagesDir: defaultPagesDir });
else if (dataStart.abort || !app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_event, argv, workingDirectory) => {
    signIn.secondInstance(argv);
    // flowplan://open… links and files ("Open with", the taskbar icon).
    const links = deepLinks.linksFromArgs(argv);
    for (const link of links) handleLink(link);
    const files = fileRules.filesFromArgs(argv, { cwd: workingDirectory, skip: [process.execPath] });
    if (files.length) takeFiles(files);
    // --profile=<id> from the jump list or a script: a saved profile only.
    const wanted = profiles.profileFromArgs(state, argv);
    if (wanted) return switchProfile(wanted.id);
    if (links.length || files.length) return;
    showMainWindow();
  });
  // macOS delivers links and files as events, also before the app is ready.
  app.on("open-url", (event, link) => {
    if (calls.parseAnswerLink(link)) {
      event.preventDefault();
      return handleLink(link);
    }
    if (!["open", "share"].includes(deepLinks.parseLink(link)?.kind)) return;
    event.preventDefault();
    handleLink(link);
  });
  app.on("open-file", (event, file) => {
    event.preventDefault();
    takeFiles([file]);
  });
  // The instance shows its desktop sign-in (passkeys, SSO in the browser).
  app.userAgentFallback = `${app.userAgentFallback} FlowplanDesktop/${app.getVersion()}`;
  // Windows shows notifications only for an app with this id (the installer
  // gives the shortcut the same).
  if (process.platform === "win32") app.setAppUserModelId(startMenu.APP_ID);
  app.whenReady().then(async () => {
    startup.mark("ready");
    // The Windows ZIP has no such shortcut: it makes one itself (flowplan#1241,
    // start-menu.js), after the start so it never holds it up.
    if (process.platform === "win32" && app.isPackaged && updates.installKind() === "portable")
      setTimeout(() => startMenu.apply({ shell, installed: (target) => updates.windowsInstalled(target) }), 5000);
    strings.setLocale(strings.systemLocale(app.getLocale(), app.getPreferredSystemLanguages()));
    // The chosen data folder is not there: asked first (retry, the default
    // folder this time, or quit).
    if (dataStart.missing && !(await askMissingDataFolder())) return;
    // An update downloaded but not installed yet (Windows setup, AppImage):
    // installed first, in a small start window – the app quits for it
    // (updates.js). Otherwise nothing waits here.
    if (await updates.installAtStart({ readConfig, writeConfig, betaUpdates: () => settings().betaUpdates })) return;
    // Touch ID for passkeys in the window (#356, sign-in.js): only a Mac
    // build with the keychain entitlement (build/update.json "touchID"),
    // before any session is prepared or window opened.
    enableTouchId({ app, info: updates.buildInfo(), promptReason: t("passkey.touchIdReason") });
    // A single address of an older version becomes the first profile.
    const config = readConfig();
    state = profiles.loadProfiles(config);
    const wanted = profiles.profileFromArgs(state, process.argv);
    if (wanted) state = { ...state, activeProfile: wanted.id };
    if (state.profiles.length && (!Array.isArray(config.profiles) || wanted)) writeConfig(profiles.toConfig(state));
    prepareSession(session.defaultSession);
    // A faster start (#15): the connection to the instance is being opened
    // while the rest of the app sets itself up.
    if (!webCache.clearOnStart(config, app.getVersion())) nativeShell.preconnect(activeProfile());
    webCacheReady = clearWebCachesOnStart().catch(() => {});
    notifier = setupNotifier({
      gate: (profile, fresh, quiet) => (desk ? desk.gate(profile, fresh, quiet) : quiet.server || quiet.app ? [] : fresh),
      decorate: (profile, item) => desk?.decorate(profile, item),
      learn: (profile, found) => desk?.learn(profile.id, found),
      getState: () => state,
      sessionFor,
      readConfig,
      writeConfig,
      t,
      open: openFromNotification,
      focusedProfile,
      getWindow: () => win,
      changed: () => {
        refreshProfileMenus();
        showSettingsChange();
      },
      extraBadge: () => mailWatch?.unreadTotal() || 0,
    });
    offlineCopy = setupOfflineCopy({
      readConfig,
      writeConfig,
      settings,
      isOnline: () => net.isOnline(),
      getMenu: () => Menu.getApplicationMenu(),
      frontContents: () => {
        const w = frontWindow();
        const profile = w && profiles.findProfile(state, windowProfile.get(w));
        return profile && !w.isDestroyed() ? { contents: w.webContents, profile } : null;
      },
    });
    instanceViews = setupInstanceViews({
      app,
      BrowserWindow,
      ipcMain,
      Menu,
      dialog,
      net,
      t,
      locale: strings.locale,
      pagesDir: defaultPagesDir,
      dark: () => nativeTheme.shouldUseDarkColors,
      getState: () => state,
      settings,
      sessionFor,
      makeView,
      wire: (host, profile) => {
        windowProfile.set(host, profile.id);
        wireWindow(host, profile.id, { primary: true });
      },
      load: (host, profile, target) => void loadInstance(host, offlineCopy.startUrl(profile, target && sameOriginAs(target, profile.server) ? target : nativeShell.startAddress(profile))),
      activate: (profile, frame) => {
        winProfile = profile.id;
        windowProfile.set(frame, profile.id);
        if (state.activeProfile !== profile.id) saveProfiles({ ...state, activeProfile: profile.id });
        notifier?.refresh(profile.id);
        void personClock.report(profile).finally(() => personClock.refresh(profile));
      },
      switchTo: switchProfile,
      reorder: (next) => saveProfiles(next),
      showProfiles: (id) => showProfiles(id),
      showSettings: (section) => showSettings(section),
      showAddProfile,
      unreadOf: (id) => notifier?.unreadOf(id),
      watched: (id) => !!notifier?.watches(id),
      mainWindow: () => win,
      rebuild: () => {
        if (win && !win.isDestroyed()) replaceWindow(activeProfile());
      },
      timeScale: () => railRules.timeScale(),
      tiles: railTiles(),
      failing: (id) => notifier?.failing?.(id) === true,
    });
    app.on("flowplan-badge", () => instanceViews?.push());
    callMute = createCallMute({ globalShortcut, onStatus: (status) => app.emit("flowplan-call-mute", { status }) });
    callMute.setAccelerator(settings().callMuteShortcut);
    capture = setupCapture({
      t,
      locale: strings.locale,
      // The person's clock (flowplan#1276): chips, the list, the preview.
      hours24: (profile) => personClock.hours24For(profile),
      preload,
      settings,
      activeProfile,
      profileById: (id) => profiles.findProfile(state, id),
      api: apiFor,
      isOnline: () => net.isOnline(),
      notify,
      saved: () => tray?.refresh({ reload: true }),
      changed: () => tray?.refresh(),
      store: createCaptureStore({ dir: path.join(app.getPath("userData"), "capture"), cipher: captureCipher() }),
      open: (profileId, url) => openFromNotification(profileId, url),
      readConfig,
      writeConfig,
      // The first capture: the hint is not needed any more.
      used: () => {
        const config = readConfig();
        if (!onboarding.stateOf(config).captureUsed) writeConfig({ onboarding: onboarding.captureUsed(config) });
        hint?.close();
      },
      // Apple's model for the AI suggestion, when this Mac has it and it is on.
      deviceAi: () => aiService(),
      screen: screenShots,
      inspectFile,
      fileRules,
      prepareSession: (ses) => {
        preparedSessions.add(ses);
        ses.setSpellCheckerLanguages?.(settings().spellLanguages);
      },
      isOwnPage: (url) => isOwnPage(url, defaultPagesDir),
      // Spelling suggestions in the capture window too.
      decorate: (w) => contextMenu.attach(w, { t, dev: !app.isPackaged, settings, setSpellLanguages, origin: () => undefined, openWindow: () => {}, openExternal: (url) => void shell.openExternal(url) }),
    });
    desk = setupDesk({
      t,
      locale: strings.locale,
      handle,
      settings,
      profiles: () => state.profiles,
      activeProfile,
      profileName: (p) => profiles.profileLabel(p),
      apiFor,
      open: openFromNotification,
      openWindow: (profileId, url) => void openPageWindow(profileId, url),
      switchProfile,
      showSettings,
      capture: () => capture,
      readConfig,
      writeConfig,
      refreshNotifications: (id) => notifier?.refresh(id),
      showNotification: (id, items) => notifier?.showAgain(id, items),
      notify,
      appQuiet: () => !!notifier?.quietNow(),
      trayBounds: () => tray?.bounds(),
      changed: () => tray?.refresh({ reload: true }),
      hours24: (profile) => personClock.hours24For(profile),
    });
    deviceCalendars.start();
    hint = setupHint({
      getWindow: () => win,
      locale: strings.locale,
      shortcutLabel: () => capture?.label() || "",
      focusPage: (w) => pageContents(w).focus(),
      act: (id) => {
        writeConfig({ onboarding: onboarding.hintDismissed(readConfig()) });
        app.emit("flowplan-hint-action", id);
        if (id === "try") capture?.show();
        if (id === "settings") showSettings();
      },
    });
    tray = setupTray({
      t,
      data: () => ({
        unread: notifier?.unreadTotal() || 0,
        profiles: state.profiles.map((p) => ({ id: p.id, label: profiles.profileLabel(p) })),
        active: state.activeProfile,
        captureLabel: capture?.label() ? settings().captureShortcut : "",
        todayWindow: settings().todayWindow,
        search: !!desk,
        searchLabel: desk?.label() ? settings().switcherShortcut : "",
        updateReady: updates.status().phase === "ready" ? updates.status().version || " " : null,
        // "Nach Updates suchen …" (disabled while a check runs).
        updateCheck: updates.menuItem()?.id === "check" ? updates.menuItem() : null,
        hours24: activeClock(),
        capture: capture?.trayData(),
        ring: (() => {
          const [call, entry] = [...rings.entries()][0] || [];
          return call ? { call, by: entry.by } : null;
        })(),
      }),
      loadStatus: () => {
        const profile = activeProfile();
        return profile ? apiFor(profile).chatStatus() : Promise.resolve(null);
      },
      loadTasks: () => {
        const profile = activeProfile();
        if (!profile) return Promise.reject(Object.assign(new Error("no-profile"), { kind: "no-profile" }));
        return apiFor(profile).todayTasks();
      },
      actions: {
        capture: () => capture.show(),
        openTask: (task) => openFromNotification(state.activeProfile, pageAddress(server(), task.pageId, task.rowId)),
        openTasks: () => openFromNotification(state.activeProfile, `${server()}/#tasks`),
        openInbox: () => openFromNotification(state.activeProfile, `${server()}/#inbox`),
        open: () => showMainWindow(),
        profile: (id) => switchProfile(id),
        update: () => updates.restartToUpdate(),
        checkUpdates: () => updates.checkForUpdatesNow(),
        settings: showSettings,
        quit: () => app.quit(),
        openCaptured: (id) => {
          const entry = capture?.trayData().history.find((e) => e.id === id);
          if (entry?.open) capture.open(id);
          else capture?.show();
        },
        sendQueue: () => capture?.retryNow(),
        answerCall: (call, accept) => answerCall(call, accept),
        todayWindow: () => desk?.showToday(),
        search: () => desk?.showSwitcher(),
      },
      todayWindow: () => settings().todayWindow,
    });
    app.on("flowplan-badge", () => tray?.refresh());
    capture.register();
    capture.registerActions();
    capture.start(state.profiles.map((p) => p.id));
    const current = settings();
    mailWatch = setupMailWatch({
      app,
      Notification,
      powerMonitor,
      userData: app.getPath("userData"),
      cipher: captureCipher(),
      t,
      findProfile: (id) => profiles.findProfile(state, id),
      open: openFromNotification,
      gate: async (profile) => {
        try {
          return mailWatchRules.gateOf(await apiFor(profile).chatStatusRaw());
        } catch (error) {
          return error?.kind === "signed-out" ? { silenced: false, userId: null, signedOut: true } : null;
        }
      },
      appQuiet: () => !!notifier?.quietNow(),
      systemQuiet: () => !!desk?.systemDnd?.(),
      changed: () => {
        notifier?.applyBadge();
        if (!isMac) tray?.apply(trayWanted());
      },
    });
    mailWatch.start();
    tray.apply(trayWanted());
    // A shortcut another app holds: said once, without stopping anything.
    if (capture.status() === "conflict") notify(t("capture.title"), t("settings.shortcutTaken", appSettings.shortcutLabel(current.captureShortcut)));
    desk.start();
    if (desk.status() === "conflict") notify(t("switcher.title"), t("settings.shortcutTaken", appSettings.shortcutLabel(current.switcherShortcut)));
    // Launch at login follows the setting (the file or login item may have
    // been removed by hand: written again at every start).
    if (current.launchAtLogin) applyLoginItem(current);
    refreshProfileMenus();
    // Started hidden at login: macOS keeps only the Dock (and menu bar)
    // icon; Windows and Linux with the tray icon no window, without it a
    // minimised one.
    const hidden = current.launchAtLogin && current.startHidden && autostart.startsHidden(process.argv, isMac ? app.getLoginItemSettings() : {});
    if (!hidden || (!isMac && !trayWanted())) createWindow(undefined, undefined, { hidden });
    // People from before quick capture had its window: one small hint.
    // Shown a moment after the window is there (not while starting hidden).
    if (onboarding.showHint(readConfig(), current) && capture.status() === "ok" && win) {
      const target = win;
      const later = () =>
        setTimeout(() => {
          if (!onboarding.showHint(readConfig(), settings()) || win !== target || target.isDestroyed() || !target.isVisible()) return;
          writeConfig({ onboarding: { ...onboarding.stateOf(readConfig()), hintShown: true } });
          hint.show();
        }, Number(process.env.FLOWPLAN_HINT_DELAY) || 4000);
      if (target.isVisible()) later();
      else target.once("show", later);
    }
    handoff.ready();
    notifier.start();
    // The device's clock to every profile's instance, and each person's
    // time format (flowplan#1276); older instances: nothing changes.
    knownDeviceClock = deviceClock();
    for (const p of state.profiles) void personClock.report(p).finally(() => personClock.refresh(p));
    if (isMac)
      for (const name of ["AppleTimePreferencesDidChangeNotification", "AppleLanguagePreferencesDidChangeNotification"])
        try {
          systemPreferences.subscribeNotification(name, () => checkDeviceClock());
        } catch {}
    signIn.ready();
    updates.setupUpdates({
      // The window itself – with the rail, the frame (not its view in front):
      // the button and the card are views over its content.
      getWindow: () => {
        const w = frontWindow();
        return w?.ownerWindow || w;
      },
      // The page that keeps the keyboard beside the button and the card:
      // with the rail, the view in front.
      pageContents,
      // The room the button takes, for the pages of its window (window-chrome.js insetRight).
      cornerInset: (w, inset) => nativeShell.setCornerInset(w, inset),
      // Left of the overlay's window buttons (Windows and Linux, flowplan#1374).
      controlsRoom: (w) => nativeShell.controlsRoom(w),
      // In the page's top bar, also below a notice above it.
      topBarTop: (contents) => nativeShell.topBarTop(contents),
      changed: () => (buildMenu(), tray?.refresh()),
      notesLevel: () => settings().updateNotes,
      betaUpdates: () => settings().betaUpdates,
      setBeta: (on) => changeSettings({ betaUpdates: on }),
      // "Zur stabilen Version zurück": its progress on the settings page.
      stableChanged: (status) => settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.webContents.send("flowplan:stable-status", status),
      notify,
      readConfig,
      writeConfig,
      closeWindows: closeWindowsForUpdate,
      reopen: reopenAfterUpdate,
    });
    ready = true;
    afterDataStart();
    // Links and files that came with the start.
    for (const link of [...deepLinks.linksFromArgs(process.argv), ...pendingLinks.splice(0)]) handleLink(link);
    const startFiles = [...fileRules.filesFromArgs(process.argv, { cwd: process.cwd(), skip: [process.execPath] }), ...pendingFiles.splice(0)];
    if (startFiles.length) takeFiles(startFiles);
    app.on("activate", () => {
      if (!win || win.isDestroyed()) createWindow();
    });
    // The update button follows the window in front.
    app.on("browser-window-focus", () => {
      updates.refresh();
      // The system's clock or the person's time format may have changed.
      checkDeviceClock();
      const current = activeProfile();
      if (current) void personClock.report(current).finally(() => personClock.refresh(current));
      // Back at the computer: today's tasks may have changed.
      tray?.refresh({ reload: "soft" });
    });
  });
  app.on("before-quit", () => {
    quitting = true;
  });
  app.on("will-quit", () => {
    callMute?.stop();
    capture?.dispose();
    desk?.dispose();
    screenShots.dispose();
    globalShortcut.unregisterAll();
    aiInstance?.stop();
    deviceCalendars.stop();
    mailWatch?.stop();
  });
  app.on("window-all-closed", () => {
    // Windows and Linux: closing the last window quits – unless the tray
    // icon keeps the app (and its notifications and quick capture) running.
    // Not while the windows close for "Restart to Update" (updates.js).
    if (!isMac && !tray?.active() && !closingForUpdate) app.quit();
  });
}
process.on("unhandledRejection", (error) => {
  if (app.isReady())
    dialog.showErrorBox("Flowplan", String(error?.message || error));
});
