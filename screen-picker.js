// Sharing the screen in a call (flowplan#955): the instance's call asks for
// getDisplayMedia(), and the app asks the person which screen or window to
// share – a small window of its own (pages/screen-picker.html) with a
// preview of each, Share and Cancel. Nothing is shared without that choice.
//
// - macOS: needs "Screen & System Audio Recording" (System Settings →
//   Privacy & Security); without it the picker says so and opens that page.
// - Windows: every screen and window, from desktopCapturer.
// - Linux under Wayland: the desktop's own portal asks first and hands over
//   one source – that one is shared without the app's picker.
//
// The decisions (which sources, what the answer is) are plain functions
// without Electron, for test/features.mjs.
const path = require("node:path");

const THUMBNAIL = { width: 320, height: 200 };
const MAX_SOURCES = 40;
const ID = /^(screen|window):[0-9A-Za-z:._-]{1,100}$/;

// desktopCapturer's sources → what the picker lists: screens first, then
// windows by name; never the app's own picker, no empty names.
function pickerSources(sources, { ownTitles = [] } = {}) {
  const own = new Set(ownTitles.filter(Boolean));
  const list = (Array.isArray(sources) ? sources : [])
    .filter((s) => s && typeof s.id === "string" && ID.test(s.id))
    .map((s) => ({
      id: s.id,
      kind: s.id.startsWith("screen:") ? "screen" : "window",
      name: String(s.name || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120),
      thumbnail: typeof s.thumbnail === "string" ? s.thumbnail : "",
    }))
    .filter((s) => s.kind === "screen" || (s.name && !own.has(s.name)));
  const screens = list.filter((s) => s.kind === "screen");
  const windows = list.filter((s) => s.kind === "window").sort((a, b) => a.name.localeCompare(b.name));
  return [...screens, ...windows].slice(0, MAX_SOURCES);
}

// The picker's answer: a source of the list, or nothing (cancelled).
function chosenSource(answer, listed) {
  if (typeof answer !== "string" || !ID.test(answer)) return null;
  return listed.some((s) => s.id === answer) ? answer : null;
}

// Linux under Wayland: the desktop's portal chose already (one source, no
// picker of ours). Under X11 the app lists the screens and windows itself.
const wayland = (env) => env.XDG_SESSION_TYPE === "wayland" || !!env.WAYLAND_DISPLAY;
const portalChose = (platform, sources, env = process.env) => platform === "linux" && wayland(env) && Array.isArray(sources) && sources.length === 1;

// deps: preload, locale(), app (for tests' events).
function setupScreenPicker(deps) {
  const { BrowserWindow, desktopCapturer, systemPreferences, shell, nativeTheme } = require("electron");
  let picker = null;
  let pending = null;
  let listed = [];

  function finish(answer) {
    const done = pending;
    pending = null;
    if (picker && !picker.isDestroyed()) picker.destroy();
    picker = null;
    done?.(chosenSource(answer, listed));
  }

  // The source for getDisplayMedia, or null (cancelled, refused, none).
  async function pick(parent) {
    if (pending) return null;
    if (process.platform === "darwin") {
      const status = systemPreferences.getMediaAccessStatus("screen");
      if (status === "denied" || status === "restricted") {
        await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
        return null;
      }
    }
    const raw = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: THUMBNAIL, fetchWindowIcons: false });
    if (portalChose(process.platform, raw)) return raw[0];
    const byId = new Map(raw.map((s) => [s.id, s]));
    listed = pickerSources(
      raw.map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : "" })),
      { ownTitles: [parent && !parent.isDestroyed() ? parent.getTitle() : "", "Flowplan"] },
    );
    if (!listed.length) return null;
    picker = new BrowserWindow({
      width: 720,
      height: 520,
      minWidth: 480,
      minHeight: 360,
      parent: parent && !parent.isDestroyed() ? parent : undefined,
      modal: !!parent && process.platform !== "linux",
      show: false,
      title: "Flowplan",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#16151b" : "#fcfbf8",
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      webPreferences: { preload: deps.preload, contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    picker.setMenuBarVisibility?.(false);
    picker.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    picker.webContents.on("will-navigate", (event) => event.preventDefault());
    picker.on("closed", () => finish(null));
    const id = await new Promise((resolve) => {
      pending = resolve;
      picker.webContents.once("did-finish-load", () => {
        picker.webContents.send("flowplan:picker-sources", listed);
        picker.show();
        deps.app?.emit("flowplan-screen-picker", picker);
      });
      void picker.loadFile(path.join(__dirname, "pages", "screen-picker.html"), { query: { lang: deps.locale() } });
    });
    return id ? byId.get(id) || null : null;
  }

  return {
    pick,
    // Only the picker window answers (main.js checks the sender too).
    window: () => picker,
    answer: (id) => finish(id),
    dispose: () => finish(null),
  };
}

module.exports = { pickerSources, chosenSource, portalChose, setupScreenPicker, THUMBNAIL };
