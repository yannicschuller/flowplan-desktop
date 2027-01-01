// Settings → "Suche und Heute" and "Benachrichtigungen" (desk.js, #10, #13):
// the search window's shortcut (checked against the app's own and the
// system's, see shortcuts.js), the "Heute" window, the menu's three choices
// for notifications and "Erwähnungen durchlassen". Its own scope beside
// settings-page.js; saved at once.
(function () {
  const { t } = window.flowplanStrings;
  const desktop = window.flowplanDesktop;
  const $ = (id) => document.getElementById(id);
  const mac = desktop.platform === "darwin";
  const input = $("switcher-shortcut");
  const statusLine = $("switcher-status");
  const errorLine = $("error");
  let current = null;
  let recording = false;
  const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

  // What the buttons on notifications can do here.
  $("alerts-platform").textContent = t(mac ? "settings.alertsMac" : desktop.platform === "win32" ? "settings.alertsWindows" : "settings.alertsLinux");

  function render(data) {
    current = data;
    const s = data.settings;
    if (!recording) input.value = data.switcherLabel || "";
    const messages = { ok: t("settings.switcherOk"), off: t("settings.shortcutIsOff"), conflict: t("settings.shortcutTaken", data.switcherLabel || "") };
    statusLine.textContent = messages[data.switcherStatus] || "";
    statusLine.className = `status-line shortcut-status ${data.switcherStatus || ""}`;
    $("switcher-note").hidden = !data.switcherNote;
    $("switcher-note").textContent = data.switcherNote || "";
    $("todayWindow").checked = !!s.todayWindow;
    $("todayWindow").disabled = !s.tray && !s.todayWindow;
    $("mentionsBreakThrough").checked = !!s.mentionsBreakThrough;
    const { enabled, allProfiles, dnd, until } = data.notifications;
    $("alerts-enabled").checked = enabled;
    $("alerts-all").checked = allProfiles;
    $("alerts-dnd").value = dnd;
    $("alerts-until").textContent = until ? t("tray.dndUntil", until) : "";
    // Without notifications the other two change nothing (as in the menu).
    $("alerts-all").disabled = $("alerts-dnd").disabled = !enabled;
  }
  async function change(patch, set = desktop.settings.set) {
    errorLine.textContent = "";
    try {
      render(await set(patch));
    } catch (e) {
      if (current) render(current);
      // A shortcut that can't be used: said right under its field.
      if (patch && "switcherShortcut" in patch) {
        statusLine.textContent = clean(e);
        statusLine.className = "status-line shortcut-status conflict";
      } else errorLine.textContent = clean(e);
    }
  }
  let cancel = null;
  function stop() {
    if (cancel) return cancel();
  }
  const keyboard = window.flowplanShortcut;
  keyboard.keepFocus($("switcher-record"));
  $("switcher-record").addEventListener("click", () => {
    if (recording) return stop();
    recording = true;
    input.classList.add("recording");
    $("switcher-record").textContent = t("settings.cancel");
    cancel = keyboard.start({
      input,
      onValue: (value) => void change({ switcherShortcut: value }),
      onEnd: () => {
        recording = false;
        cancel = null;
        input.classList.remove("recording");
        $("switcher-record").textContent = t("settings.shortcutChange");
        if (current) render(current);
      },
    });
  });
  $("switcher-reset").addEventListener("click", () => change({ switcherShortcut: current?.switcherDefault || "Alt+Space" }));
  $("switcher-off").addEventListener("click", () => change({ switcherShortcut: null }));
  for (const id of ["todayWindow", "mentionsBreakThrough"]) $(id).addEventListener("change", (e) => change({ [id]: e.target.checked }));
  const notifications = (patch) => change(patch, desktop.settings.setNotifications);
  $("alerts-enabled").addEventListener("change", (e) => notifications({ enabled: e.target.checked }));
  $("alerts-all").addEventListener("change", (e) => notifications({ allProfiles: e.target.checked }));
  $("alerts-dnd").addEventListener("change", (e) => notifications({ dnd: e.target.value }));
  // The tray switch on the "General" page decides whether "Heute" can be on.
  desktop.settings.onChange(render);
  desktop.settings.get().then(render);
})();
