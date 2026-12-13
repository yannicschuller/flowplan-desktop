// Buttons on the system notifications (#13): "Antworten" / "Reply" on a
// chat message (the reply typed into the notification), "Erledigt" /
// "Done", "In 1 Stunde" / "In 1 hour" and "Morgen" / "Tomorrow" on a task
// that is due or was given to the person – and whether a notification may
// show at all: Flowplan's quiet hours (the instance's `quiet`), the app's
// "Nicht stören" and the system's Do Not Disturb (where the app can tell),
// with mentions let through when the person wants that.
//
// The decisions, as plain functions without Electron, for test/desk.mjs;
// desk.js shows the buttons and does what they say through the instance's
// own commands (the same as My tasks and the chat send).
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const IS_UUID = new RegExp(`^${UUID}$`, "i");
const CHAT_LINK = new RegExp(`^#chat/(${UUID})/(${UUID})$`, "i");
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

// The buttons of a notification on this system:
//   { reply: bool, buttons: [{ id: "done" | "hour" | "tomorrow", label }] }
// macOS and Windows have buttons and a reply field; Linux has neither in
// Electron (a click opens the notification – the chat or the task).
function actionsFor(n, { platform = process.platform, task = null, t = (key) => key } = {}) {
  const none = { reply: false, buttons: [], replyPlaceholder: "" };
  if (platform !== "darwin" && platform !== "win32") return none;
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
// "reply" with the text): { op: "done" | "hour" | "tomorrow" | "reply" |
// "open", text? }. Anything unknown opens the notification.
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

// "In 1 Stunde": the notification comes again in an hour – kept in
// config.json (`notificationSnoozed`, at most 20), so a restart keeps it.
function cleanSnoozed(list) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s.profileId === "string" && typeof s.id === "string" && s.id.length <= 100 && Number.isFinite(s.at))
    .slice(0, MAX_SNOOZED)
    .map((s) => ({ profileId: s.profileId, id: s.id, at: s.at, kind: text(s.kind, 40), subtype: text(s.subtype, 40), title: text(s.title, 300), body: text(s.body, 200), url: typeof s.url === "string" ? s.url.slice(0, 2000) : "" }));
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

module.exports = { HOUR, MAX_REPLY, targetOf, isMention, showDecision, taskOf, actionsFor, route, cleanSnoozed, snooze, dueSnoozed, gnomeDnd, inhibitedDnd };
