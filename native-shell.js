// The app's place in the system (flowplan-desktop#11, #15) – what main.js
// asks of it, with Electron:
//
// - the window's frame (window-chrome.js): the options a window of a
//   profile is made with, the page told about it (and about full screen)
//   through the bridge, the instance's opt-in remembered – and forgotten
//   again when a page of the instance no longer opts in;
// - recently opened pages (recent-pages.js): watched in every window of an
//   instance, kept, and offered in the Dock menu (macOS) and the jump list
//   (Windows);
// - where the start goes back to (session-restore.js): the main window's
//   last address, kept as it changes;
// - a faster start: a connection to the instance opened while the app
//   still sets itself up (Chromium's preconnect).
//
// deps: readConfig(), writeConfig(patch), state(), findProfile(id), t,
// settings(), sessionFor(profile), open(profileId, url) – a recent page
// clicked in the Dock menu –, changed() – the Dock menu and jump list are
// due again –, ownInstance(event) – the profile when the sender is the main
// frame of its own instance's page, else null –,
// overlayChanged(window) – the overlay's buttons were measured or full
// screen changed: the update button moves aside (updates.js).
const os = require("node:os");
const chromeRules = require("./window-chrome");
const recentRules = require("./recent-pages");
const restoreRules = require("./session-restore");

// How long a page stays open before it counts as opened, and how long an
// instance's page has after loading to opt in again.
const RECENT_AFTER = 1500;
const OPT_IN_WITHIN = 15000;

function setupNativeShell(deps) {
  const { app, ipcMain, nativeTheme, BrowserWindow } = require("electron");
  const frames = new WeakMap(); // BrowserWindow → its frame
  const byContents = new WeakMap(); // webContents → its window (or rail view)
  const optedIn = new WeakSet(); // webContents whose current page opted in
  const windows = new Map(); // BrowserWindow → profile id

  // ---- The window's frame ----
  const frameFor = (profile) => chromeRules.frameOf(process.platform, os.release(), chromeRules.chromeOf(deps.readConfig(), profile?.id), { nativeTitleBar: deps.settings().nativeTitleBar === true });
  const NO_FRAME = { titleBar: false, overlay: false, material: false };
  // The options a new window of the profile is made with.
  const windowOptions = (profile) => chromeRules.windowOptions(frameFor(profile), { dark: nativeTheme.shouldUseDarkColors });
  // The update button's room (updates.js): its window, and with the rail
  // every view in that window's frame.
  let corner = { window: null, inset: 0 };
  const insetRightOf = (w) => (corner.window && (w === corner.window || w.ownerWindow === corner.window) ? corner.inset : 0);
  const chromeOf = (w) => chromeRules.pageChrome(frames.get(w) || NO_FRAME, { fullScreen: !w.isDestroyed() && w.isFullScreen(), restoreLayout: deps.settings().restoreWindows, insetRight: insetRightOf(w) });
  function tell(w) {
    if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send("flowplan:window-chrome", chromeOf(w));
  }
  // The corner's room on instances whose top bar does not read
  // --desktop-titlebar-inset-right (Flowplan ≤ 0.14.2, window-chrome.js
  // TOP_BAR_CSS): one sheet per document in the top frame of the instance's
  // own pages while the corner shows, removed when it goes. A document that
  // is navigated away takes its sheet with it (did-navigate).
  const topBarSheets = new WeakMap(); // webContents → Promise of its sheet's key
  function dropTopBar(contents) {
    const key = topBarSheets.get(contents);
    if (!key) return;
    topBarSheets.delete(contents);
    key.then((k) => {
      if (k && !contents.isDestroyed()) contents.removeInsertedCSS(k).catch(() => {});
    });
  }
  function syncTopBar(w) {
    if (w.isDestroyed() || w.webContents.isDestroyed()) return;
    const contents = w.webContents;
    const own = deps.findProfile(windows.get(w));
    const wanted = insetRightOf(w) > 0 && !!own && chromeRules.insetsTopBar(contents.getURL(), own.server);
    if (!wanted) return dropTopBar(contents);
    if (topBarSheets.has(contents)) return;
    let key;
    try {
      key = Promise.resolve(contents.insertCSS(chromeRules.TOP_BAR_CSS)).catch(() => null);
    } catch {
      key = Promise.resolve(null);
    }
    topBarSheets.set(contents, key);
  }
  // Mica follows the instance's choice at once; the inset title bar only
  // with the next window (a window's style is fixed when it is made).
  function applyMaterial(profileId) {
    for (const [w, id] of windows) {
      // A view of the instance rail (#12): its frame has the system's frame.
      if (id !== profileId || w.isDestroyed() || w.ownerWindow) continue;
      const now = frameFor(deps.findProfile(id));
      const was = frames.get(w) || NO_FRAME;
      if (now.material === was.material) continue;
      try {
        w.setBackgroundMaterial(now.material ? "mica" : "none");
        w.setBackgroundColor(now.material ? "#00000000" : nativeTheme.shouldUseDarkColors ? chromeRules.BACKGROUND.dark : chromeRules.BACKGROUND.light);
      } catch {}
      frames.set(w, { ...was, material: now.material });
      tell(w);
    }
  }
  function optIn(profile, patch) {
    const config = deps.readConfig();
    const before = chromeRules.chromeOf(config, profile.id);
    const next = chromeRules.withChrome(config, deps.state(), profile.id, patch);
    const after = chromeRules.chromeOf({ windowChrome: next }, profile.id);
    if (before.titleBar === after.titleBar && before.material === after.material && before.overlay === after.overlay) return;
    deps.writeConfig({ windowChrome: next });
    app.emit("flowplan-window-chrome", { profileId: profile.id, ...after });
    applyMaterial(profile.id);
  }
  // The page asks how its window is framed (sync: before its first paint).
  ipcMain.on("flowplan:window-chrome", (event) => {
    let answer = null;
    try {
      const w = byContents.get(event.sender) || BrowserWindow.fromWebContents(event.sender);
      if (w && deps.ownInstance(event)) answer = chromeOf(w);
    } catch {}
    event.returnValue = answer;
  });
  // The instance says what it is ready for ({ titleBar, material }).
  ipcMain.on("flowplan:window-chrome-opt-in", (event, value) => {
    const profile = deps.ownInstance(event);
    if (!profile || !value || typeof value !== "object") return;
    optedIn.add(event.sender);
    optIn(profile, { titleBar: value.titleBar === true, material: value.material === true, overlay: value.overlay === true });
  });

  // ---- The overlay's buttons (Windows and Linux, flowplan#1374) ----
  // Their colours follow the top bar: the page names them (its light or
  // dark look, which may differ from the system's); until it does, and for
  // a page that never does, the app's own for the system's look.
  const overlayColors = new WeakMap(); // BrowserWindow → { color, symbolColor } the page named
  const overlayRooms = new WeakMap(); // BrowserWindow → px the buttons take at the right
  const overlayHeights = new WeakMap(); // BrowserWindow → px the buttons are high
  const zoomOf = (contents) => contents?.getZoomFactor?.() || 1;
  function paintOverlay(w) {
    if (w.isDestroyed() || !frames.get(w)?.overlay) return;
    try {
      const look = chromeRules.overlayColors({ dark: nativeTheme.shouldUseDarkColors, ...(overlayColors.get(w) || {}), zoom: zoomOf(w.webContents) });
      w.setTitleBarOverlay(look);
      overlayHeights.set(w, look.height);
    } catch {}
  }
  // The window of a page of the instance with the overlay, or null.
  const overlayWindow = (event) => {
    try {
      const w = byContents.get(event.sender) || BrowserWindow.fromWebContents(event.sender);
      return w && !w.ownerWindow && frames.get(w)?.overlay && deps.ownInstance(event) ? w : null;
    } catch {
      return null;
    }
  };
  ipcMain.on("flowplan:titlebar-colors", (event, value) => {
    const w = overlayWindow(event);
    if (!w || !value || typeof value !== "object") return;
    const color = chromeRules.cleanColor(value.color);
    const symbolColor = chromeRules.cleanColor(value.symbolColor);
    overlayColors.set(w, { color, symbolColor });
    paintOverlay(w);
  });
  ipcMain.on("flowplan:titlebar-area", (event, value) => {
    const w = overlayWindow(event);
    if (!w) return;
    // Zoomed since: the buttons as high as the top bar again (flowplan#1775).
    const zoom = zoomOf(event.sender);
    if (chromeRules.overlayHeight(zoom) !== (overlayHeights.get(w) ?? chromeRules.OVERLAY_HEIGHT)) paintOverlay(w);
    const room = chromeRules.controlsRoom(value, zoom);
    if (overlayRooms.get(w) === room) return;
    overlayRooms.set(w, room);
    deps.overlayChanged?.(w);
  });
  nativeTheme.on?.("updated", () => {
    for (const w of windows.keys()) if (!overlayColors.get(w)?.color) paintOverlay(w);
  });
  // How far down the page's top bar starts (preload.js sendTop): CSS px of
  // the page, on the screen as much more as it is zoomed.
  const topBars = new WeakMap(); // webContents → px
  ipcMain.on("flowplan:top-bar", (event, value) => {
    if (!deps.ownInstance(event)) return;
    // Laid out again even with the same number: with the rail another page
    // may be the one in front now (it reports when it becomes visible).
    topBars.set(event.sender, chromeRules.topBarOffset(value));
    deps.overlayChanged?.(byContents.get(event.sender) || BrowserWindow.fromWebContents(event.sender));
  });
  function topBarTop(contents) {
    if (!contents || contents.isDestroyed()) return 0;
    return Math.round((topBars.get(contents) || 0) * (contents.getZoomFactor?.() || 1));
  }
  // What the update button keeps free at the window's right edge
  // (updates.js): the overlay's buttons, 0 without them or in full screen.
  function controlsRoom(w) {
    if (!w || w.isDestroyed() || !frames.get(w)?.overlay || w.isFullScreen()) return 0;
    return overlayRooms.get(w) ?? chromeRules.OVERLAY_CONTROLS;
  }

  // ---- Recent pages ----
  function remember(profileId, url, title) {
    const config = deps.readConfig();
    const next = recentRules.addRecent(config, deps.state(), { profileId, url, title });
    const before = recentRules.recentOf(config, deps.state());
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    deps.writeConfig({ recentPages: next });
    app.emit("flowplan-recent", next);
    deps.changed();
  }
  const shownRecent = () => recentRules.shownRecent(deps.readConfig(), deps.state());
  // The Dock menu's recent pages (macOS), above the profiles.
  function dockItems() {
    const recent = shownRecent();
    if (!recent.length) return [];
    return [{ label: deps.t("recent.title"), enabled: false }, ...recent.map((e) => ({ label: e.label, click: () => deps.open(e.profile, e.url) })), { type: "separator" }];
  }
  // The jump list (Windows): recent pages and the profiles.
  function applyJumpList(profiles) {
    if (process.platform !== "win32" || !app.isPackaged) return;
    let removed = [];
    try {
      removed = app.getJumpListSettings().removedItems || [];
    } catch {}
    const lists = recentRules.jumpList({ recent: shownRecent(), profiles, execPath: process.execPath, t: deps.t, removed });
    let result = "error";
    try {
      result = app.setJumpList(lists.length ? lists : null);
    } catch {}
    // A list Windows refuses (a removed item, a full category): the profiles alone.
    if (result !== "ok") {
      try {
        app.setJumpList(lists.filter((c) => c.type === "tasks"));
      } catch {}
    }
  }

  // ---- Every window of an instance ----
  function track(w, profileId, { primary }) {
    // The frame it was made with a moment ago (windowOptions).
    // A view of the instance rail (#12, instance-views.js) is in the rail's
    // frame, which has the system's title bar and background: the page
    // leaves no room and shows no Mica there.
    frames.set(w, w.ownerWindow ? NO_FRAME : frameFor(deps.findProfile(profileId)));
    windows.set(w, profileId);
    const contents = w.webContents;
    byContents.set(contents, w);
    let recentTimer = null;
    let lastTimer = null;
    let optTimer = null;
    const profile = () => deps.findProfile(profileId);
    // A page that stayed a moment, with its title, is "opened".
    const seen = () => {
      clearTimeout(recentTimer);
      recentTimer = setTimeout(() => {
        const own = profile();
        if (!own || w.isDestroyed() || contents.isDestroyed()) return;
        remember(own.id, contents.getURL(), contents.getTitle());
      }, RECENT_AFTER);
    };
    // The main window's address, for the next start.
    const saveLast = () => {
      clearTimeout(lastTimer);
      lastTimer = null;
      const own = profile();
      if (!own || w.isDestroyed() || contents.isDestroyed()) return;
      const url = contents.getURL();
      const config = deps.readConfig();
      const next = restoreRules.withLastPage(config, deps.state(), own.id, url);
      if (JSON.stringify(next) !== JSON.stringify(config.lastPage || {})) deps.writeConfig({ lastPage: next });
    };
    const laterLast = () => {
      clearTimeout(lastTimer);
      lastTimer = setTimeout(saveLast, 1000);
    };
    contents.on("page-title-updated", seen);
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
      if (!isMainFrame) return;
      seen();
      if (primary) laterLast();
    });
    contents.on("did-navigate", () => {
      optedIn.delete(contents);
      topBars.delete(contents);
      // A new document: the old one's sheet went with it.
      dropTopBar(contents);
      if (primary) laterLast();
    });
    // An instance that stopped opting in (an older version again): its
    // windows get the system's frame from the next one on. Judged by the
    // web app itself (the instance's "/" in the main window) – not by a
    // shared page, the sign-in or the app's own pages.
    if (primary)
      contents.on("did-finish-load", () => {
        clearTimeout(optTimer);
        const own = profile();
        const chosen = chromeRules.chromeOf(deps.readConfig(), profileId);
        if (!own || (!chosen.titleBar && !chosen.material && !chosen.overlay)) return;
        optTimer = setTimeout(() => {
          if (w.isDestroyed() || contents.isDestroyed() || optedIn.has(contents)) return;
          let url;
          try {
            url = new URL(contents.getURL());
          } catch {
            return;
          }
          if (url.origin !== own.server || url.pathname !== "/") return;
          optIn(own, { titleBar: false, material: false, overlay: false });
        }, OPT_IN_WITHIN);
      });
    contents.on("dom-ready", () => syncTopBar(w));
    // Full screen: no traffic lights (no overlay buttons), so no room left
    // for them.
    const fullScreen = () => {
      tell(w);
      if (frames.get(w)?.overlay) deps.overlayChanged?.(w);
    };
    w.on("enter-full-screen", fullScreen);
    w.on("leave-full-screen", fullScreen);
    if (primary) w.on("close", () => lastTimer && saveLast());
    w.on("closed", () => {
      clearTimeout(recentTimer);
      clearTimeout(lastTimer);
      clearTimeout(optTimer);
      windows.delete(w);
    });
  }

  // ---- The start ----
  // The address the main window starts with (null: the start page).
  const startAddress = (profile) => restoreRules.startAddress(deps.readConfig(), profile, { restore: deps.settings().restoreWindows });
  // A connection to the instance while the app still sets itself up.
  function preconnect(profile) {
    if (!profile?.server) return;
    try {
      deps.sessionFor(profile).preconnect({ url: profile.server, numSockets: 2 });
    } catch {}
  }
  // A profile is gone: its recent pages, last address and frame too.
  function forgetProfile(id) {
    const config = deps.readConfig();
    const state = { profiles: (deps.state()?.profiles || []).filter((p) => p.id !== id) };
    deps.writeConfig({ recentPages: recentRules.recentOf(config, state), lastPage: restoreRules.withLastPage(config, state, null, null), windowChrome: chromeRules.withChrome(config, state, null, null) });
  }

  // The update button came, went or moved to another window: the pages
  // that leave room for it hear it (--desktop-titlebar-inset-right).
  function setCornerInset(window, inset) {
    const next = { window: inset > 0 ? window || null : null, inset: inset > 0 ? inset : 0 };
    if (next.window === corner.window && next.inset === corner.inset) return;
    const touched = [corner.window, next.window];
    corner = next;
    for (const w of windows.keys())
      if (!w.isDestroyed() && touched.some((t) => t && (w === t || w.ownerWindow === t))) {
        tell(w);
        syncTopBar(w);
      }
  }
  return { windowOptions, track, dockItems, applyJumpList, startAddress, preconnect, forgetProfile, chromeOf, setCornerInset, controlsRoom, topBarTop };
}

module.exports = { setupNativeShell, RECENT_AFTER, OPT_IN_WITHIN };
