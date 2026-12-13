// The search window (#10): one list over pages, database records, tasks and
// the app's commands of every signed-in profile, the best first. The
// instances search themselves (GET /api/search, the web app's quick search,
// per workspace; desk-api.js); this file checks their answers, scores every
// hit against what was typed and merges the instances' lists into one.
// Plain functions without Electron, for test/desk.mjs.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_QUERY = 200;
const MAX_ITEMS = 40;
const KINDS = ["document", "database", "whiteboard", "row"];
const { iconPlan } = require("./page-icons");
// The instance marks what matched in snippets with these (lib/search-index.ts).
const MARK = /[\u0002\u0003]/g;

const clean = (value, max) => (typeof value === "string" ? value.replace(MARK, "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
// Lower case without accents: "Réunion" finds "reunion", "Ölwechsel" "olwechsel".
const fold = (value) =>
  String(value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
const normalizeQuery = (value) => clean(String(value ?? ""), MAX_QUERY);

// How well `text` matches the query (0: not at all): the whole text, its
// start, the start of a word, inside, every word somewhere, the letters in
// order. Higher is better.
function textScore(text, query) {
  const hay = fold(text).trim();
  const q = fold(query).trim();
  if (!q) return 0;
  if (!hay) return 0;
  if (hay === q) return 100;
  if (hay.startsWith(q)) return 80;
  const at = hay.indexOf(q);
  if (at > 0 && /[\s\-_/.:,(]/.test(hay[at - 1])) return 60;
  if (at > 0) return 40;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 30;
  // Letters in order ("mtg" → "Meeting"): only for short queries.
  if (q.length <= 6 && !/\s/.test(q)) {
    let i = 0;
    for (const ch of hay) if (ch === q[i]) i++;
    if (i === q.length) return 10;
  }
  return 0;
}

// An answer of GET /api/search: pages, databases, whiteboards and records
// only (comments and files open from the web app's own search), checked.
function cleanResults(data, max = 30) {
  const list = Array.isArray(data) ? data : Array.isArray(data?.results) ? data.results : [];
  const out = [];
  for (const r of list) {
    if (!r || !UUID.test(r.id) || !KINDS.includes(r.kind)) continue;
    if (r.kind === "row" && !UUID.test(r.rowId)) continue;
    out.push({
      id: r.id.toLowerCase(),
      rowId: r.kind === "row" ? r.rowId.toLowerCase() : null,
      kind: r.kind,
      title: clean(r.title, 200),
      parent: r.kind === "row" ? clean(r.pageTitle, 120) : "",
      // The stored value whole ("icon:Name:#rrggbb", "/api/files/<id>"):
      // page-icons.js decides what it draws.
      icon: clean(r.icon, 200),
      snippet: clean(r.snippet, 160),
      journal: typeof r.journalDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.journalDate),
      updatedAt: typeof r.updatedAt === "string" && !Number.isNaN(Date.parse(r.updatedAt)) ? r.updatedAt : null,
    });
    if (out.length >= max) break;
  }
  return out;
}

// The commands of the app (#10: "Neue Seite", "Heute im Journal" …). The
// window shows them in the person's language; they are also found by their
// English name. `available`: { journal, today, capture, profiles: [{ id, name }] }.
function commands({ t = (key) => key, tEn = t, available = {} } = {}) {
  const list = [
    { id: "new-page", key: "switcher.cmd.newPage", hash: "#new" },
    { id: "journal-today", key: "switcher.cmd.journalToday", needs: "journal" },
    { id: "capture", key: "switcher.cmd.capture", needs: "capture" },
    { id: "tasks", key: "switcher.cmd.tasks", hash: "#tasks" },
    { id: "inbox", key: "switcher.cmd.inbox", hash: "#inbox" },
    { id: "meetings", key: "switcher.cmd.meetings", hash: "#meetings" },
    { id: "chat", key: "switcher.cmd.chat", hash: "#chat" },
    { id: "today-window", key: "switcher.cmd.today", needs: "today" },
    { id: "settings", key: "switcher.cmd.settings" },
  ];
  const out = list
    .filter((c) => !c.needs || available[c.needs])
    .map((c) => ({ kind: "command", id: c.id, title: t(c.key), alias: tEn(c.key), hash: c.hash || null }));
  const profiles = Array.isArray(available.profiles) ? available.profiles : [];
  if (profiles.length > 1)
    for (const p of profiles) out.push({ kind: "command", id: `profile:${p.id}`, profileId: p.id, title: t("switcher.cmd.profile", p.name), alias: tEn("switcher.cmd.profile", p.name), hash: null });
  return out;
}

// Open tasks of "My tasks" (GET /api/tasks) that match the query.
function matchTasks(tasks, query, today) {
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const score = textScore(task.text, query);
    if (!score) continue;
    out.push({ ...task, score: score + (task.due && task.due <= today ? 5 : 0) });
  }
  return out;
}

// All hits as one list, the best first.
// sources: [{ profileId, profileName, active, results: [cleaned search
// hits, in the instance's order], tasks: [matched tasks], error }], plus
// the commands. With nothing typed: the commands only (and what the
// caller passes as recent pages, in their order).
function merge(query, sources, commandList = [], { max = MAX_ITEMS } = {}) {
  const q = normalizeQuery(query);
  const onlyCommands = q.startsWith(">");
  const text = onlyCommands ? q.slice(1).trim() : q;
  const items = [];
  const seen = new Set();
  const add = (item) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    items.push(item);
  };
  const many = sources.length > 1;
  if (!onlyCommands)
    sources.forEach((source, order) => {
      const profile = { profileId: source.profileId, profileName: many ? source.profileName : "" };
      (source.results || []).forEach((r, rank) => {
        const title = r.title || "";
        // The instance found it (also in the text): never below a title
        // match elsewhere by much, its own order counts too.
        const own = text ? Math.max(textScore(title, text), 20) : 50;
        const score = own + 15 / (1 + rank) + (source.active ? 3 : 0) - (r.journal ? 10 : 0) - (r.kind === "row" ? 2 : 0) - order * 0.01;
        add({ key: `${source.profileId}:${r.kind}:${r.id}:${r.rowId || ""}`, kind: r.kind, ...profile, id: r.id, rowId: r.rowId, title: title || "", parent: r.parent || "", icon: r.icon || "", journal: !!r.journal, snippet: r.snippet || "", updatedAt: r.updatedAt || null, score });
      });
      for (const task of source.tasks || [])
        add({
          key: `${source.profileId}:task:${task.pageId}:${task.rowId || ""}:${task.index}`,
          kind: "task",
          ...profile,
          id: task.pageId,
          rowId: task.rowId || null,
          title: task.text,
          parent: task.page || "",
          due: task.due || null,
          overdue: !!task.overdue,
          score: (task.score || textScore(task.text, text)) + (source.active ? 3 : 0) - order * 0.01,
        });
    });
  for (const c of commandList) {
    const score = text ? Math.max(textScore(c.title, text), textScore(c.alias, text)) : 1;
    // A command needs a good match: "neu" finds "Neue Seite", "e" does
    // not (one or two letters only at the start of a word).
    if (text && score < (onlyCommands ? 10 : text.length < 3 ? 60 : 40)) continue;
    // With text typed a command comes before pages only when it matches
    // its start (or all of it).
    add({ key: `command:${c.id}`, ...c, score: text ? score + (score >= 80 ? 10 : -5) : score });
  }
  const sorted = items.sort((a, b) => b.score - a.score || (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  // Searching for more than the list holds: one line to go on in the web app.
  if (text && !onlyCommands && sources.length) sorted.splice(Math.min(sorted.length, max - 1), 0, { key: "command:search-web", kind: "command", id: "search-web", title: text, score: 0 });
  return sorted.slice(0, max);
}

// The address an item opens in the main window (an address of its
// profile's instance only; main.js checks it once more).
function itemAddress(item, origin) {
  const base = new URL("/", origin).href;
  if (item.kind === "command") {
    if (item.id === "search-web") return `${base}#${new URLSearchParams({ search: item.title.slice(0, MAX_QUERY) })}`;
    return item.hash ? `${base}${item.hash}` : null;
  }
  if (!UUID.test(item.id)) return base;
  const params = new URLSearchParams({ page: item.id });
  if (item.rowId && UUID.test(item.rowId)) params.set("row", item.rowId);
  return `${base}#${params}`;
}

// How a hit's icon is drawn (page-icons.js): pages, databases, whiteboards
// and records only (tasks and commands have the window's own); an uploaded
// image without its address – the page asks for it by the hit's reference.
function iconOf(item) {
  if (!KINDS.includes(item.kind)) return null;
  const plan = iconPlan(item.icon, item.journal && item.kind === "document" ? "journal" : item.kind);
  return plan.type === "image" ? { type: "image", fallback: plan.fallback } : plan;
}
// The address of a hit's uploaded image (on its own instance), or null.
function imagePath(item) {
  if (!KINDS.includes(item?.kind)) return null;
  const plan = iconPlan(item.icon, item.kind);
  return plan.type === "image" ? plan.path : null;
}

// What the page gets: no ids of the instance, only a reference to look up
// what to open (desk.js keeps the items of the last answer).
function publicItem(item, ref) {
  return {
    ref,
    kind: item.kind,
    id: item.kind === "command" ? item.id : undefined,
    title: item.title,
    parent: item.parent || "",
    icon: iconOf(item),
    snippet: item.snippet || "",
    profile: item.profileName || "",
    due: item.due || null,
    overdue: !!item.overdue,
  };
}

module.exports = { MAX_ITEMS, MAX_QUERY, fold, textScore, cleanResults, commands, matchTasks, merge, itemAddress, publicItem, iconOf, imagePath, normalizeQuery };
