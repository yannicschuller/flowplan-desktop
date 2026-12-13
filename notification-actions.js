// Buttons on the system notifications (#13): "Antworten" / "Reply" on a
// chat message (the reply typed into the notification; with Flowplan 0.14.3
// also on comments and thread mentions), "Erledigt" / "Done", "In 1 Stunde"
// / "In 1 hour" and "Morgen" / "Tomorrow" on a task that is due or was
// given to the person, "Als gelesen markieren" / "Mark as read" (Flowplan
// 0.14.3) – and whether a notification may
// show at all: Flowplan's quiet hours (the instance's `quiet`), the app's
// "Nicht stören" and the system's Do Not Disturb (where the app can tell),
// with mentions let through when the person wants that.
//
// Instances from Flowplan 0.14.3 name the buttons of each notification
// themselves (`actions` of GET /api/notifications: "done", "tomorrow",
// "reply", "read") and do what they say (POST /api/notifications/action –
// the task, thread or conversation comes from the notification on the
// server). Older ones get the buttons worked out here, done through the
// instance's own commands (the same as My tasks and the chat send).
//
// The decisions, as plain functions without Electron, for test/desk.mjs;
// desk.js shows the buttons and sends what they say.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const IS_UUID = new RegExp(`^${UUID}$`, "i");
const CHAT_LINK = new RegExp(`^#chat/(${UUID})/(${UUID})$`, "i");
const MEETING_LINK = new RegExp(`^#meetings?/(${UUID})$`, "i");
// What the instance may let a button do (POST /api/notifications/action).
const SERVER_ACTIONS = ["done", "tomorrow", "reply", "read"];
const HOUR = 60 * 60_000;
const MAX_REPLY = 5000;
const MAX_SNOOZED = 20;
// The kinds and subtypes a mention is (lib/notification-kinds.ts).
const MENTION_SUBTYPES = ["mention", "record_mention", "comment_mention", "chat_mention"];
// Kinds that can be about a task of the person.
const TASK_KINDS = ["task_due", "reminder", "mention"];

const text = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const fold = (value) =>
  String(value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

// Where a notification leads (its `url`, "/#page=…&row=…" or
// "/#chat/<conversation>/<message>"): what the buttons act on.
function targetOf(url) {
  if (typeof url !== "string" || url.length > 2000) return null;
  const hash = url.slice(url.indexOf("#"));
  if (url.indexOf("#") < 0) return null;
  const chat = CHAT_LINK.exec(hash);
  if (chat) return { type: "chat", channelId: chat[1].toLowerCase(), messageId: chat[2].toLowerCase() };
  const params = new URLSearchParams(hash.slice(1));
  const page = params.get("page");
  if (!page || !IS_UUID.test(page)) return null;
  const row = params.get("row");
  return { type: "page", pageId: page.toLowerCase(), rowId: row && IS_UUID.test(row) ? row.toLowerCase() : null };
}

// A mention of the person (in a page, a record, a comment or the chat).
// Instances that name the subtype say exactly; without it every
// notification of the kind "mention" counts (assignments too).
function isMention(n) {
  if (typeof n?.subtype === "string" && n.subtype) return MENTION_SUBTYPES.includes(n.subtype);
  return n?.kind === "mention";
}

// Whether a notification shows now:
//   "show"   – yes
//   "urgent" – yes, as urgent: a mention let through the system's Do Not
//              Disturb (Linux shows critical notifications during it)
//   "hold"   – no (the badge still counts it; it is not shown later)
// quiet: { server: the instance's quiet hours or do not disturb (`quiet`),
// app: the app's "Nicht stören", system: the system's Do Not Disturb
// (true, false or null when unknown), mentions: "Erwähnungen durchlassen" }.
function showDecision(n, quiet = {}) {
  const held = !!quiet.server || !!quiet.app || quiet.system === true;
  if (!held) return "show";
  if (!quiet.mentions || !isMention(n)) return "hold";
  return quiet.system === true ? "urgent" : "show";
}

// The task a notification is about, among the person's open tasks
// (today.js openTasks): on the notification's page (and record), and – for
// an assignment or reminder – the one whose text the notification quotes.
// Only a single sure match: otherwise the notification has no task buttons
// (a click still opens it).
function taskOf(n, tasks, today) {
  if (!TASK_KINDS.includes(n?.kind)) return null;
  if (n.subtype && !["task_due", "assignment", "date_reminder", "page_reminder"].includes(n.subtype)) return null;
  const target = targetOf(n.url);
  if (!target || target.type !== "page") return null;
  const here = (Array.isArray(tasks) ? tasks : []).filter((t) => t.pageId.toLowerCase() === target.pageId && (t.rowId ? t.rowId.toLowerCase() : null) === target.rowId);
  if (!here.length) return null;
  const said = fold(`${n.text || ""} ${n.detail || ""}`);
  const quoted = here.filter((t) => {
    const words = fold(t.raw || t.text);
    return words.length >= 2 && said.includes(words.slice(0, 120));
  });
  if (quoted.length === 1) return quoted[0];
  // "Heute fällig" of a page with one task due: that one.
  if (n.kind === "task_due" && !quoted.length) {
    const due = here.filter((t) => t.due && t.due <= today);
    if (due.length === 1) return due[0];
  }
  return null;
}

// The buttons the instance allows for a notification (Flowplan 0.14.3), or
// null from an older instance (its feed names none).
function serverActions(n) {
  return Array.isArray(n?.actions) ? SERVER_ACTIONS.filter((a) => n.actions.includes(a)) : null;
}

// The buttons of a notification on this system:
//   { reply: bool, buttons: [{ id: "done" | "hour" | "tomorrow" | "read", label }] }
// macOS and Windows have buttons and a reply field; Linux has neither in
// Electron (a click opens the notification – the chat or the task).
// With the instance's `actions`: exactly those, plus "In 1 Stunde" (kept
// by the app) next to a task's buttons.
function actionsFor(n, { platform = process.platform, task = null, t = (key) => key } = {}) {
  const none = { reply: false, buttons: [], replyPlaceholder: "" };
  if (platform !== "darwin" && platform !== "win32") return none;
  const allowed = serverActions(n);
  if (allowed) {
    const buttons = [];
    if (allowed.includes("done")) buttons.push({ id: "done", label: t("notifications.done") });
    if (allowed.includes("done") || allowed.includes("tomorrow")) buttons.push({ id: "hour", label: t("notifications.inHour") });
    if (allowed.includes("tomorrow")) buttons.push({ id: "tomorrow", label: t("notifications.tomorrow") });
    if (allowed.includes("read")) buttons.push({ id: "read", label: t("notifications.markRead") });
    const reply = allowed.includes("reply");
    return { reply, buttons, replyPlaceholder: reply ? t("notifications.replyPlaceholder") : "" };
  }
  const target = targetOf(n?.url);
  if (target?.type === "chat" && (n.kind === "chat" || isMention(n))) return { reply: true, buttons: [], replyPlaceholder: t("notifications.replyPlaceholder") };
  if (task)
    return {
      reply: false,
      buttons: [
        { id: "done", label: t("notifications.done") },
        { id: "hour", label: t("notifications.inHour") },
        { id: "tomorrow", label: t("notifications.tomorrow") },
      ],
      replyPlaceholder: "",
    };
  return none;
}

// What a press means (Electron's "action" with the button's index, or
// "reply" with the text): { op: "done" | "hour" | "tomorrow" | "read" |
// "reply" | "open", text? }. Anything unknown opens the notification.
function route(actions, event) {
  if (event?.type === "reply") {
    const value = typeof event.text === "string" ? event.text.replace(/\r\n?/g, "\n").trim().slice(0, MAX_REPLY) : "";
    return actions?.reply && value ? { op: "reply", text: value } : { op: "open" };
  }
  if (event?.type === "action") {
    const button = Number.isInteger(event.index) ? actions?.buttons?.[event.index] : null;
    if (button) return { op: button.id };
  }
  return { op: "open" };
}

// The body of POST /api/notifications/action for a press (op from route()),
// or null when the instance does not do it (an older one, "hour", "open").
// "tomorrow" sends the computer's day, so tomorrow is the person's.
function serverRequest(n, decision, today) {
  const allowed = serverActions(n);
  if (!allowed || !n?.id || !allowed.includes(decision?.op)) return null;
  const body = { action: decision.op, notificationId: String(n.id) };
  if (decision.op === "tomorrow" && /^\d{4}-\d{2}-\d{2}$/.test(today || "")) body.today = today;
  if (decision.op === "reply") {
    const value = typeof decision.text === "string" ? decision.text.trim().slice(0, MAX_REPLY) : "";
    if (!value) return null;
    body.text = value;
  }
  return body;
}
// What a refused press says (the instance's status): "changed" – the task
// changed meanwhile (409; its notice opens the task) –, else "failed".
const failureOf = (error) => (error?.status === 409 && error?.kind !== "in-progress" ? "changed" : "failed");

// Where a click leads. A meeting's reminder ("starts soon") of an instance
// from Flowplan 0.14.3 joins it ("#meeting/<id>?join=1": the web app checks
// the camera and microphone first); everything else opens its address.
function clickUrl(n) {
  const url = typeof n?.url === "string" ? n.url : "";
  if (!serverActions(n) || n.subtype !== "meeting_reminder" || url.indexOf("#") < 0) return url;
  const meeting = MEETING_LINK.exec(url.slice(url.indexOf("#")));
  return meeting ? `${url.slice(0, url.indexOf("#"))}#meeting/${meeting[1].toLowerCase()}?join=1` : url;
}

// "In 1 Stunde": the notification comes again in an hour – kept in
// config.json (`notificationSnoozed`, at most 20), so a restart keeps it.
function cleanSnoozed(list) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.profileId === "string" && typeof s.id === "string" && s.id.length <= 100 && Number.isFinite(s.at))
    .slice(0, MAX_SNOOZED)
    .map((s) => ({
      profileId: s.profileId,
      id: s.id,
      at: s.at,
      kind: text(s.kind, 40),
      subtype: text(s.subtype, 40),
      title: text(s.title, 300),
      body: text(s.body, 200),
      url: typeof s.url === "string" ? s.url.slice(0, 2000) : "",
      // The instance's buttons, so it comes again with them.
      actions: serverActions(s),
    }));
}
function snooze(list, item, now = Date.now()) {
  const rest = cleanSnoozed(list).filter((s) => !(s.profileId === item.profileId && s.id === item.id));
  return cleanSnoozed([...rest, { ...item, at: now + HOUR }].sort((a, b) => a.at - b.at)).slice(-MAX_SNOOZED);
}
// The ones due now, and the rest.
function dueSnoozed(list, now = Date.now()) {
  const all = cleanSnoozed(list);
  return { due: all.filter((s) => s.at <= now), rest: all.filter((s) => s.at > now) };
}

// The system's Do Not Disturb on Linux, where it can be read:
// GNOME `gsettings get org.gnome.desktop.notifications show-banners`
// ("false": on), KDE and others the notification server's `Inhibited`
// property over D-Bus ("(<true>,)"). null: unknown.
function gnomeDnd(output) {
  const value = String(output || "").trim();
  return value === "false" ? true : value === "true" ? false : null;
}
function inhibitedDnd(output) {
  const m = /\(<(true|false)>,?\)/.exec(String(output || ""));
  return m ? m[1] === "true" : null;
}

module.exports = {
  HOUR,
  MAX_REPLY,
  SERVER_ACTIONS,
  targetOf,
  isMention,
  showDecision,
  taskOf,
  serverActions,
  actionsFor,
  route,
  serverRequest,
  failureOf,
  clickUrl,
  cleanSnoozed,
  snooze,
  dueSnoozed,
  gnomeDnd,
  inhibitedDnd,
};
