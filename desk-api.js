// What the search window, the "Heute" window and the notification buttons
// (#10, #13) ask a profile's instance – through instance-api.js's request
// (the profile's own session, its own origin, no redirects), at the web
// app's own endpoints:
//
//   GET  /api/search?workspace=…&q=…        the quick search (pages, databases,
//                                           whiteboards, records)
//   GET  /api/search/recent?workspace=…     recently visited, with nothing typed
//   GET  /api/files/<id>                    a page's uploaded icon (a raster
//                                           image, checked by its bytes)
//   GET  /api/tasks?workspace=…             "My tasks" (all workspaces)
//   GET  /api/scheduling/meetings?workspace=…&from=…&to=…   the meetings
//   POST /api/command task.update           tick off, a new due date (as My tasks)
//   POST /api/command tasks.batch.undo      a ticked task open again
//   POST /api/command chat.send             a reply in the chat
//   POST /api/command notification.mark     a notification read
//   POST /api/notifications/action          a notification's button (Flowplan
//                                           0.14.3: done, tomorrow, reply, read –
//                                           the task or thread from the notification
//                                           itself, read afterwards; with the
//                                           instance's Origin and an Idempotency-Key)
//
// The task.update, chat.send and notification.mark commands are the
// fallback for older instances, whose feed names no `actions`.
//
// Checked answers only (switcher.js, today.js). Plain functions around the
// api object, for test/desk.mjs with a stand-in instance.
const { randomUUID } = require("node:crypto");
const switcher = require("./switcher");
const today = require("./today");
const rail = require("./rail");

const SEARCH_TIMEOUT = 4_000;
const MAX_WORKSPACES = 4;

// The workspaces to search: the one the web app starts with, then the others.
async function workspacesOf(api) {
  const boot = await api.bootstrap();
  return [boot.workspace, ...boot.workspaces.map((w) => w.id)].filter((id, i, all) => id && all.indexOf(id) === i).slice(0, MAX_WORKSPACES);
}

// The quick search of every workspace, one list in the instance's order
// (each workspace's best first, taken in turns).
async function search(api, query, { timeZone = "UTC", recent = false } = {}) {
  const ids = await workspacesOf(api);
  const answers = await Promise.allSettled(
    ids.map((id) => {
      const params = new URLSearchParams(recent ? { workspace: id, limit: "8" } : { workspace: id, q: query, tz: timeZone });
      return api.request(`/api/search${recent ? "/recent" : ""}?${params}`, { timeout: SEARCH_TIMEOUT });
    }),
  );
  const lists = answers.map((a) => (a.status === "fulfilled" ? switcher.cleanResults(a.value) : []));
  const failed = answers.find((a) => a.status === "rejected");
  if (failed && lists.every((l) => !l.length)) throw failed.reason;
  const out = [];
  for (let i = 0; out.length < 40 && lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}

// A page's uploaded icon (switcher.imagePath) as a data: URL, or null when
// it is no small raster image (rail.js lookImage: the type by header and by
// its first bytes, at most rail.MAX_LOOK_IMAGE).
async function pageImage(api, path) {
  const { bytes, type } = await api.image(path, { max: rail.MAX_LOOK_IMAGE });
  return rail.lookImage(bytes, type);
}

// The person's open tasks (with what task.update needs).
async function openTasks(api) {
  const boot = await api.bootstrap();
  if (!boot.workspace) return [];
  return today.openTasks(await api.request(`/api/tasks?workspace=${encodeURIComponent(boot.workspace)}`));
}

function updateTask(api, task, patch, day = today.localDay()) {
  return api.request("/api/command", { method: "POST", json: today.taskCommand(task, patch, day) });
}

// A ticked task open again (today.js undoCommand). `key`: the same for every
// try, so one whose answer was lost is done once. An instance before 0.14.0
// does not know the command: a task without a rule is unticked there.
async function reopenTask(api, task, key) {
  let answer;
  try {
    answer = await api.request("/api/command", { method: "POST", json: today.undoCommand(task), key });
  } catch (e) {
    if (e.status !== 400 || task.repeat) throw e;
    return updateTask(api, task, { checked: false });
  }
  // Left as it was, and why (its next occurrence was changed meanwhile).
  if (answer?.reason) throw Object.assign(new Error("kept"), { detail: String(answer.reason).slice(0, 300) });
}

// The meetings of the next day in every workspace the person is a full
// member of (scheduling says no elsewhere, and where it is off: left out).
// `failed`: why a workspace could not be asked, so nobody says there are none.
async function meetings(api, now = Date.now()) {
  const ids = await workspacesOf(api);
  const from = now - 12 * 60 * 60_000;
  const to = now + 24 * 60 * 60_000;
  const answers = await Promise.allSettled(ids.map((id) => api.request(`/api/scheduling/meetings?${new URLSearchParams({ workspace: id, from: String(from), to: String(to) })}`)));
  return {
    meetings: answers.flatMap((a) => (a.status === "fulfilled" && Array.isArray(a.value?.meetings) ? a.value.meetings : [])),
    failed: answers.find((a) => a.status === "rejected" && a.reason?.kind !== "rejected")?.reason || null,
  };
}

// A reply into the conversation of a chat message (its channel; an
// encrypted conversation refuses it – the notification then opens).
function replyInChat(api, target, text) {
  return api.request("/api/command", { method: "POST", json: { action: "chat.send", channelId: target.channelId, messageId: randomUUID(), text }, key: randomUUID() });
}

function markRead(api, notificationId) {
  return api.request("/api/command", { method: "POST", json: { action: "notification.mark", notificationId, read: true } });
}

// A notification's button, done by the instance (Flowplan 0.14.3):
// `body` from notification-actions.js serverRequest. One key per press, so
// a retry of the same press is done once (the answer then says
// Idempotent-Replayed). → { ok, action, due?, unread }
function notificationAction(api, body, key = randomUUID()) {
  return api.request("/api/notifications/action", { method: "POST", json: body, key });
}

module.exports = { search, pageImage, openTasks, updateTask, reopenTask, meetings, replyInChat, markRead, notificationAction, workspacesOf };
