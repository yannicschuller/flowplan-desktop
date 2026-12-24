// The probe page in plain Electron (the version the desktop app is built
// with), with the window options, permissions and screen answer of the
// desktop app (main.js, guards.js). Started by scripts/probe.mjs.
const { app, BrowserWindow, desktopCapturer, session } = require("electron");
const url = process.argv.find((a) => a.startsWith("--url="))?.slice(6);
const dir = process.argv.find((a) => a.startsWith("--data-dir="))?.slice(11);
app.setPath("userData", dir);
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.whenReady().then(() => {
  const own = (contents) => contents && new URL(contents.getURL()).origin === new URL(url).origin;
  const allowed = ["notifications", "clipboard-read", "clipboard-sanitized-write", "fullscreen", "persistent-storage", "media", "display-capture", "pointerLock"];
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => callback(!!own(contents) && allowed.includes(permission)));
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) =>
    desktopCapturer.getSources({ types: ["screen"] }).then(
      (sources) => callback(sources[0] ? { video: sources[0] } : null),
      () => callback(null),
    ),
  );
  const win = new BrowserWindow({ width: 1320, height: 860, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.on("page-title-updated", (event, title) => {
    const name = /^gesture:(\w+)$/.exec(title)?.[1];
    if (name) void win.webContents.executeJavaScript(`window.__gesture(${JSON.stringify(name)})`, true).catch(() => {});
  });
  void win.loadURL(url);
});
app.on("window-all-closed", () => app.quit());
