// The "Heute" / "Today" window at the tray icon (#10, optional, off by
// default): today's open tasks of every signed-in profile (ticked off right
// there), the next meeting with "Beitreten" / "Join" and a quick note into
// today's journal (the quick capture's own path, with its offline queue).
// This file decides what the instances' answers mean; desk.js asks them
// and shows the window. Plain functions without Electron, for test/desk.mjs.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// A task's text as the instance holds it identifies the task for
// task.update (lib/doc-tasks.ts sameTask) – kept whole, shown shortened.
const MAX_TASK_TEXT = 5000;

const text = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

// The local day as YYYY-MM-DD.
function localDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
// The day after `day` (YYYY-MM-DD), in the calendar, not 24 hours.
function nextDay(day) {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + 1));
}
// "Morgen" / "Tomorrow" never moves a date back: a task due further ahead
// moves one day on (as the apps' button, lib/notification-actions.ts).
function postponed(due, today) {
  const tomorrow = nextDay(today);
  if (!due || !DAY.test(due.slice(0, 10))) return tomorrow;
  const shifted = nextDay(due.slice(0, 10));
  return shifted > tomorrow ? shifted : tomorrow;
}

// The open tasks of an answer of GET /api/tasks (all workspaces: the answer
// for one lists the others too), with what task.update needs: page, record,
// position and the whole text.
function openTasks(data) {
  const lists = [];
  if (data && Array.isArray(data.tasks)) lists.push(data.tasks);
  if (data && Array.isArray(data.others)) for (const w of data.others) if (w && Array.isArray(w.tasks)) lists.push(w.tasks);
  const seen = new Set();
  const out = [];
  for (const list of lists)
    for (const task of list) {
      if (!task || task.checked === true || !UUID.test(task.pageId) || !Number.isInteger(task.index) || task.index < 0) continue;
      if (typeof task.text !== "string" || task.text.length > MAX_TASK_TEXT) continue;
      if (task.status === "done" || task.status === "cancelled") continue;
      const rowId = UUID.test(task.rowId) ? task.rowId : null;
      const key = `${task.pageId}:${rowId}:${task.index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        pageId: task.pageId,
        rowId,
        index: task.index,
        raw: task.text,
        text: text(task.text, 160) || "…",
        page: text(task.title, 80),
        due: typeof task.due === "string" && DAY.test(task.due.slice(0, 10)) ? task.due.slice(0, 10) : null,
        // What "Rückgängig" puts back (undoCommand).
        ...(typeof task.status === "string" && task.status ? { status: task.status } : {}),
        ...(typeof task.repeat === "string" && task.repeat ? { repeat: task.repeat } : {}),
      });
    }
  return out;
}
// Today's: due today or earlier, the oldest first.
function dueToday(tasks, today, max = 12) {
  const list = tasks.filter((t) => t.due && t.due <= today).map((t) => ({ ...t, overdue: t.due < today }));
  list.sort((a, b) => (a.due === b.due ? 0 : a.due < b.due ? -1 : 1));
  return { tasks: list.slice(0, max), more: Math.max(0, list.length - max) };
}
// The command that ticks a task off (or gives it a new date): the same as
// My tasks sends (POST /api/command task.update).
function taskCommand(task, patch, today) {
  return {
    action: "task.update",
    pageId: task.pageId,
    ...(task.rowId ? { rowId: task.rowId } : {}),
    index: task.index,
    text: task.raw,
    ...patch,
    ...(patch.checked ? { today } : {}),
  };
}

// Takes back that the task was ticked off, as My tasks does: opened again
// with its state from before; a recurring one with its rule, and without the
// next occurrence that ticking it off made.
function undoCommand(task) {
  const where = { pageId: task.pageId, rowId: task.rowId, index: task.index, text: task.raw };
  const back = { kind: "task.update", ...where, status: task.status || "open", ...(task.repeat ? { repeat: task.repeat } : {}) };
  return { action: "tasks.batch.undo", undo: task.repeat ? [{ kind: "task.delete", ...where, index: task.index + 1 }, back] : [back] };
}

// The meetings of GET /api/scheduling/meetings → the next one: running now
// or the first to start, not declined, within the next `horizon` ms.
function nextMeeting(answers, now = Date.now(), horizon = 24 * 60 * 60_000) {
  let best = null;
  for (const answer of answers) {
    for (const m of Array.isArray(answer?.data?.meetings) ? answer.data.meetings : []) {
      if (!m || !UUID.test(m.id) || m.status !== "scheduled" || m.response === "declined") continue;
      const start = Number(m.start);
      const end = Number(m.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= now || start > now + horizon) continue;
      const running = start <= now;
      const candidate = { id: m.id, title: text(m.title, 120) || "…", start, end, running, call: m.call === true, profileId: answer.profileId, profileName: answer.profileName || "" };
      if (!best || (running && !best.running) || (running === best.running && start < best.start)) best = candidate;
    }
  }
  return best;
}
// The meeting in the window, at its own address (#meeting/<id>), where its
// card has "Beitreten". With `join` (Flowplan 0.14.3, "#meeting/<id>?join=1"): the web app
// joins its call at once, after its camera and microphone check; an older
// instance opens its start page with it, so the app asks for it only where
// it knows nothing older (desk.js).
function meetingAddress(origin, id, { join = false } = {}) {
  if (!UUID.test(id)) return new URL("/", origin).href;
  return `${new URL("/", origin).href}#meeting/${id.toLowerCase()}${join ? "?join=1" : ""}`;
}
// "Heute im Journal" (Flowplan 0.14.3): today's journal page, as the web
// app's own "Journal: Heute" – it knows which journal and which day.
const journalTodayAddress = (origin) => `${new URL("/", origin).href}#journal/today`;
// When "Beitreten" is offered: from five minutes before the start.
const joinable = (meeting, now = Date.now()) => !!meeting && (meeting.running || meeting.start - now <= 5 * 60_000);

// The journal a quick note goes to: the last journal quick capture used
// (captureRecent), else the first of the instance's capture targets.
function journalFor(targets, recent = []) {
  const journals = (targets?.targets || []).filter((t) => t.kind === "journal");
  for (const id of recent) {
    const used = journals.find((j) => j.id === id);
    if (used) return used;
  }
  return journals[0] || null;
}

module.exports = { MAX_TASK_TEXT, localDay, nextDay, postponed, openTasks, dueToday, taskCommand, undoCommand, nextMeeting, meetingAddress, journalTodayAddress, joinable, journalFor };
