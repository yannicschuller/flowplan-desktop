// The window's frame on each system (flowplan-desktop#15):
//
// - macOS: the traffic lights inset into Flowplan's top bar
//   (titleBarStyle "hiddenInset", placed in the middle of its 57 px) – once
//   the instance said it leaves room for them; in full screen they are
//   hidden, and the page gets no inset (no empty strip).
// - Windows and Linux (flowplan#1374): no system title bar – Flowplan's top
//   bar is the title bar (titleBarStyle "hidden" with titleBarOverlay): the
//   system draws minimise, maximise and close over its right end, in the
//   top bar's colours (the page names them, light or dark), and the top bar
//   is the window's drag area. Once the instance said it leaves room for
//   them (opt-in `overlay`).
// - Windows 11 (22H2 and newer): Mica behind the window
//   (backgroundMaterial), once the instance said its sidebar lets it show
//   through.
//
// The setting "Titelleiste des Systems verwenden" (nativeTitleBar,
// settings.js) keeps the system's title bar on every system, in case the
// own one gets in the way.
//
// An instance opts in from its page (window.FlowplanDesktop.windowChrome
// .optIn, preload.js); it is remembered per profile in config.json
// (`windowChrome`) – a window's frame is chosen when it is made, so the inset
// title bar comes with the next window (the next start, another profile).
// The page learns the frame through the same bridge and through attributes
// on <html> (data-desktop-titlebar="inset" | "overlay",
// data-desktop-material="mica") with the custom properties
// --desktop-titlebar-inset-left and --desktop-titlebar-height; with the
// overlay Chromium also gives it env(titlebar-area-x/-y/-width/-height) –
// README "Window frame".
//
// Plain functions without Electron (test/features.mjs).

// Flowplan's top bar (flowplan app/globals.css .topbar).
const TOP_BAR_HEIGHT = 57;
// The traffic lights (three 12 px buttons over 52 px, 14 px high) in the
// middle of the top bar above its 1 px border line, as far from the left
// edge as from the top.
const TRAFFIC_LIGHTS = { x: 21, y: Math.round((TOP_BAR_HEIGHT - 1 - 14) / 2) };
// The room the page leaves for them: their width and a gap.
const INSET_LEFT = TRAFFIC_LIGHTS.x + 52 + 15;
// Windows 11 22H2: the first build with system backdrops for apps.
const MICA_BUILD = 22621;

const BACKGROUND = { light: "#fcfbf8", dark: "#16151b" };
// The overlay's buttons (Windows and Linux): as high as the top bar above
// its 1 px border line, so the line runs on under them. Their colours until
// the page names its own (flowplan app/globals.css --bg and --text).
const OVERLAY_HEIGHT = TOP_BAR_HEIGHT - 1;
const SYMBOL = { light: "#1d1c22", dark: "#ecebf1" };
// The room the buttons take at the right until the page measured it
// (Windows: three 46 px buttons).
const OVERLAY_CONTROLS = 138;
const OVERLAY_PLATFORMS = new Set(["win32", "linux"]);

// Mica needs Windows 11 22H2 or newer (os.release() "10.0.22621").
function micaSupported(platform, release) {
  if (platform !== "win32") return false;
  const [major, , build] = String(release || "")
    .split(".")
    .map(Number);
  return major >= 10 && Number.isInteger(build) && build >= MICA_BUILD;
}
const OPT_INS = ["titleBar", "material", "overlay"];
const cleanOptIn = (value) => ({ titleBar: value?.titleBar === true, material: value?.material === true, overlay: value?.overlay === true });

// What an instance opted in to, for a profile.
function chromeOf(config, profileId) {
  const all = config && typeof config.windowChrome === "object" && config.windowChrome ? config.windowChrome : {};
  return cleanOptIn(profileId ? all[profileId] : null);
}
// config.json's windowChrome with a profile's choice changed; profiles that
// no longer exist fall away.
function withChrome(config, state, profileId, patch) {
  const all = config && typeof config.windowChrome === "object" && config.windowChrome ? config.windowChrome : {};
  const ids = new Set((state?.profiles || []).map((p) => p.id));
  const next = {};
  for (const [id, value] of Object.entries(all)) if (ids.has(id)) next[id] = cleanOptIn(value);
  if (ids.has(profileId)) {
    const merged = { ...cleanOptIn(next[profileId]) };
    for (const key of OPT_INS) if (typeof patch?.[key] === "boolean") merged[key] = patch[key];
    if (OPT_INS.some((key) => merged[key])) next[profileId] = merged;
    else delete next[profileId];
  }
  return next;
}

// What a window of the profile is made with: { titleBar, overlay, material }
// of the frame this system can give it. `nativeTitleBar` (the setting):
// the system's title bar, whatever the instance opted in to.
function frameOf(platform, release, optIn, { nativeTitleBar = false } = {}) {
  const chosen = cleanOptIn(optIn);
  const own = !nativeTitleBar;
  return {
    titleBar: own && platform === "darwin" && chosen.titleBar,
    overlay: own && OVERLAY_PLATFORMS.has(platform) && chosen.overlay,
    material: chosen.material && micaSupported(platform, release),
  };
}
// A colour the page names for the overlay: #rgb, #rrggbb (with alpha) or
// rgb()/rgba() – what getComputedStyle gives; anything else is null.
const COLOR = /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|rgba?\(\s*\d{1,3}(\.\d+)?\s*,\s*\d{1,3}(\.\d+)?\s*,\s*\d{1,3}(\.\d+)?\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/i;
function cleanColor(value) {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length <= 40 && COLOR.test(text) ? text : null;
}
// How high the overlay's buttons are: the page's top bar is as much higher or
// lower on the screen as the page is zoomed (flowplan#1775), the buttons are
// drawn by the system and are not. Never too low to click.
const OVERLAY_LEAST = 24;
function overlayHeight(zoom = 1) {
  return zoom > 0 && Number.isFinite(zoom) ? Math.max(OVERLAY_LEAST, Math.floor(OVERLAY_HEIGHT * zoom)) : OVERLAY_HEIGHT;
}
// The overlay's colours: what the page named, else the app's light or dark.
function overlayColors({ dark = false, color = null, symbolColor = null, zoom = 1 } = {}) {
  return {
    color: cleanColor(color) || (dark ? BACKGROUND.dark : BACKGROUND.light),
    symbolColor: cleanColor(symbolColor) || (dark ? SYMBOL.dark : SYMBOL.light),
    height: overlayHeight(zoom),
  };
}
// The room the buttons take at the window's right edge, from the title bar
// area the page measured (navigator.windowControlsOverlay): its width
// minus the area's right end; the default while nothing was measured. The
// page measures in its own px, the window's are as much more as it is zoomed.
function controlsRoom(area, zoom = 1) {
  const x = Number(area?.x);
  const width = Number(area?.width);
  const viewport = Number(area?.viewport);
  if (![x, width, viewport].every(Number.isFinite) || viewport <= 0 || width < 0 || x < 0) return OVERLAY_CONTROLS;
  const room = Math.round((viewport - x - width) * (zoom > 0 ? zoom : 1));
  return room >= 0 && room <= 400 ? room : OVERLAY_CONTROLS;
}
// How far down the page's top bar starts, as the page's preload measured it
// (preload.js sendTop): whole px, 0 for anything odd; a page that puts it
// further down than a few notices keeps the button near the top.
const TOP_BAR_MOST = 240;
function topBarOffset(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(Math.round(value), TOP_BAR_MOST) : 0;
}
// The BrowserWindow options for that frame.
function windowOptions(frame, { dark = false } = {}) {
  const options = {};
  if (frame.titleBar) Object.assign(options, { titleBarStyle: "hiddenInset", trafficLightPosition: { ...TRAFFIC_LIGHTS } });
  if (frame.overlay) Object.assign(options, { titleBarStyle: "hidden", titleBarOverlay: overlayColors({ dark }) });
  if (frame.material) Object.assign(options, { backgroundMaterial: "mica", backgroundColor: "#00000000" });
  else options.backgroundColor = dark ? BACKGROUND.dark : BACKGROUND.light;
  return options;
}
// What the page is told (the bridge, the attributes on <html>).
// `insetRight`: the room the green update button – or the download ring or
// the pill of a check in its place, as wide as it is – takes at the right
// end of the top bar while it is there (updates.js cornerRoom()), on every
// system; 0 otherwise.
function pageChrome(frame, { fullScreen = false, restoreLayout = true, insetRight = 0 } = {}) {
  const inset = !!frame.titleBar && !fullScreen;
  // In full screen the system hides the overlay's buttons as well.
  const overlay = !!frame.overlay && !fullScreen;
  return {
    version: 1,
    titleBar: inset ? "inset" : overlay ? "overlay" : "native",
    insetLeft: inset ? INSET_LEFT : 0,
    insetRight: Number.isFinite(insetRight) && insetRight > 0 ? Math.min(400, Math.round(insetRight)) : 0,
    height: inset || overlay ? TOP_BAR_HEIGHT : 0,
    fullScreen: !!fullScreen,
    material: frame.material ? "mica" : "none",
    restoreLayout: restoreLayout !== false,
  };
}

// The room for the corner on instances from before it (Flowplan ≤ 0.14.2):
// their top bar does not read --desktop-titlebar-inset-right, so the update
// button covered its last button ("⋯"). While the corner shows, the app
// adds the rule newer instances have themselves (flowplan app/globals.css
// .topbar) to the top frame of the instance's own pages
// (webContents.insertCSS, native-shell.js) – on newer ones it is the same
// rule, so nothing changes there. insertCSS goes past the page's CSP
// (style-src): it is the browser's own sheet, not one the page loads.
const TOP_BAR_CSS = ".topbar { padding-right: max(27px, var(--desktop-titlebar-inset-right, 0px)) !important; }";
// Whether a page gets that rule: only the instance's own origin.
function insetsTopBar(pageUrl, server) {
  try {
    const page = new URL(pageUrl);
    if (page.protocol !== "https:" && page.protocol !== "http:") return false;
    return page.origin === new URL(server).origin;
  } catch {
    return false;
  }
}

module.exports = { TOP_BAR_CSS, insetsTopBar, TOP_BAR_HEIGHT, TRAFFIC_LIGHTS, INSET_LEFT, MICA_BUILD, BACKGROUND, SYMBOL, OVERLAY_HEIGHT, OVERLAY_CONTROLS, cleanColor, overlayHeight, overlayColors, controlsRoom, topBarOffset, TOP_BAR_MOST, micaSupported, chromeOf, withChrome, frameOf, windowOptions, pageChrome };
