// Settings (settings.js): tray icon, launch at login, the quick capture
// shortcut and its quick actions (capture-actions.js), the offline queue,
// where the app keeps its data (data-folder.js),
// the spell checker's languages, "Neuigkeiten nach Updates", "Beta-Versionen
// erhalten" and – on a Mac
// build with the helper –
// Apple Intelligence (device-ai.js, optional). Every change is saved
// at once; main.js checks it again and answers with what now holds.
// Laid out like Flowplan's settings dialogs: the sections in a list on the
// left (↑/↓ move through it), one section at a time on the right.
const { t } = window.flowplanStrings;
const desktop = window.flowplanDesktop;
const $ = (id) => document.getElementById(id);
const error = $("error"),
  shortcut = $("shortcut"),
  status = $("shortcut-label");
const clean = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const mac = desktop.platform === "darwin";
let current = null;
let recording = false;
// Recording the shortcut of "Stummschalten im Anruf".
let muteRecording = false;

// The menu bar on macOS, the notification area elsewhere.
if (mac) {
  $("tray-label").textContent = t("settings.trayMac");
}

// ---- The sections ----
const navButtons = [...document.querySelectorAll("#nav button")];
const navButton = (id) => navButtons.find((b) => b.dataset.section === id);
$("nav").setAttribute("aria-label", t("settings.sections"));
let section = "general";
function showSection(id) {
  if (!navButton(id) || navButton(id).hidden) id = "general";
  section = id;
  for (const b of navButtons) {
    const on = b.dataset.section === id;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
    b.tabIndex = on ? 0 : -1;
    $(b.dataset.section).hidden = !on;
  }
  $("main").scrollTop = 0;
}
// A section that is not there (no data folder setting, no helper): its entry goes.
function offerSection(id, available) {
  navButton(id).hidden = !available;
  if (!available && section === id) showSection("general");
}
for (const b of navButtons) b.addEventListener("click", () => showSection(b.dataset.section));
$("nav").addEventListener("keydown", (event) => {
  const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
  if (!(event.key in keys) && event.key !== "Home" && event.key !== "End") return;
  const shown = navButtons.filter((b) => !b.hidden);
  const at = shown.findIndex((b) => b.dataset.section === section);
  const next = event.key === "Home" ? shown[0] : event.key === "End" ? shown.at(-1) : shown[(at + keys[event.key] + shown.length) % shown.length];
  event.preventDefault();
  showSection(next.dataset.section);
  next.focus();
});
showSection("general");

function render(data) {
  current = data;
  const s = data.settings;
  $("tray").checked = s.tray;
  $("launchAtLogin").checked = s.launchAtLogin;
  $("startHidden").checked = s.startHidden;
  $("startHidden").disabled = !s.launchAtLogin;
  $("captureKeepVoice").checked = s.captureKeepVoice;
  $("restoreWindows").checked = s.restoreWindows !== false;
  $("instanceRail").checked = s.instanceRail;
  $("railUnloadMinutes").value = String(s.railUnloadMinutes);
  $("offlineLimitMb").value = String(s.offlineLimitMb);
  for (const box of document.querySelectorAll("#languages input")) {
    box.checked = s.spellLanguages.includes(box.value);
    // Spell checking keeps one language at least.
    box.disabled = box.checked && s.spellLanguages.length === 1;
  }
  if (!recording) shortcut.value = data.shortcutLabel || "";
  const messages = { ok: t("settings.shortcutOk"), off: t("settings.shortcutIsOff"), conflict: t("settings.shortcutTaken", data.shortcutLabel || "") };
  status.textContent = messages[data.shortcutStatus] || "";
  status.className = `status-line shortcut-status ${data.shortcutStatus}`;
  // "Stummschalten im Anruf" (call-mute.js).
  if (!muteRecording) $("call-mute").value = data.callMuteLabel || "";
  const muteMessages = { ok: t("settings.callMuteOk"), waiting: t("settings.callMuteWaiting"), off: t("settings.callMuteIsOff"), conflict: t("settings.shortcutTaken", data.callMuteLabel || "") };
  $("call-mute-label").textContent = muteMessages[data.callMuteStatus] || "";
  $("call-mute-label").className = `status-line shortcut-status ${data.callMuteStatus === "waiting" ? "ok" : data.callMuteStatus}`;
  // A beta says so; "Beta-Versionen erhalten" off on a beta: it stays until
  // the next release replaces it (updates.js).
  $("version").textContent = data.beta ? t("updates.versionBeta", data.version) : t("updates.version", data.version);
  $("betaUpdates").checked = s.betaUpdates === true;
  $("betaUpdates-hint").textContent = t(data.beta && !s.betaUpdates ? "settings.betaInstalledHint" : "settings.betaUpdatesHint");
  renderStable(data.stable);
  // "Neuigkeiten nach Updates" (#223): what "Was ist neu?" offers.
  for (const radio of document.querySelectorAll("#update-notes input")) radio.checked = radio.value === s.updateNotes;
  // Only where the helper exists (the macOS build); the status line asks it.
  offerSection("device-ai", !!data.deviceAiSupported);
  $("deviceAi").checked = s.deviceAi;
  if (data.deviceAiSupported && s.deviceAi !== shownAi) void showAiStatus();
  renderQueue(data);
  renderActions(data);
  renderDataFolder(data);
}
// ---- Back to the stable version (updates.js) ----
// Only while a beta is installed: "Zur stabilen Version zurück (1.4.6)",
// what it is doing, and once it is downloaded "Restart to Update".
let stable = null;
function renderStable(status) {
  stable = status;
  $("stable-row").hidden = !status;
  if (!status) return;
  const button = $("stable");
  const v = status.version || "";
  const busy = status.phase === "checking" || status.phase === "downloading";
  button.textContent = status.phase === "ready" ? t("menu.restartToUpdate", v) : v ? t("settings.stableButton", v) : t("settings.stableButtonAny");
  button.disabled = busy;
  const lines = {
    checking: t("settings.stableChecking"),
    downloading: t("settings.stableDownloading", v, status.percent || 0),
    ready: t("settings.stableReady", v),
    none: t("settings.stableNone"),
    failed: t("settings.stableFailed", status.error || ""),
    opened: t("settings.stableOpened"),
  };
  $("stable-status").textContent = lines[status.phase] || t(status.action === "download" ? "settings.stableHintManual" : "settings.stableHint");
  $("stable-status").className = `hint shortcut-status ${status.phase === "failed" || status.phase === "none" ? "conflict" : status.phase === "ready" ? "ok" : ""}`.trim();
}
$("stable").addEventListener("click", async () => {
  error.textContent = "";
  if (stable?.phase === "ready") return void desktop.settings.restartToUpdate();
  $("stable").disabled = true;
  try {
    render(await desktop.settings.backToStable());
  } catch (e) {
    error.textContent = clean(e);
    if (current) render(current);
  }
});
// Its progress, and the switch once it went off (or came back).
desktop.settings.onStableStatus?.(async (status) => {
  if (!current) return;
  const phase = stable?.phase;
  renderStable(status);
  if (status?.phase !== phase) render(await desktop.settings.get());
});
// ---- Where the app keeps its data (#7) ----
function renderDataFolder(data) {
  const folder = data.dataFolder;
  offerSection("data-folder", !!folder);
  if (!folder) return;
  $("data-folder-path").textContent = folder.current;
  $("data-folder-status").textContent = folder.missing
    ? t("dataFolder.statusMissing", folder.missing)
    : folder.pending
      ? t("dataFolder.statusPending")
      : t(folder.isDefault ? "dataFolder.statusDefault" : "dataFolder.statusCustom");
  $("data-folder-status").className = `hint shortcut-status ${folder.missing ? "conflict" : "ok"}`;
  $("data-folder-default").hidden = folder.isDefault;
}
async function dataFolderAction(run) {
  error.textContent = "";
  for (const id of ["data-folder-choose", "data-folder-default"]) $(id).disabled = true;
  try {
    render(await run());
  } catch (e) {
    error.textContent = clean(e);
  } finally {
    for (const id of ["data-folder-choose", "data-folder-default"]) $(id).disabled = false;
  }
}
// While main.js measures the data (planMove, async): said, the buttons stay
// off; afterwards the status line as it was.
desktop.settings.onDataFolderMeasuring?.((on) => {
  if (on) {
    $("data-folder-status").textContent = t("dataFolder.measuring");
    $("data-folder-status").className = "hint shortcut-status";
  } else if (current) renderDataFolder(current);
});
$("data-folder-choose").addEventListener("click", () => dataFolderAction(() => desktop.settings.chooseDataFolder()));
$("data-folder-default").addEventListener("click", () => dataFolderAction(() => desktop.settings.defaultDataFolder()));
// ---- The offline queue ----
function renderQueue(data) {
  const q = data.captureQueue || { waiting: 0, failed: 0 };
  $("queue-status").textContent = [q.waiting ? t("settings.queueWaiting", q.waiting) : t("settings.queueNone"), q.failed ? t("settings.queueFailed", q.failed) : ""].filter(Boolean).join(" ");
  $("queue-send").hidden = !q.waiting;
  $("queue-storage").textContent = t(data.captureEncrypted ? "settings.queueEncrypted" : "settings.queuePlain");
}
$("queue-send").addEventListener("click", async () => {
  await desktop.settings.sendQueue();
  setTimeout(async () => render(await desktop.settings.get()), 1500);
});
$("capture-try").addEventListener("click", () => desktop.settings.tryCapture());

// ---- Quick actions ----
let targets = null;
let recordingAction = null;
async function loadTargets() {
  try {
    targets = await desktop.settings.captureTargets();
  } catch {
    targets = { targets: [] };
  }
  if (current) renderActions(current);
}
const optionsFor = (kind) => {
  const list = targets?.targets || [];
  if (kind === "journal") return list.filter((x) => x.kind === "journal");
  if (kind === "template") return list.filter((x) => x.kind === "database");
  return [{ id: "inbox", name: t("capture.kind.inbox") }, ...list];
};
function saveActions(list) {
  return change({ captureActions: list });
}
function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
function renderActions(data) {
  const list = data.settings.captureActions || [];
  const box = $("actions");
  if (recordingAction) return;
  $("actions-note").hidden = !!targets?.targets?.length;
  $("actions-note").textContent = t("settings.actionNeedsSignIn");
  box.replaceChildren(
    ...list.map((action, index) => {
      const update = (patch) => saveActions(list.map((a, i) => (i === index ? { ...a, ...patch } : a)));
      const name = element("input", { type: "text", value: action.name, maxLength: 40, ariaLabel: t("settings.actionName") });
      name.addEventListener("change", () => update({ name: name.value }));
      const target = element("select", { ariaLabel: t("settings.actionTarget") });
      const choices = optionsFor(action.kind);
      if (action.kind === "journal" || action.kind === "template")
        target.append(element("option", { value: "", textContent: t(action.kind === "journal" ? "settings.actionChooseJournal" : "settings.actionChooseDatabase") }));
      for (const x of choices) target.append(element("option", { value: x.id, textContent: x.space ? `${x.name} · ${x.space}` : x.name }));
      if (action.target && !choices.some((x) => x.id === action.target)) target.append(element("option", { value: action.target, textContent: "…" }));
      target.value = action.target || "";
      target.addEventListener("change", () => update({ target: target.value || null, template: null }));
      const parts = [name, target];
      if (action.kind === "template") {
        const template = element("select", { ariaLabel: t("settings.actionTemplate") });
        template.append(element("option", { value: "", textContent: t("settings.actionNoTemplate") }));
        const db = (targets?.targets || []).find((x) => x.id === action.target);
        for (const r of db?.templates || []) template.append(element("option", { value: r.id, textContent: r.name }));
        template.value = action.template || "";
        template.addEventListener("change", () => update({ template: template.value || null }));
        parts.push(template);
      }
      const shortcut = element("input", { readOnly: true, className: "action-shortcut", value: data.actionLabels?.[action.id] || "", placeholder: t("settings.shortcutPlaceholder"), ariaLabel: t("settings.shortcutPlaceholder") });
      const record = element("button", { type: "button", className: "secondary", textContent: t("settings.shortcutChange") });
      record.addEventListener("click", () => {
        recordingAction = action.id;
        shortcut.value = "";
        shortcut.classList.add("recording");
        shortcut.focus();
      });
      shortcut.addEventListener("keydown", (event) => {
        if (recordingAction !== action.id) return;
        event.preventDefault();
        if (event.key === "Escape") {
          recordingAction = null;
          return render(current);
        }
        const value = acceleratorOf(event);
        if (!value) return;
        recordingAction = null;
        void update({ shortcut: value });
      });
      shortcut.addEventListener("blur", () => {
        if (recordingAction === action.id) {
          recordingAction = null;
          render(current);
        }
      });
      const off = element("button", { type: "button", className: "secondary", textContent: t("settings.shortcutOff") });
      off.addEventListener("click", () => update({ shortcut: null }));
      const tryIt = element("button", { type: "button", className: "secondary", textContent: t("settings.captureTry") });
      tryIt.addEventListener("click", () => desktop.settings.tryCapture(action.id));
      const remove = element("button", { type: "button", className: "secondary danger", textContent: t("settings.actionRemove") });
      remove.addEventListener("click", () => saveActions(list.filter((_, i) => i !== index)));
      const statusKey = data.actionStatus?.[action.id] || (action.shortcut ? "ok" : "off");
      const status = element("p", { className: `action-status ${statusKey}`, textContent: t(`settings.actionStatus.${statusKey}`) });
      // What it does, its shortcut, then whether it is active (and "Als Aufgabe").
      const foot = element("div", { className: "action-foot" }, [status]);
      if (action.kind === "note" || action.kind === "bookmark") {
        const box = element("input", { type: "checkbox", className: "toggle", checked: action.task });
        box.setAttribute("role", "switch");
        box.addEventListener("change", () => update({ task: box.checked }));
        foot.append(element("label", { className: "inline-toggle" }, [element("span", { textContent: t("settings.actionTask") }), box]));
      }
      const row = element("div", { className: "action-row" }, [
        element("div", { className: "action-line" }, parts),
        element("div", { className: "action-line" }, [shortcut, record, off, element("span", { className: "spacer" }), tryIt, remove]),
        foot,
      ]);
      row.dataset.id = action.id;
      return row;
    }),
  );
}
$("action-add").addEventListener("change", (event) => {
  const kind = event.target.value;
  event.target.value = "";
  if (!kind || !current) return;
  const list = current.settings.captureActions || [];
  const preset = {
    task: { name: t("actions.task"), target: "inbox", task: true },
    journal: { name: t("actions.journal"), target: (targets?.targets || []).find((x) => x.kind === "journal")?.id || null },
    bookmark: { name: t("actions.bookmark"), target: "inbox" },
    template: { name: t("actions.meeting"), target: null, prefix: t("actions.meetingPrefix") },
    note: { name: t("actions.note"), target: "inbox" },
  }[kind];
  const ids = new Set(list.map((a) => a.id));
  let id = kind;
  for (let n = 2; ids.has(id); n++) id = `${kind}-${n}`;
  void saveActions([...list, { id, kind, shortcut: null, ...preset }]);
});
void loadTargets();
let shownAi = null;
async function showAiStatus() {
  const line = $("device-ai-status");
  shownAi = current.settings.deviceAi;
  if (!shownAi) return void (line.textContent = t("settings.deviceAiIsOff"));
  line.textContent = t("settings.deviceAiChecking");
  try {
    const status = await desktop.settings.aiStatus();
    if (!current.settings.deviceAi) return;
    const a = status.availability || {};
    line.textContent = a.available ? t("settings.deviceAiAvailable") : t(`settings.deviceAi.${a.reason || "error"}`);
  } catch {
    line.textContent = t("settings.deviceAi.error");
  }
}
async function change(patch) {
  error.textContent = "";
  try {
    render(await desktop.settings.set(patch));
  } catch (e) {
    error.textContent = clean(e);
    if (current) render(current);
  }
}
for (const id of ["railUnloadMinutes", "offlineLimitMb"]) $(id).addEventListener("change", (e) => change({ [id]: Number(e.target.value) }));
for (const id of ["tray", "launchAtLogin", "startHidden", "deviceAi", "captureKeepVoice", "restoreWindows", "instanceRail", "betaUpdates"]) $(id).addEventListener("change", (e) => change({ [id]: e.target.checked }));
for (const radio of document.querySelectorAll("#update-notes input")) radio.addEventListener("change", () => radio.checked && change({ updateNotes: radio.value }));
for (const box of document.querySelectorAll("#languages input"))
  box.addEventListener("change", () => change({ spellLanguages: [...document.querySelectorAll("#languages input:checked")].map((b) => b.value) }));

// Recording a shortcut: the next key with at least one modifier (shortcut-keys.js).
const acceleratorOf = (event) => window.flowplanShortcut.acceleratorOf(event, mac);
function stopRecording() {
  recording = false;
  shortcut.classList.remove("recording");
  $("record").textContent = t("settings.shortcutChange");
  if (current) render(current);
}
$("record").addEventListener("click", () => {
  if (recording) return stopRecording();
  recording = true;
  shortcut.value = "";
  shortcut.classList.add("recording");
  $("record").textContent = t("settings.cancel");
  shortcut.focus();
});
shortcut.addEventListener("keydown", (event) => {
  if (!recording) return;
  event.preventDefault();
  if (event.key === "Escape") return stopRecording();
  const value = acceleratorOf(event);
  if (!value) return;
  recording = false;
  shortcut.classList.remove("recording");
  $("record").textContent = t("settings.shortcutChange");
  void change({ captureShortcut: value });
});
shortcut.addEventListener("blur", () => recording && stopRecording());
$("reset").addEventListener("click", () => change({ captureShortcut: "CommandOrControl+Shift+Space" }));
$("off").addEventListener("click", () => change({ captureShortcut: null }));
// Recording "Stummschalten im Anruf" the same way.
const muteInput = $("call-mute");
function stopMuteRecording() {
  muteRecording = false;
  muteInput.classList.remove("recording");
  $("call-mute-record").textContent = t("settings.shortcutChange");
  if (current) render(current);
}
$("call-mute-record").addEventListener("click", () => {
  if (muteRecording) return stopMuteRecording();
  muteRecording = true;
  muteInput.value = "";
  muteInput.classList.add("recording");
  $("call-mute-record").textContent = t("settings.cancel");
  muteInput.focus();
});
muteInput.addEventListener("keydown", (event) => {
  if (!muteRecording) return;
  event.preventDefault();
  if (event.key === "Escape") return stopMuteRecording();
  const value = acceleratorOf(event);
  if (!value) return;
  muteRecording = false;
  muteInput.classList.remove("recording");
  $("call-mute-record").textContent = t("settings.shortcutChange");
  void change({ callMuteShortcut: value });
});
muteInput.addEventListener("blur", () => muteRecording && stopMuteRecording());
$("call-mute-off").addEventListener("click", () => change({ callMuteShortcut: null }));
$("check").addEventListener("click", () => desktop.settings.checkUpdates());

desktop.settings.get().then(render);
