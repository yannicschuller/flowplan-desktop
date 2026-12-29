// The mover (#7): the start after the settings asked for a move of the
// app's data. main.js runs it instead of the app when data-folder.js start()
// returns a `move`: beginMove() took the old folder's single instance lock
// and pointed Chromium at a throwaway folder (`scratch`), so the real
// profile is never open while it is copied. Here, once the app is ready: a
// small window (pages/move.html, its own minimal preload) shows where from
// and where to, the bytes and files copied, and a Cancel button; the copy
// runs asynchronously (data-folder.js moveData). Cancel – the button, the
// window's close button, quitting – stops after the current file (or
// chunk) and undoes the copy like a failure. A failure shows the error
// dialog. Then the app restarts (app.relaunch + app.exit) and opens the
// folder the file now names – the new one, or the old one after a failure
// or cancel – in a clean process. Only when the file could not be written
// (the move would run again at once) does the mover quit without a restart.
const nodePath = require("node:path");

const PROGRESS_EVERY_MS = 100;

function runMover({ electron, fs, dataFolder, strings, move, file, scratch, pagesDir, path = nodePath }) {
  const { app, BrowserWindow, Menu, dialog, ipcMain } = electron;
  const { t } = strings;
  const controller = new AbortController();
  let win = null;
  let finished = false;
  let progress = { phase: "count", files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 };
  let lastSent = 0;
  let timer = null;
  const bytes = (n) => dataFolder.formatBytes(n, strings.locale());
  const number = (n) => Number(n).toLocaleString(strings.tagOf(strings.locale()));

  // Everything the page shows, in the person's language: the page itself
  // has no words and no other channel.
  const view = () => {
    const cancelling = controller.signal.aborted && !finished;
    let status;
    if (cancelling) status = t("move.cancelling");
    else if (progress.phase === "count") status = t("move.counting");
    else if (progress.phase === "verify") status = t("move.verifying");
    else status = t("move.progress", bytes(progress.bytes), bytes(progress.totalBytes), number(progress.files), number(progress.totalFiles));
    return {
      lang: strings.tagOf(strings.locale()),
      title: t("move.title"),
      fromLabel: t("move.from"),
      from: move.from,
      toLabel: t("move.to"),
      to: move.to,
      status,
      hint: t("move.hint"),
      // null: not known yet (the bar moves without a value).
      fraction: progress.phase === "count" ? null : progress.totalBytes > 0 ? Math.min(1, progress.bytes / progress.totalBytes) : progress.phase === "verify" ? 1 : 0,
      cancel: t("move.cancel"),
      canCancel: !controller.signal.aborted && !finished,
    };
  };
  const send = () => {
    timer = null;
    lastSent = Date.now();
    if (win && !win.isDestroyed()) win.webContents.send("flowplan:move-progress", view());
  };
  const update = () => {
    if (timer) return;
    const wait = PROGRESS_EVERY_MS - (Date.now() - lastSent);
    if (wait <= 0) send();
    else timer = setTimeout(send, wait);
  };
  const cancel = () => {
    if (finished || controller.signal.aborted) return;
    controller.abort();
    app.emit("flowplan-data-move-cancel");
    update();
  };

  // Another start meanwhile (the person clicks the icon again): this window.
  app.on("second-instance", () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  // Quitting (the system, Cmd+Q) while copying: cancelled and undone first.
  app.on("before-quit", (event) => {
    if (finished) return;
    event.preventDefault();
    cancel();
  });
  ipcMain.on("flowplan:move-cancel", (event) => {
    if (win && !win.isDestroyed() && event.sender === win.webContents) cancel();
  });

  app.whenReady().then(async () => {
    strings.setLocale(strings.systemLocale(app.getLocale(), app.getPreferredSystemLanguages()));
    if (process.platform !== "darwin") Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 520,
      height: 360,
      useContentSize: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      title: t("move.title"),
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(pagesDir, "move-preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
    });
    // The page navigates nowhere and opens nothing.
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // The close button cancels; the window goes when the mover is done.
    win.on("close", (event) => {
      if (finished) return;
      event.preventDefault();
      cancel();
    });
    win.webContents.on("did-finish-load", () => {
      send();
      if (!win.isDestroyed() && !win.isVisible()) win.show();
    });
    void win.loadFile(path.join(pagesDir, "move.html"), { query: { lang: strings.locale() } }).catch(() => {});
    app.emit("flowplan-data-move-window", win);

    let result;
    try {
      result = await dataFolder.moveData({
        move,
        file,
        scratch,
        fs,
        signal: controller.signal,
        onProgress: (value) => {
          progress = value;
          update();
        },
      });
    } catch {
      result = { ok: false, reason: "copy", retry: !!dataFolder.readLocation(file, { fs }).pending };
    }
    finished = true;
    if (timer) clearTimeout(timer);
    app.emit("flowplan-data-move-done", result);
    if (!result.ok && result.reason !== "cancelled") {
      const parent = win && !win.isDestroyed() ? win : null;
      const options = {
        type: "warning",
        message: t("dataFolder.moveFailed", move.to),
        detail: `${t(`dataFolder.failed.${result.reason}`, bytes(result.needed), bytes(result.free))}\n\n${t("dataFolder.keptAt", move.from)}`,
        buttons: ["OK"],
        noLink: true,
      };
      await (parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)).catch(() => {});
    }
    if (win && !win.isDestroyed()) win.destroy();
    // Removed now as far as the system lets it; what Chromium still writes
    // while quitting goes at the next start (data-folder.js removeScratch).
    try {
      fs.rmSync(scratch, { recursive: true, force: true });
    } catch {}
    app.releaseSingleInstanceLock();
    if (!result.retry) app.relaunch();
    app.exit(0);
  });
}

module.exports = { runMover };
