// Incoming calls on the desktop (flowplan#955). The window's page hears a
// ring on the workspace's live signal and shows it itself; it also hands
// the ring to the app (FlowplanDesktop.callRing, as JSON text), which shows
// a system notification with Accept and Decline while the window is not in
// front – so a call is not missed behind other windows. The answer goes
// back to the page as the window event "flowplan:call-answer" (JSON text
// { call, accept }), and the page joins or dismisses as with its own
// buttons. Calls themselves run in the page (WebRTC of Chromium).
//
// - macOS: Accept as the notification's button, Decline as its close button.
// - Windows: a toast with both buttons (activation through flowplan://call-answer,
//   deep-links.js); the app's id is the installer's (README → Notifications).
// - Linux: a click accepts; dismissing ignores (the desktops' notification
//   servers have no reliable buttons for Electron).
//
// Plain functions without Electron (test/features.mjs); main.js shows.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTEXT = /^(page|channel|direct|meeting):[0-9a-f-]{36}$/i;
// The page's ring lasts 30 s (components/calls/call-host.tsx RING_MS).
const RING_MS = 30_000;

const clean = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

// The page's JSON text → { call, context, by, at, quiet }, or null.
function parseRing(json, now = Date.now()) {
  let value;
  try {
    value = JSON.parse(String(json || "").slice(0, 2000));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || !UUID.test(value.call) || !CONTEXT.test(value.context)) return null;
  const at = Number(value.at);
  return {
    call: value.call.toLowerCase(),
    context: value.context.toLowerCase(),
    by: clean(value.by, 100),
    at: Number.isFinite(at) && at > 0 ? at : now,
    quiet: value.quiet === true,
  };
}

// Whether to show it: the page shows its own ring while the window is in
// front; a silent ring (do not disturb) and the app's own "Do Not Disturb"
// show nothing; a ring older than the page's ring shows nothing.
function shouldNotify(ring, { focused, quiet, enabled = true }, now = Date.now()) {
  if (!ring || !enabled || focused || quiet || ring.quiet) return false;
  return now - ring.at < RING_MS;
}

// The notification's texts.
function ringTexts(ring, t = (key, ...args) => [key, ...args].join(" ")) {
  return { title: ring.by ? t("call.incoming", ring.by) : t("call.incomingSomeone"), body: t("call.incomingBody"), accept: t("call.accept"), decline: t("call.decline") };
}

const xml = (value) => String(value).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]);
const answerLink = (ring, accept) => `flowplan://call-answer?call=${encodeURIComponent(ring.call)}&accept=${accept ? "1" : "0"}`;

// Windows: a toast with Accept and Decline that open flowplan://call-answer.
function toastXml(ring, texts) {
  return `<toast scenario="incomingCall" launch="${xml(answerLink(ring, true))}" activationType="protocol">
  <visual><binding template="ToastGeneric"><text>${xml(texts.title)}</text><text>${xml(texts.body)}</text></binding></visual>
  <actions>
    <action content="${xml(texts.decline)}" arguments="${xml(answerLink(ring, false))}" activationType="protocol" />
    <action content="${xml(texts.accept)}" arguments="${xml(answerLink(ring, true))}" activationType="protocol" />
  </actions>
  <audio src="ms-winsoundevent:Notification.Looping.Call" loop="true" />
</toast>`;
}

// flowplan://call-answer?call=<id>&accept=1|0 → { call, accept }, or null.
function parseAnswerLink(raw) {
  let url;
  try {
    url = new URL(String(raw));
  } catch {
    return null;
  }
  if (url.protocol !== "flowplan:" || (url.hostname || url.pathname.replace(/^\/+/, "")) !== "call-answer") return null;
  const call = url.searchParams.get("call") || "";
  if (!UUID.test(call)) return null;
  return { call: call.toLowerCase(), accept: url.searchParams.get("accept") === "1" };
}

// What the page gets (its "flowplan:call-answer" event detail).
const answerDetail = (call, accept) => JSON.stringify({ call, accept: accept === true });

module.exports = { RING_MS, parseRing, shouldNotify, ringTexts, toastXml, parseAnswerLink, answerDetail, answerLink };
