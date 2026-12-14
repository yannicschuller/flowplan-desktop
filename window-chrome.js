// The window's frame on each system (flowplan-desktop#15):
//
// - macOS: the traffic lights inset into Flowplan's top bar
//   (titleBarStyle "hiddenInset", placed in the middle of its 57 px) – once
//   the instance said it leaves room for them; in full screen they are
//   hidden, and the page gets no inset (no empty strip).
// - Windows 11 (22H2 and newer): Mica behind the window
//   (backgroundMaterial), once the instance said its sidebar lets it show
//   through. The system's own title bar stays – with the menu bar under
//   Alt and the snap layouts on the maximise button.
// - Linux: the system's frame, as before.
//
// An instance opts in from its page (window.FlowplanDesktop.windowChrome
// .optIn, preload.js); it is remembered per profile in config.json
// (`windowChrome`) – a window's frame is chosen when it is made, so the inset
// title bar comes with the next window (the next start, another profile).
// The page learns the frame through the same bridge and through attributes
// on <html> (data-desktop-titlebar="inset", data-desktop-material="mica")
// with the custom properties --desktop-titlebar-inset-left and
// --desktop-titlebar-height – README "Window frame".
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

// Mica needs Windows 11 22H2 or newer (os.release() "10.0.22621").
function micaSupported(platform, release) {
  if (platform !== "win32") return false;
  const [major, , build] = String(release || "")
    .split(".")
    .map(Number);
  return major >= 10 && Number.isInteger(build) && build >= MICA_BUILD;
}
const cleanOptIn = (value) => ({ titleBar: value?.titleBar === true, material: value?.material === true });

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
    for (const key of ["titleBar", "material"]) if (typeof patch?.[key] === "boolean") merged[key] = patch[key];
    if (merged.titleBar || merged.material) next[profileId] = merged;
    else delete next[profileId];
  }
  return next;
}

// What a window of the profile is made with: { titleBar, material } of the
// frame this system can give it.
function frameOf(platform, release, optIn) {
  const chosen = cleanOptIn(optIn);
  return { titleBar: platform === "darwin" && chosen.titleBar, material: chosen.material && micaSupported(platform, release) };
}
// The BrowserWindow options for that frame.
function windowOptions(frame, { dark = false } = {}) {
  const options = {};
  if (frame.titleBar) Object.assign(options, { titleBarStyle: "hiddenInset", trafficLightPosition: { ...TRAFFIC_LIGHTS } });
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
  return {
    version: 1,
    titleBar: inset ? "inset" : "native",
    insetLeft: inset ? INSET_LEFT : 0,
    insetRight: Number.isFinite(insetRight) && insetRight > 0 ? Math.min(400, Math.round(insetRight)) : 0,
    height: inset ? TOP_BAR_HEIGHT : 0,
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

module.exports = { TOP_BAR_CSS, insetsTopBar, TOP_BAR_HEIGHT, TRAFFIC_LIGHTS, INSET_LEFT, MICA_BUILD, BACKGROUND, micaSupported, chromeOf, withChrome, frameOf, windowOptions, pageChrome };
