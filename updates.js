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
// Nothing pops up in the middle of work – like Discord's updater: no
// dialog, no toast, no window that takes the focus. Downloads run silently in
// the background; their progress shows on the Dock icon or taskbar button
// alone. Once an update is ready (or, where the app cannot replace itself,
// once a new version is there to download by hand) a small green "Update"
// button with a download arrow appears in the top right corner of the window
// (pages/update-button.html, a WebContentsView over the window's content –
// the window has the system's title bar – that never takes the focus by
// itself; its tooltip names the version). A click restarts and installs at
// once – unless a page of the instance still has unsaved work (its
// beforeunload: the editor saving, an upload, a drawing syncing; main.js
// closes the windows first and stops at the first that refuses) – or, for a
// version to download by hand, opens the download. The app menu and the tray
// keep "Restart to Update". A check from the menu, the tray or the settings
// answers in a small pill at the place of the button (pill(), the same view,
// never takes the focus, role=status): "Suche nach Updates …" with a spinner,
// then "Du hast die neueste Version (1.5.0)" for three seconds, or the
// download as a ring around the arrow in the button's place (its progress –
// percentage and megabytes – in a small tip on hover, keyboard focus or a
// click, tip(), and read out) turning into the green button, or a version to
// download by hand with a link, or "Keine Verbindung zum Update-Server" with
// "Erneut" for eight seconds. Only without a window to be seen (closed to
// the tray, minimised) the answer still comes as a system notification
// (notice()). Automatic checks
// say nothing. While a check runs the menu item reads "Suche nach Updates …"
// and is disabled; once an update is ready it is "Restart to Update" (main.js,
// tray.js).
//
// At the start (Windows setup, Linux AppImage): an update that was downloaded
// but not installed (the app was killed, the computer shut down) is installed
// first, in a small frameless start window with the Flowplan mark
// (pages/update-splash.html, "Wird aktualisiert …"), and the new version
// opens with the same window ("Startet …") until its own window is there.
// Without such an update the start is as before – no start window, the check
// runs in the background 15 seconds later.
//
// "Was ist neu?" (#223): the release notes of every version between the
// installed one and the new one come with the update (release-notes.js, from
// the release feed the updater reads anyway) and are kept with it in
// config.json (`updatePending`). After the first start of the new version
// they show once in a small, calm card in the corner of the window
// (pages/whats-new.html, no focus taken), as "Neuigkeiten nach Updates" in
// the settings says (settings.js): all, only breaking changes, never.
//
// reduce(), button(), notice(), splashAtStart() and notesAfterUpdate() decide
// – plain functions, run by test/security.mjs and test/features.mjs with
// Node alone.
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
//
// Betas ("Beta-Versionen erhalten" in the settings, `betaUpdates`): the
// release workflow publishes 1.5.0-beta.1 and so on as GitHub
// pre-releases. electron-updater sees them only with `allowPrerelease`,
// which is set from the setting alone – never from the installed version
// (electron-updater would turn it on by itself for an installed beta) – and
// `allowDowngrade` stays off: switched off on a beta, the beta stays until
// the next release (1.5.0 > 1.5.0-beta.2) replaces it as a normal update.
// Off, GitHub's latest release is read (/releases/latest, which never is a
// pre-release); on, the newest entry of the release feed, beta or not.
// A mirror (FLOWPLAN_UPDATE_URL) has no pre-releases: it may carry the
// beta's files as beta*.yml next to latest*.yml (beta.yml, beta-mac.yml,
// beta-linux*.yml), and with the switch on the app takes whichever of the
// two names the newer version (mirrorChannel()). A beta to install by hand
// (the Windows ZIP, an unsigned Mac, Linux .tar.gz) leads to its own
// release: the ZIP, or the release page – flowplan.org/download only has
// the regular releases. Changing the switch checks again at once
// (betaChanged()); switched off, a beta found but not installed yet is
// dropped (it no longer installs when the app quits – except on a Mac,
// where Squirrel installs what it has fetched already).
//
// Back to the stable version ("Zur stabilen Version zurück (1.4.6)" in the
// settings, only while a beta is installed – backToStable()): after the
// settings page asked (main.js), the switch goes off and the updater is
// asked once, for this one action only, with allowPrerelease off and
// allowDowngrade on (stableOptions()); every other check keeps downgrades
// off (channelOptions()). The stable version downloads like an update and
// installs through the same green button / "Restart to Update" (unsaved
// work keeps the windows). Nothing found or a failed download: the switch
// comes back and nothing changes. A copy installed by hand (the Windows ZIP,
// an unsigned Mac, Linux .tar.gz) and `npm start` are not updated: the ZIP
// gets the stable release's ZIP, the others the download page (which only
// offers regular releases). The stable version's number comes from GitHub's
// latest release (/releases/latest, never a pre-release) or the mirror's
// latest*.yml (lookUpStable()).
const path = require("node:path");
const fs = require("node:fs");
const { updateFeedUrl } = require("./guards");
const { STORE, storeBuild } = require("./store-build");
const strings = require("./strings");
const releaseNotes = require("./release-notes");

const { t } = strings;
// Electron only when needed: test/security.mjs loads this file with Node alone.
const electron = () => require("electron");
const DOWNLOAD_PAGE = "https://flowplan.org/download";
const RELEASES = "github.com/yannicschuller/flowplan-desktop";
const { isPrerelease } = releaseNotes;
const SIX_HOURS = 6 * 60 * 60 * 1000;
// The button in the top right corner, shaped like the instance's own top
// bar buttons (flowplan app/globals.css .button.compact: 32 px high, 6 px
// corners): 32 px square, 8 px from the window's right edge, centred in the
// 57 px top bar (above its 1 px border line: 12 + 16 = 28). It reaches into
// the top bar's 27 px right padding and, by 13 px, over the page's last
// button – the view is only as wide as what it shows. The pill of a check
// has the same height and edge, so switching between the two does not jump.
// The same on every system and with the instance rail: the top bar starts
// at the top of the window's content (macOS's inset traffic lights sit on
// the left, the system's title bar of Windows and Linux above the content).
// The "Was ist neu?" card in the bottom right corner.
const BUTTON = { size: 32, right: 8, top: 12, radius: 6 };
// The room the page may leave at the right end of its top bar
// (--desktop-titlebar-inset-right, window-chrome.js): what the corner shows
// (the button, the download ring or the pill of a check, as wide as it is),
// its edge and the top bar's 8 px gap between buttons – the page moves its
// own buttons aside instead of being covered (cornerRoom()).
const GAP = 8;
const BUTTON_ROOM = BUTTON.size + BUTTON.right + GAP;
const CARD = { width: 420, height: 440, margin: 16 };
// The start window (pages/update-splash.html), and how long the start waits
// for the downloaded update to be confirmed before it opens the app as usual.
const SPLASH = { width: 280, height: 260 };
const START_WAIT = 20_000;
const QUIT_WAIT = 8_000;
const STARTING_MAX = 10_000;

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
// for a mirror (FLOWPLAN_UPDATE_URL), which need not carry the ZIP. A beta
// from GitHub that is no ZIP: its release page (the download page offers
// only regular releases).
const ZIP_ARCHES = new Set(["x64", "arm64"]);
function downloadUrl({ kind, version, arch = process.arch, feedUrl = feed().url } = {}) {
  const exact = typeof version === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version);
  if (feedUrl || !exact) return DOWNLOAD_PAGE;
  if (kind === "portable" && ZIP_ARCHES.has(arch)) return `https://${RELEASES}/releases/download/v${version}/Flowplan-${version}-windows-${arch}.zip`;
  return isPrerelease(version) ? `https://${RELEASES}/releases/tag/v${version}` : DOWNLOAD_PAGE;
}
// What electron-updater is told about betas: pre-releases only with the
// switch on (whatever is installed), never a downgrade.
const channelOptions = ({ beta = false } = {}) => ({ allowPrerelease: beta === true, allowDowngrade: false });
// The one exception, for "Zur stabilen Version zurück" alone (backToStable()):
// GitHub's latest release (never a pre-release), and an older version than
// the installed beta is allowed – for that one check.
const stableOptions = () => ({ allowPrerelease: false, allowDowngrade: true });
// What the settings offer while a beta is installed, or null: "install"
// (the updater brings the stable version) or "download" (a copy installed by
// hand: the stable release's ZIP for the Windows ZIP from GitHub, else the
// download page). `version`: the latest stable version, once known.
function stableOffer({ current, kind, managed = false, version = null, feedUrl = null, arch = process.arch } = {}) {
  if (managed || !isPrerelease(current)) return null;
  const stable = versionLike(version) && !isPrerelease(version) ? version : null;
  if (canInstall(kind)) return { action: "install", version: stable };
  return { action: "download", version: stable, url: downloadUrl({ kind, version: stable, arch, feedUrl }) };
}
// The version of GitHub's latest release (/releases/latest as JSON), or null
// for anything else – a pre-release never counts.
function stableTag(release) {
  const tag = String(release?.tag_name || "").replace(/^v/, "");
  return versionLike(tag) && !isPrerelease(tag) ? tag : null;
}
// Whether the update found is the stable version going back: older than
// the installed one.
const isDowngrade = (version, current) => versionLike(version) && versionLike(current) && releaseNotes.compareVersions(version, current) < 0;
// Whether a version found by the updater is one to offer: a beta only with
// the switch on.
const wanted = (version, beta) => beta === true || !isPrerelease(version);
// A mirror's update file for a channel on this system: latest.yml /
// beta.yml (Windows), latest-mac.yml, latest-linux.yml, latest-linux-arm64.yml
// (electron-updater's names).
function channelFile(channel, platform = process.platform, arch = process.arch) {
  const suffix = platform === "darwin" ? "-mac" : platform === "linux" ? `-linux${arch === "x64" ? "" : `-${arch}`}` : "";
  return `${channel}${suffix}.yml`;
}
// The version a latest*.yml / beta*.yml names, or null.
function ymlVersion(text) {
  const m = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(String(text || ""));
  return m && versionLike(m[1]) ? m[1] : null;
}
// The mirror's channel to read: "beta" only with the switch on and a beta
// file that names a newer version than the latest one (a mirror that left an
// old beta file next to a newer release still brings the release).
function mirrorChannel({ beta = false, latest = null, betaVersion = null } = {}) {
  if (beta !== true || !versionLike(betaVersion)) return "latest";
  return !versionLike(latest) || releaseNotes.compareVersions(betaVersion, latest) > 0 ? "beta" : "latest";
}
// Where updates come from: the release feed, or an https mirror named in
// FLOWPLAN_UPDATE_URL. Anything else in that variable is ignored and said so.
function feed(env = process.env) {
  const wanted = env.FLOWPLAN_UPDATE_URL;
  const url = updateFeedUrl(wanted);
  if (url) return { url, label: url, ignored: null };
  return { url: null, label: t("updates.sourceGithub", RELEASES), ignored: wanted || null };
}
// The package manager that updates this installation (FLOWPLAN_UPDATES_MANAGED_BY),
// or null. Named in the answer to a check: a short name, letters, digits and . _ + - only.
// In the Mac App Store version always the App Store (store-build.js).
function managedBy(env = process.env, { mas = process.mas } = {}) {
  if (storeBuild({ mas, env })) return STORE;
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
// `by` names it). `manual` marks a check from the menu that still waits for
// its answer (notice()); automatic checks never say anything. `asked`: the
// download began from such a check – its end (ready or failed) is said too.
// notes: the release notes of the versions in between (release-notes.js).
const INITIAL = { phase: "idle", version: null, portable: false, download: null, manual: false, asked: false, percent: 0, transferred: 0, total: 0, error: null, notes: [] };
const notesOf = (event, state) => (Array.isArray(event.notes) ? event.notes : event.version && event.version !== state.version ? [] : state.notes || []);
const number = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
// A download, a ready update and a version to download by hand stay (with
// their button) while a later check runs.
const KEEPS = new Set(["downloading", "ready", "manual-download"]);
function reduce(state = INITIAL, event = {}) {
  switch (event.type) {
    case "check":
      if (KEEPS.has(state.phase)) return event.manual ? { ...state, manual: true } : state;
      // An automatic check does not swallow the answer to one from the menu.
      return { ...state, phase: "checking", manual: !!event.manual || (state.phase === "checking" && state.manual), error: null };
    case "available": {
      const notes = notesOf(event, state);
      // A check after the download finds the same version again: it stays
      // ready (the updater only checks the downloaded file once more).
      if (state.phase === "ready" && event.version === state.version) return state;
      if (event.canInstall) return { ...state, phase: "downloading", version: event.version, percent: 0, transferred: 0, total: 0, notes, asked: state.manual || (state.phase === "downloading" && state.asked) };
      return { ...state, phase: "manual-download", version: event.version, portable: !!event.portable, download: typeof event.download === "string" ? event.download : null, notes };
    }
    // `transferred` and `total` in bytes, as electron-updater counts them
    // (its download-progress event), for the progress in the tip (tip()).
    case "progress":
      return { ...state, phase: "downloading", percent: Math.min(100, number(event.percent)), transferred: number(event.transferred), total: number(event.total) };
    case "downloaded":
      return { ...state, phase: "ready", version: event.version || state.version, percent: 100, notes: notesOf(event, state), manual: state.manual || state.asked, asked: false };
    case "not-available":
      // The downloaded update still installs; a check from the menu says so.
      if (state.phase === "ready") return state;
      return { ...state, phase: "up-to-date" };
    case "error":
      // A failed check after a finished download keeps the update.
      if (state.phase === "ready") return state;
      // `stage`: the check (the source unreachable) or the download failed.
      return { ...state, phase: "error", stage: state.phase === "downloading" ? "download" : "check", error: String(event.message || "").slice(0, 300), manual: state.manual || (state.phase === "downloading" && state.asked), asked: false };
    case "not-installed":
      return { ...state, phase: "not-installed", manual: true };
    case "managed":
      return { ...state, phase: "managed", by: String(event.by || ""), manual: true };
    // The notification answered the check from the menu.
    case "answered":
      return state.manual ? { ...state, manual: false } : state;
    // "Beta-Versionen erhalten" switched off: a beta found, downloading or
    // ready (not installed) is dropped – the button goes; a regular version
    // stays.
    case "channel":
      if (event.beta === true || !KEEPS.has(state.phase) || !isPrerelease(state.version)) return state;
      return { ...state, phase: "idle", version: null, portable: false, download: null, percent: 0, notes: [], asked: false };
    default:
      return state;
  }
}

// The button in the top right corner of the window, or null: a ready update
// that this copy installs itself (restart), or a version to download by hand
// (unsigned macOS, the Windows ZIP, Linux .tar.gz). Never for a package
// manager's installation (it has no updater at all).
function button(state, { kind = "installer", managed = false, translate = t } = {}) {
  if (managed) return null;
  const version = state.version || "";
  if (state.phase === "ready" && canInstall(kind)) return { action: "restart", version, label: translate("updates.button"), tooltip: translate("updates.buttonReady", version) };
  if (state.phase === "manual-download") return { action: "download", version, label: translate("updates.button"), tooltip: translate("updates.buttonDownload", version) };
  return null;
}

// The answer to "Nach Updates suchen …" as a system notification
// ({ title, body }), or null while there is none yet (or nobody asked).
function notice(state, { translate = t, current = "", source = feed().label } = {}) {
  if (!state.manual) return null;
  const from = translate("updates.source", source);
  const version = state.version || "";
  switch (state.phase) {
    case "up-to-date":
      return { title: translate("updates.upToDate"), body: `${translate("updates.version", current)}\n${from}` };
    case "downloading":
      return { title: translate("updates.downloading", version), body: `${translate("updates.downloadingDetail")}\n${from}` };
    case "ready":
      return { title: translate("updates.ready", version), body: translate("updates.readyDetail") };
    case "manual-download":
      return { title: translate("updates.available", version), body: `${translate(state.portable ? "updates.portableDetail" : "updates.availableDetail", current)}\n${translate("updates.availableButton")}` };
    case "error":
      return { title: translate("updates.failed"), body: translate("updates.failedDetail", state.error || "", DOWNLOAD_PAGE) };
    case "not-installed":
      return { title: translate("updates.onlyInstalled"), body: translate("updates.onlyInstalledDetail", DOWNLOAD_PAGE) };
    // No download page: a copy from there would sit next to the package.
    case "managed":
      return { title: translate("updates.managed", state.by), body: translate("updates.managedDetail", state.by, current) };
    default:
      return null;
  }
}

// The pill at the place of the button for a check someone asked for (the
// menu, the tray, the settings), or null: { kind, text, action?, dismiss?,
// ms?, compact?, percent? }. kind: checking | downloading (both live,
// without `ms`) | up-to-date | available | error | info (answers, shown `ms`
// long). The download is `compact`: no text pill but the button's 32 px
// with a ring around the arrow (`percent`); `text` is its tooltip and what
// is read out. A ready update has no pill: the green button is the answer.
const PILL_MS = { "up-to-date": 3000, available: 8000, error: 8000, info: 8000 };
function pill(state, { translate = t, current = "" } = {}) {
  const version = state.version || "";
  if (state.phase === "checking") return state.manual ? { kind: "checking", text: translate("updates.checking") } : null;
  if (state.phase === "downloading") {
    if (!state.manual && !state.asked) return null;
    const percent = Math.min(100, Math.round(number(state.percent)));
    return { kind: "downloading", compact: true, percent, text: translate("updates.downloadingPill", version, percent) };
  }
  if (!state.manual) return null;
  const dismiss = translate("updates.dismiss");
  switch (state.phase) {
    case "up-to-date":
      return { kind: "up-to-date", text: translate("updates.upToDatePill", current), ms: PILL_MS["up-to-date"] };
    case "manual-download":
      return { kind: "available", text: translate("updates.available", version), action: { id: "update", label: translate("updates.download") }, dismiss, ms: PILL_MS.available };
    case "error":
      return { kind: "error", text: translate(state.stage === "download" ? "updates.failed" : "updates.unreachable"), action: { id: "retry", label: translate("updates.retry") }, dismiss, ms: PILL_MS.error };
    case "not-installed":
      return { kind: "info", text: translate("updates.onlyInstalled"), dismiss, ms: PILL_MS.info };
    case "managed":
      return { kind: "info", text: translate("updates.managed", state.by || ""), dismiss, ms: PILL_MS.info };
    default:
      return null;
  }
}
// What a pointer on the corner's button or download ring shows (hover,
// focus, or a click on the ring – update-button-page.js), or null: { title,
// detail, percent? }. The download: "Flowplan 1.5.2 wird geladen" and
// "42 % – 18 von 43 MB" (the sizes once electron-updater knows them); a
// ready update: it installs when Flowplan restarts, a click does it now; a
// version to download by hand: a click leads to it.
function tip(state, { translate = t, locale = strings.locale() } = {}) {
  const version = state.version || "";
  if (state.phase === "downloading") {
    const percent = Math.min(100, Math.round(number(state.percent)));
    const total = number(state.total);
    const detail = total > 0 ? translate("updates.tipProgress", percent, megabytes(Math.min(number(state.transferred), total), locale), megabytes(total, locale)) : translate("updates.tipPercent", percent);
    return { title: translate("updates.tipDownloading", version), detail, percent };
  }
  if (state.phase === "ready") return { title: translate("updates.ready", version), detail: translate("updates.tipReady") };
  if (state.phase === "manual-download") return { title: translate("updates.available", version), detail: translate("updates.tipDownload") };
  return null;
}
// Bytes as megabytes in the app's language: one decimal below 10 MB
// ("4,2"), whole above ("43").
function megabytes(bytes, locale = strings.locale()) {
  const mb = number(bytes) / 1_000_000;
  const digits = mb < 10 ? 1 : 0;
  try {
    return new Intl.NumberFormat(strings.tagOf(locale), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(mb);
  } catch {
    return mb.toFixed(digits);
  }
}
// The menu's item for checks (main.js, tray.js): "Restart to Update" once
// an update is ready, "Suche nach Updates …" (disabled) while a check runs.
function checkItem(state, { translate = t } = {}) {
  if (state.phase === "ready") return { id: "restart", label: translate("menu.restartToUpdate", state.version || ""), enabled: true };
  if (state.phase === "checking") return { id: "check", label: translate("menu.checkingUpdates"), enabled: false };
  return { id: "check", label: translate("menu.checkUpdates"), enabled: true };
}

const versionLike = (v) => typeof v === "string" && /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(v);
// What config.json keeps of a new version (`updatePending`): its version,
// the version it replaces, its notes (at most ten versions) and whether it
// comes by hand. Null for anything that is no newer version.
function pendingRecord(state, current) {
  if (!["ready", "manual-download"].includes(state.phase) || !versionLike(state.version) || releaseNotes.compareVersions(state.version, current) <= 0) return null;
  return { version: state.version, from: current, notes: (state.notes || []).slice(0, 10), manual: state.phase === "manual-download" };
}
// The start window at launch: only for an update downloaded and not
// installed yet, by a copy that installs itself without a restart of the
// system's own updater – the Windows setup and the AppImage (a signed Mac
// installs through Squirrel when it quits). Never for a package manager's
// installation, the Windows ZIP or a version to download by hand.
// A beta downloaded while the switch was on waits for the switch (`beta`).
function splashAtStart({ pending, current, kind, managed = false, beta = false } = {}) {
  if (managed || !(kind === "installer" || kind === "appimage")) return false;
  if (!pending || typeof pending !== "object" || pending.manual || !versionLike(pending.version)) return false;
  if (!wanted(pending.version, beta)) return false;
  return releaseNotes.compareVersions(pending.version, current) > 0;
}
// "Startet …": the first start of the version the start window or the
// button installed (`updateStarting` in config.json) – nothing else.
const startsWithSplash = ({ marker, current } = {}) => versionLike(marker) && marker === current;
// After an update: whether the record goes (`clear`: the version is
// installed, or the record is unreadable) and the "Was ist neu?" card for
// it, or null (nothing to show at this level, or nothing new).
// The notes are in the app's language where the app carries the curated
// file of a version (release-notes/*.json, `bundled`), else the feed's text;
// the section headings always are.
function notesAfterUpdate({ pending, current, level = "all", translate = t, locale = strings.locale(), bundled } = {}) {
  if (!pending || typeof pending !== "object") return { clear: !!pending, card: null };
  if (!versionLike(pending.version)) return { clear: true, card: null };
  if (releaseNotes.compareVersions(current, pending.version) < 0) return { clear: false, card: null };
  const from = versionLike(pending.from) ? pending.from : null;
  if (!from || releaseNotes.compareVersions(from, current) >= 0) return { clear: true, card: null };
  const between = (Array.isArray(pending.notes) ? pending.notes : []).filter(
    (r) => r && versionLike(String(r.version || "")) && releaseNotes.compareVersions(r.version, from) > 0 && releaseNotes.compareVersions(r.version, current) <= 0 && Array.isArray(r.sections),
  );
  if (level === "never") return { clear: true, card: null };
  const local = releaseNotes.localNotes(between, { from, current, locale, bundled: bundled ?? releaseNotes.readBundled() });
  const notes = releaseNotes.notesForLevel(local, level);
  if (!notes.length) return { clear: true, card: null };
  return { clear: true, card: notesCard(notes, current, translate) };
}
// "Was ist neu?" from the About window (about.js): the installed version's
// own notes, from the file the app carries (a beta: its release's), in the
// app's language – the card as after an update, or null without a file.
function currentNotes({ current, translate = t, locale = strings.locale(), bundled } = {}) {
  if (!versionLike(current)) return null;
  const notes = releaseNotes.localNotes([], { from: null, current, locale, bundled: bundled ?? releaseNotes.readBundled() });
  return notes.length ? notesCard(notes.slice(0, 1), current, translate) : null;
}
function notesCard(notes, current, translate) {
  return {
    title: translate("updates.notesTitle", current),
    detail: releaseNotes.hasBreaking(notes) ? translate("updates.notesBreaking") : "",
    notes: notes.map((r) => ({
      version: r.version,
      title: translate("updates.version", r.version),
      // Headings in the app's language; the feed's own headings (other
      // than the known sections) become "Other changes".
      sections: r.sections.map((s) => ({ key: s.key, title: SECTION_KEYS.includes(s.key) ? translate(`updates.section.${s.key}`) : s.title ? translate("updates.section.other") : "", items: s.items })),
    })),
    actions: [{ id: "close", label: translate("updates.ok"), primary: true }],
  };
}
const SECTION_KEYS = ["breaking", "security", "features", "improvements", "fixes"];
// The Dock / taskbar progress: 0…1 while downloading, -1 (none) otherwise.
const taskbarProgress = (state) => (state.phase === "downloading" ? Math.max(0.01, Math.min(1, state.percent / 100)) : -1);

// ---- Electron ----

let updater = null;
let state = INITIAL;
// main.js: the window in front, menus to rebuild, settings, a system
// notification, config.json, and closing / reopening the windows around a
// restart.
let deps = {
  getWindow: () => null,
  changed: () => {},
  notesLevel: () => "all",
  betaUpdates: () => false,
  notify: () => {},
  readConfig: () => ({}),
  writeConfig: () => {},
  closeWindows: async () => true,
  reopen: () => {},
};
let progressWindow = null;
let kind = null; // installKind(), once the updater is set up
let corner = null; // the button and the pill: { view, window, loaded, width, content }
let shownPill = null; // an answer in the pill, until its time is up
let pillTimer = null;
let detachTimer = null;
let card = null; // "Was ist neu?": { view, window, loaded, content }
let splash = null; // the start window
let splashTimer = null;
let restarting = false;
const pagePath = (name) => path.join(__dirname, "pages", name);
const writeConfig = (patch) => {
  try {
    deps.writeConfig(patch);
  } catch {}
};

function dispatch(event) {
  const before = state;
  state = reduce(state, event);
  if (before === state) return;
  // A new version is kept with its notes (for the start and "Was ist neu?").
  if (state.phase !== before.phase || state.version !== before.version) {
    const record = pendingRecord(state, electron().app.getVersion());
    if (record) writeConfig({ updatePending: record });
  }
  render();
  if (before.phase !== state.phase) deps.changed?.();
  followStable(before);
}
const currentButton = () => button(state, { kind: kind || installKind(), managed: !!managedBy() });
const betaOn = () => {
  try {
    return deps.betaUpdates?.() === true;
  } catch {
    return false;
  }
};
// The setting into electron-updater (prepare(), betaChanged()). A beta
// already downloaded no longer installs when the app quits once the switch
// is off (Windows, Linux).
function applyChannel() {
  if (!updater) return;
  Object.assign(updater, channelOptions({ beta: betaOn() }));
  updater.autoInstallOnAppQuit = canInstall(kind) && wanted(state.version, betaOn());
}

// When a view below was last given the keyboard on purpose: by a press on
// it, by F6 (window-panes.js), or because someone asked for the notes.
const givenFocus = new WeakMap(); // webContents → time
// A small view of the app's own page over the window's content: never takes
// the focus by itself, follows the window's size, goes with the window.
function overlay(target, page, layout, onLoad) {
  const { WebContentsView } = electron();
  const view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, focusOnNavigation: false } });
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.on("will-navigate", (event) => event.preventDefault());
  target.contentView.addChildView(view);
  target.on("resize", layout);
  // It takes the focus only when it is given it (above). Chromium
  // may hand a window's focus to the view added last by itself – when the
  // window comes back to the front after another one closed, or a view of
  // the rail went – and the page then has lost its keyboard: back to it.
  view.webContents.on("input-event", (_event, input) => {
    if (/^(mouseDown|gestureTapDown|touchStart)$/.test(input?.type || "")) givenFocus.set(view.webContents, Date.now());
  });
  view.webContents.on("focus", () => {
    if (Date.now() - (givenFocus.get(view.webContents) || 0) < 1500) return;
    setImmediate(() => {
      if (!target.isDestroyed() && !view.webContents.isDestroyed() && view.webContents.isFocused()) focusPage(target);
    });
  });
  view.webContents.once("did-finish-load", onLoad);
  void view.webContents.loadFile(pagePath(page), { query: { lang: strings.locale() } }).catch(() => {});
  return view;
}
// The page of a window: with the rail, its view in front (not the rail).
function focusPage(window) {
  const contents = deps.pageContents?.(window) || window.webContents;
  if (contents && !contents.isDestroyed()) contents.focus();
}
// The keyboard into a view; its page says where (onFocusPane in preload.js).
function focusOverlay({ view: { webContents } }) {
  givenFocus.set(webContents, Date.now());
  webContents.focus();
  webContents.send("flowplan:focus-pane");
}
// The views of a window F6 goes to: the update button while there is
// something to press in it, and the card.
function panesOf(window) {
  const corners = corner?.content && (corner.content.button || corner.content.pill?.compact || corner.content.pill?.action || corner.content.pill?.dismiss) ? [corner] : [];
  return [...corners, ...(card ? [card] : [])].filter((entry) => entry.loaded && entry.window === window).map((entry) => ({ contents: entry.view.webContents, focus: () => focusOverlay(entry) }));
}
function removeOverlay(entry, layout) {
  const focused = !entry.view.webContents.isDestroyed() && entry.view.webContents.isFocused();
  if (!entry.window.isDestroyed()) {
    entry.window.contentView.removeChildView(entry.view);
    entry.window.off("resize", layout);
  }
  if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
  // The keyboard was in it: back to the page.
  if (focused && !entry.window.isDestroyed()) focusPage(entry.window);
}

// The pill grows to the left from the button's place; its page says how
// wide it is (resize()), at most PILL_MAX and never wider than the window.
// The button and the download ring are BUTTON.size wide, whatever the page
// said last (no flash of the previous pill's width).
const PILL_MAX = 360;
function cornerWidth(content, reported, windowWidth = Infinity) {
  if (!content?.pill || content.pill.compact) return BUTTON.size;
  const wanted = Number.isFinite(reported) && reported > 0 ? reported : BUTTON.size;
  return Math.min(Math.max(BUTTON.size, wanted), PILL_MAX, Math.max(BUTTON.size, windowWidth - 2 * BUTTON.right));
}
// The room the page leaves for the corner (insetRight): the view's width,
// its edge and the gap – for the button and the ring 48 px, for a pill as
// much as it is wide while it shows; nothing without either.
function cornerRoom(content, wide = BUTTON.size) {
  if (!content?.pill && !content?.button) return 0;
  return Math.round(wide) + BUTTON.right + GAP;
}
function layoutButton() {
  if (!corner || corner.window.isDestroyed()) return;
  const [width] = corner.window.getContentSize();
  const wide = cornerWidth(corner.content, corner.width, width);
  // Windows and Linux with Flowplan's own title bar (flowplan#1374): left
  // of the system's minimise, maximise and close (window-chrome.js
  // controlsRoom) – the page leaves room for both.
  const controls = Math.max(0, Number(deps.controlsRoom?.(corner.window)) || 0);
  const [, height] = corner.window.getContentSize();
  // In the page's top bar, also when a notice above it moves it down.
  const front = deps.pageContents?.(corner.window) || corner.window.webContents;
  const top = Math.max(0, Math.min(BUTTON.top + (Number(deps.topBarTop?.(front)) || 0), height - BUTTON.size));
  const view = cornerBounds({ wide, tip: corner.tipSize, windowWidth: width - controls, windowHeight: height - (top - BUTTON.top) });
  corner.view.setBounds({ x: Math.max(0, width - controls - view.width - BUTTON.right), y: top, width: view.width, height: view.height });
  // The page's room stays the button's (or the pill's): the tip lies over
  // the page for as long as it is open and moves nothing.
  deps.cornerInset?.(corner.window, cornerRoom(corner.content, wide));
}
// The view while the tip is open (`tip`: its size as the page measured it,
// the button's row above it included): wider to the left and taller
// downwards, within the window; else the button's (or the pill's) row.
const TIP_MAX = { width: 320, height: 200 };
function cornerBounds({ wide = BUTTON.size, tip: open = null, windowWidth = Infinity, windowHeight = Infinity } = {}) {
  if (!open || !(open.width > 0) || !(open.height > 0)) return { width: wide, height: BUTTON.size };
  const width = Math.min(Math.max(wide, Math.ceil(open.width), BUTTON.size), TIP_MAX.width, Math.max(wide, windowWidth - 2 * BUTTON.right));
  const height = Math.min(Math.max(BUTTON.size, Math.ceil(open.height)), TIP_MAX.height + BUTTON.size, Math.max(BUTTON.size, windowHeight - BUTTON.top));
  return { width, height };
}
// The page's size: the width of what it shows, and while the tip is open
// the tip's size (`tip`: { width, height }, or none).
function resize(width, sender, tipSize = null) {
  if (!corner || sender !== corner.view.webContents) return;
  corner.width = Number.isFinite(width) ? Math.ceil(width) : BUTTON.size;
  const w = Number(tipSize?.width);
  const h = Number(tipSize?.height);
  corner.tipSize = Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { width: w, height: h } : null;
  layoutButton();
}
function detachButton() {
  if (!corner) return;
  removeOverlay(corner, layoutButton);
  corner = null;
  deps.cornerInset?.(null, 0);
}
// The button and the pill live in the window in front (or the main window)
// and move along when that window changes, e.g. after switching profiles.
// `content`: { button, pill }, or null. The pill fades out before the view
// goes.
function showButton(content) {
  const target = content ? deps.getWindow() : null;
  clearTimeout(detachTimer);
  if (!target || target.isDestroyed()) {
    if (!content && corner?.loaded && corner.pill && !corner.window.isDestroyed()) {
      corner.pill = false;
      corner.content = null;
      deps.cornerInset?.(corner.window, 0);
      corner.view.webContents.send("flowplan:update-state", null);
      detachTimer = setTimeout(() => !cornerContent() && detachButton(), 400);
      return;
    }
    return detachButton();
  }
  if (corner && corner.window !== target) detachButton();
  if (!corner) {
    const entry = { window: target, loaded: false, width: BUTTON.size };
    entry.view = overlay(target, "update-button.html", layoutButton, () => {
      if (corner !== entry) return;
      entry.loaded = true;
      showButton(cornerContent());
    });
    entry.view.setBackgroundColor("#00000000");
    corner = entry;
    target.once("closed", () => {
      if (corner === entry) corner = null;
    });
  }
  corner.pill = !!content.pill;
  corner.content = content;
  layoutButton();
  if (corner.loaded) corner.view.webContents.send("flowplan:update-state", content);
}

function layoutCard() {
  if (!card || card.window.isDestroyed()) return;
  const [width, height] = card.window.getContentSize();
  const h = Math.min(CARD.height, Math.max(160, height - 2 * CARD.margin));
  card.view.setBounds({ x: Math.max(0, width - CARD.width - CARD.margin), y: Math.max(0, height - h - CARD.margin), width: Math.min(CARD.width, width), height: h });
}
function closeCard() {
  if (!card) return;
  removeOverlay(card, layoutCard);
  card = null;
}
function openCard(content, { focus = false } = {}) {
  const { nativeTheme, app } = electron();
  const target = deps.getWindow();
  if (!target || target.isDestroyed()) return;
  closeCard();
  const entry = { window: target, loaded: false, content };
  entry.view = overlay(target, "whats-new.html", layoutCard, () => {
    if (card !== entry) return;
    entry.loaded = true;
    entry.view.webContents.send("flowplan:update-state", content);
    if (focus) focusOverlay(entry);
  });
  entry.view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#16151b" : "#fcfbf8");
  entry.view.setBorderRadius?.(12);
  card = entry;
  target.once("closed", () => {
    if (card === entry) card = null;
  });
  layoutCard();
  app.emit("flowplan-whats-new", content);
}

// The answers of a check someone asked for (pill()).
const ANSWERS = new Set(["up-to-date", "manual-download", "error", "not-installed", "managed", "ready"]);
function setPill(content) {
  clearTimeout(pillTimer);
  shownPill = content || null;
  if (shownPill?.ms)
    pillTimer = setTimeout(() => {
      shownPill = null;
      render({ answer: false });
    }, shownPill.ms);
}
// What the corner shows: the pill of a check under way or its answer, and
// the button.
function currentPill() {
  const live = pill(state, { translate: t, current: electron().app.getVersion() });
  return live && !live.ms ? live : shownPill;
}
// The tip goes with the button or the download ring, never with a text pill.
function cornerContent() {
  const shown = { button: currentButton(), pill: currentPill() };
  if (!shown.button && !shown.pill) return null;
  const tipped = shown.pill ? shown.pill.compact : !!shown.button;
  return tipped ? { ...shown, tip: tip(state) } : shown;
}
function render({ answer = true } = {}) {
  const { app } = electron();
  const current = app.getVersion();
  // A new check or download replaces an answer still shown.
  if (shownPill && ["checking", "downloading"].includes(state.phase) && (state.manual || state.asked)) setPill(null);
  // The answer to a check someone asked for: in the pill, once. Without a
  // window to show it in (the tray alone) as a system notification.
  let said = null;
  if (answer && state.manual) {
    const target = deps.getWindow();
    // No window to be seen (closed to the tray, minimised): the notification.
    if (!target || target.isDestroyed() || !target.isVisible() || target.isMinimized()) {
      said = notice(state, { translate: t, current });
      if (said) {
        deps.notify(said.title, said.body);
        state = reduce(state, { type: "answered" });
      }
    } else if (ANSWERS.has(state.phase)) {
      setPill(pill(state, { translate: t, current }));
      state = reduce(state, { type: "answered" });
    }
  }
  const content = cornerContent();
  const shown = content?.button || null;
  showButton(content);
  // The progress on the Dock icon or taskbar button.
  const progress = taskbarProgress(state);
  const target = deps.getWindow();
  if (progressWindow && progressWindow !== target && !progressWindow.isDestroyed()) progressWindow.setProgressBar(-1);
  if (target && !target.isDestroyed()) {
    target.setProgressBar(progress);
    progressWindow = target;
  }
  // For test/update.mjs and test/app.mjs.
  app.emit("flowplan-update", { phase: state.phase, version: state.version, button: shown, notice: said, pill: content?.pill || null });
}

// electron-updater, set up once: for the checks (setupUpdates) or for the
// update waiting at the start (installAtStart).
function prepare() {
  if (updater) return;
  const { app } = electron();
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
  // Betas only with the switch on; never a downgrade.
  applyChannel();
  const notesFor = (info) => releaseNotes.notesFromRelease(info?.releaseNotes, { current: app.getVersion(), next: info?.version });
  // A beta that arrives after the switch went off (a check or download
  // already under way) is not offered.
  updater.on("update-available", (info) => {
    if (!wanted(info.version, betaOn())) return dispatch({ type: "not-available" });
    dispatch({ type: "available", version: info.version, canInstall: install, portable: kind === "portable", download: install ? null : downloadUrl({ kind, version: info.version }), notes: notesFor(info) });
  });
  // Only for the download in the state (not for a beta dropped meanwhile).
  updater.on("download-progress", (p) => {
    if (state.phase === "downloading") dispatch({ type: "progress", percent: p.percent, transferred: p.transferred, total: p.total });
  });
  updater.on("update-not-available", () => dispatch({ type: "not-available" }));
  updater.on("update-downloaded", (info) => {
    const keep = wanted(info.version, betaOn());
    updater.autoInstallOnAppQuit = install && keep;
    if (keep) dispatch({ type: "downloaded", version: info.version, notes: notesFor(info) });
  });
  // Offline or GitHub unreachable: quietly try again later, except when asked.
  updater.on("error", (error) => dispatch({ type: "error", message: error?.message || String(error) }));
}

function setupUpdates(options = {}) {
  deps = { ...deps, ...options };
  const { app } = electron();
  // Only packaged apps update (not `npm start`), and not those a package
  // manager updates: electron-updater is never even loaded there.
  if (!app.isPackaged || managedBy()) return;
  prepare();
  // A version found by the start window already shows its button.
  if (state.phase !== "idle") render({ answer: false });
  const check = () => {
    if (toStable) return;
    dispatch({ type: "check", manual: false });
    ask();
  };
  setTimeout(check, 15_000);
  setInterval(check, SIX_HOURS);
}

// Asks the update source. A failed check or download arrives as the
// updater's "error" event; the promises are caught so nothing reaches the
// app's last-resort error box. A mirror first gets its channel (betas).
function ask() {
  chooseMirrorChannel()
    .then(() => updater.checkForUpdates())
    .then((result) => result?.downloadPromise?.catch(() => {}))
    .catch(() => {});
}
// With a mirror (FLOWPLAN_UPDATE_URL) and the switch on: beta*.yml when it
// names a newer version than latest*.yml, else latest*.yml. Unreadable
// files count as missing; the check itself then says what is wrong.
async function chooseMirrorChannel() {
  const url = feed().url;
  if (!url || !updater) return;
  let channel = "latest";
  if (betaOn()) {
    const [latest, betaVersion] = await Promise.all([readMirror(url, "latest"), readMirror(url, "beta")]);
    channel = mirrorChannel({ beta: true, latest, betaVersion });
  }
  // Setting the channel turns downgrades on in electron-updater: off again.
  if (updater.channel !== channel && !(channel === "latest" && updater.channel == null)) updater.channel = channel;
  updater.allowDowngrade = false;
}
// The version a mirror's latest*.yml / beta*.yml names, or null.
async function readMirror(url, name) {
  try {
    const { net } = electron();
    const response = await net.fetch(new URL(channelFile(name), url.endsWith("/") ? url : `${url}/`).href, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return response.ok ? ymlVersion(await response.text()) : null;
  } catch {
    return null;
  }
}
// "Beta-Versionen erhalten" changed (main.js): the updater follows, a beta
// not installed yet goes when it is switched off (also from config.json, so
// neither the start window nor "Was ist neu?" bring it back), and the source
// is asked again at once – quietly, the button shows what it finds.
function betaChanged() {
  if (!updater) return;
  const beta = betaOn();
  dispatch({ type: "channel", beta });
  applyChannel();
  if (!beta) {
    const pending = deps.readConfig?.()?.updatePending;
    // Only a beta still to come – the notes of one installed already stay.
    const ahead = pending && typeof pending === "object" && isPrerelease(pending.version) && releaseNotes.compareVersions(pending.version, electron().app.getVersion()) > 0;
    if (ahead) writeConfig({ updatePending: null });
  }
  // Going back to the stable version checks by itself (backToStable()).
  if (toStable) return;
  dispatch({ type: "check", manual: false });
  ask();
}
// "Nach Updates suchen …" in the menu: an answer either way, as a system
// notification. The updater retries an unreachable source for a long time;
// a check the person asked for answers after half a minute at the latest.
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

// The one install of the app: it quits, the update installs without the
// setup's pages and the new version starts. True once the app is quitting;
// false when nothing happened within a few seconds (the updater's error
// arrives as its "error" event).
function install() {
  const { app } = electron();
  return new Promise((resolve) => {
    const quit = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      app.off("before-quit", quit);
      resolve(false);
    }, QUIT_WAIT);
    app.once("before-quit", quit);
    updater.quitAndInstall(true, true);
  });
}
// "Restart to Update" (the button, menu, tray): only with a downloaded
// update. The windows close first (main.js); a page with unsaved work keeps
// its window and the app – the update waits, and a notification says why.
async function restartToUpdate() {
  if (!updater || state.phase !== "ready" || !canInstall(kind)) return false;
  if (restarting) return false;
  restarting = true;
  try {
    if (!(await deps.closeWindows())) {
      deps.notify(t("updates.unsaved"), t("updates.unsavedDetail"));
      return false;
    }
    // "Startet …" only for a newer version: the stable version going back
    // (1.4.6) knows nothing of it.
    const ahead = !isDowngrade(state.version, electron().app.getVersion());
    if (ahead) writeConfig({ updateStarting: state.version });
    if (await install()) return true;
    if (ahead) writeConfig({ updateStarting: null });
    deps.reopen();
    return false;
  } finally {
    restarting = false;
  }
}

// ---- Back to the stable version ----

// The run of "Zur stabilen Version zurück": idle | checking | downloading |
// ready | none (no stable version found) | failed (`error`) | opened (the
// download by hand). `toStable` while the one check with downgrades runs.
let stableRun = { phase: "idle", version: null, error: null };
let toStable = false;
let stableKnown = { version: null, at: 0 };
let stableLookup = null;
let stableTried = 0;
const STABLE_FRESH = 10 * 60 * 1000;
// What the settings page shows, or null without a beta.
function stableStatus() {
  const { app } = electron();
  const offer = stableOffer({ current: app.getVersion(), kind: kind || installKind(), managed: !!managedBy(), version: stableRun.version || stableKnown.version, feedUrl: feed().url });
  if (!offer) return null;
  return { ...offer, phase: stableRun.phase, percent: stableRun.phase === "downloading" ? Math.round(state.percent) : 0, error: stableRun.error };
}
function stableSaid() {
  const status = stableStatus();
  deps.stableChanged?.(status);
  electron().app.emit("flowplan-stable", status);
}
function setStable(patch) {
  stableRun = { ...stableRun, ...patch };
  stableSaid();
}
// The updater's events during the run: progress, ready (the button and
// "Restart to Update" install it), or the download failed.
function followStable(before) {
  if (stableRun.phase !== "downloading" || state.version !== stableRun.version) return;
  if (state.phase === "ready") {
    // No "Was ist neu?" record survives a way back: nothing to show for an
    // older version, and none for the beta left behind.
    if (isDowngrade(state.version, electron().app.getVersion())) writeConfig({ updatePending: null, updateStarting: null });
    return setStable({ phase: "ready" });
  }
  if (state.phase === "downloading" && Math.round(state.percent) !== Math.round(before.percent)) stableSaid();
}
// The latest stable version: GitHub's latest release, or the mirror's
// latest*.yml – asked only while a beta is installed (the settings page
// shows it on the button), kept for ten minutes. Null when unknown.
async function lookUpStable() {
  const { app } = electron();
  if (!app.isPackaged || managedBy() || !isPrerelease(app.getVersion())) return null;
  if (stableKnown.version && Date.now() - stableKnown.at < STABLE_FRESH) return stableKnown.version;
  // Unreachable: asked again a minute later at the earliest.
  if (!stableLookup && Date.now() - stableTried < 60_000) return stableKnown.version;
  stableTried = Date.now();
  stableLookup ??= (async () => {
    const url = feed().url;
    let version = null;
    try {
      if (url) version = await readMirror(url, "latest");
      else {
        const response = await electron().net.fetch(`https://${RELEASES}/releases/latest`, { headers: { Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
        version = response.ok ? stableTag(await response.json()) : null;
      }
    } catch {}
    if (versionLike(version) && !isPrerelease(version)) stableKnown = { version, at: Date.now() };
    stableLookup = null;
    stableSaid();
    return stableKnown.version;
  })();
  return stableLookup;
}
// electron-updater answers a second check with the one under way, and a
// second download with the running one: both end first (its own fields;
// a beta still downloading is no longer wanted and is ignored).
async function settled() {
  for (const key of ["checkForUpdatesPromise", "downloadPromise"]) await Promise.resolve(updater?.[key]).catch(() => {});
}
// "Zur stabilen Version zurück", after the settings page asked (main.js):
// `setBeta` switches "Beta-Versionen erhalten". Returns the status.
async function backToStable({ setBeta = deps.setBeta } = {}) {
  const { app, shell } = electron();
  const offer = stableStatus();
  if (!offer || ["checking", "downloading", "ready"].includes(stableRun.phase) || restarting) return offer;
  // `npm start` updates nothing, by hand or otherwise.
  if (!app.isPackaged || (offer.action === "install" && !updater)) {
    setStable({ phase: "failed", error: t("updates.onlyInstalled") });
    return stableStatus();
  }
  const beta = betaOn();
  // By hand: the stable download, and no more betas offered.
  if (offer.action === "download") {
    setStable({ phase: "checking", error: null });
    const version = await lookUpStable();
    const { url } = stableOffer({ current: app.getVersion(), kind: kind || installKind(), version, feedUrl: feed().url });
    if (beta) setBeta?.(false);
    writeConfig({ updatePending: null });
    void shell.openExternal(url);
    setStable({ phase: "opened", version });
    return stableStatus();
  }
  toStable = true;
  setStable({ phase: "checking", version: null, error: null });
  let found = null;
  try {
    // The switch goes off first: betaChanged() drops a beta found but not
    // installed, without a check of its own.
    if (beta) setBeta?.(false);
    await settled();
    await chooseMirrorChannel();
    // Downgrades for this one check only; afterwards as always.
    Object.assign(updater, stableOptions());
    let result = null;
    try {
      result = await updater.checkForUpdates();
    } finally {
      applyChannel();
    }
    const version = result?.isUpdateAvailable ? result.updateInfo?.version : null;
    if (!versionLike(version) || isPrerelease(version)) throw null;
    found = version;
    setStable({ phase: "downloading", version });
    // An update ready by then (the same version again) is ready at once.
    if (state.phase === "ready" && state.version === version) followStable(state);
    await result.downloadPromise;
    if (stableRun.phase === "downloading" && state.phase === "ready" && state.version === version) followStable(state);
  } catch (e) {
    const message = e ? String(e?.message || e).slice(0, 300) : null;
    toStable = false;
    // Nothing changes: the switch as it was, no download kept as wanted.
    if (beta) setBeta?.(true);
    setStable(found || message ? { phase: "failed", error: message || t("updates.timeout") } : { phase: "none", version: null });
  } finally {
    toStable = false;
  }
  return stableStatus();
}

// ---- The start window ----

function openSplash(phase) {
  const { BrowserWindow, nativeTheme, app } = electron();
  const w = new BrowserWindow({
    width: SPLASH.width,
    height: SPLASH.height,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    show: false,
    title: "Flowplan",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#16151b" : "#fcfbf8",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (event) => event.preventDefault());
  w.once("ready-to-show", () => !w.isDestroyed() && w.show());
  splashPhase(w, phase);
  app.emit("flowplan-update-splash", { phase });
  return w;
}
// The page has no bridge: its two texts come in the address, the phase as
// its fragment ("updating", "starting").
function splashPhase(w, phase) {
  if (w.isDestroyed()) return;
  const query = { lang: strings.locale(), updating: t("updates.splashUpdating"), starting: t("updates.splashStarting") };
  void w.webContents.loadFile(pagePath("update-splash.html"), { query, hash: phase === "starting" ? "starting" : "updating" }).catch(() => {});
}
function closeSplash() {
  clearTimeout(splashTimer);
  if (splash && !splash.isDestroyed()) splash.close();
  splash = null;
}

// At the start, before any window (main.js): "Startet …" for the first start
// of a version installed from here, and an update downloaded but not
// installed yet installed first. True when the app quits for it.
async function installAtStart(options = {}) {
  deps = { ...deps, ...options };
  const { app } = electron();
  if (!app.isPackaged || managedBy()) return false;
  const config = deps.readConfig();
  const current = app.getVersion();
  if (config.updateStarting) {
    writeConfig({ updateStarting: null });
    // Until the app's window is there (started()), at most a few seconds.
    if (startsWithSplash({ marker: config.updateStarting, current })) {
      splash = openSplash("starting");
      splashTimer = setTimeout(closeSplash, STARTING_MAX);
    }
    return false;
  }
  if (!splashAtStart({ pending: config.updatePending, current, kind: installKind(), managed: !!managedBy(), beta: betaOn() })) return false;
  prepare();
  splash = openSplash("updating");
  // The updater checks the downloaded file (its checksum) against the
  // release feed: "update-downloaded" without a new download. A newer
  // version that has to download first, no connection, nothing after a
  // while: the app starts as usual and the update installs when it quits.
  const found = await new Promise((resolve) => {
    const outcomes = { "update-downloaded": true, "download-progress": false, "update-not-available": false, error: false };
    const handlers = Object.fromEntries(Object.entries(outcomes).map(([name, value]) => [name, () => done(value)]));
    const timer = setTimeout(() => done(false), START_WAIT);
    function done(value) {
      clearTimeout(timer);
      for (const [name, handler] of Object.entries(handlers)) updater.off(name, handler);
      resolve(value);
    }
    for (const [name, handler] of Object.entries(handlers)) updater.on(name, handler);
    ask();
  });
  if (found && state.phase === "ready" && canInstall(kind)) {
    writeConfig({ updateStarting: state.version });
    splashPhase(splash, "starting");
    if (await install()) return true;
    writeConfig({ updateStarting: null });
  }
  closeSplash();
  return false;
}
// The app's window is there (main.js): the start window goes, and after the
// first start of a new version its notes show once – a moment later, after
// the instance has drawn.
let startedOnce = false;
function started() {
  closeSplash();
  if (startedOnce) return;
  startedOnce = true;
  setTimeout(whatsNew, Number(process.env.FLOWPLAN_WHATS_NEW_DELAY) || 2500);
}
function whatsNew() {
  const { app } = electron();
  const result = notesAfterUpdate({ pending: deps.readConfig().updatePending, current: app.getVersion(), level: deps.notesLevel?.() || "all", translate: t });
  if (!result.clear) return;
  writeConfig({ updatePending: null });
  if (result.card) openCard(result.card);
}

// "Was ist neu?" in the About window: this version's notes in the card of
// the window in front; without notes in the app, the version's release page.
function showCurrentNotes() {
  const { app, shell } = electron();
  const current = app.getVersion();
  const content = currentNotes({ current });
  const target = deps.getWindow();
  if (content && target && !target.isDestroyed()) {
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
    // Asked for: the keyboard goes to the notes.
    openCard(content, { focus: true });
    return "card";
  }
  if (versionLike(current)) void shell.openExternal(`https://${RELEASES}/releases/tag/v${current}`);
  return "page";
}

// What the app's own update pages show: the button its state, the card its
// notes – each only to its own page.
function pageState(sender) {
  if (corner && sender === corner.view.webContents) return cornerContent();
  if (card && sender === card.view.webContents) return card.content;
  return null;
}
// A click on the button or the card's button.
function act(id, sender) {
  const { shell } = electron();
  if (card && sender === card.view.webContents) return void (id === "close" && closeCard());
  if (!corner || sender !== corner.view.webContents || !["update", "retry", "dismiss", "page"].includes(id)) return;
  // The focus goes back to the page (also when the tip closes with Escape: "page").
  if (!corner.window.isDestroyed()) focusPage(corner.window);
  if (id === "page") return;
  // The pill's buttons: away, or the same check again.
  if (id === "dismiss" || id === "retry") {
    setPill(null);
    if (id === "retry") return void checkForUpdatesNow();
    return void render({ answer: false });
  }
  if (state.phase === "ready") return void restartToUpdate();
  // The ZIP of the new version (Windows portable) or the download page.
  if (state.phase === "manual-download") void shell.openExternal(state.download || DOWNLOAD_PAGE);
}
// The window changed (another profile, a window came back): the button
// follows; the progress too.
function refresh() {
  if (cornerContent() || corner) render({ answer: false });
}

// The overlay's buttons were measured, or full screen changed.
const relayoutCorner = () => layoutButton();

module.exports = {
  relayoutCorner,
  panesOf,
  setupUpdates,
  installAtStart,
  started,
  checkForUpdatesNow,
  restartToUpdate,
  betaChanged,
  backToStable,
  lookUpStable,
  stableStatus,
  act,
  pageState,
  resize,
  refresh,
  status: () => ({ phase: state.phase, version: state.version }),
  // None in the Mac App Store version: the App Store checks by itself.
  menuItem: () => (storeBuild({ packaged: electron().app.isPackaged }) ? null : checkItem(state)),
  feed,
  managedBy,
  buildInfo,
  installKind,
  windowsInstalled,
  canInstall,
  downloadUrl,
  channelOptions,
  stableOptions,
  stableOffer,
  stableTag,
  isDowngrade,
  wanted,
  channelFile,
  ymlVersion,
  mirrorChannel,
  reduce,
  button,
  notice,
  pill,
  tip,
  megabytes,
  cornerBounds,
  TIP_MAX,
  cornerWidth,
  cornerRoom,
  checkItem,
  pendingRecord,
  splashAtStart,
  startsWithSplash,
  notesAfterUpdate,
  currentNotes,
  showCurrentNotes,
  taskbarProgress,
  INITIAL,
  BUTTON,
  BUTTON_ROOM,
  PILL_MAX,
  DOWNLOAD_PAGE,
};
