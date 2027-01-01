// A small stand-in for a Flowplan instance: just the endpoints the app asks
// itself (health, bootstrap, capture targets, the capture command, quick
// capture's targets, preview, save, undo, link preview, transcription and
// AI suggestion and "Text verbessern" – with Idempotency-Key like lib/idempotency.ts –, tasks,
// upload and the two imports, notifications) and a page with what the
// right-click menu and the bridge need (an editor that keeps its own menu, a
// field, links, an image). It records every request with its Origin header
// and cookie. Used by test/features.mjs (Node's fetch) and test/app.mjs (the
// running app). No running Flowplan is needed.
import { createServer } from "node:http";
import crypto from "node:crypto";

export const WORKSPACE = "11111111-1111-4111-8111-111111111111";
export const SPACE = "22222222-2222-4222-8222-222222222222";
export const INBOX = "33333333-3333-4333-8333-333333333333";
export const PAGE = "44444444-4444-4444-8444-444444444444";
export const TASK_PAGE = "55555555-5555-4555-8555-555555555555";
export const USER = "66666666-6666-4666-8666-666666666666";
export const PROJECTS = "77777777-7777-4777-8777-777777777777";
export const JOURNAL = "88888888-8888-4888-8888-888888888888";
export const TEMPLATE = "99999999-9999-4999-8999-999999999999";
export const DEFAULT_TEMPLATE = "99999999-9999-4999-8999-999999999998";
export const ANNA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
// Records of the inbox's relation "Projekt" (Flowplan #821).
export const HOJKANT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const NORDLYS = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
// Entries a capture can be added to (GET /api/capture/entries, flowplan#1930):
// the projects; state.entries replaces them, null: an instance before 0.17.1.
const ENTRIES = [
  { pageId: PROJECTS, rowId: HOJKANT, name: "094 - Højkant", database: "Projekte", icon: null, space: "General", workspace: "Team" },
  { pageId: PROJECTS, rowId: NORDLYS, name: "095 - Nordlys", database: "Projekte", icon: "🌌", space: "General", workspace: "Team" },
];
const RECORDS = [
  { id: HOJKANT, title: "094 - Højkant" },
  { id: NORDLYS, title: "095 - Nordlys" },
];

// The headings of the page and the journal's day (Flowplan #1122);
// state.headings replaces them (undefined: an instance before 0.14.3).
export const HEADINGS = ["Routinen am Abend", "Morning routines", "Wochenrückblick", "Ideen & Notizen", "Été 2026", "Routine-Check"];
const fold = (v) => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

// The shorthand as the instance reads it (lib/capture-parse.ts), enough for
// the tests: morgen/tomorrow (with "15 Uhr"), #kunde, @anna, !hoch, and
// ">09" (two projects: text, with both offered); into a page the first
// "#word" of the first line that names one of `headings`: "Unter: …".
function chipsOf(text, literal = [], headings = null) {
  const found = [];
  const add = (kind, re, field, label) => {
    const m = re.exec(text);
    if (!m) return;
    const raw = m[0].trim();
    const id = `${kind}:${raw.toLowerCase()}`;
    if (literal.includes(id)) return;
    found.push({ id, kind, raw, start: m.index, end: m.index + m[0].length, label, field, applies: true });
  };
  add("date", /\b(morgen|tomorrow)( \d{1,2} Uhr)?/i, { id: "due", name: "Fällig" }, "2026-10-27T15:00");
  const firstLine = text.split("\n")[0];
  for (const m of headings ? firstLine.matchAll(/(^|\s)(#([\p{L}\p{N}_][\p{L}\p{N}_\-/]*))/gu) : []) {
    const heading = headings.find((h) => fold(h) === fold(m[3]));
    const id = `heading:${m[2].toLowerCase()}`;
    if (!heading || literal.includes(id)) continue;
    const start = m.index + m[1].length;
    found.push({ id, kind: "heading", raw: m[2], start, end: start + m[2].length, label: heading, field: { id: "heading", name: "Unter" }, applies: true });
    break;
  }
  add("tag", /#kunde\b/i, { id: "tags", name: "Tags" }, "Kunde");
  add("person", /@anna\b/i, { id: "who", name: "Zuständig" }, "Anna Schmidt");
  add("priority", /!hoch\b/i, { id: "prio", name: "Priorität" }, "Hoch");
  const ambiguous = /(^|\s)(>09)(?=\s|$)/.exec(text);
  if (ambiguous && !literal.includes("relation:>09")) {
    const start = ambiguous.index + ambiguous[1].length;
    found.push({ id: "relation:>09", kind: "relation", raw: ">09", start, end: start + 3, label: ">09", field: null, applies: false, candidates: RECORDS.map((r) => ({ field: { id: "proj", name: "Projekt" }, ...r })) });
  }
  const rest = found.reduce((acc, c) => acc.replace(c.raw, ""), text).replace(/\s+/g, " ").trim();
  return { chips: found.sort((a, b) => a.start - b.start), title: rest.split("\n")[0] };
}
// multipart fields (strings only) and file parts, enough for the tests.
function parseMultipart(body, contentType) {
  const boundary = /boundary=(.+)$/.exec(contentType || "")?.[1];
  const fields = {};
  const files = [];
  if (!boundary) return { fields, files };
  for (const part of body.toString("latin1").split(`--${boundary}`)) {
    const name = /name="([^"]+)"/.exec(part)?.[1];
    if (!name) continue;
    const value = part.slice(part.indexOf("\r\n\r\n") + 4, part.lastIndexOf("\r\n"));
    const filename = /filename="([^"]*)"/.exec(part)?.[1];
    if (filename !== undefined) files.push({ name: filename, type: /Content-Type: (\S+)/.exec(part)?.[1], size: value.length });
    else fields[name] = Buffer.from(value, "latin1").toString("utf8");
  }
  return { fields, files };
}

// A 1×1 PNG.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

const page = (origin) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Stand-in</title>
<style>body{font:16px sans-serif;margin:20px} #editor{border:1px solid #ccc;padding:8px;min-height:60px} #plain{margin:12px 0;padding:8px;background:#f4f4f4}
@media print { .no-print { display:none } }
.topbar{display:flex;justify-content:space-between;height:56px;padding:0 27px}</style></head>
<body>
<h1 id="title">Stand-in instance</h1>
<div id="editor" contenteditable="true" spellcheck="true">Flowplans editor keeps its own menu</div>
<input id="field" value="Ein Feld mit Text" spellcheck="true" style="width:300px">
<p id="plain">Plain text to select</p>
<p><a id="own" href="${origin}/#page=${PAGE}">A page of this instance</a> · <a id="other" href="https://example.org/">another site</a> · <a id="mail" href="mailto:someone@example.org">mail</a></p>
<img id="image" src="/image.png" width="80" height="80" alt="">
<p class="no-print">Not printed</p>
<!-- Flowplan ≤ 0.14.2's top bar: 27 px at the right, whatever the app says
     (--desktop-titlebar-inset-right is not read). -->
<header class="topbar" id="topbar"><span>Top bar</span><button id="more">⋯</button></header>
<script>
  // Like lib/history-nav.ts: the app's back and forward come as commands.
  window.historyCommands = [];
  window.FlowplanDesktop?.history?.onCommand((command) => window.historyCommands.push(command));
  // Like components/text-menu.tsx: the editor shows its own menu.
  document.addEventListener("contextmenu", (e) => {
    if (e.target.closest("#editor") && !e.shiftKey) { e.preventDefault(); window.webMenu = (window.webMenu || 0) + 1; }
  });
</script>
</body></html>`;

// The sign-in page's passkey rules (components/login.tsx in flowplan, #165):
// where the desktop app says passkeys sign in in its window, the page's own
// button runs WebAuthn (navigator.credentials.get), and when that fails or
// is cancelled "Im Browser anmelden" links to /api/auth/desktop; everywhere
// else in the app "Mit Passkey anmelden" is that link – on a Mac also where
// Touch ID runs in the window, which then is the second way ("Mit Touch ID
// dieser App"): the iCloud Keychain is only reachable in the browser. The settings' "Add a
// passkey" (navigator.credentials.create) is a button as well.
const loginPage = () => `<!doctype html>
<html><head><meta charset="utf-8"><title>Sign in</title></head>
<body>
<h1>Sign in</h1>
<div id="error" role="alert"></div>
<div id="buttons"></div>
<button id="add-passkey">Add a passkey</button>
<script>
  const bytes = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const post = async (path, body) => {
    const r = await fetch("/api/auth/" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || r.statusText);
    return data;
  };
  const inWindow = window.FlowplanDesktop?.passkeys === "window" && typeof PublicKeyCredential === "function";
  const desktopLink = (id, text) => '<a id="' + id + '" href="/api/auth/desktop">' + text + "</a>";
  const buttons = document.getElementById("buttons");
  window.signedIn = null;
  if (navigator.userAgent.includes("FlowplanDesktop/") && !inWindow) buttons.innerHTML = desktopLink("passkey-link", "Mit Passkey anmelden");
  // On a Mac the Keychain (the browser) comes first, the app's Touch ID second.
  else if (inWindow && window.FlowplanDesktop?.os === "darwin")
    buttons.innerHTML = desktopLink("passkey-link", "Mit Passkey anmelden") + '<button id="passkey">Mit Touch ID dieser App</button>';
  else buttons.innerHTML = '<button id="passkey">Mit Passkey anmelden</button>';
  document.getElementById("passkey")?.addEventListener("click", async () => {
    document.getElementById("error").textContent = "";
    try {
      const options = await post("passkey-options");
      const credential = await navigator.credentials.get({ publicKey: { challenge: bytes(options.challenge), rpId: options.rpId, allowCredentials: [], userVerification: "required", timeout: 10000 } });
      window.signedIn = await post("passkey", { id: credential.id, rpId: options.rpId });
    } catch (e) {
      document.getElementById("error").textContent = "Passkey sign-in was cancelled.";
      if (inWindow && !document.getElementById("browser-fallback")) buttons.insertAdjacentHTML("beforeend", desktopLink("browser-fallback", "Im Browser anmelden"));
    }
  });
  document.getElementById("add-passkey").addEventListener("click", async () => {
    try {
      const options = await post("passkey-register-options");
      const credential = await navigator.credentials.create({ publicKey: {
        challenge: bytes(options.challenge), rp: { id: options.rpId, name: "Stand-in" },
        user: { id: bytes(options.userId), name: "alex@example.org", displayName: "Alex" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" }, timeout: 10000 } });
      window.registered = credential.id;
    } catch (e) {
      window.registered = "failed: " + e.name;
    }
  });
</script>
</body></html>`;

// options.today: the day tasks are due; options.capture: the answer of
// GET /api/capture; options.status: path → forced status; options.hold: path →
// milliseconds its answer takes; options.clock:
// the person's time format.
export async function standIn(options = {}) {
  const requests = [];
  // Quick capture: what was saved (once per Idempotency-Key), what was undone.
  const state = { status: {}, hold: {}, saved: [], undone: [], keys: new Map(), ...options };
  let origin = "";
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url, "http://x");
    const entry = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
    requests.push(entry);
    const json = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (state.hold[url.pathname]) await new Promise((done) => setTimeout(done, state.hold[url.pathname]));
    const forced = state.status[url.pathname];
    if (forced) return json(forced, { error: `forced ${forced}` });
    if (url.pathname === "/api/health") return json(200, { service: "flowplan" });
    if (url.pathname === "/set") {
      res.setHeader("Set-Cookie", "sid=stand-in; Path=/; HttpOnly");
      return res.end("ok");
    }
    if (url.pathname === "/image.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      return res.end(PNG);
    }
    // Uploaded files as the instance serves them (lib/file-response.ts):
    // an image inline, anything else as a download.
    if (url.pathname === "/api/files/img1") {
      res.writeHead(200, { "Content-Type": "image/png", "Content-Disposition": "inline; filename*=UTF-8''bild.png", "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" });
      return res.end(PNG);
    }
    // An uploaded HTML file's preview with its scripts (lib/html-preview.ts):
    // the instance's address, but a sandbox policy – an opaque origin.
    if (url.pathname === "/api/files/html1/html" || url.pathname === "/sandboxed") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "sandbox allow-scripts" });
      return res.end("<!doctype html><title>Vorschau</title><p id=preview>Vorschau</p><script>document.title = typeof window.FlowplanDesktop</script>");
    }
    if (url.pathname === "/api/files/doc1") {
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment; filename*=UTF-8''notizen.txt" });
      return res.end("Notizen\n");
    }
    if (url.pathname.startsWith("/api/")) {
      // Changes need the instance's own origin (lib/auth.ts checkOrigin).
      if (req.method !== "GET" && req.headers.origin !== origin) return json(403, { error: "Ungültiger Anfrageursprung." });
      if (state.signedOut) return json(401, { error: "Bitte melde dich an." });
    }
    // Passkeys (the sign-in page above): the challenge for the instance's
    // own host as relying party, and what was signed in with.
    if (url.pathname === "/api/auth/passkey-options" || url.pathname === "/api/auth/passkey-register-options")
      return json(200, { challenge: crypto.randomBytes(32).toString("base64url"), rpId: new URL(origin).hostname, userId: crypto.randomBytes(16).toString("base64url") });
    if (url.pathname === "/api/auth/passkey") return json(200, { ok: true, ...JSON.parse(body.toString() || "{}") });
    // The person's time format (flowplan#1276): state.clock ("24" unless
    // set; "12" or "auto"), and the clock this computer reported.
    if (url.pathname === "/api/me/clock" && !state.legacy) {
      const clock = state.clock || "24";
      return json(200, { clock, hours24: clock === "24" ? true : clock === "12" ? false : (state.deviceClock ?? null) });
    }
    if (url.pathname === "/api/me/device-clock" && req.method === "PUT" && !state.legacy) {
      const value = JSON.parse(body.toString() || "{}").hours24;
      if (typeof value !== "boolean") return json(400, { error: "hours24" });
      state.deviceClock = value;
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === "/api/bootstrap")
      return json(200, {
        user: { id: USER, name: "Alex <Morgan>" },
        workspace: { id: WORKSPACE, name: "Team" },
        workspaces: [{ id: WORKSPACE, name: "Team", role: "owner", guest: 0 }],
        spaces: [{ id: SPACE, name: "General", deleted_at: null }],
        pages: [{ id: INBOX, space_id: SPACE, kind: "database", title: "Eingang" }],
        instance: { about: { version: "0.14.3" } },
      });
    if (url.pathname === "/api/capture") return json(200, state.capture || { databases: [{ id: INBOX, title: "Eingang", space: "General" }], default: INBOX });
    // An older instance has none of these.
    if (url.pathname.startsWith("/api/capture/") && state.legacy) return json(404, { error: "Nicht gefunden." });
    if (url.pathname === "/api/capture/targets")
      return json(200, {
        inbox: { id: INBOX, name: "Eingang", kind: "database" },
        targets: [
          { id: INBOX, kind: "database", name: "Eingang", space: "General", workspace: "Team", fills: { date: "Fällig", tags: true, person: "Zuständig" }, templates: [{ id: TEMPLATE, name: "Besprechung", default: false }, { id: DEFAULT_TEMPLATE, name: "Notiz", default: true }] },
          { id: PROJECTS, kind: "database", name: "Projekte", space: "General", workspace: "Team", fills: { date: null, tags: false, person: null }, templates: [] },
          { id: PAGE, kind: "document", name: "Notizen", space: "General", workspace: "Team" },
          { id: JOURNAL, kind: "journal", name: "Tagebuch", space: "General", workspace: "Team" },
        ],
        encryptedExcluded: 2,
        voice: true,
        suggest: { server: true, device: false, prefer: "server" },
        // state.improve: the way(s) "Text verbessern" may run (null: off).
        improve: "improve" in state ? state.improve : { server: true, device: false },
        maxFiles: 10,
        maxUploadMb: 50,
      });
    // "+ Eigenschaft" (Flowplan #821): the inbox's properties; none elsewhere.
    if (url.pathname === "/api/capture/fields") {
      const target = url.searchParams.get("target");
      if (target !== "inbox" && target !== INBOX) return json(200, { target: { id: target, kind: "document" }, fields: [], members: [] });
      return json(200, {
        target: { id: INBOX, kind: "database" },
        fields: [
          { id: "proj", name: "Projekt", type: "relation", multiple: true, relation: { title: "Projekte" } },
          { id: "prio", name: "Priorität", type: "select", options: ["Hoch", "Mittel", "Niedrig"], shorthand: "priority" },
          { id: "who", name: "Zuständig", type: "person", multiple: false },
          { id: "budget", name: "Budget", type: "number" },
          { id: "done", name: "Erledigt", type: "checkbox" },
          { id: "tags", name: "Tags", type: "multiselect", options: ["Kunde", "Intern", "Rückruf nötig"], shorthand: "tag" },
          { id: "bad", name: "Formel", type: "formula" },
        ],
        // What the shorthand takes as a "#tag" (Flowplan lib/capture-fields.ts).
        shorthandTags: ["tags"],
        shorthandOptions: 200,
        members: [{ id: ANNA, name: "Anna Schmidt" }],
      });
    }
    if (url.pathname === "/api/capture/records") {
      const fold = (v) => v.toLowerCase().replace(/ø/g, "o");
      const words = fold(url.searchParams.get("q") || "").split(/\s+/).filter(Boolean);
      return json(200, { records: RECORDS.filter((r) => words.every((w) => fold(r.title).includes(w))) });
    }
    if (url.pathname === "/api/capture/entries" && state.entries !== null) {
      const fold = (v) => v.toLowerCase().replace(/ø/g, "o");
      const q = fold((url.searchParams.get("q") || "").trim());
      // state.holdEntries: a text → milliseconds its answer takes.
      if (state.holdEntries?.[q]) await new Promise((done) => setTimeout(done, state.holdEntries[q]));
      return json(200, { entries: q.length < 2 ? [] : (state.entries || ENTRIES).filter((e) => fold(e.name).includes(q)).slice(0, 20) });
    }
    if (url.pathname === "/api/capture/preview") {
      const input = JSON.parse(body.toString("utf8") || "{}");
      // An instance before 0.17.1 does not read `rowId`.
      const entry = state.entries !== null && input.rowId ? { kind: "entry", rowId: input.rowId } : null;
      // `task`: saved as a task – asked for, or a target that always is one
      // (the own task page; state.alwaysTask lists such targets).
      // A page or the journal: its `headings` (#1122) – none from an older instance.
      const headings = entry || input.targetId === PAGE || input.targetId === JOURNAL ? ("headings" in state ? state.headings : HEADINGS) : undefined;
      return json(200, { target: { id: input.targetId, ...entry }, task: input.task === true || (state.alwaysTask || []).includes(input.targetId), text: "", ...chipsOf(String(input.text || ""), input.literal || [], headings || null), ...(headings ? { headings } : {}) });
    }
    if (url.pathname === "/api/capture/save") {
      const key = req.headers["idempotency-key"];
      // A retry with the same key: the stored answer (lib/idempotency.ts).
      if (key && state.keys.has(key)) {
        res.writeHead(200, { "Content-Type": "application/json", "Idempotent-Replayed": "true" });
        return res.end(state.keys.get(key));
      }
      // Unavailable for one request (a restart behind the proxy): not saved.
      if (state.unavailableOnce) {
        state.unavailableOnce = false;
        return json(503, { error: "Service unavailable" });
      }
      const multipart = String(req.headers["content-type"] || "").startsWith("multipart/form-data");
      const input = multipart ? parseMultipart(body, req.headers["content-type"]) : { fields: JSON.parse(body.toString("utf8") || "{}"), files: [] };
      const entry = state.entries !== null && input.fields.rowId ? (state.entries || ENTRIES).find((e) => e.rowId === input.fields.rowId && e.pageId === input.fields.targetId) : null;
      if (state.entries !== null && input.fields.rowId && !entry) return json(404, { error: "Eintrag nicht gefunden." });
      const rowId = entry ? entry.rowId : crypto.randomUUID();
      const targetId = input.fields.targetId === "inbox" || !input.fields.targetId ? INBOX : input.fields.targetId;
      const parsed = chipsOf(String(input.fields.text || ""), typeof input.fields.literal === "string" ? JSON.parse(input.fields.literal) : input.fields.literal || []);
      const record = !entry && (targetId === INBOX || targetId === PROJECTS);
      const answer = JSON.stringify({
        ok: true,
        kind: record ? "record" : "append",
        pageId: targetId,
        ...(record || entry ? { rowId } : {}),
        ...(record ? {} : { undo: { blocks: 1, digest: "0123456789abcdef0123456789abcdef" } }),
        url: `/#page=${targetId}${entry ? `&row=${rowId}` : ""}`,
        title: parsed.title || input.fields.linkTitle || "Notiz",
        target: entry ? entry.name : { [INBOX]: "Eingang", [PROJECTS]: "Projekte", [PAGE]: "Notizen", [JOURNAL]: "Tagebuch" }[targetId] || "Eingang",
        files: input.files.map((f) => f.name),
        // state.skip: property names the "instance" did not take.
        ...(state.skip ? { skipped: state.skip } : {}),
      });
      state.saved.push({ key, fields: input.fields, files: input.files, rowId, chips: parsed.chips });
      if (key) state.keys.set(key, answer);
      // The answer gets lost on the way (once): the app must retry with the same key.
      if (state.loseAnswer) {
        state.loseAnswer = false;
        return req.socket.destroy();
      }
      // A slow answer (once): state.holdAnswer milliseconds, state.holding meanwhile.
      if (state.holdAnswer) {
        const ms = state.holdAnswer;
        state.holdAnswer = 0;
        state.holding = true;
        await new Promise((done) => setTimeout(done, ms));
        state.holding = false;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(answer);
    }
    if (url.pathname === "/api/capture/undo") {
      state.undone.push(JSON.parse(body.toString("utf8") || "{}"));
      return json(200, { undone: true });
    }
    if (url.pathname === "/api/embed") {
      const target = url.searchParams.get("url") || "";
      return json(200, { kind: "card", url: target, title: "Ein guter Artikel", provider: "Example News", description: "Worum es geht", image: "" });
    }
    if (url.pathname === "/api/transcribe") return json(200, { text: "Diktierter Gedanke", segments: [], speakers: false });
    if (url.pathname === "/api/ai/capture/suggest")
      return json(200, { suggestion: state.suggestion || { targetId: PROJECTS, targetName: "Projekte", title: "Angebot für Kunde schreiben", fields: [{ id: "phase", name: "Phase", value: "Angebot", label: "Angebot" }] } });
    // "Text verbessern" (lib/ai/capture-improve.ts): the server's "AI" capitalizes
    // the first letter and the person after @ (so "@anna" is lost); device:
    // true → the prompt for the Mac; answer → that one checked.
    if (url.pathname === "/api/ai/capture/improve") {
      const input = JSON.parse(body.toString("utf8") || "{}");
      const original = String(input.text || "");
      const lostOf = (improved) => (original.match(/(^|\s)[#@!][^\s]+/g) || []).map((x) => x.trim()).filter((x) => !improved.split(/\s+/).includes(x));
      if (input.answer !== undefined) return json(200, { text: String(input.answer).trim(), lost: lostOf(String(input.answer)) });
      if (input.device) return json(200, { device: { instructions: "Korrigiere", prompt: original, maxTokens: 300, temperature: 0.1 } });
      const improved = original.trim().replace(/^./, (c) => c.toUpperCase()).replace(/@(\w)/g, (_, c) => c.toUpperCase());
      return json(200, { text: improved, lost: lostOf(improved) });
    }
    if (url.pathname === "/api/command") {
      const command = JSON.parse(body.toString("utf8") || "{}");
      if (command.action === "task.update") return json(200, { ok: true });
      // A ticked task open again. state.undoRefused: why it stays completed.
      if (command.action === "tasks.batch.undo") return state.undoRefused ? json(409, { error: state.undoRefused }) : json(200, { ok: true });
      if (command.action !== "capture.record") return json(400, { error: "Unbekannt" });
      return json(200, { id: command.pageId, rowId: command.rowId });
    }
    // state.meetings: a list. Unset: an instance without scheduling, 404.
    if (url.pathname === "/api/scheduling/meetings" && state.meetings) return json(200, { meetings: state.meetings });
    if (url.pathname === "/api/tasks") {
      if (state.tasks) return json(200, { tasks: state.tasks });
      const today = state.today || new Date().toISOString().slice(0, 10);
      return json(200, {
        tasks: [
          { pageId: TASK_PAGE, rowId: null, index: 0, text: "Angebot schicken", checked: false, due: today, title: "Projekt" },
          { pageId: TASK_PAGE, rowId: null, index: 1, text: "Später", checked: false, due: "2999-01-01", title: "Projekt" },
          { pageId: TASK_PAGE, rowId: null, index: 2, text: "Ohne Datum", checked: false, due: null, title: "Projekt" },
        ],
        others: [{ workspaceId: "x", name: "Other", tasks: [{ pageId: PAGE, rowId: null, index: 0, text: "Überfällig", checked: false, due: "2020-01-01", title: "Alt" }] }],
      });
    }
    if (url.pathname === "/api/upload") {
      // Multipart must state its size before anything is read.
      if (!req.headers["content-length"]) return json(411, { error: "Länge fehlt" });
      return json(200, { id: "f1", url: "/api/files/f1", name: "bild.png", mime: "image/png" });
    }
    if (/^\/api\/pages\/[^/]+\/import-markdown$/.test(url.pathname)) return json(200, { created: 1 });
    if (url.pathname === "/api/import/source") return json(200, { rootIds: [PAGE], pages: 1 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unread: 2 });
    // Device calendars (Flowplan 0.16.0): only with `deviceCalendars` (a
    // database id) set – without it the stand-in is an older instance (404).
    if (url.pathname === "/api/device-calendars/sync" && req.method === "POST" && state.deviceCalendars) {
      const sent = JSON.parse(body.toString() || "{}");
      return json(200, { databaseId: state.deviceCalendars, created: Array.isArray(sent.events) ? sent.events.length : 0, updated: 0, removed: 0 });
    }
    // Flowplan 0.17.1: the spaces a new one can go into.
    if (url.pathname === "/api/device-calendars/spaces" && state.deviceCalendarSpaces) return json(200, { spaces: state.deviceCalendarSpaces });
    if (url.pathname.startsWith("/api/")) return json(404, { error: "Nicht gefunden." });
    // ?strict: the page under a CSP without inline styles (as Flowplan's).
    const csp = url.searchParams.has("strict") ? { "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'none'" } : {};
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...csp });
    res.end(url.pathname === "/login" ? loginPage() : page(origin));
  });
  await new Promise((done) => server.listen(options.port || 0, "127.0.0.1", done));
  const port = server.address().port;
  origin = `http://localhost:${port}`;
  return {
    origin,
    requests,
    state,
    // The requests to one path.
    to: (path) => requests.filter((r) => r.path === path || (path instanceof RegExp && path.test(r.path))),
    stop: () => new Promise((closed) => (server.close(closed), server.closeAllConnections())),
    // Back on the same port (the instance was unreachable for a while).
    start: () => new Promise((done) => server.listen(port, "127.0.0.1", done)),
  };
}
