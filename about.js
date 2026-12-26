// "Über Flowplan" / "About Flowplan" (the app menu on macOS, Help on Windows
// and Linux): a small window of the app's own (pages/about.html) instead of
// the system's About panel, the same on every system. Calm like the panel –
// the icon, the name, "Version 1.5.0-beta.2 (Beta)" – and below it:
//
// - the instance of the active profile, by its host alone ("Verbunden mit
//   app.flowplan.org · Flowplan 0.14.3"), and the other profiles' hosts.
//   The server's version is not public (flowplan#41: /api/health and
//   /api/openapi.json tell visitors no exact version); it comes from the
//   bootstrap the app reads anyway for quick capture (instance-api.js,
//   `instance.about.version`), with the profile's own session, read-only,
//   kept for ten minutes. Signed out, offline or an older instance:
//   "Server-Version unbekannt".
// - copyright and licence: "© 2026 Yannic Schuller · Open Source
//   (AGPL-3.0)", the licence from package.json (LICENSE is the GNU AGPL 3.0).
// - "Was ist neu?" (this version's notes in the "Was ist neu?" card, from
//   the notes the app carries – updates.showCurrentNotes()), "Dokumentation",
//   "Fehler melden" and "Website": the page names a link by its id only, the
//   address is decided here and opens in the default browser.
// - "Infos kopieren": app version and channel, Electron, Chromium and Node,
//   the system and its architecture, how the app was installed, the active
//   instance's host and version – to the clipboard, nothing is sent.
//
// One window at a time, not resizable, closed with Esc. The page asks only
// through its own channels (main.js answers them only to this window).
// The plain functions run in test/features.mjs and test/security.mjs with
// Node alone.
const path = require("node:path");
const { isPrerelease } = require("./release-notes");
const { STORE } = require("./store-build");

const COPYRIGHT = "2026 Yannic Schuller";
const SIZE = { width: 400, minHeight: 300, maxHeight: 640 };
const SERVER_TTL = 10 * 60_000;
const SERVER_WAIT = 6000;
const DOCS = "https://docs.flowplan.org";
// The links of the window: only these, by id.
const LINKS = {
  docs: (locale) => `${DOCS}/${locale === "de" ? "de" : "en"}/desktop-app`,
  report: () => "https://github.com/yannicschuller/flowplan/issues/new/choose",
  website: () => "https://flowplan.org",
};
const LINK_IDS = ["whats-new", "docs", "report", "website"];

// "AGPL-3.0-only" → "AGPL-3.0" (the SPDX id without its -only / -or-later).
function licenseLabel(spdx) {
  const value = String(spdx || "").trim();
  if (!/^[A-Za-z0-9.+-]{1,40}$/.test(value)) return "";
  return value.replace(/-only$/, "").replace(/-or-later$/, "+");
}
// The host of a profile's address: no scheme, path, user or password.
function hostOf(server) {
  try {
    const url = new URL(String(server || ""));
    return /^https?:$/.test(url.protocol) ? url.host : "";
  } catch {
    return "";
  }
}
// The instance's version as the bootstrap names it ("0.14.3", "0.15.0-beta.1",
// "dev"); anything else is unknown.
function cleanServerVersion(value) {
  return typeof value === "string" && /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/.test(value) ? value : null;
}
const OS_NAMES = { darwin: "macOS", win32: "Windows", linux: "Linux" };
// The system's name and version: macOS 15.1, Windows 10.0.26100, or a Linux
// distribution's PRETTY_NAME (/etc/os-release) with the kernel.
function osLabel({ platform, version, distro } = {}) {
  const name = OS_NAMES[platform] || String(platform || "unknown");
  if (platform === "linux") return [distro || name, version ? `(${name} ${version})` : ""].filter(Boolean).join(" ");
  return [name, version].filter(Boolean).join(" ");
}
// /etc/os-release → its PRETTY_NAME, or "".
function distroOf(text) {
  const m = /^PRETTY_NAME=(?:"([^"\n]{1,80})"|([^\s"\n]{1,80}))\s*$/m.exec(String(text || ""));
  return m ? (m[1] || m[2]).replace(/[^\p{L}\p{N} ._()/+-]/gu, "").trim() : "";
}
// How this copy came (updates.installKind(), a package manager, npm start).
const PACKAGING = {
  installer: "Windows setup",
  portable: "Windows ZIP (portable)",
  appimage: "AppImage",
  tar: "Linux .tar.gz",
  "mac-signed": "macOS app (signed)",
  "mac-unsigned": "macOS app (unsigned)",
};
function packagingLabel({ kind, managedBy, packaged = true } = {}) {
  if (!packaged) return "development (npm start)";
  if (managedBy === STORE) return STORE;
  if (managedBy) return `${managedBy} (package manager)`;
  return PACKAGING[kind] || "unknown";
}

// What the window shows. `server`: { version } once asked (version null:
// unknown), undefined while it is being asked.
function aboutModel({ version, beta, license, profile, others = [], server, translate }) {
  const host = profile ? hostOf(profile.server) : "";
  const known = cleanServerVersion(server?.version);
  let instance;
  if (!host) instance = translate("about.notConnected");
  else if (server === undefined) instance = translate("about.connectedHost", host);
  else if (known) instance = translate("about.connected", host, known);
  else instance = translate("about.connectedUnknown", host);
  const otherHosts = [...new Set(others.map((p) => hostOf(p?.server)).filter((h) => h && h !== host))].slice(0, 5);
  const label = licenseLabel(license);
  return {
    name: "Flowplan",
    version: beta ? translate("updates.versionBeta", version) : translate("updates.version", version),
    beta: !!beta,
    instance,
    others: otherHosts.length ? translate("about.otherProfiles", otherHosts.join(", ")) : "",
    copyright: label ? translate("about.copyright", COPYRIGHT, label) : `© ${COPYRIGHT}`,
    links: LINK_IDS.map((id) => ({ id, label: translate(id === "whats-new" ? "updates.whatsNew" : `about.${id}`) })),
    copy: translate("about.copy"),
    copyHint: translate("about.copyHint"),
    copied: translate("about.copied"),
  };
}

// "Infos kopieren": plain English lines for a bug report (GitHub's
// language), the same in every app language. Nothing personal: the host of
// the active instance only, no profile names, no paths.
function detailsText({ version, beta, betaUpdates, versions = {}, platform, osVersion, distro, arch, packaging, profile, server }) {
  const channel = beta ? "beta" : betaUpdates ? "stable (beta updates on)" : "stable";
  const host = profile ? hostOf(profile.server) : "";
  const known = cleanServerVersion(server?.version);
  const lines = [
    `Flowplan Desktop ${version} (${channel})`,
    `Electron ${versions.electron || "?"} · Chromium ${versions.chrome || "?"} · Node ${versions.node || "?"}`,
    `OS: ${osLabel({ platform, version: osVersion, distro })} · ${arch || "?"}`,
    `Packaging: ${packaging || "unknown"}`,
    `Instance: ${host ? `${host} · ${known ? `Flowplan ${known}` : "server version unknown"}` : "none"}`,
  ];
  return lines.join("\n");
}

// ---- Electron ----

// deps: t(key, …), locale(), activeProfile(), profiles(), apiFor(profile),
// installKind(), managedBy(), betaUpdates(), showWhatsNew(), openExternal(url),
// dark(), license.
function setupAbout(deps) {
  const { BrowserWindow, app, clipboard } = require("electron");
  const os = require("node:os");
  const fs = require("node:fs");
  let window = null;
  const servers = new Map(); // server address → { version, at }
  let distro = null;

  const version = () => app.getVersion();
  const beta = () => isPrerelease(version());
  const others = () => (deps.profiles() || []).filter((p) => p && p.id !== deps.activeProfile()?.id);
  const known = (profile) => {
    const entry = profile && servers.get(profile.server);
    return entry && Date.now() - entry.at < SERVER_TTL ? { version: entry.version } : undefined;
  };
  // The instance's version from its bootstrap, with the profile's own session (instance-api.js).
  async function lookUp(profile) {
    if (!profile || !hostOf(profile.server)) return null;
    const cached = known(profile);
    if (cached) return cached;
    let found = null;
    try {
      const boot = await Promise.race([deps.apiFor(profile).bootstrap(), new Promise((resolve) => setTimeout(() => resolve(null), SERVER_WAIT))]);
      found = cleanServerVersion(boot?.version);
    } catch {}
    servers.set(profile.server, { version: found, at: Date.now() });
    return { version: found };
  }
  function linuxDistro() {
    if (distro !== null) return distro;
    try {
      distro = process.platform === "linux" ? distroOf(fs.readFileSync("/etc/os-release", "utf8")) : "";
    } catch {
      distro = "";
    }
    return distro;
  }
  const model = (server) => aboutModel({ version: version(), beta: beta(), license: deps.license, profile: deps.activeProfile(), others: others(), server, translate: deps.t });
  function details() {
    const profile = deps.activeProfile();
    return detailsText({
      version: version(),
      beta: beta(),
      betaUpdates: deps.betaUpdates(),
      versions: process.versions,
      platform: process.platform,
      osVersion: typeof process.getSystemVersion === "function" ? process.getSystemVersion() : os.release(),
      distro: linuxDistro(),
      arch: process.arch,
      packaging: packagingLabel({ kind: deps.installKind(), managedBy: deps.managedBy(), packaged: app.isPackaged }),
      profile,
      server: known(profile),
    });
  }

  function show() {
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      return window;
    }
    const w = new BrowserWindow({
      width: SIZE.width,
      height: 380,
      useContentSize: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      title: deps.t("menu.about"),
      show: false,
      autoHideMenuBar: true,
      backgroundColor: deps.dark() ? "#16151b" : "#fcfbf8",
      webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    window = w;
    w.setMenuBarVisibility(false);
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (event) => event.preventDefault());
    // Esc closes it, like a panel.
    w.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "Escape" && !input.alt && !input.control && !input.meta && !input.shift) {
        event.preventDefault();
        w.close();
      }
    });
    w.once("ready-to-show", () => w.show());
    w.on("closed", () => {
      if (window === w) window = null;
    });
    void w.loadFile(path.join(__dirname, "pages", "about.html"), { query: { lang: deps.locale() } }).catch(() => {});
    app.emit("flowplan-about", w.webContents);
    return w;
  }
  // The page's channels (main.js answers them only to this window).
  const page = {
    info: () => model(known(deps.activeProfile())),
    server: async () => model(await lookUp(deps.activeProfile())),
    open(id) {
      if (id === "whats-new") return deps.showWhatsNew();
      if (LINK_IDS.includes(id) && Object.hasOwn(LINKS, id)) deps.openExternal(LINKS[id](deps.locale()));
    },
    copy() {
      const text = details();
      clipboard.writeText(text);
      app.emit("flowplan-about-copied", text);
      return true;
    },
    // The page's height: the window follows, within limits; its width stays.
    size(height) {
      if (!window || window.isDestroyed() || !Number.isFinite(height)) return;
      const h = Math.round(Math.min(SIZE.maxHeight, Math.max(SIZE.minHeight, height)));
      const [, now] = window.getContentSize();
      if (now !== h) window.setContentSize(SIZE.width, h);
    },
  };
  return { show, page, window: () => window, details };
}

module.exports = { setupAbout, aboutModel, detailsText, licenseLabel, hostOf, cleanServerVersion, osLabel, distroOf, packagingLabel, LINKS, LINK_IDS, COPYRIGHT, SIZE };
