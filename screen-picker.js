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
// "Share sound" (switch in the picker's footer): offered only when the page
// asked for audio and this computer can record what it plays
// (system-audio.js: Windows 10+, macOS 13+, Linux with a PulseAudio-
// compatible server) – then the answer carries Chromium's loopback device.
// Off by default; the call's own sound is part of what the computer plays.
//
// The decisions (which sources, what the answer is) are plain functions
// without Electron, for test/features.mjs.
const path = require("node:path");

// 16:9 like the picker's previews (desktopCapturer keeps each source's own
// aspect ratio inside this box; the page letterboxes it).
const THUMBNAIL = { width: 400, height: 225 };
const MAX_IMAGE = 400_000;
const MAX_SOURCES = 40;
const ID = /^(screen|window):[0-9A-Za-z:._-]{1,100}$/;

// Only images as data URLs, of a bounded size; anything else is no image.
const image = (value) => (typeof value === "string" && value.startsWith("data:image/") && value.length <= MAX_IMAGE ? value : "");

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
      thumbnail: image(s.thumbnail),
      icon: image(s.icon),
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

// Whether the answer shares the computer's sound: only when it was offered
// and the switch was on.
const shareSound = (answer, offered) => offered === true && answer === true;

// Linux under Wayland: the desktop's portal chose already (one source, no
// picker of ours). Under X11 the app lists the screens and windows itself.
const wayland = (env) => env.XDG_SESSION_TYPE === "wayland" || !!env.WAYLAND_DISPLAY;
const portalChose = (platform, sources, env = process.env) => platform === "linux" && wayland(env) && Array.isArray(sources) && sources.length === 1;

// deps: preload, locale(), app (for tests' events). pick() resolves
// { source, audio } (audio: share the computer's sound), or null.
function setupScreenPicker(deps) {
  const { BrowserWindow, desktopCapturer, systemPreferences, shell, nativeTheme } = require("electron");
  let picker = null;
  let pending = null;
  let listed = [];
  let soundOffered = false;

  function finish(answer, sound = false) {
    const done = pending;
    pending = null;
    if (picker && !picker.isDestroyed()) picker.destroy();
    picker = null;
    const id = chosenSource(answer, listed);
    done?.(id ? { id, audio: shareSound(sound, soundOffered) } : null);
  }

  // The source for getDisplayMedia, or null (cancelled, refused, none).
  // `audio`: offer "Share sound" (the page asked for audio and the computer can).
  async function pick(parent, { audio = false } = {}) {
    if (pending) return null;
    if (process.platform === "darwin") {
      const status = systemPreferences.getMediaAccessStatus("screen");
      if (status === "denied" || status === "restricted") {
        await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
        return null;
      }
    }
    const raw = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: THUMBNAIL, fetchWindowIcons: true });
    if (portalChose(process.platform, raw)) return { source: raw[0], audio: false };
    const byId = new Map(raw.map((s) => [s.id, s]));
    listed = pickerSources(
      raw.map((s) => ({ id: s.id, name: s.name, thumbnail: dataUrl(s.thumbnail), icon: dataUrl(s.appIcon, 32) })),
      { ownTitles: [parent && !parent.isDestroyed() ? parent.getTitle() : "", "Flowplan"] },
    );
    if (!listed.length) return null;
    soundOffered = audio === true;
    picker = new BrowserWindow({
      width: 780,
      height: 580,
      minWidth: 520,
      minHeight: 400,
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
    const answer = await new Promise((resolve) => {
      pending = resolve;
      picker.webContents.once("did-finish-load", () => {
        picker.webContents.send("flowplan:picker-sources", listed, { audio: soundOffered });
        picker.show();
        deps.app?.emit("flowplan-screen-picker", picker);
      });
      void picker.loadFile(path.join(__dirname, "pages", "screen-picker.html"), { query: { lang: deps.locale() } });
    });
    const source = answer ? byId.get(answer.id) : null;
    return source ? { source, audio: answer.audio } : null;
  }

  return {
    pick,
    // Only the picker window answers (main.js checks the sender too).
    window: () => picker,
    answer: (id, sound) => finish(id, sound === true),
    dispose: () => finish(null),
  };
}

// A NativeImage as a data URL ("" when there is none), icons at most `size` wide.
function dataUrl(img, size) {
  if (!img || typeof img.isEmpty !== "function" || img.isEmpty()) return "";
  const sized = size && img.getSize().width > size ? img.resize({ width: size, quality: "good" }) : img;
  return sized.toDataURL();
}

module.exports = { pickerSources, chosenSource, shareSound, portalChose, setupScreenPicker, THUMBNAIL };
