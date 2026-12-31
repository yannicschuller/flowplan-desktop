// Two bridges, each only where it belongs. The preload is attached to the
// window, so it checks where it runs; the main process checks the sender of
// every call once more (main.js, guards.js).
//
// - window.flowplanDesktop: the app's own pages (setup, profiles, offline,
//   sign-in, settings, quick capture, the screen region overlay, the update
//   button, "Was ist neu?", the quick capture hint and "Über Flowplan") on file: – their words (strings.js,
//   locales/), the profiles, the sign-in,
//   the settings, quick capture and the buttons of the update
//   button, the card and the hint. The capture and
//   region channels answer only their own window (main.js).
// - window.FlowplanDesktop: the pages of the window profile's own instance
//   (its origin comes from main.js as --flowplan-instance=…) – a tiny bridge:
//   Settings → Notifications can show that the app handles notifications,
//   switch them on or off and show a test notification; the text menu of the editor gets spelling
//   suggestions (from the spell checker here, nothing leaves the page),
//   can add a word to the dictionary and runs cut, copy and paste right
//   after the person's click (edit); the page menu can open a page of the
//   instance in a window of its own; back and forward (the menu, the swipe,
//   the mouse's side buttons) go through the page's own history; the
//   sign-in form gets this computer's key for the instance (deviceKey,
//   device-key.js), so a password sign-in lasts as long as the app's, and
//   learns whether passkeys sign in right here (Windows) or in the browser
//   (passkeys, sign-in.js) and on which system (os: on a Mac the Keychain
//   through the browser comes first), and on macOS opens "Passkey hinzufügen" in the
//   default browser (addPasskeyInBrowser, the iCloud Keychain); "Im Marketplace veröffentlichen …" opens the
//   marketplace in a window of the app (armMarketplaceWindow,
//   marketplace-window.js); meeting notes learn whether this computer can
//   record its own audio (systemAudio) and arm the window's next
//   getDisplayMedia() for it (armSystemAudio, #199, system-audio.js);
//   Settings → Offline & devices → "Desktop-App" and the settings search open the
//   app's settings window at a known section (openAppSettings,
//   flowplan#1191); the time format "Automatic" learns this computer's
//   clock (hours24, flowplan#1276). On a
//   Mac with Apple Intelligence (and
//   the setting on, device-ai.js) it also has `ai`: Apple's on-device model,
//   whose prompts and answers never leave the Mac. Nothing else: the web app
//   runs without extra rights, and other sites (an identity provider, links)
//   get no bridge.
//
// Files dropped on an instance page that the page itself does not take
// (it calls preventDefault for its own drop zones) go to the app – only real
// drops by the person (isTrusted), only files from the disk – which asks
// where to put them (files.js).
const { contextBridge, ipcRenderer, webFrame, webUtils } = require("electron");

const argument = (name) => {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : "";
};
const instance = argument("flowplan-instance");

// Zoom shortcuts by the character typed (#980; the rule of zoomKey in
// zoom.js): Ctrl/⌘ with + or = zooms in, - or _ out, 0 back to 100 %, never
// with Alt. Only when the page did not use the key itself (the whiteboard
// zooms its canvas with Ctrl + = and Ctrl + -): decided after the event has
// gone through the page's handlers.
window.addEventListener("keydown", (event) => {
  const mac = process.platform === "darwin";
  if (event.altKey || !(mac ? event.metaKey : event.ctrlKey)) return;
  const key = event.key;
  const direction = key === "+" || key === "=" ? "in" : key === "-" || key === "_" ? "out" : key === "0" && !event.shiftKey ? "reset" : null;
  if (!direction) return;
  setTimeout(() => {
    if (!event.defaultPrevented) ipcRenderer.send("flowplan:zoom", direction);
  }, 0);
});
// The sections FlowplanDesktop.openAppSettings knows – the names of
// settings.js SECTIONS (test/security.mjs keeps the two lists the same).
const APP_SETTINGS_SECTIONS = ["general", "tray", "start", "calls", "rail", "capture", "search", "notifications", "offline", "data", "spelling", "apple-intelligence", "device-calendars", "updates"];
const WORD = /^\p{L}[\p{L}\p{M}'’-]{0,63}$/u;

if (location.protocol === "file:")
  contextBridge.exposeInMainWorld("flowplanDesktop", {
    platform: process.platform,
    // The catalogues of locales/ for strings.js (the page cannot read files).
    strings: ipcRenderer.sendSync("flowplan:strings") || {},
    getServer: () => ipcRenderer.invoke("flowplan:get-server"),
    getProfiles: () => ipcRenderer.invoke("flowplan:get-profiles"),
    addProfile: (name, server, headers) => ipcRenderer.invoke("flowplan:add-profile", { name, server, headers }),
    // A profile's custom HTTP headers (flowplan#860): rows of name and value;
    // { name, keep: true } keeps the saved value, which no page ever gets.
    setHeaders: (id, rows) => ipcRenderer.invoke("flowplan:set-headers", id, rows),
    renameProfile: (id, name) => ipcRenderer.invoke("flowplan:rename-profile", id, name),
    // The profile's rail tile (#12): { emoji?, color?, image? } or null (automatic).
    setTile: (id, choice) => ipcRenderer.invoke("flowplan:set-tile", String(id), choice ?? null),
    removeProfile: (id) => ipcRenderer.invoke("flowplan:remove-profile", id),
    removeCertificate: (id) => ipcRenderer.invoke("flowplan:remove-certificate", id),
    switchProfile: (id) => ipcRenderer.invoke("flowplan:switch-profile", id),
    showProfiles: () => ipcRenderer.invoke("flowplan:show-profiles"),
    newProfile: () => ipcRenderer.invoke("flowplan:new-profile"),
    retry: (pressed) => ipcRenderer.invoke("flowplan:retry", pressed === true),
    instanceUp: () => ipcRenderer.invoke("flowplan:instance-up"),
    pasteSignIn: (text) => ipcRenderer.invoke("flowplan:sign-in-paste", text),
    cancelSignIn: () => ipcRenderer.invoke("flowplan:sign-in-cancel"),
    settings: {
      get: () => ipcRenderer.invoke("flowplan:settings-get"),
      set: (patch) => ipcRenderer.invoke("flowplan:settings-set", patch),
      // Changed while the window is open, also from a menu.
      onChange: (callback) => void ipcRenderer.on("flowplan:settings-changed", (_event, data) => callback(data)),
      checkUpdates: () => ipcRenderer.invoke("flowplan:check-updates"),
      // "Zur stabilen Version zurück" (while a beta is installed): asks,
      // then installs or opens the stable version; its status as it goes.
      backToStable: () => ipcRenderer.invoke("flowplan:back-to-stable"),
      restartToUpdate: () => ipcRenderer.invoke("flowplan:settings-restart-to-update"),
      onStableStatus: (callback) => void ipcRenderer.on("flowplan:stable-status", (_event, status) => callback(status && typeof status === "object" ? status : null)),
      aiStatus: () => ipcRenderer.invoke("flowplan:ai-status"),
      // Recording a shortcut (shortcut-recording.js): the main process takes
      // the keys and answers with { preview } | { accelerator } | { cancelled }.
      record: (on) => ipcRenderer.invoke("flowplan:settings-record", on === true),
      onShortcutRecorded: (callback) =>
        void ipcRenderer.on("flowplan:shortcut-recorded", (_event, m) => {
          if (!m || typeof m !== "object") return;
          callback({ preview: typeof m.preview === "string" ? m.preview : undefined, accelerator: typeof m.accelerator === "string" ? m.accelerator : undefined, cancelled: m.cancelled === true });
        }),
      // Quick actions need the instance's targets; the queue can be sent now.
      captureTargets: () => ipcRenderer.invoke("flowplan:settings-capture-targets"),
      tryCapture: (actionId) => ipcRenderer.invoke("flowplan:settings-capture-try", actionId ? String(actionId) : ""),
      sendQueue: () => ipcRenderer.invoke("flowplan:settings-send-queue"),
      // { enabled } | { allProfiles } | { dnd: "off" | "hour" | "tomorrow" }
      setNotifications: (patch) => ipcRenderer.invoke("flowplan:settings-notifications", patch && typeof patch === "object" ? patch : {}),
      // Where the app keeps its data (#7): a folder from the system's picker,
      // or back to the default; both restart the app after asking.
      chooseDataFolder: () => ipcRenderer.invoke("flowplan:data-folder-choose"),
      defaultDataFolder: () => ipcRenderer.invoke("flowplan:data-folder-default"),
      // While the data is measured for a move (true, then false).
      onDataFolderMeasuring: (callback) => void ipcRenderer.on("flowplan:data-folder-measuring", (_event, on) => callback(on === true)),
      // The Mac's calendars (device-calendars.js): what the Mac has and what
      // is chosen, the system's access prompt, the choice of calendars,
      // profile and workspace, "Jetzt abgleichen" and the system's privacy
      // settings – the settings window only (main.js).
      calendars: {
        view: () => ipcRenderer.invoke("flowplan:calendars-view"),
        requestAccess: () => ipcRenderer.invoke("flowplan:calendars-access"),
        set: (patch) => ipcRenderer.invoke("flowplan:calendars-set", patch && typeof patch === "object" ? patch : {}),
        sync: () => ipcRenderer.invoke("flowplan:calendars-sync"),
        openPrivacy: () => ipcRenderer.invoke("flowplan:calendars-privacy"),
        onChange: (callback) => void ipcRenderer.on("flowplan:calendars-changed", () => callback()),
      },
      // Open at a section (flowplan#1191; main.js sends only a section and
      // group of settings.js SECTIONS) while the window is open already.
      onSection: (callback) =>
        void ipcRenderer.on("flowplan:settings-section", (_event, at) => {
          if (at && typeof at === "object") callback({ section: String(at.section || ""), group: String(at.group || "") });
        }),
    },
    // Quick capture (capture.js): main.js answers these only to the capture window.
    capture: {
      info: (refresh) => ipcRenderer.invoke("flowplan:capture-info", refresh === true),
      save: (input) => ipcRenderer.invoke("flowplan:capture-save", input),
      preview: (input) => ipcRenderer.invoke("flowplan:capture-preview", input),
      entries: (query) => ipcRenderer.invoke("flowplan:capture-entries", String(query)),
      fields: (targetId) => ipcRenderer.invoke("flowplan:capture-fields", String(targetId)),
      records: (input) => ipcRenderer.invoke("flowplan:capture-records", input),
      rememberTask: (targetId, on) => ipcRenderer.invoke("flowplan:capture-task", String(targetId), on === true),
      close: () => ipcRenderer.invoke("flowplan:capture-close"),
      undo: (id) => ipcRenderer.invoke("flowplan:capture-undo", String(id)),
      open: (id) => ipcRenderer.invoke("flowplan:capture-open", String(id)),
      clipboard: () => ipcRenderer.invoke("flowplan:capture-clipboard"),
      link: (url) => ipcRenderer.invoke("flowplan:capture-link", String(url)),
      screen: () => ipcRenderer.invoke("flowplan:capture-screen"),
      microphone: () => ipcRenderer.invoke("flowplan:capture-microphone"),
      audio: (bytes, type, targetId) => ipcRenderer.invoke("flowplan:capture-audio", bytes instanceof Uint8Array ? bytes : new Uint8Array(0), String(type), String(targetId)),
      // Real drops only (the page checks isTrusted): paths of files from the disk.
      dropFiles: (files) => ipcRenderer.invoke("flowplan:capture-drop", [...(files || [])].map((file) => { try { return webUtils.getPathForFile(file); } catch { return ""; } }).filter(Boolean)),
      pickFiles: () => ipcRenderer.invoke("flowplan:capture-pick"),
      removeAttachment: (id) => ipcRenderer.invoke("flowplan:capture-remove", String(id)),
      suggest: (input) => ipcRenderer.invoke("flowplan:capture-suggest", input),
      improve: (input) => ipcRenderer.invoke("flowplan:capture-improve", input),
      attention: () => ipcRenderer.invoke("flowplan:capture-attention"),
      copy: (id) => ipcRenderer.invoke("flowplan:capture-copy", String(id)),
      discard: (id) => ipcRenderer.invoke("flowplan:capture-discard", String(id)),
      retry: () => ipcRenderer.invoke("flowplan:capture-retry"),
      openSettings: (what) => ipcRenderer.invoke("flowplan:capture-open-settings", String(what)),
      onPreset: (callback) => void ipcRenderer.on("flowplan:capture-preset", (_event, preset) => callback(preset)),
      onState: (callback) => void ipcRenderer.on("flowplan:capture-state", (_event, state) => callback(state)),
    },
    // The screen picker of a call (screen-picker.js, flowplan#955): the
    // screens and windows (and whether "Share sound" is offered), the one
    // chosen (null: cancelled) and whether its sound is shared.
    picker: {
      onSources: (callback) => void ipcRenderer.on("flowplan:picker-sources", (_event, sources, options) => callback(sources, { audio: options?.audio === true })),
      done: (id, sound) => ipcRenderer.invoke("flowplan:picker-done", typeof id === "string" ? id : null, sound === true),
    },
    // The screen region overlay (screen-capture.js): its picture, the region.
    region: {
      onImage: (callback) => void ipcRenderer.on("flowplan:region-image", (_event, url) => callback(url)),
      done: (rect) => ipcRenderer.invoke("flowplan:region-done", rect),
    },
    // The setup step "So soll Flowplan auf diesem Computer laufen" (onboarding.js).
    setup: {
      defaults: () => ipcRenderer.invoke("flowplan:setup-defaults"),
      apply: (choices) => ipcRenderer.invoke("flowplan:setup-apply", choices),
      tryCapture: () => ipcRenderer.invoke("flowplan:setup-try"),
      finish: () => ipcRenderer.invoke("flowplan:setup-finish"),
    },
    // F6 brought the keyboard into this view of the window (window-panes.js).
    // The page shows where it is (focusVisible); what a click left focused
    // would not show it, so that is let go first.
    onFocusPane: (callback) => void ipcRenderer.on("flowplan:focus-pane", () => (document.activeElement?.blur(), callback())),
    // The one-time hint about quick capture (hint.js).
    hint: {
      info: () => ipcRenderer.invoke("flowplan:hint-info"),
      act: (id) => ipcRenderer.invoke("flowplan:hint-action", String(id)),
    },
    update: {
      state: () => ipcRenderer.invoke("flowplan:update-state"),
      act: (id) => ipcRenderer.invoke("flowplan:update-action", String(id)),
      // How wide the button or the pill is, and while its tip is open the
      // tip's size (the view follows).
      size: (width, tip) => ipcRenderer.invoke("flowplan:update-size", Number(width) || 0, tip ? { width: Number(tip.width) || 0, height: Number(tip.height) || 0 } : null),
      onState: (callback) => void ipcRenderer.on("flowplan:update-state", (_event, view) => callback(view)),
    },
    // "Über Flowplan" (about.js): main.js answers these only to the About
    // window. Links go by their id; the clipboard is written by the app.
    about: {
      info: () => ipcRenderer.invoke("flowplan:about-info"),
      server: () => ipcRenderer.invoke("flowplan:about-server"),
      open: (id) => ipcRenderer.invoke("flowplan:about-open", String(id)),
      copy: () => ipcRenderer.invoke("flowplan:about-copy"),
      size: (height) => ipcRenderer.invoke("flowplan:about-size", Number(height) || 0),
    },
  });
// self.origin as well: a document the instance serves with a sandbox policy
// (an uploaded file's preview) keeps the instance's address but has the
// opaque origin "null", and gets no bridge.
else if (instance && (location.protocol === "https:" || location.protocol === "http:") && location.origin === instance && self.origin === instance) {
  const bridge = {
    platform: "desktop",
    version: argument("flowplan-version"),
    // Where passkeys sign in (#165, sign-in.js): "window" – the page's own
    // WebAuthn, Windows Hello over the app – or "browser" (the hand-off).
    passkeys: argument("flowplan-passkeys") === "window" ? "window" : "browser",
    // The operating system ("darwin", "win32", "linux"): on a Mac the
    // instance's sign-in page makes the browser hand-off – the iCloud
    // Keychain – the passkey sign-in, and offers Touch ID in the window
    // ("window" above) only as the second way: the app's own authenticator
    // never sees the Keychain's passkeys.
    os: process.platform,
    notifications: {
      enabled: () => ipcRenderer.invoke("flowplan:notifications-enabled"),
      setEnabled: (on) => ipcRenderer.invoke("flowplan:notifications-set-enabled", on === true),
      refresh: () => void ipcRenderer.invoke("flowplan:notifications-refresh").catch(() => {}),
      // One system notification on this computer, for the push settings'
      // test (flowplan#1241): { supported, shown, enabled }.
      test: () => ipcRenderer.invoke("flowplan:notifications-test"),
    },
    // New mail while Flowplan is closed (mail-watch.js, contract version 1;
    // flowplan's docs/specs/mail.md "Desktop watch"): the mail settings
    // hand one account's IMAP sign-in to the app (enable, with mail
    // unlocked), which keeps it encrypted on this computer and watches the
    // inbox while the app runs. Nothing handed over comes back: status
    // answers { version, available, accounts: [{ accountId, state, unread }] }
    // for the signed-in person (userId; accounts of anyone else on this
    // profile are dropped). reset: the vault deleted or signing out.
    // active(true): the page has mail unlocked and announces new mail
    // itself, so the app does not (until active(false) or the page goes).
    mailWatch: {
      version: 1,
      status: (userId) => ipcRenderer.invoke("flowplan:mail-watch-status", String(userId || "").slice(0, 64)),
      enable: (payload) => {
        let value = null;
        try {
          const text = JSON.stringify(payload ?? {});
          if (text.length <= 20_000) value = JSON.parse(text);
        } catch {}
        return value ? ipcRenderer.invoke("flowplan:mail-watch-enable", value) : Promise.resolve({ ok: false, error: "shape" });
      },
      disable: (accountId) => ipcRenderer.invoke("flowplan:mail-watch-disable", String(accountId || "").slice(0, 64)),
      reset: () => ipcRenderer.invoke("flowplan:mail-watch-reset"),
      active: (on) => void ipcRenderer.invoke("flowplan:mail-watch-active", on === true).catch(() => {}),
    },
    // The spell checker of this window (its languages from the settings).
    spelling: {
      check: (word) => {
        const value = String(word || "");
        if (!WORD.test(value) || !webFrame.isWordMisspelled(value)) return { misspelled: false, suggestions: [] };
        return { misspelled: true, suggestions: webFrame.getWordSuggestions(value).slice(0, 6) };
      },
      addWord: (word) => ipcRenderer.invoke("flowplan:spelling-add-word", String(word || "")),
    },
    // Cut, copy and paste for the editor's own right-click menu: the app
    // runs Chromium's edit command on this window, as the keys do, so the
    // page's clipboard handlers get the real clipboard – rich text, HTML
    // and images too. Only right after a click or key of the person
    // (transient user activation): a page cannot read the clipboard on its
    // own through this. true when it ran.
    edit: {
      cut: () => (navigator.userActivation?.isActive ? ipcRenderer.invoke("flowplan:edit", "cut").then((done) => done === true, () => false) : Promise.resolve(false)),
      copy: () => (navigator.userActivation?.isActive ? ipcRenderer.invoke("flowplan:edit", "copy").then((done) => done === true, () => false) : Promise.resolve(false)),
      paste: () => (navigator.userActivation?.isActive ? ipcRenderer.invoke("flowplan:edit", "paste").then((done) => done === true, () => false) : Promise.resolve(false)),
    },
    // Before the page loads itself again past an outdated copy (#182): the
    // window's HTTP and code cache go (web-cache.js); true when cleared.
    // The page's own memory cache as well, or a reload in this window would
    // still take the old files from there.
    clearCache: () =>
      ipcRenderer.invoke("flowplan:clear-cache").then(
        (done) => {
          try {
            webFrame.clearCache();
          } catch {}
          return done === true;
        },
        () => false,
      ),
    // "Im Marketplace veröffentlichen …" (marketplace-window.js): the page
    // arms its next window.open to its marketplace (an https origin) right
    // before calling it; that one opens in a window of the app, with
    // window.opener for the hand-over, instead of the system browser.
    // true when armed.
    marketplaceWindow: true,
    armMarketplaceWindow: (origin) => {
      try {
        return ipcRenderer.sendSync("flowplan:marketplace-arm", String(origin || "")) === true;
      } catch {
        return false;
      }
    },
    // A page of this instance in a window of its own.
    openWindow: (url) => void ipcRenderer.invoke("flowplan:open-window", String(url || "")).catch(() => {}),
    // The app's own settings window (flowplan#1191): the web app's
    // "Desktop-Einstellungen öffnen" and its search hits for desktop
    // settings, optionally at one of APP_SETTINGS_SECTIONS (anything else:
    // the settings as they are). main.js checks the name again
    // (settings.js cleanSection). Nothing comes back.
    openAppSettings: (section) => void ipcRenderer.invoke("flowplan:open-app-settings", APP_SETTINGS_SECTIONS.includes(section) ? section : "").catch(() => {}),
    // An incoming call (flowplan#955, calls.js): the ring as JSON text; the
    // app shows a system notification with Accept and Decline while the
    // window is not in front. The answer comes back as the window event
    // "flowplan:call-answer" with JSON text { call, accept }.
    callRing: (ring) => void ipcRenderer.send("flowplan:call-ring", String(ring || "").slice(0, 2000)),
    // A call runs in this page (true) or ended (false): "Stummschalten im
    // Anruf" (call-mute.js) is registered only meanwhile; pressed, the page
    // gets the window event "flowplan:call-mute".
    callActive: (on) => void ipcRenderer.send("flowplan:call-active", on === true),
    // "Passkey hinzufügen" → "Im Schlüsselbund (iCloud)" (macOS): the
    // instance's one-time link in the default browser; true when it opened
    // (main.js checks it is this instance's /passkey-add).
    ...(argument("flowplan-passkey-link") === "1"
      ? { addPasskeyInBrowser: (url) => ipcRenderer.invoke("flowplan:add-passkey-in-browser", String(url || "")).then((opened) => opened === true, () => false) }
      : {}),
    // "Available offline" (#14, offline-copy.js): what the app wishes of the
    // web app's offline copy – the limit for documents and images (bytes,
    // the app's Settings → Offline) and the pages to keep besides the
    // person's own "Keep offline" (the most recently used, newest first,
    // fitted to the limit) – and the page's report back: { enabled, keep:
    // [{ kind, id }], sizes: { pageId: bytes } }. The File menu's
    // "Available offline" sends the window event "flowplan:offline-keep"
    // with JSON text { kind, id, on }.
    offline: {
      version: 1,
      pages: () => ipcRenderer.invoke("flowplan:offline-pages").catch(() => ({ version: 1, limit: 0, pages: [] })),
      report: (state) => {
        let value = null;
        try {
          const text = JSON.stringify(state ?? {});
          if (text.length <= 200_000) value = JSON.parse(text);
        } catch {}
        if (value) void ipcRenderer.invoke("flowplan:offline-report", value).catch(() => {});
      },
    },
    // The instance rail's tile (#12, README "Instance rail", contract
    // version 1): the workspace's name, symbol and accent and whether the
    // signed-in person is in a call or has do-not-disturb on. Checked field
    // by field in the main process (rail.cleanIdentity); an uploaded image
    // only as a path on this instance, fetched there with the profile's
    // session. Only from the top frame.
    identity: {
      version: 1,
      report: (state) => {
        if (window.top !== window) return;
        let value = null;
        try {
          const text = JSON.stringify(state ?? {});
          if (text.length <= 20_000) value = JSON.parse(text);
        } catch {}
        if (value) void ipcRenderer.invoke("flowplan:identity-report", value).catch(() => {});
      },
    },
    // Back and forward (#125): the page says whether there is a step back
    // or forward (the menu items), and goes when the app says so – the menu
    // items "Back" and "Forward", the trackpad's swipe, the mouse's side
    // buttons (main.js). The page goes through its own history; nothing
    // else crosses.
    history: {
      state: (back, forward) => void ipcRenderer.invoke("flowplan:history-state", back === true, forward === true).catch(() => {}),
      onCommand: (callback) => {
        if (typeof callback !== "function") return;
        ipcRenderer.on("flowplan:history-command", (_event, command) => {
          if (command === "back" || command === "forward") callback(command);
        });
      },
    },
  };
  // System audio for meeting notes (#199, system-audio.js): what this
  // computer offers ({ supported, platform, needsPermission?, reason? }),
  // and arming the window's NEXT getDisplayMedia() (about ten seconds) to be
  // answered without a picker with the system's audio. Always resolves
  // { ok, reason? }.
  try {
    const capability = ipcRenderer.sendSync("flowplan:system-audio");
    if (capability && typeof capability.supported === "boolean") {
      const systemAudio = { supported: capability.supported, platform: String(capability.platform || "") };
      if (typeof capability.needsPermission === "boolean") systemAudio.needsPermission = capability.needsPermission;
      if (typeof capability.reason === "string") systemAudio.reason = capability.reason;
      bridge.systemAudio = Object.freeze(systemAudio);
      bridge.armSystemAudio = () =>
        ipcRenderer.invoke("flowplan:system-audio-arm").then(
          (answer) => (answer && answer.ok === true ? { ok: true } : { ok: false, reason: typeof answer?.reason === "string" ? answer.reason : "error" }),
          () => ({ ok: false, reason: "error" }),
        );
    }
  } catch {}
  // The window's frame (window-chrome.js, flowplan-desktop#15; README
  // "Window frame"): where the traffic lights sit over the page (macOS),
  // whether Mica shows behind it (Windows 11), whether the window is in full
  // screen, and whether the web app should bring back its tabs at the start
  // (restoreLayout, the setting "Restore windows and tabs"). Also on <html>,
  // before the page's own scripts run where possible:
  // data-desktop-titlebar="inset" (macOS) or "overlay" (Windows and Linux,
  // flowplan#1374: the system's window buttons over the right end of the
  // top bar, measured by env(titlebar-area-*)), data-desktop-material="mica",
  // data-desktop-fullscreen, --desktop-titlebar-inset-left,
  // --desktop-titlebar-height and --desktop-titlebar-inset-right (the room
  // the green update button takes at the right end of the top bar while it
  // is there, updates.js). The page opts in with
  // windowChrome.optIn({ titleBar, material, overlay }) on every load – the
  // inset title bar and the overlay come with the next window, Mica at
  // once – and hears changes
  // (full screen) through windowChrome.onChange and the window event
  // "flowplan:window-chrome".
  try {
    let chrome = ipcRenderer.sendSync("flowplan:window-chrome");
    if (chrome && chrome.version === 1) {
      const listeners = [];
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        const set = (name, on, value = "") => (on ? root.setAttribute(name, value) : root.removeAttribute(name));
        set("data-desktop-titlebar", chrome.titleBar === "inset" || chrome.titleBar === "overlay", chrome.titleBar);
        set("data-desktop-material", chrome.material === "mica", "mica");
        set("data-desktop-fullscreen", chrome.fullScreen === true);
        // CSSOM, not a style attribute: the instance's CSP stays as it is.
        root.style.setProperty("--desktop-titlebar-inset-left", `${Number(chrome.insetLeft) || 0}px`);
        root.style.setProperty("--desktop-titlebar-height", `${Number(chrome.height) || 0}px`);
        root.style.setProperty("--desktop-titlebar-inset-right", `${Number(chrome.insetRight) || 0}px`);
        return true;
      };
      if (!apply()) {
        const early = new MutationObserver(() => apply() && early.disconnect());
        early.observe(document, { childList: true });
      }
      const snapshot = () => Object.freeze({ ...chrome });
      bridge.restoreLayout = chrome.restoreLayout !== false;
      bridge.windowChrome = {
        get: snapshot,
        optIn: (features) => void ipcRenderer.send("flowplan:window-chrome-opt-in", { titleBar: features?.titleBar === true, material: features?.material === true, overlay: features?.overlay === true }),
        onChange: (callback) => {
          if (typeof callback === "function") listeners.push(callback);
        },
      };
      ipcRenderer.on("flowplan:window-chrome", (_event, next) => {
        if (!next || next.version !== 1) return;
        chrome = next;
        apply();
        for (const callback of listeners)
          try {
            callback(snapshot());
          } catch {}
        window.dispatchEvent(new CustomEvent("flowplan:window-chrome", { detail: JSON.stringify(chrome) }));
      });
      // Where the page's top bar starts, while the update button (or the
      // ring, the pill) shows: a notice above the top bar (an announcement,
      // "Beta-Version …", offline) moves it down, and the button moves with
      // it instead of sitting between the two (updates.js layoutButton).
      // Read from the page itself, so every version of the instance works.
      // Looked at twice a second and only while there is something to place:
      // notices come and go in many places of the page.
      let sentTop = null;
      let topTimer = null;
      const sendTop = () => {
        if (document.hidden) return;
        let top = 0;
        for (const bar of document.querySelectorAll(".topbar")) {
          const rect = bar.getBoundingClientRect();
          // Only the bar in the window's corner: beside a docked panel the
          // button lies over the panel's head, at the top of the window.
          if (rect.height > 0 && rect.right >= window.innerWidth - 1) top = Math.max(0, Math.round(rect.top));
        }
        if (top === sentTop) return;
        sentTop = top;
        ipcRenderer.send("flowplan:top-bar", top);
      };
      const watchTop = () => {
        const on = Number(chrome.insetRight) > 0;
        if (on && !topTimer) {
          sentTop = null;
          sendTop();
          topTimer = setInterval(sendTop, 500);
        } else if (!on && topTimer) {
          clearInterval(topTimer);
          topTimer = null;
        }
      };
      listeners.push(watchTop);
      document.addEventListener("visibilitychange", () => {
        sentTop = null;
        if (topTimer) sendTop();
      });
      watchTop();
      // The overlay (Windows and Linux, flowplan#1374): its buttons take the
      // top bar's colours – the page's --desktop-titlebar-color and
      // --desktop-titlebar-symbol-color on <html>, read again whenever its
      // look may have changed (attributes on <html>, the system's light or
      // dark) – and the update button keeps clear of them (their width from
      // navigator.windowControlsOverlay). A page that names no colours
      // keeps the app's own.
      if (chrome.titleBar === "overlay" || chrome.titleBar === "native") {
        let sentColors = "";
        const sendColors = () => {
          if (chrome.titleBar !== "overlay" || !document.documentElement) return;
          const style = getComputedStyle(document.documentElement);
          const colors = { color: style.getPropertyValue("--desktop-titlebar-color").trim(), symbolColor: style.getPropertyValue("--desktop-titlebar-symbol-color").trim() };
          if (!colors.color && !colors.symbolColor) return;
          const key = JSON.stringify(colors);
          if (key === sentColors) return;
          sentColors = key;
          ipcRenderer.send("flowplan:titlebar-colors", colors);
        };
        const sendArea = () => {
          const overlay = navigator.windowControlsOverlay;
          if (chrome.titleBar !== "overlay" || !overlay || typeof overlay.getTitlebarAreaRect !== "function") return;
          const rect = overlay.getTitlebarAreaRect();
          ipcRenderer.send("flowplan:titlebar-area", { x: rect.x, width: rect.width, height: rect.height, viewport: window.innerWidth });
        };
        const watch = () => {
          sendColors();
          sendArea();
          if (document.documentElement) new MutationObserver(sendColors).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });
          try {
            matchMedia("(prefers-color-scheme: dark)").addEventListener("change", sendColors);
          } catch {}
          try {
            navigator.windowControlsOverlay?.addEventListener("geometrychange", sendArea);
          } catch {}
          // Zoomed (flowplan#1775): the buttons follow the top bar's height.
          let ratio = window.devicePixelRatio;
          window.addEventListener("resize", () => {
            if (window.devicePixelRatio === ratio) return;
            ratio = window.devicePixelRatio;
            sendArea();
          });
        };
        if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true });
        else watch();
        listeners.push(() => {
          sendColors();
          sendArea();
        });
      }
    }
  } catch {}
  // This computer's key for the instance (device-key.js): only when main.js
  // has one for this profile.
  try {
    const key = ipcRenderer.sendSync("flowplan:device-key");
    if (key && typeof key.id === "string" && typeof key.secret === "string") bridge.deviceKey = Object.freeze({ id: key.id, secret: key.secret });
  } catch {}
  // This computer's clock (flowplan#1276, clock.js): true for 24 hours,
  // false for 12, null where the system does not say – the web app's time
  // format "Automatic" follows it (lib/clock.ts). Read live as
  // FlowplanDesktop.hours24; when the system's setting changes the page
  // gets the window event "flowplan:clock" (without data).
  let hours24 = null;
  try {
    const value = ipcRenderer.sendSync("flowplan:clock");
    hours24 = typeof value === "boolean" ? value : null;
  } catch {}
  ipcRenderer.on("flowplan:clock", (_event, value) => {
    const next = typeof value === "boolean" ? value : null;
    if (next === hours24) return;
    hours24 = next;
    window.dispatchEvent(new CustomEvent("flowplan:clock"));
  });
  const clockNow = () => hours24;
  // Touch ID for the mail vault (touch-id.js, contract version 1; flowplan's
  // lib/app-biometric.ts): only in a Mac build with the helper. The page's
  // 32-byte secret for a slot ("mail") is kept behind Touch ID; every call
  // answers { ok: true, value } or { ok: false, error } with cancelled,
  // unavailable, missing (the fingers changed), busy, refused or failed.
  try {
    if (ipcRenderer.sendSync("flowplan:touch-id-present") === true)
      bridge.touchId = {
        version: 1,
        status: () => ipcRenderer.invoke("flowplan:touch-id-status"),
        save: (slot, secret) => ipcRenderer.invoke("flowplan:touch-id-save", String(slot).slice(0, 20), String(secret).slice(0, 100)),
        read: (slot) => ipcRenderer.invoke("flowplan:touch-id-read", String(slot).slice(0, 20)),
        remove: (slot) => ipcRenderer.invoke("flowplan:touch-id-remove", String(slot).slice(0, 20)),
      };
  } catch {}
  // Apple's on-device model: main.js says whether it is there (a Mac build
  // with the helper, the setting on, this instance's main frame). Without
  // it, window.FlowplanDesktop has no `ai` at all.
  let ai = false;
  try {
    ai = ipcRenderer.sendSync("flowplan:ai-present") === true;
  } catch {}
  // Accept / Decline of a call's notification (calls.js): text crosses
  // from this isolated world into the page's.
  ipcRenderer.on("flowplan:call-answer", (_event, detail) => {
    if (typeof detail === "string" && detail.length <= 200) window.dispatchEvent(new CustomEvent("flowplan:call-answer", { detail }));
  });
  ipcRenderer.on("flowplan:call-mute", () => window.dispatchEvent(new CustomEvent("flowplan:call-mute")));
  // The page's first contentful paint (startup-marks.js; the start cover
  // goes once the instance has drawn): only the time, as the page measured it.
  try {
    const paints = new PerformanceObserver((list) => {
      const first = list.getEntries().find((entry) => entry.name === "first-contentful-paint");
      if (!first) return;
      paints.disconnect();
      ipcRenderer.send("flowplan:first-paint", performance.timeOrigin + first.startTime);
    });
    paints.observe({ type: "paint", buffered: true });
  } catch {}
  ipcRenderer.on("flowplan:offline-keep", (_event, detail) => {
    if (typeof detail === "string" && detail.length <= 200) window.dispatchEvent(new CustomEvent("flowplan:offline-keep", { detail }));
  });
  // The bridge is made in the page's world, so `hours24` can be read live
  // (a getter over clockNow) – and, with Apple's model, `ai` added.
  let raw = null;
  if (ai) {
    // Chunks of a stream, for the callback of the request with that id.
    // They arrive apart from the answer, which says how many there were:
    // the stream resolves once all of them came (or after two seconds).
    const streams = new Map();
    ipcRenderer.on("flowplan:ai-chunk", (_event, id, text) => {
      const entry = streams.get(id);
      if (!entry || typeof text !== "string") return;
      entry.received++;
      try {
        entry.onChunk?.(text);
      } catch {}
      if (entry.received >= entry.expected) entry.finish?.();
    });
    raw = {
      availability: () => ipcRenderer.invoke("flowplan:ai-availability"),
      generate: (request) => ipcRenderer.invoke("flowplan:ai-generate", request),
      stream: async (request, onChunk) => {
        const id = typeof request?.id === "string" ? request.id : "";
        const entry = { onChunk, received: 0, expected: Infinity, finish: null };
        streams.set(id, entry);
        try {
          const answer = await ipcRenderer.invoke("flowplan:ai-stream", request);
          const expected = Number.isInteger(answer?.chunks) ? answer.chunks : 0;
          if (entry.received < expected)
            await new Promise((done) => {
              entry.expected = expected;
              entry.finish = done;
              setTimeout(done, 2000);
            });
          return answer;
        } finally {
          if (streams.get(id) === entry) streams.delete(id);
        }
      },
      cancel: (id) => void ipcRenderer.invoke("flowplan:ai-cancel", String(id ?? "")).catch(() => {}),
    };
  }
  // Errors that cross the context bridge lose their properties, so `ai` is
  // made in the page's world: there an answer { error: { code, message } }
  // becomes an Error with its code (unavailable, context-too-long,
  // guardrail, cancelled, busy, error).
  contextBridge.executeInMainWorld({
    func: (bridge, raw, clockNow) => {
      const parts = {};
      for (const [key, value] of Object.entries(bridge)) parts[key] = value && typeof value === "object" ? Object.freeze(value) : value;
      Object.defineProperty(parts, "hours24", { get: () => clockNow(), enumerable: true });
      if (raw) {
        const failure = (error) => Object.assign(new Error(String(error?.message || "error")), { code: String(error?.code || "error") });
        const unwrap = (promise) =>
          Promise.resolve(promise).then(
            (answer) => {
              if (answer && answer.error) throw failure(answer.error);
              return answer ? answer.value : undefined;
            },
            (error) => {
              throw failure({ code: "error", message: error?.message });
            },
          );
        parts.ai = Object.freeze({
          version: 1,
          availability: () => unwrap(raw.availability()),
          generate: (request) => unwrap(raw.generate(request)),
          stream: (request, onChunk) => unwrap(raw.stream(request, typeof onChunk === "function" ? onChunk : null)),
          cancel: (id) => void raw.cancel(id),
        });
      }
      Object.defineProperty(window, "FlowplanDesktop", { value: Object.freeze(parts), enumerable: true });
    },
    args: [bridge, raw, clockNow],
  });
  // Bubbling, on the window: the page's own handlers ran before.
  window.addEventListener("dragover", (event) => {
    if (event.defaultPrevented || !event.isTrusted || !event.dataTransfer || ![...event.dataTransfer.types].includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  window.addEventListener("drop", (event) => {
    if (event.defaultPrevented || !event.isTrusted || !event.dataTransfer) return;
    const paths = [...event.dataTransfer.files].map((file) => webUtils.getPathForFile(file)).filter(Boolean);
    if (!paths.length) return;
    // No navigation to the file: the app takes it.
    event.preventDefault();
    void ipcRenderer.invoke("flowplan:drop-files", paths).catch(() => {});
  });
}
