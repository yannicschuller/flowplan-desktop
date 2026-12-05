// An uploaded file of the instance (/api/files/<id>, guards.js
// instanceFileUrl) opened from a window of the app – a link with
// target=_blank, Shift-, Ctrl- or middle-click, window.open or a plain link –
// in a small window of its own. Before, the main window loaded the address
// itself: an image or a video then replaced Flowplan, with Chromium's zoom
// but no Escape and no way back (flowplan#928).
//
// The window has the profile's session (the file needs the sign-in), no
// preload, no JavaScript, no windows and no navigation of its own; Escape
// or its close button closes it. A file the instance sends as a download
// (Content-Disposition: attachment) is downloaded from the window it was
// opened from, as before, and the file window goes without being shown.
const { instanceFileUrl } = require("./guards");

function openFileWindow({ BrowserWindow, parent, url, origin, isMac = process.platform === "darwin", dark = false }) {
  const target = instanceFileUrl(url, origin);
  if (!target || !parent || parent.isDestroyed()) return null;
  const opener = parent.webContents;
  const session = opener.session;
  const bounds = parent.getBounds();
  const width = Math.min(bounds.width, 1000);
  const height = Math.min(bounds.height, 760);
  const child = new BrowserWindow({
    width,
    height,
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    minWidth: 240,
    minHeight: 200,
    title: "Flowplan",
    show: false,
    autoHideMenuBar: !isMac,
    backgroundColor: dark ? "#16151b" : "#fcfbf8",
    webPreferences: {
      session,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      javascript: false,
      spellcheck: false,
    },
  });
  const contents = child.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
  // Escape closes it (the bare file has no key handling of its own).
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "Escape" || input.control || input.meta || input.alt || input.shift) return;
    event.preventDefault();
    child.close();
  });
  // A download: from the opener, which the person sees; this window goes.
  const download = (event, item, from) => {
    if (from !== contents) return;
    event.preventDefault();
    const address = item.getURL();
    if (!child.isDestroyed()) child.destroy();
    if (!parent.isDestroyed()) opener.downloadURL(address);
  };
  session.on("will-download", download);
  child.on("closed", () => session.removeListener("will-download", download));
  // A file that cannot be loaded (gone, offline): no empty window.
  contents.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3 && !child.isDestroyed()) child.destroy();
  });
  child.once("ready-to-show", () => child.show());
  // A download aborts the load; that is no error here.
  contents.loadURL(target).catch(() => {});
  return child;
}

module.exports = { openFileWindow };
