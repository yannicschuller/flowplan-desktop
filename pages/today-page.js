// The "Heute" / "Today" window (desk.js, #10): the next meeting with
// "Beitreten", today's tasks of every profile – ticked off right here, with
// "Rückgängig" for a few seconds – and a quick note into today's journal.
// Read again each time it opens.
const { t, locale, tagOf } = window.flowplanStrings;
const desktop = window.flowplanDesktop;
const $ = (id) => document.getElementById(id);
const lang = tagOf(locale());
let data = null;
// Lists on their way: ticks of the one still shown have no "Rückgängig" any more.
let reading = 0;

$("close").title = t("today.close");
$("close").setAttribute("aria-label", t("today.close"));
$("close").addEventListener("click", () => desktop.today.close());

function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
// In the person's clock (flowplan#1276; data.hours24 from desk.js, null:
// the language's).
const time = (ms) => window.flowplanClock.formatTime(ms, lang, data ? data.hours24 : null);

function render() {
  $("date").textContent = new Date().toLocaleDateString(lang, { weekday: "long", day: "numeric", month: "long" });
  const m = data.meeting;
  $("meeting").hidden = !m;
  $("no-meeting").hidden = !!m;
  $("no-meeting").textContent = t(data.meetingsUnknown ? "today.meetingsUnavailable" : "today.noMeeting");
  if (m) {
    $("meeting-name").textContent = m.title;
    const when = m.running ? t("today.running", time(m.end)) : `${time(m.start)} – ${time(m.end)}`;
    $("meeting-time").textContent = [when, m.profile].filter(Boolean).join(" · ");
    $("join").textContent = m.joinable ? t("today.join") : t("today.openMeeting");
    $("join").classList.toggle("secondary", !m.joinable);
  }
  $("tasks").replaceChildren(
    ...data.tasks.map((task, place) => {
      const box = element("input", { type: "checkbox", className: "today-check", ariaLabel: t("today.tick", task.text) });
      box.addEventListener("change", () => tick(task, box, row));
      const open = element("button", { type: "button", className: "today-task-text" }, [
        element("span", { textContent: task.text }),
        element("small", { textContent: [task.overdue ? t("today.overdue") : "", task.page, task.profile].filter(Boolean).join(" · ") }),
      ]);
      open.addEventListener("click", () => desktop.today.open(task.ref));
      const row = element("li", { className: `today-task${task.overdue ? " overdue" : ""}` }, [box, open]);
      Object.assign(task, { place, row });
      return row;
    }),
  );
  renderEmpty();
  $("more").hidden = !data.more;
  $("more").textContent = data.more ? t("today.more", data.more) : "";
  $("note-form").hidden = !data.note.available;
  $("note-label").textContent = data.note.journal ? t("today.noteTo", data.note.journal) : t("today.note");
  renderProblems();
}
// Which profiles are missing, or what just did not work – until it did.
function renderProblems(failed = "") {
  const missing = (data.problems || []).map((p) => t(p.kind === "signed-out" ? "switcher.signedOut" : p.kind === "offline" ? "switcher.offline" : "switcher.unavailable", p.profile));
  const text = failed || missing.join(" · ");
  // Unchanged, the profiles are not said once more with every tick.
  if (failed || $("problems").textContent !== text) $("problems").textContent = text;
}
function renderEmpty() {
  $("no-tasks").hidden = data.tasks.length > 0 || data.more > 0;
  $("no-tasks").textContent = t(!data.signedIn ? "today.signedOut" : data.tasksUnknown ? "tray.tasksUnavailable" : "today.noTasks");
}
async function tick(task, box, row) {
  // On its way already: it stays ticked (disabled, it would lose the focus).
  if (row.classList.contains("done")) return void (box.checked = true);
  row.classList.add("done");
  const list = data;
  const result = await desktop.today.tick(task.ref).catch(() => ({ ok: false }));
  if (!result.ok) {
    box.checked = false;
    row.classList.remove("done");
    renderProblems(result.message || t("today.failed"));
    return;
  }
  renderProblems();
  $("ticked").textContent = t("today.ticked", task.text);
  // Gone after a moment, the list stays calm while ticking several. The
  // focus goes on to the next task, or to the heading after the last one.
  const goes = setTimeout(() => {
    if (row.contains(document.activeElement)) ((row.nextElementSibling || row.previousElementSibling)?.querySelector("input") || $("tasks-title")).focus();
    row.remove();
    data.tasks = data.tasks.filter((x) => x !== task);
    renderEmpty();
  }, 600);
  if (list === data && !reading) offerUndo({ list, task, box, goes });
}

// ---- "Erledigt · Rückgängig" ----
// For the task ticked off last. It stands for ten seconds; every step of the
// keyboard starts them anew, and it stays while the focus is on the button.
const UNDO_SHOWN = 10_000;
let ticked = null;
let undoTimer = null;
function offerUndo(tick) {
  ticked = tick;
  $("note-status").textContent = "";
  $("undo-text").textContent = t("today.completed");
  $("undo-line").classList.remove("error");
  $("undo").setAttribute("aria-label", `${t("capture.undo")}: ${tick.task.text}`);
  $("undo-line").hidden = false;
  $("ticked").textContent = `${t("today.ticked", tick.task.text)} · ${t("capture.undo")}`;
  undoStands();
}
function undoStands() {
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => document.activeElement !== $("undo") && endUndo(), UNDO_SHOWN);
}
function endUndo() {
  clearTimeout(undoTimer);
  ticked = null;
  $("undo-line").hidden = true;
}
document.addEventListener("focusin", undoStands);
$("undo").addEventListener("blur", undoStands);
$("undo").addEventListener("click", async () => {
  const tick = ticked;
  if (!tick || tick.busy) return;
  tick.busy = true;
  const result = await desktop.today.untick(tick.task.ref).catch(() => ({ ok: false }));
  tick.busy = false;
  // Read again meanwhile: the list says how it is.
  if (tick.list !== data) return;
  if (!result.ok) {
    if (ticked !== tick) return renderProblems(result.message || t("today.failed"));
    $("undo-line").classList.add("error");
    $("ticked").textContent = $("undo-text").textContent = result.message || t("today.failed");
    return undoStands();
  }
  renderProblems();
  clearTimeout(tick.goes);
  const { task, box } = tick;
  box.checked = false;
  task.row.classList.remove("done");
  if (!data.tasks.includes(task)) {
    // Back to its place among those that are still there.
    const next = data.tasks.find((x) => x.place > task.place);
    data.tasks.splice(next ? data.tasks.indexOf(next) : data.tasks.length, 0, task);
    $("tasks").insertBefore(task.row, next?.row || null);
    renderEmpty();
  }
  if ([$("undo"), document.body].includes(document.activeElement)) box.focus();
  if (ticked === tick) endUndo();
  $("ticked").textContent = t("capture.undone");
});
$("join").addEventListener("click", () => data?.meeting && desktop.today.open(data.meeting.ref));
$("note-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = $("note").value;
  if (!value.trim()) return;
  $("note-save").disabled = true;
  const result = await desktop.today.note(value).catch((e) => ({ ok: false, message: String(e.message || e) }));
  $("note-save").disabled = false;
  $("note-status").textContent = result.message || "";
  $("note-status").className = `today-status ${result.ok ? "ok" : "error"}`;
  if (result.ok) $("note").value = "";
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") desktop.today.close();
});
async function load() {
  $("note-status").textContent = "";
  endUndo();
  reading++;
  // Nothing is said about meetings and tasks before the instances answered.
  for (const id of ["no-meeting", "no-tasks"]) $(id).textContent = t("today.loading");
  try {
    data = await desktop.today.load();
    render();
  } catch {
    $("no-meeting").textContent = t("today.meetingsUnavailable");
    $("no-tasks").textContent = t("tray.tasksUnavailable");
    $("problems").textContent = t("today.failed");
  } finally {
    reading--;
  }
}
desktop.today.onShown(load);
void load();
