// Quick capture (capture.js): Enter saves, Ctrl/⌘+Enter saves and closes
// the window (flowplan#1003), Shift+Enter starts a new line, Esc closes – the text stays until it is saved, also when the window is
// put away or saving fails. Tab (or Alt+↑/↓) picks where it goes, Tab there
// takes it and goes on through the window; the shorthand shows as chips
// under the text, each removable; Mod+Shift+V pastes (a link gets its title); files can be dropped, a screen region
// taken, a voice note held to talk (with the keyboard: pressed to start and
// to stop); an AI suggestion is offered as chips
// to accept; "Text verbessern" shows the AI's text as a preview to take or
// keep the original (typing again or going offline drops it). After
// saving: "Öffnen" and "Rückgängig" for ten seconds, longer while the
// keyboard is on its way to them; ↓ in the empty field shows "Zuletzt
// erfasst". "Als Aufgabe" is remembered per target (ticking or unticking it
// is kept, saving does not clear it); where the instance says a
// target is always a task (the own task page), it is ticked and disabled.
// "+ Eigenschaft" (Flowplan #821) sets any property of the target database
// with a small picker – a chip like the shorthand's, removable; ">Title"
// that may mean several records offers them next to its chip.
// "Vorlage" (flowplan#1937) beside it picks one of the target database's record
// templates, or none; its default one is preselected and not sent.
// Typing in the target picker also finds entries (records) to add to
// (flowplan#1930): below the other matches, kept for this window only, "As a
// task" ticked unless unticked for the entry.
const { t } = window.flowplanStrings;
const desktop = window.flowplanDesktop;
const $ = (id) => document.getElementById(id);
const text = $("text"),
  task = $("task"),
  taskLabel = $("task-label"),
  taskHint = $("task-hint"),
  status = $("status"),
  targetButton = $("target"),
  targetName = $("target-name"),
  picker = $("picker"),
  pickerSearch = $("picker-search"),
  pickerList = $("picker-list"),
  pickerNote = $("picker-note"),
  chipsList = $("chips"),
  attachmentsList = $("attachments"),
  suggestion = $("suggestion"),
  improved = $("improved"),
  toast = $("toast"),
  recent = $("recent"),
  recentList = $("recent-list"),
  queueBadge = $("queue"),
  attention = $("attention"),
  actionLabel = $("action");
const mac = new URLSearchParams(location.search).get("platform") === "darwin";
// The clock of the person (flowplan#1276, person-clock.js): true (24
// hours), false (12) or null (unknown: the language's). First from the
// address (the clock when the window was made), then with every state.
const { formatTime, hoursFor } = window.flowplanClock;
const clockParam = new URLSearchParams(location.search).get("clock");
let hours24 = clockParam === "24" ? true : clockParam === "12" ? false : null;
const mod = (event) => (mac ? event.metaKey : event.ctrlKey);
const clean = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
$("paste").title = t("capture.pasteTitle", mac ? "⇧⌘V" : "Ctrl+Shift+V");
$("screen").title = t("capture.screenTitle");
$("voice").title = t("capture.voiceTitle", mac ? "⇧⌘R" : "Ctrl+Shift+R");
$("suggest").title = t("capture.suggestTitle");
$("improve").title = t("capture.improveTitle");
$("hint").replaceChildren(
  ...t("capture.hint")
    .split(" · ")
    .flatMap((part, i) => [i ? " · " : "", Object.assign(document.createElement("span"), { textContent: part })]),
);

let info = { targets: [] };
let targetId = "inbox";
let literal = new Set();
let chips = [];
let link = null;
let attachments = [];
// The AI suggestion's properties taken over: id → { id, name, label, value,
// targetId } (the database they belong to).
let accepted = new Map();
// The record template: null for the database's default, "none" for none.
let templateId = null;
// Captures being sent, in the order they were written: the first one is on its way.
let outbox = [];
let lastEntry = null;
let toastTimer = null;
// How long it stands, and at most (a little less than capture-history.js
// UNDO_MS); when the keyboard went to another control last.
const UNDO_SHOWN = 10_000;
const UNDO_LONGEST = 55_000;
let toastMoved = 0;
// The window goes with the toast, unless it was opened again meanwhile.
let toastCloses = false;
let previewTimer = null;
let previewSeq = 0;
let active = 0;
// "Als Aufgabe": the targets where it is remembered as ticked (capture.js,
// config.captureTask), and those the instance's preview says are always a
// task (the own task page; learnt from the preview's `task`).
let taskTargets = new Set();
const alwaysTask = new Set();

function say(message, kind = "", button = null) {
  status.replaceChildren(document.createTextNode(message));
  status.className = `capture-status ${kind}`;
  if (button) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "link";
    b.textContent = button.label;
    b.addEventListener("click", button.run);
    status.append(" ", b);
  }
}
const button = (label, run, className = "secondary") => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = label;
  b.addEventListener("click", run);
  return b;
};

// ---- Target ----
// Entries chosen in this window ({ profileId, … }, `task` once it was
// changed), newest first; they come right after the inbox like the recent ones.
const MAX_CHOSEN = 8;
let chosenEntries = [];
function withEntries(targets) {
  const [inbox, ...rest] = targets.filter((x) => x.kind !== "entry");
  return [...(inbox ? [inbox] : []), ...chosenEntries.filter((x) => x.profileId === info.profileId), ...rest];
}
// Where a capture goes, for the main process: an entry by its database and row.
function place() {
  const x = currentTarget();
  return x.kind === "entry" ? { targetId: x.pageId, rowId: x.rowId } : { targetId };
}
// "As a task" as it starts for a target: an entry's own choice (on at first),
// the others' remembered one.
function taskFor(id) {
  if (alwaysTask.has(id)) return true;
  const entry = info.targets.find((x) => x.id === id && x.kind === "entry");
  return entry ? entry.task !== false : taskTargets.has(id);
}
const currentTarget = () => info.targets.find((x) => x.id === targetId) || info.targets[0] || { id: "inbox", kind: "inbox", name: "" };
function targetText(x) {
  if (!x) return "";
  if (x.kind === "inbox") return `${t("capture.kind.inbox")}${x.name ? ` · ${x.name}` : ""}`;
  return x.name;
}
function renderTarget() {
  const x = currentTarget();
  targetName.textContent = `${targetText(x)}${info.profile ? ` – ${info.profile}` : ""}`;
  targetButton.title = `${[t(`capture.kind.${x.kind}`), x.database].filter(Boolean).join(" · ")}${info.host ? ` · ${info.host}` : ""}`;
  // A task needs somewhere to be due: pages and the journal get a task item.
  renderTask();
  renderTemplate();
}
// "Vorlage": only for a database that has templates (flowplan#1937).
const templateRow = $("template-row"),
  templateSelect = $("template");
const targetTemplates = () => currentTarget().templates || [];
const defaultTemplate = () => targetTemplates().find((x) => x.default)?.id || "none";
function renderTemplate() {
  const templates = targetTemplates();
  // One the target does not offer (another database's, or deleted): its default.
  if (!templates.length || (templateId !== "none" && !templates.some((x) => x.id === templateId))) templateId = null;
  templateRow.hidden = !templates.length;
  const option = (value, label) => Object.assign(document.createElement("option"), { value, textContent: label });
  templateSelect.replaceChildren(option("none", t("capture.noTemplate")), ...templates.map((x) => option(x.id, x.name)));
  templateSelect.value = templateId || defaultTemplate();
}
templateSelect.addEventListener("change", () => {
  templateId = templateSelect.value === defaultTemplate() ? null : templateSelect.value;
});
// "Als Aufgabe" as it is for the target: always (disabled), remembered, or not.
function renderTask() {
  const always = alwaysTask.has(targetId);
  if (always) task.checked = true;
  task.disabled = always;
  const remembered = !always && task.checked && taskTargets.has(targetId);
  taskHint.hidden = !always && !remembered;
  taskHint.textContent = always ? t("capture.taskAlways") : remembered ? t("capture.taskRemembered") : "";
  const name = targetText(currentTarget());
  taskLabel.title = always ? t("capture.taskAlwaysTitle") : remembered ? t("capture.taskRememberedTitle", name) : "";
}
// The remembered choice of the target (after choosing it or saving).
function restoreTask() {
  task.checked = taskFor(targetId);
  renderTask();
}
function setTarget(id) {
  if (!info.targets.some((x) => x.id === id)) return;
  const changed = id !== targetId;
  targetId = id;
  task.checked = taskFor(id);
  // Another target has other templates and properties: what was set goes.
  if (changed) templateId = null;
  renderTarget();
  if (changed) setFields = new Map();
  accepted = new Map([...accepted].filter(([, a]) => a.targetId === id));
  renderChips();
  void loadFields();
  schedulePreview();
}
function filtered() {
  const words = pickerSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (x) => words.every((w) => `${targetText(x)} ${x.database || ""} ${x.space || ""} ${x.workspace || ""}`.toLowerCase().includes(w));
  const list = info.targets.filter(matches);
  if (!words.length) return list;
  // Entries after the others; what an earlier text found only while it fits.
  const known = list.filter((x) => x.kind === "entry");
  const found = foundEntries.filter((x) => !known.some((k) => k.id === x.id) && (foundFor === entryQuery() || matches(x)));
  return [...list.filter((x) => x.kind !== "entry"), ...known, ...found];
}
// Entries by title, asked from the instance as the person types (two
// characters or more); an answer for an earlier text is dropped.
let foundEntries = [];
let foundFor = null;
let entryTimer = null;
let entrySeq = 0;
let entryPending = false;
const entryQuery = () => pickerSearch.value.trim();
function dropEntries() {
  clearTimeout(entryTimer);
  entrySeq++;
  entryPending = false;
  foundEntries = [];
  foundFor = null;
}
function searchEntries() {
  clearTimeout(entryTimer);
  const seq = ++entrySeq;
  const q = entryQuery();
  if ([...q].length < 2) return dropEntries();
  if (q === foundFor) return void (entryPending = false);
  entryPending = true;
  entryTimer = setTimeout(async () => {
    let list = [];
    try {
      list = await desktop.capture.entries(q);
    } catch {}
    if (seq !== entrySeq) return;
    // The active row stays on what it was on.
    const at = filtered()[active]?.id;
    entryPending = false;
    foundEntries = Array.isArray(list) ? list : [];
    foundFor = q;
    active = Math.max(0, filtered().findIndex((x) => x.id === at));
    renderPicker();
  }, 200);
}
function renderPicker() {
  const list = filtered();
  active = Math.min(active, Math.max(0, list.length - 1));
  pickerList.replaceChildren(
    ...list.map((x, index) => {
      const li = document.createElement("li");
      li.role = "option";
      li.id = `target-${index}`;
      li.dataset.id = x.id;
      li.className = `capture-option${index === active ? " active" : ""}`;
      li.setAttribute("aria-selected", String(x.id === targetId));
      const name = document.createElement("span");
      name.textContent = targetText(x);
      const kind = document.createElement("small");
      kind.textContent = [t(`capture.kind.${x.kind}`), x.database, x.space, x.recent ? t("capture.recentTarget") : ""].filter(Boolean).join(" · ");
      li.append(name, kind);
      li.addEventListener("mousedown", (event) => {
        event.preventDefault();
        choose(x);
      });
      return li;
    }),
  );
  // Not "nothing" while the entries are still asked for.
  if (!list.length && !entryPending) {
    const li = document.createElement("li");
    li.className = "capture-option empty";
    li.textContent = t("capture.noTargets");
    pickerList.append(li);
  }
  pickerSearch.setAttribute("aria-expanded", String(list.length > 0));
  pickerSearch.setAttribute("aria-activedescendant", list.length ? `target-${active}` : "");
  pickerNote.hidden = !info.encryptedExcluded;
  pickerNote.textContent = info.encryptedExcluded ? t("capture.encryptedNote", info.encryptedExcluded) : "";
  pickerList.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}
function openPicker() {
  closeRecent();
  closeHash();
  closeFieldPicker(false);
  placeOverPanels();
  picker.hidden = false;
  targetButton.setAttribute("aria-expanded", "true");
  pickerSearch.value = "";
  dropEntries();
  active = Math.max(0, filtered().findIndex((x) => x.id === targetId));
  renderPicker();
  pickerSearch.focus();
}
function closePicker(focusText = true) {
  dropEntries();
  picker.hidden = true;
  targetButton.setAttribute("aria-expanded", "false");
  if (focusText) text.focus();
}
// Tab goes on from the picker: to the first control after the text.
function focusAfterText() {
  const controls = [...$("form").querySelectorAll("button, input, select")];
  controls.find((x) => text.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING && !x.disabled && x.tabIndex >= 0 && x.checkVisibility()).focus();
}
function choose(x, goOn = false) {
  if (x.kind === "entry") {
    const entry = info.targets.find((k) => k.id === x.id) || { ...x, profileId: info.profileId };
    chosenEntries = [entry, ...chosenEntries.filter((k) => k.id !== entry.id)].slice(0, MAX_CHOSEN);
    info.targets = withEntries(info.targets);
  }
  setTarget(x.id);
  closePicker(!goOn);
  if (goOn) focusAfterText();
}
targetButton.addEventListener("click", () => (picker.hidden ? openPicker() : closePicker()));
pickerSearch.addEventListener("input", () => {
  active = 0;
  searchEntries();
  renderPicker();
});
pickerSearch.addEventListener("keydown", (event) => {
  const list = filtered();
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    active = (active + (event.key === "ArrowDown" ? 1 : -1) + list.length) % Math.max(1, list.length);
    renderPicker();
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (list[active]) choose(list[active]);
  } else if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePicker();
  } else if (event.key === "Tab") {
    event.preventDefault();
    if (list[active]) choose(list[active], !event.shiftKey);
  }
});
function cycleTarget(step) {
  const index = info.targets.findIndex((x) => x.id === targetId);
  const next = info.targets[(index + step + info.targets.length) % info.targets.length];
  if (next) setTarget(next.id);
}

// ---- Chips ----
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(preview, 250);
}
async function preview() {
  const seq = ++previewSeq;
  const empty = !text.value.trim();
  const forTarget = targetId;
  // Asked with an empty text too, without "As a task": whether the target is
  // always a task (the preview's `task`; older instances do not say).
  const asked = !empty && task.checked;
  if (empty) {
    chips = [];
    renderChips();
  }
  let result = null;
  try {
    result = await desktop.capture.preview({ text: empty ? "" : text.value, ...place(), literal: [...literal], task: asked });
  } catch {}
  if (seq !== previewSeq) return;
  // "#" (#1122): the headings "#word" may name; none from older instances or offline.
  headings = result ? hashRules.cleanHeadings(result.headings) : null;
  headingsFor = forTarget;
  if (hashState || text.value.includes("#")) updateHash();
  if (result && typeof result.task === "boolean" && !asked) {
    const was = alwaysTask.has(forTarget);
    if (result.task) alwaysTask.add(forTarget);
    else alwaysTask.delete(forTarget);
    if (was !== result.task && forTarget === targetId) restoreTask();
  }
  if (empty) return;
  chips = result ? result.chips : null;
  renderChips();
}
// "2026-10-27T15:00" → "Di., 27. Okt., 15:00" in the window's language,
// the time in a property's own time format ("12" or "24", Flowplan #867),
// else in the person's clock.
function dayLabel(value, fieldId) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(String(value));
  if (!m) return value;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0));
  const lang = document.documentElement.lang;
  const day = date.toLocaleDateString(lang, { weekday: "short", day: "numeric", month: "short" });
  return m[4] ? `${day}, ${formatTime(date, lang, hoursFor(fieldOf(fieldId)?.timeFormat, hours24))}` : day;
}
// "Fällig: " in a chip, set apart from its value.
const chipKey = (name) => Object.assign(document.createElement("span"), { className: "chip-key", textContent: `${name}: ` });
// Drawn anew the keyboard stays on the chip it is on (Tab goes through them).
const renderChips = () => window.flowplanFocus.keep(chipsList, drawChips, text);
function drawChips() {
  if (chips === null) {
    // Offline: the instance reads the shorthand when the capture is sent.
    const shorthand = /(^|\s)[#@!>]\S/.test(text.value);
    chipsList.replaceChildren(...(shorthand ? [Object.assign(document.createElement("li"), { className: "capture-chip muted", textContent: t("capture.shorthandOffline") })] : []), ...fieldChips());
    return;
  }
  chipsList.replaceChildren(
    ...chips.map((chip) => {
      const li = document.createElement("li");
      li.className = `capture-chip ${chip.applies ? "" : "muted"} kind-${chip.kind}`;
      li.dataset.id = chip.id;
      const label = document.createElement("span");
      // "end" (Flowplan #834): the end of a time range or duration, a date like the start.
      const value = chip.kind === "date" || chip.kind === "end" ? dayLabel(chip.label, chip.field?.id) : chip.label;
      // A task's own date (a page or the journal): "📅 Fällig" – the only
      // way a task gets one, "As a task" sets none (Flowplan #1032).
      if (chip.applies) label.append(chipKey(chip.field?.id === "task" ? (chip.kind === "date" ? `📅 ${t("capture.chipDue")}` : t("capture.chipTask")) : chip.field.name), value);
      else label.textContent = `${chip.raw} · ${t("capture.chipText")}`;
      label.title = chip.raw;
      li.append(label);
      if (chip.applies) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "chip-remove";
        remove.textContent = "×";
        remove.title = t("capture.chipKeep");
        remove.setAttribute("aria-label", `${t("capture.chipKeep")}: ${chip.raw}`);
        remove.addEventListener("click", () => {
          literal.add(chip.id);
          void preview();
          text.focus();
        });
        li.append(remove);
      }
      // ">09" with more than one record: pick one (the text goes, the
      // record becomes a property chip).
      if (!chip.applies && Array.isArray(chip.candidates) && chip.candidates.length) {
        li.setAttribute("aria-label", `${chip.raw} · ${t("capture.chipText")} · ${t("capture.candidates")}`);
        for (const c of chip.candidates.slice(0, 5)) {
          const pick = button(c.title, () => pickCandidate(chip, c), "capture-candidate");
          pick.title = c.field?.name || "";
          li.append(pick);
        }
      }
      return li;
    }),
    ...fieldChips(),
  );
}

// ---- "+ Eigenschaft" (Flowplan #821) ----
const addField = $("add-field"),
  fieldPicker = $("field-picker"),
  fieldHead = $("field-picker-head"),
  fieldBack = $("field-back"),
  fieldSearch = $("field-search"),
  fieldList = $("field-list"),
  fieldEditor = $("field-editor");
fieldList.setAttribute("aria-label", t("capture.fieldChoose"));
// The target's properties ({ fields, members }), null where there are none.
let fieldInfo = null;
let fieldSeq = 0;
// Property id → { field, value, titles } (titles: a relation's records).
let setFields = new Map();
// The property whose value is being picked; the list shown and its active row.
let fieldEditing = null;
let fieldItems = [];
let fieldActive = 0;
let recordTimer = null;
let recordSeq = 0;
async function loadFields() {
  const seq = ++fieldSeq;
  let result = null;
  // An entry is added to like a page: no properties to set.
  if (currentTarget().kind !== "entry")
    try {
      result = await desktop.capture.fields(targetId);
    } catch {}
  if (seq !== fieldSeq) return;
  fieldInfo = result && Array.isArray(result.fields) && result.fields.length ? result : null;
  // Values of properties the target no longer offers go.
  for (const id of [...setFields.keys()]) if (!fieldInfo?.fields.some((f) => f.id === id)) setFields.delete(id);
  // The new target has none: Tab went to the button already.
  const lost = !fieldInfo && document.activeElement === addField;
  addField.hidden = !fieldInfo;
  if (lost) focusAfterText();
  addField.title = t("capture.fieldChoose");
  if (!fieldInfo) closeFieldPicker(false);
  renderChips();
  if (hashState || text.value.includes("#")) updateHash();
}
const fieldOf = (id) => fieldInfo?.fields.find((f) => f.id === id) || null;
const memberName = (id) => fieldInfo?.members?.find((m) => m.id === id)?.name || id;
function fieldLabel({ field, value, titles }) {
  const list = Array.isArray(value) ? value : [value];
  if (field.type === "checkbox") return value === true ? t("capture.fieldYes") : t("capture.fieldNo");
  if (field.type === "person") return list.map(memberName).join(", ");
  if (field.type === "relation") return list.map((id) => titles[id] || "…").join(", ");
  if (field.type === "date") return dayLabel(value, field.id);
  return list.map(String).join(", ");
}
function fieldChips() {
  const chip = ({ id, name }, value, from) => {
    const li = document.createElement("li");
    li.className = "capture-chip kind-field";
    li.dataset.id = li.dataset.field = id;
    const label = document.createElement("span");
    label.append(chipKey(name), value);
    const remove = button("×", () => {
      from.delete(id);
      renderChips();
      text.focus();
    }, "chip-remove");
    remove.title = t("capture.remove");
    remove.setAttribute("aria-label", `${t("capture.remove")}: ${name}`);
    li.append(label, remove);
    return li;
  };
  return [
    ...[...setFields.values()].map((entry) => chip(entry.field, fieldLabel(entry), setFields)),
    // From the AI suggestion; muted while the capture goes somewhere else.
    ...[...accepted.values()].map((a) => {
      const here = a.targetId === targetId;
      const li = chip(a, here ? a.label : `${a.label} · ${t("capture.suggestTarget", a.targetName)}`, accepted);
      li.classList.toggle("muted", !here);
      return li;
    }),
  ];
}
// A value for a property: relations and people of a list property gather,
// everything else replaces.
function setFieldValue(field, value, titles = {}) {
  const current = setFields.get(field.id);
  const gathers = (field.type === "relation" || field.type === "person") && field.multiple;
  let next = value;
  if (gathers) next = [...new Set([...(Array.isArray(current?.value) ? current.value : []), ...[value].flat()])];
  else if (field.type === "relation") next = [value].flat().slice(0, 1);
  setFields.set(field.id, { field, value: next, titles: { ...(current?.titles || {}), ...titles } });
  accepted.delete(field.id);
  renderChips();
}
// One of the records ">" may mean: its text out of the capture, the record in.
function pickCandidate(chip, c) {
  const field = fieldOf(c.field?.id) || { id: c.field.id, name: c.field.name, type: "relation", multiple: true };
  if (text.value.slice(chip.start, chip.end) === chip.raw) {
    const before = text.value.slice(0, chip.start).replace(/[ \t]+$/, "");
    const after = text.value.slice(chip.end).replace(/^[ \t]+/, "");
    text.value = before && after && !/\n$/.test(before) && !/^\n/.test(after) ? `${before} ${after}` : before + after;
  }
  setFieldValue(field, c.id, { [c.id]: c.title });
  schedulePreview();
  text.focus();
}

// The panels that open over the text (the target picker, "+ Eigenschaft",
// "Zuletzt erfasst") end at the text's lower edge: never over the toast,
// the status or the tools, however many of them are shown. Custom
// properties set through the CSSOM (the page's CSP allows no style
// attributes in the markup).
function placeOverPanels() {
  const card = $("form"),
    editor = $("editor");
  const bottom = editor.offsetTop + editor.offsetHeight;
  card.style.setProperty("--over-bottom", `${Math.max(0, card.clientHeight - bottom)}px`);
  card.style.setProperty("--over-height", `${Math.max(120, bottom - 44)}px`);
}
// The picker: first the properties, then a value for one.
function openFieldPicker() {
  if (!fieldInfo) return;
  closePicker(false);
  closeRecent();
  closeHash();
  placeOverPanels();
  fieldPicker.hidden = false;
  addField.setAttribute("aria-expanded", "true");
  showFieldList();
}
function closeFieldPicker(focusText = true) {
  clearTimeout(recordTimer);
  recordSeq++;
  if (fieldPicker.hidden) return;
  fieldPicker.hidden = true;
  fieldEditing = null;
  addField.setAttribute("aria-expanded", "false");
  if (focusText) text.focus();
}
function showList(placeholder) {
  fieldEditor.hidden = true;
  fieldEditor.replaceChildren();
  fieldSearch.hidden = false;
  fieldList.hidden = false;
  fieldSearch.value = "";
  fieldSearch.placeholder = placeholder;
  fieldSearch.setAttribute("aria-label", placeholder);
  fieldActive = 0;
}
function showFieldList() {
  fieldEditing = null;
  fieldBack.hidden = true;
  fieldHead.textContent = t("capture.fieldChoose");
  showList(t("capture.fieldSearch"));
  renderFieldItems();
  fieldSearch.focus();
}
// The rows of the list for what is shown now: properties, options, people
// or records (those come from the instance as the person types).
function renderFieldItems() {
  const words = fieldSearch.value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (value) => words.every((w) => value.toLowerCase().includes(w));
  const f = fieldEditing;
  if (!f) {
    fieldItems = fieldInfo.fields
      .filter((x) => matches(x.name))
      .map((x) => ({ id: x.id, label: x.name, sub: [t(`capture.fieldType.${x.type}`), x.database].filter(Boolean).join(" · "), pick: () => editField(x) }));
  } else if (f.type === "select") {
    fieldItems = f.options.filter(matches).map((o) => ({ id: o, label: o, pick: () => (setFieldValue(f, o), closeFieldPicker()) }));
  } else if (f.type === "person") {
    fieldItems = (fieldInfo.members || []).filter((m) => matches(m.name)).slice(0, 50).map((m) => ({ id: m.id, label: m.name, pick: () => (setFieldValue(f, m.id), closeFieldPicker()) }));
  }
  drawFieldItems();
}
function drawFieldItems() {
  fieldActive = Math.min(fieldActive, Math.max(0, fieldItems.length - 1));
  fieldList.replaceChildren(
    ...fieldItems.map((item, index) => {
      const li = document.createElement("li");
      li.role = "option";
      li.id = `field-${index}`;
      li.className = `capture-option${index === fieldActive ? " active" : ""}`;
      li.setAttribute("aria-selected", String(index === fieldActive));
      const name = document.createElement("span");
      name.textContent = item.label;
      li.append(name);
      if (item.sub) {
        const sub = document.createElement("small");
        sub.textContent = item.sub;
        li.append(sub);
      }
      li.addEventListener("mousedown", (event) => {
        event.preventDefault();
        item.pick();
      });
      return li;
    }),
  );
  if (!fieldItems.length) fieldList.append(Object.assign(document.createElement("li"), { className: "capture-option empty", textContent: t("capture.fieldNone") }));
  fieldSearch.setAttribute("aria-expanded", String(fieldItems.length > 0));
  fieldSearch.setAttribute("aria-activedescendant", fieldItems.length ? `field-${fieldActive}` : "");
  fieldList.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}
// A relation's records: asked from the instance (only those the person may read).
function searchRecords() {
  clearTimeout(recordTimer);
  const f = fieldEditing;
  recordTimer = setTimeout(async () => {
    const seq = ++recordSeq;
    let found = [];
    try {
      found = await desktop.capture.records({ targetId, field: f.id, q: fieldSearch.value });
    } catch (e) {
      if (seq === recordSeq) say(clean(e), "error");
    }
    if (seq !== recordSeq || fieldEditing !== f) return;
    fieldItems = found.map((r) => ({ id: r.id, label: r.title, pick: () => (setFieldValue(f, r.id, { [r.id]: r.title }), closeFieldPicker()) }));
    drawFieldItems();
  }, 200);
}
const input = (type, value = "") => Object.assign(document.createElement("input"), { type, value });
function editField(f) {
  fieldEditing = f;
  fieldBack.hidden = false;
  fieldHead.textContent = f.type === "relation" && f.database ? `${f.name} · ${f.database}` : f.name;
  if (f.type === "select" || f.type === "person" || f.type === "relation") {
    showList(t("capture.fieldSearchValues"));
    if (f.type === "relation") {
      fieldItems = [];
      drawFieldItems();
      searchRecords();
    } else renderFieldItems();
    fieldSearch.focus();
    return;
  }
  // A small form: the value, then "Übernehmen".
  fieldSearch.hidden = true;
  fieldList.hidden = true;
  fieldEditor.hidden = false;
  const current = setFields.get(f.id)?.value;
  const parts = [];
  let read;
  if (f.type === "multiselect") {
    const boxes = f.options.map((o) => {
      const box = input("checkbox");
      box.checked = Array.isArray(current) && current.includes(o);
      const label = document.createElement("label");
      label.append(box, document.createTextNode(o));
      parts.push(label);
      return [o, box];
    });
    read = () => boxes.filter(([, box]) => box.checked).map(([o]) => o);
  } else if (f.type === "checkbox") {
    const box = input("checkbox");
    box.checked = current !== false;
    const label = document.createElement("label");
    label.append(box, document.createTextNode(f.name));
    parts.push(label);
    read = () => box.checked;
  } else if (f.type === "date") {
    const [day, time] = typeof current === "string" ? current.split("T") : ["", ""];
    const date = input("date", day || "");
    date.setAttribute("aria-label", f.name);
    parts.push(date);
    const clock = f.noTime ? null : input("time", time || "");
    if (clock) {
      clock.setAttribute("aria-label", t("capture.fieldTime"));
      parts.push(clock);
    }
    read = () => (date.value ? (clock?.value ? `${date.value}T${clock.value}` : date.value) : undefined);
  } else if (f.type === "number") {
    const number = input("number", typeof current === "number" ? String(current) : "");
    number.step = "any";
    number.setAttribute("aria-label", f.name);
    parts.push(number);
    read = () => (number.value.trim() && Number.isFinite(number.valueAsNumber) ? number.valueAsNumber : undefined);
  } else {
    const kind = { url: "url", email: "email", phone: "tel" }[f.type] || "text";
    const field = input(kind, typeof current === "string" ? current : "");
    field.setAttribute("aria-label", f.name);
    field.maxLength = 2000;
    parts.push(field);
    read = () => (field.value.trim() && field.checkValidity() ? field.value.trim() : undefined);
  }
  const apply = () => {
    const value = read();
    if (value === undefined || (Array.isArray(value) && !value.length && f.type !== "multiselect")) return say(t("capture.fieldInvalid"), "error");
    say("");
    if (Array.isArray(value) && !value.length) setFields.delete(f.id);
    else setFieldValue(f, value);
    renderChips();
    closeFieldPicker();
  };
  const set = button(t("capture.fieldApply"), apply, "");
  applyField = apply;
  fieldEditor.replaceChildren(...parts, set);
  (fieldEditor.querySelector("input") || set).focus();
}
// Enter in the small form sets the value.
let applyField = null;
// "Speichern" takes along what is written there: false when it does not fit
// (said, the form stays open). Left empty, the property is not set.
function finishField() {
  const parts = fieldPicker.hidden || fieldEditor.hidden ? [] : [...fieldEditor.querySelectorAll("input")];
  if (parts.some((x) => x.type === "checkbox" || x.value || x.validity.badInput)) {
    applyField();
    return fieldPicker.hidden;
  }
  closeFieldPicker(false);
  return true;
}
fieldEditor.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type !== "checkbox") {
    event.preventDefault();
    applyField?.();
  }
});
addField.addEventListener("click", () => (fieldPicker.hidden ? openFieldPicker() : closeFieldPicker()));
fieldBack.addEventListener("click", showFieldList);
fieldSearch.addEventListener("input", () => {
  fieldActive = 0;
  if (fieldEditing?.type === "relation") searchRecords();
  else renderFieldItems();
});
fieldSearch.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    fieldActive = (fieldActive + (event.key === "ArrowDown" ? 1 : -1) + fieldItems.length) % Math.max(1, fieldItems.length);
    drawFieldItems();
  } else if (event.key === "Enter") {
    event.preventDefault();
    fieldItems[fieldActive]?.pick();
  }
});

// ---- "#": a heading of the page or a tag of the database (Flowplan #1122) ----
// While a "#word" is typed, a list at the "#" offers what the instance would
// read it as: into a page or today's journal entry the headings its preview
// names (`headings`, Flowplan 0.14.3 and later), into a database the options
// of its tag properties ("+ Eigenschaft"'s fields). ↑↓ move, Enter or Tab
// picks (never saves while the list is open), Esc closes the list only.
// Older instances or offline: no list, "#" stays text as before.
const hashRules = window.flowplanHash;
const hashList = $("hash-list"),
  mirror = $("mirror");
// The headings of the target the last preview was for (null: none known).
let headings = null;
let headingsFor = null;
// The open list: { token, items, kind }, its active row; Esc closes it until typing again.
let hashState = null;
let hashActive = 0;
let hashDismissed = false;
function updateHash() {
  if (hashDismissed || !online() || document.activeElement !== text || text.selectionStart !== text.selectionEnd || !picker.hidden || !fieldPicker.hidden) return closeHash();
  const next = hashRules.suggestionsFor({ text: text.value, caret: text.selectionStart, headings: headingsFor === targetId ? headings : null, fieldInfo });
  if (!next) return closeHash();
  // The same token: the active row stays on the entry it was on.
  const keep = hashState && hashState.token.start === next.token.start ? hashState.items[hashActive]?.word : null;
  hashState = next;
  hashActive = Math.max(0, keep ? next.items.findIndex((item) => item.word === keep) : 0);
  renderHash();
}
function renderHash() {
  const { items, kind } = hashState;
  hashList.replaceChildren(
    ...items.map((item, index) => {
      const li = document.createElement("li");
      li.role = "option";
      li.id = `hash-${index}`;
      li.className = `capture-option${index === hashActive ? " active" : ""}`;
      li.setAttribute("aria-selected", String(index === hashActive));
      // The instance's words as text, never as markup.
      const name = document.createElement("span");
      name.textContent = item.label;
      li.append(name);
      if (item.sub) {
        const sub = document.createElement("small");
        sub.textContent = item.sub;
        li.append(sub);
      }
      li.addEventListener("mousedown", (event) => {
        event.preventDefault();
        pickHash(index);
      });
      return li;
    }),
  );
  hashList.setAttribute("aria-label", t(kind === "heading" ? "capture.hashHeadings" : "capture.hashTags"));
  hashList.hidden = false;
  text.setAttribute("aria-expanded", "true");
  text.setAttribute("aria-activedescendant", `hash-${hashActive}`);
  placeHashList();
  hashList.querySelector(".active")?.scrollIntoView({ block: "nearest" });
}
function closeHash() {
  hashState = null;
  if (hashList.hidden) return;
  hashList.hidden = true;
  hashList.replaceChildren();
  text.setAttribute("aria-expanded", "false");
  text.removeAttribute("aria-activedescendant");
}
// Under the line of the "#" – above it when there is more room there. The
// text up to the "#" is laid out in the unseen mirror (the textarea's box)
// to find it; the place goes to the list as custom properties through the
// CSSOM (the page's CSP allows no style attributes).
function placeHashList() {
  const editorBox = $("editor");
  const mark = document.createElement("span");
  mark.textContent = "#";
  mirror.replaceChildren(document.createTextNode(text.value.slice(0, hashState.token.start)), mark);
  const line = mark.offsetHeight || 24;
  const x = mark.offsetLeft - 4;
  const y = mark.offsetTop - text.scrollTop;
  mirror.replaceChildren();
  const top = editorBox.getBoundingClientRect().top;
  const below = window.innerHeight - (top + y + line) - 8;
  const above = top + y - 8;
  const wanted = Math.min(244, hashList.scrollHeight + 2);
  const up = below < wanted && above > below;
  hashList.classList.toggle("above", up);
  hashList.style.setProperty("--hash-y", `${up ? editorBox.clientHeight - y + 2 : y + line + 2}px`);
  hashList.style.setProperty("--hash-room", `${Math.max(60, Math.floor(up ? above : below))}px`);
  hashList.style.setProperty("--hash-x", `${Math.max(4, Math.min(x, editorBox.clientWidth - hashList.offsetWidth - 4))}px`);
}
function moveHash(step) {
  const n = hashState.items.length;
  hashActive = (hashActive + step + n) % n;
  renderHash();
}
// "#" and the name with "-" for its spaces in place of the typed part; the
// preview then shows the chip ("Unter: Routinen", "Tags: Kunde").
function pickHash(index) {
  const item = hashState?.items[index];
  if (!item) return;
  const next = hashRules.applySuggestion(text.value, hashState.token, item.word);
  closeHash();
  text.value = next.text;
  text.setSelectionRange(next.caret, next.caret);
  text.focus();
  text.dispatchEvent(new Event("input"));
}
// Keys while the list is open; true when the list took the key.
function hashKey(event) {
  if (!hashState || event.isComposing) return false;
  const plain = !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && plain) {
    moveHash(event.key === "ArrowDown" ? 1 : -1);
  } else if ((event.key === "Enter" || event.key === "Tab") && plain) {
    pickHash(hashActive);
  } else if (event.key === "Escape") {
    // The list only; a second Esc closes the window as always.
    event.stopPropagation();
    hashDismissed = true;
    closeHash();
  } else return false;
  event.preventDefault();
  return true;
}
text.addEventListener("click", updateHash);
text.addEventListener("keyup", (event) => {
  if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) updateHash();
});
text.addEventListener("scroll", () => hashState && placeHashList());
text.addEventListener("blur", closeHash);

// ---- Attachments and the link ----
function renderAttachments() {
  const items = [];
  if (link) {
    const li = document.createElement("li");
    li.className = "capture-attachment link";
    const label = document.createElement("span");
    label.textContent = `🔗 ${link.title || link.url}${link.provider ? ` – ${link.provider}` : ""}`;
    label.title = [link.url, link.description].filter(Boolean).join("\n");
    const remove = button("×", () => ((link = null), renderAttachments()), "chip-remove");
    remove.title = `${t("capture.remove")}: ${link.title || link.url}`;
    remove.setAttribute("aria-label", remove.title);
    li.append(label, remove);
    items.push(li);
  }
  for (const a of attachments) {
    const li = document.createElement("li");
    li.className = "capture-attachment";
    li.dataset.id = a.id;
    const icon = a.kind === "audio" ? "🎤" : a.kind === "pdf" ? "📄" : a.kind === "image" ? "🖼" : "📝";
    const label = document.createElement("span");
    label.textContent = `${icon} ${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB)`;
    const remove = button(
      "×",
      async () => {
        attachments = attachments.filter((x) => x.id !== a.id);
        await desktop.capture.removeAttachment(a.id).catch(() => {});
        renderAttachments();
      },
      "chip-remove",
    );
    remove.title = t("capture.remove");
    remove.setAttribute("aria-label", `${t("capture.remove")}: ${a.name}`);
    li.append(label, remove);
    items.push(li);
  }
  attachmentsList.replaceChildren(...items);
}
function insertText(value) {
  const start = text.selectionStart,
    end = text.selectionEnd;
  text.setRangeText(value, start, end, "end");
  text.dispatchEvent(new Event("input"));
}
async function paste() {
  try {
    const clip = await desktop.capture.clipboard();
    if (clip.link) {
      link = clip.link;
      renderAttachments();
    } else if (clip.text) insertText(clip.text);
    else say(t("capture.clipboardEmpty"));
  } catch (e) {
    say(clean(e), "error");
  }
  text.focus();
}
$("paste").addEventListener("click", paste);
$("attach").title = t("capture.attachTitle");
$("attach").addEventListener("click", async () => {
  const result = await desktop.capture.pickFiles().catch((e) => ({ added: [], refused: [{ name: "", reason: clean(e) }] }));
  attachments.push(...result.added);
  renderAttachments();
  if (result.refused.length) say(result.refused.map((r) => t("capture.refused", r.name, r.reason)).join(" · "), "error");
  text.focus();
});
$("screen").addEventListener("click", async () => {
  say("");
  const result = await desktop.capture.screen().catch((e) => ({ error: clean(e) }));
  if (result.added) {
    attachments.push(result.added);
    renderAttachments();
  } else if (result.error) say(result.error, "error", result.permission ? { label: t("capture.openSystemSettings"), run: () => desktop.capture.openSettings("screen") } : null);
  text.focus();
});
// Files from the disk, dropped on the window (real drops only).
const editor = $("editor");
editor.addEventListener("dragover", (event) => {
  if (![...(event.dataTransfer?.types || [])].includes("Files")) return;
  event.preventDefault();
  $("drop").hidden = false;
});
editor.addEventListener("dragleave", () => ($("drop").hidden = true));
editor.addEventListener("drop", async (event) => {
  $("drop").hidden = true;
  if (!event.dataTransfer?.files?.length) return;
  event.preventDefault();
  if (!event.isTrusted) return;
  const result = await desktop.capture.dropFiles(event.dataTransfer.files).catch((e) => ({ added: [], refused: [{ name: "", reason: clean(e) }] }));
  attachments.push(...result.added);
  renderAttachments();
  if (result.refused.length) say(result.refused.map((r) => t("capture.refused", r.name, r.reason)).join(" · "), "error");
});

// ---- Voice note: hold to talk ----
let recorder = null;
// From the press until the recording runs (permission, microphone).
let opening = false;
// Let go, maybe before the microphone was ready: stop right after it starts.
let released = false;
// Recordings on their way to becoming text.
let transcribing = 0;
async function startRecording(toggled = false) {
  released = false;
  if (recorder || opening) return;
  opening = true;
  try {
    await record(toggled);
  } finally {
    opening = false;
  }
}
async function record(toggled) {
  say("");
  const access = await desktop.capture.microphone().catch(() => ({ granted: false }));
  if (!access.granted) return say(t("capture.micDenied"), "error", mac ? { label: t("capture.openSystemSettings"), run: () => desktop.capture.openSettings("microphone") } : null);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return say(t("capture.micUnavailable"), "error");
  }
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"].find((x) => MediaRecorder.isTypeSupported(x)) || "";
  const parts = [];
  const current = new MediaRecorder(stream, type ? { mimeType: type } : {});
  recorder = current;
  current.ondataavailable = (event) => event.data.size && parts.push(event.data);
  current.onstop = async () => {
    stream.getTracks().forEach((track) => track.stop());
    $("voice").classList.remove("recording");
    $("voice").setAttribute("aria-pressed", "false");
    recorder = null;
    const blob = new Blob(parts, { type: current.mimeType || type || "audio/webm" });
    if (blob.size < 200) return say("");
    say(t("capture.voiceWorking"));
    transcribing++;
    try {
      const result = await desktop.capture.audio(new Uint8Array(await blob.arrayBuffer()), blob.type, place().targetId);
      if (result.transcript) {
        insertText(`${text.value && !/\s$/.test(text.value) ? " " : ""}${result.transcript}`);
        // The recording beside the text (#941), or why it is not.
        if (result.added) {
          attachments.push(result.added);
          renderAttachments();
          say(t("capture.voiceTranscribedKept"), "ok");
        } else if (result.notKept) say(result.notKept, "error");
        else say(t("capture.voiceTranscribed"), "ok");
      } else if (result.added) {
        attachments.push(result.added);
        renderAttachments();
        say(t("capture.voiceAttached"));
      }
    } catch (e) {
      say(clean(e) || t("capture.voiceFailed"), "error");
    } finally {
      transcribing--;
    }
    text.focus();
  };
  current.start(250);
  $("voice").classList.add("recording");
  $("voice").setAttribute("aria-pressed", "true");
  say(t(toggled ? "capture.voiceRecordingOn" : "capture.voiceRecording"));
  if (released) stopRecording();
}
function stopRecording() {
  released = true;
  if (recorder && recorder.state !== "inactive") recorder.stop();
}
// The pointer is captured: the layout may shift under it while recording.
$("voice").addEventListener("pointerdown", (event) => {
  event.preventDefault();
  $("voice").setPointerCapture(event.pointerId);
  void startRecording();
});
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) $("voice").addEventListener(name, stopRecording);
// Enter, Space or a screen reader cannot hold: one press starts, the next one
// stops. A click with the pointer (detail 1) comes after holding, not twice.
$("voice").addEventListener("click", (event) => {
  if (event.detail) return;
  if (recorder || opening) stopRecording();
  else void startRecording(true);
});
$("voice").addEventListener("keydown", (event) => event.key === "Enter" && event.repeat && event.preventDefault());
// Nothing records behind a window that was put away.
document.addEventListener("visibilitychange", () => document.hidden && stopRecording());

// ---- AI suggestion: chips to accept, never applied by themselves ----
let suggestSeq = 0;
function renderSuggestion(s) {
  if (!s) {
    suggestion.hidden = true;
    return suggestion.replaceChildren();
  }
  const items = [];
  const chip = (label, accept) => {
    const span = document.createElement("span");
    span.className = "capture-chip suggest";
    const l = document.createElement("span");
    l.textContent = label;
    const yes = button("✓", () => {
      accept();
      span.remove();
      if (!suggestion.querySelector(".suggest")) renderSuggestion(null);
      text.focus();
    }, "chip-accept");
    yes.title = t("capture.suggestAccept");
    yes.setAttribute("aria-label", `${t("capture.suggestAccept")}: ${label}`);
    const no = button("×", () => {
      span.remove();
      if (!suggestion.querySelector(".suggest")) renderSuggestion(null);
      text.focus();
    }, "chip-remove");
    no.title = t("capture.suggestIgnore");
    no.setAttribute("aria-label", `${t("capture.suggestIgnore")}: ${label}`);
    span.append(l, yes, no);
    items.push(span);
  };
  // The inbox is a database too: suggested by its own id, "inbox" here.
  const into = info.targets.find((x) => x.kind === "inbox" && x.pageId && x.pageId === s.targetId)?.id || s.targetId;
  if (into && into !== targetId && info.targets.some((x) => x.id === into)) chip(t("capture.suggestTarget", s.targetName), () => setTarget(into));
  const firstLine = text.value.split("\n")[0].trim();
  if (s.title && s.title !== firstLine)
    chip(t("capture.suggestTitleChip", s.title), () => {
      const [, ...rest] = text.value.split("\n");
      text.value = [s.title, ...rest].join("\n");
      schedulePreview();
    });
  // Taken over, a property is a chip under the text like any other.
  for (const f of s.fields || [])
    chip(`${f.name}: ${f.label}`, () => {
      accepted.set(f.id, { ...f, targetId: into, targetName: s.targetName });
      setFields.delete(f.id);
      renderChips();
    });
  if (!items.length) {
    say(t("capture.suggestNothing"));
    return renderSuggestion(null);
  }
  const head = document.createElement("strong");
  head.textContent = `${t("capture.suggestHeading")} (${t(s.source === "device" ? "capture.suggestDevice" : "capture.suggestServer")})`;
  suggestion.replaceChildren(head, ...items);
  suggestion.hidden = false;
}
$("suggest").addEventListener("click", async () => {
  const seq = ++suggestSeq;
  say(t("capture.suggestWorking"));
  try {
    const s = await desktop.capture.suggest({ text: text.value });
    if (seq !== suggestSeq) return;
    say("");
    renderSuggestion(s);
  } catch (e) {
    if (seq === suggestSeq) say(clean(e), "error");
  }
});

// ---- "Text verbessern": a preview, nothing taken by itself ----
// The button only while the instance offers it and there is a connection.
let improveSeq = 0;
let improvedText = null;
let improvedFor = null; // the text it improves
const online = () => navigator.onLine && !info.offline;
function renderImproveButton() {
  $("improve").hidden = !info.improve || !online();
  if ($("improve").hidden) dropImprove();
}
function dropImprove({ focus = false } = {}) {
  improveSeq++;
  // A request still running: its answer is not wanted any more.
  if ($("improve").hasAttribute("aria-busy")) say("");
  $("improve").removeAttribute("aria-busy");
  if (improvedText === null && improved.hidden) return;
  improvedText = null;
  improvedFor = null;
  improved.hidden = true;
  $("improved-text").textContent = "";
  $("improved-lost").hidden = true;
  if (focus) text.focus();
}
function showImproved(result, asked) {
  improvedText = result.text;
  improvedFor = asked;
  $("improved-head").textContent = `${t("capture.improve")} (${t(result.source === "device" ? "capture.suggestDevice" : "capture.suggestServer")})`;
  $("improved-text").textContent = result.text;
  const lost = result.lost || [];
  $("improved-lost").hidden = !lost.length;
  $("improved-lost").textContent = lost.length ? t("capture.improveLost", lost.join(", ")) : "";
  improved.hidden = false;
  $("improved-use").focus();
}
$("improve").addEventListener("click", async () => {
  if ($("improve").hasAttribute("aria-busy")) return;
  if (!text.value.trim()) return say(t("capture.empty"), "error");
  dropImprove();
  const seq = improveSeq;
  const asked = text.value;
  $("improve").setAttribute("aria-busy", "true");
  say(t("capture.improveWorking"));
  try {
    const result = await desktop.capture.improve({ text: asked, targetId: place().targetId });
    // Typed again (or offline) meanwhile: this answer is for another text.
    if (seq !== improveSeq || text.value !== asked) return;
    say("");
    if (result.text.trim() === asked.trim()) return say(t("capture.improveNothing"));
    showImproved(result, asked);
  } catch (e) {
    if (seq === improveSeq) say(clean(e), "error");
  } finally {
    if (seq === improveSeq) $("improve").removeAttribute("aria-busy");
  }
});
$("improved-use").addEventListener("click", () => {
  const next = improvedText;
  const fresh = improvedFor === text.value;
  dropImprove({ focus: true });
  // The text changed some other way (the suggestion's title): not over it.
  if (next === null || !fresh) return;
  text.value = next;
  text.setSelectionRange(next.length, next.length);
  schedulePreview();
  text.focus();
});
$("improved-keep").addEventListener("click", () => dropImprove({ focus: true }));
window.addEventListener("offline", () => {
  renderImproveButton();
  closeHash();
});
// Back online: ask again whether the instance offers it (quietly, no focus change).
window.addEventListener("online", () =>
  desktop.capture
    .info()
    .then((fresh) => {
      info.improve = fresh.improve;
      info.offline = fresh.offline;
      renderImproveButton();
    })
    .catch(() => {}),
);

// ---- Saving, the toast, undo ----
const hasContent = () => !!text.value.trim() || !!link || attachments.length > 0;
// The next capture is begun: the window does not go by itself.
const started = () => hasContent() || setFields.size > 0 || accepted.size > 0 || !!recorder || opening || transcribing > 0 || outbox.length > 0 || [picker, fieldPicker, recent].some((panel) => !panel.hidden);
function reset() {
  text.value = "";
  // An answer still coming is for the text that went.
  previewSeq++;
  suggestSeq++;
  // "Als Aufgabe" stays as remembered for the target (not cleared).
  restoreTask();
  literal = new Set();
  chips = [];
  link = null;
  attachments = [];
  accepted = new Map();
  setFields = new Map();
  closeFieldPicker(false);
  closeHash();
  templateId = null;
  renderTemplate();
  actionLabel.hidden = true;
  renderChips();
  renderAttachments();
  renderSuggestion(null);
  dropImprove();
}
// What is written leaves the window as it is sent, so what is typed
// meanwhile is the next capture …
function takeDraft() {
  const draft = { text: text.value, task: task.checked, targetId, place: place(), literal, link, attachments, accepted, setFields, templateId, action: actionLabel.hidden ? "" : actionLabel.textContent };
  reset();
  return draft;
}
// … and comes back in front of that when it could not be saved.
function putBack(draft) {
  const since = text.value;
  const caret = [text.selectionStart - since.length, text.selectionEnd - since.length];
  if (targetId !== draft.targetId) setTarget(draft.targetId);
  if (targetId === draft.targetId) {
    setFields = new Map([...setFields, ...draft.setFields]);
    templateId = draft.templateId;
  }
  accepted = new Map([...accepted, ...draft.accepted]);
  literal = new Set([...draft.literal, ...literal]);
  attachments = [...draft.attachments, ...attachments];
  // One link has its own place; the other one stays as text.
  const second = draft.link && link ? link.url : "";
  link = draft.link || link;
  text.value = [draft.text, second, since].filter((x) => x.trim()).join("\n");
  text.setSelectionRange(text.value.length + (since ? caret[0] : 0), text.value.length + (since ? caret[1] : 0));
  task.checked = draft.task;
  renderTask();
  renderTemplate();
  if (draft.action) {
    actionLabel.textContent = draft.action;
    actionLabel.hidden = false;
  }
  if (text.value) closeRecent();
  dropImprove();
  renderChips();
  renderAttachments();
  schedulePreview();
}
function showToast(message, entry) {
  lastEntry = entry;
  $("toast-text").textContent = message;
  $("toast-open").hidden = !entry?.open;
  $("toast-undo").hidden = !entry?.undo;
  toast.hidden = false;
  say("");
  toastCloses = true;
  toastMoved = Date.now();
  const last = toastMoved + UNDO_LONGEST;
  // Ten seconds for "Rückgängig", or as long as the keyboard is on its way
  // or in the toast; then the window goes unless a new capture started.
  const end = () => {
    const inToast = toast.contains(document.activeElement);
    if (document.hasFocus() && Date.now() < last && (inToast || Date.now() < toastMoved + UNDO_SHOWN)) return (toastTimer = setTimeout(end, 250));
    toast.hidden = true;
    lastEntry = null;
    if (inToast) text.focus();
    else if (toastCloses && !started() && document.hasFocus()) void desktop.capture.close();
  };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(end, UNDO_SHOWN);
}
document.addEventListener("focusin", () => (toastMoved = Date.now()));
async function save({ close = false } = {}) {
  if (!hasContent()) return outbox.length ? undefined : say(t("capture.empty"), "error");
  outbox.push({ ...takeDraft(), close });
  say(t("capture.saving"));
  // Another one is on its way: sent right after it, by the loop below.
  if (outbox.length > 1) return;
  while (outbox.length) {
    const draft = outbox[0];
    try {
      const result = await desktop.capture.save({
        text: draft.text,
        task: draft.task,
        ...draft.place,
        literal: [...draft.literal],
        link: draft.link,
        attachments: draft.attachments.map((a) => a.id),
        cells: Object.fromEntries([...draft.accepted].filter(([, a]) => a.targetId === draft.targetId).map(([id, a]) => [id, a.value])),
        fields: Object.fromEntries([...draft.setFields].map(([id, entry]) => [id, entry.value])),
        templateId: draft.templateId || undefined,
      });
      outbox.shift();
      // Ctrl/⌘+Enter: saved, the window goes (only once it worked – a failed
      // save brings the text back – and unless the next capture is begun).
      if (draft.close && !started()) {
        say("");
        return void desktop.capture.close();
      }
      showToast(result.message, result.entry);
      toast.classList.toggle("queued", !!result.queued);
      if (outbox.length) say(t("capture.saving"));
    } catch (e) {
      // The text comes back, with what waited behind it: try again once the
      // connection is back.
      for (const waiting of outbox.splice(0).reverse()) putBack(waiting);
      say(clean(e), "error");
    }
  }
}
$("toast-undo").addEventListener("click", async () => {
  const entry = lastEntry;
  if (!entry) return;
  try {
    const result = await desktop.capture.undo(entry.id);
    // Not the next capture's, saved meanwhile.
    if (lastEntry === entry) toast.hidden = true;
    say(result.message, "ok");
    text.focus();
  } catch (e) {
    say(clean(e), "error");
  }
});
$("toast-open").addEventListener("click", () => lastEntry && desktop.capture.open(lastEntry.id));

// For whoever has no Enter: a touch screen, the mouse, voice control. One
// writes on in the text, as after Enter.
$("save").addEventListener("click", () => {
  if (!finishField()) return fieldEditor.querySelector("input").focus();
  void save();
  text.focus();
});

// ---- Recently captured, the queue ----
const time = (at) => formatTime(at, document.documentElement.lang, hours24);
function renderState(state) {
  if (!state) return;
  if ("hours24" in state) {
    const next = typeof state.hours24 === "boolean" ? state.hours24 : null;
    if (next !== hours24) {
      hours24 = next;
      renderChips();
    }
  }
  const q = state.queue || { waiting: 0, failed: 0 };
  const waiting = q.waiting ? t("capture.queueCount", q.waiting) : "";
  // All sent: where the keyboard was on the badge, one writes on in the text.
  if (!waiting && document.activeElement === queueBadge) text.focus();
  queueBadge.hidden = !waiting;
  queueBadge.textContent = waiting;
  queueBadge.title = t("capture.queueRetry");
  queueBadge.setAttribute("aria-label", `${queueBadge.title}: ${waiting}`);
  if ($("queue-status").textContent !== waiting) $("queue-status").textContent = waiting;
  info.history = state.history || [];
  if (!recent.hidden) renderRecent();
  void renderAttention(q.failed);
}
queueBadge.addEventListener("click", () => desktop.capture.retry().then(renderState));
async function renderAttention(failed) {
  if (!failed) {
    attention.hidden = true;
    return attention.replaceChildren();
  }
  const items = await desktop.capture.attention().catch(() => []);
  const head = document.createElement("strong");
  head.textContent = t("capture.queueAttention", items.length);
  attention.replaceChildren(
    head,
    ...items.map((item) => {
      const row = document.createElement("div");
      row.className = "capture-attention-item";
      const label = document.createElement("span");
      label.title = label.textContent = `${item.title} – ${item.error}`;
      // Nothing to copy where only files were captured.
      const copy = button(t("capture.copy"), () => desktop.capture.copy(item.id).then((done) => done && say(t("about.copied"), "ok"), (e) => say(clean(e), "error")));
      const discard = button(
        t("capture.discard"),
        async () => {
          await desktop.capture.discard(item.id).then(renderState, (e) => say(clean(e), "error"));
          text.focus();
        },
        "secondary danger",
      );
      row.append(label, ...(item.text ? [copy] : []), discard);
      return row;
    }),
  );
  attention.hidden = false;
}
let recentActive = 0;
function renderRecent() {
  const list = info.history || [];
  recentActive = Math.min(recentActive, Math.max(0, list.length - 1));
  recentList.replaceChildren(
    ...(list.length
      ? list.map((e, index) => {
          const li = document.createElement("li");
          li.role = "option";
          li.id = `recent-${index}`;
          li.className = `capture-option${index === recentActive ? " active" : ""}`;
          li.setAttribute("aria-selected", String(index === recentActive));
          li.dataset.id = e.id;
          const title = document.createElement("span");
          title.textContent = e.title;
          const meta = document.createElement("small");
          meta.textContent = [e.target, time(e.at), e.queued ? t("capture.recentQueued") : ""].filter(Boolean).join(" · ");
          li.append(title, meta);
          // The whole row opens it, its button only says so; the keyboard stays in the text.
          li.addEventListener("mousedown", (event) => event.preventDefault());
          if (e.open) {
            const open = button(t("capture.open"));
            open.tabIndex = -1;
            open.setAttribute("aria-hidden", "true");
            li.append(open);
            li.addEventListener("click", () => desktop.capture.open(e.id));
          } else li.setAttribute("aria-disabled", "true");
          return li;
        })
      : [Object.assign(document.createElement("li"), { className: "capture-option empty", textContent: t("capture.recentEmpty") })]),
  );
  if (list.length) text.setAttribute("aria-activedescendant", `recent-${recentActive}`);
  else text.removeAttribute("aria-activedescendant");
  recentList.children[recentActive]?.scrollIntoView({ block: "nearest" });
}
function openRecent() {
  closePicker(false);
  placeOverPanels();
  recent.hidden = false;
  text.setAttribute("aria-controls", "recent-list");
  text.setAttribute("aria-expanded", "true");
  recentActive = 0;
  renderRecent();
}
function closeRecent() {
  if (recent.hidden) return;
  recent.hidden = true;
  text.setAttribute("aria-controls", "hash-list");
  text.setAttribute("aria-expanded", "false");
  text.removeAttribute("aria-activedescendant");
}

// ---- Keys ----
text.addEventListener("keydown", (event) => {
  if (hashKey(event)) return;
  if (event.key === "Enter" && mod(event) && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void save({ close: true });
  } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!recent.hidden) {
      const entry = (info.history || [])[recentActive];
      if (entry?.open) void desktop.capture.open(entry.id);
      return;
    }
    void save();
  } else if (event.key === "Tab" && !event.shiftKey && !event.altKey && !mod(event)) {
    event.preventDefault();
    openPicker();
  } else if (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
    event.preventDefault();
    cycleTarget(event.key === "ArrowDown" ? 1 : -1);
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !text.value && !event.shiftKey) {
    event.preventDefault();
    if (recent.hidden) {
      if (event.key === "ArrowDown") openRecent();
      return;
    }
    const n = (info.history || []).length || 1;
    recentActive = (recentActive + (event.key === "ArrowDown" ? 1 : -1) + n) % n;
    renderRecent();
  } else if (mod(event) && event.shiftKey && event.key.toLowerCase() === "v") {
    event.preventDefault();
    void paste();
  } else if (mod(event) && event.shiftKey && event.key.toLowerCase() === "r" && !event.repeat) {
    event.preventDefault();
    keyHeld = true;
    void startRecording();
  }
});
let keyHeld = false;
const letGo = () => {
  if (!keyHeld) return;
  keyHeld = false;
  stopRecording();
};
// macOS sends no keyup for a letter while ⌘ is held: ⌘ let go counts too.
text.addEventListener("keyup", (event) => ["r", "meta", "control"].includes(event.key.toLowerCase()) && letGo());
// Nor does any arrive while another window has the keyboard, like the system's
// first question about the microphone.
window.addEventListener("blur", letGo);
// A press beside an open panel closes it; where the press leaves the focus
// nowhere, one writes on in the text.
document.addEventListener("pointerdown", (event) => {
  const outside = (...nodes) => !nodes.some((node) => node.contains(event.target));
  const open = [picker, fieldPicker, recent].filter((panel) => !panel.hidden).length;
  if (!picker.hidden && outside(picker, targetButton)) closePicker(false);
  if (!fieldPicker.hidden && outside(fieldPicker, addField, $("save"))) closeFieldPicker(false);
  if (!recent.hidden && outside(recent)) closeRecent();
  if (open && [picker, fieldPicker, recent].every((panel) => panel.hidden)) setTimeout(() => document.activeElement === document.body && text.focus());
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  if (!fieldPicker.hidden) return fieldEditing ? showFieldList() : closeFieldPicker();
  if (!picker.hidden) return closePicker();
  if (!recent.hidden) return closeRecent();
  // In the preview: keep the original (the window stays).
  if (!improved.hidden && improved.contains(document.activeElement)) return dropImprove({ focus: true });
  void desktop.capture.close();
});
document.getElementById("form").addEventListener("submit", (event) => {
  event.preventDefault();
  void save();
});
text.addEventListener("input", () => {
  if (status.classList.contains("ok")) say("");
  dropImprove();
  if (text.value) closeRecent();
  hashDismissed = false;
  updateHash();
  schedulePreview();
});
task.addEventListener("change", () => {
  // Kept for the target: the next capture there starts the same way.
  const id = targetId,
    on = task.checked;
  // An entry's choice is kept with it, for this window.
  const entry = currentTarget();
  if (entry.kind === "entry") {
    entry.task = on;
    renderTask();
    return schedulePreview();
  }
  if (on) taskTargets.add(id);
  else taskTargets.delete(id);
  renderTask();
  desktop.capture
    .rememberTask(id, on)
    .then((list) => {
      if (Array.isArray(list)) taskTargets = new Set(list);
      renderTask();
    })
    .catch(() => {});
  schedulePreview();
});

// ---- The window comes back ----
function applyPreset(preset) {
  if (!preset) {
    actionLabel.hidden = true;
    // A draft that stayed keeps its template.
    if (!text.value.trim() && !link && !attachments.length) templateId = null;
    renderTemplate();
    return;
  }
  actionLabel.hidden = false;
  actionLabel.textContent = typeof preset.label === "string" && preset.label ? preset.label : t("capture.action", preset.name);
  if (preset.target && info.targets.some((x) => x.id === preset.target)) setTarget(preset.target);
  // Handed over from outside (files on the app's icon, "Share with
  // Flowplan", flowplan://share): attached and filled in, not saved.
  if (preset.kind === "share") {
    if (Array.isArray(preset.added) && preset.added.length) attachments.push(...preset.added);
    if (preset.link && typeof preset.link.url === "string") link = preset.link;
    if (typeof preset.text === "string" && preset.text) insertText(text.value ? `\n${preset.text}` : preset.text);
    renderAttachments();
    if (Array.isArray(preset.refused) && preset.refused.length) say(preset.refused.map((r) => t("capture.refused", r.name, r.reason)).join(" · "), "error");
  }
  task.checked = preset.task === true || alwaysTask.has(targetId);
  renderTask();
  templateId = preset.template || null;
  renderTemplate();
  if (preset.prefix && !text.value) text.value = preset.prefix;
  if (preset.paste) void paste();
  schedulePreview();
}
async function refresh(preset) {
  try {
    const keep = targetId;
    info = await desktop.capture.info();
    info.targets = withEntries(info.targets);
    targetId = info.targets.some((x) => x.id === keep) && keep !== "inbox" && !preset ? keep : info.target || "inbox";
    if (targetId !== keep) templateId = null;
    taskTargets = new Set(Array.isArray(info.taskTargets) ? info.taskTargets : []);
    // A preset decides "As a task" itself; otherwise the target's choice.
    if (!preset) task.checked = taskFor(targetId);
    renderTarget();
    schedulePreview();
    void loadFields();
    $("suggest").hidden = !info.suggest;
    renderImproveButton();
    for (const id of ["attach", "screen", "voice"]) $(id).disabled = !!info.legacy;
    renderState(info);
    if (preset !== undefined) applyPreset(preset);
  } catch {}
  text.focus();
}
desktop.capture.onPreset((preset) => {
  toastCloses = false;
  if (status.classList.contains("ok")) say("");
  void refresh(preset);
});
desktop.capture.onState(renderState);
void refresh();
