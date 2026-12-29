// "Was ist neu?" after an update (#223, updates.js): the release notes
// of every version between the installed one and the update. They come with
// the update itself – electron-updater reads the release feed it checks for
// updates anyway; with `fullChangelog` it hands over the notes of each
// version newer than the installed one ({ version, note } per release, the
// note as GitHub's HTML) – so nothing is asked for in addition. A mirror
// (FLOWPLAN_UPDATE_URL) gives its latest*.yml's releaseNotes: one text
// (Markdown or HTML) or the same list.
//
// The notes are someone else's text: they never reach a page as HTML. Here
// they become plain sections and lines ({ key, title, items }), and
// pages/whats-new-page.js puts them into its card as text only. Folded
// <details> (the commit list under "All commits"), scripts, styles and
// anything else fall away. Plain functions, run by test/features.mjs and
// test/security.mjs with Node alone.
//
// The feed's notes are in English (scripts/release-notes.mjs writes the
// release body from the curated file's English lines). The app carries the
// curated files themselves (release-notes/<version>.json, packaged with it),
// so the card shows a version's notes in the app's language when the app
// knows them – English when that language has no line – and the feed's text
// only for versions without a file (localNotes()).

const fs = require("node:fs");
const path = require("node:path");

// 1.2.3 and 1.2.3-beta.1 (with or without "v"); null for anything else.
function parse(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(version || "").trim());
  return m ? { core: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split(".") : [] } : null;
}
// A pre-release ("1.5.0-beta.2"): true; a release or anything unreadable: false.
const isPrerelease = (version) => !!parse(version)?.pre.length;
// The release a version belongs to: "1.5.0-beta.2" → "1.5.0" (the beta
// channel: a beta carries the notes of the release it leads to).
function coreOf(version) {
  const p = parse(version);
  return p ? p.core.join(".") : null;
}
// Semantic versioning order: below 0 when a is older than b; a pre-release
// before its release. Unreadable versions count as equal.
function compareVersions(a, b) {
  const x = parse(a),
    y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i],
      q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p),
      qn = /^\d+$/.test(q);
    if (pn && qn) return +p - +q;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

// The sections of the curated notes (scripts/release-notes.mjs writes them
// as "### Breaking changes" and so on) and of GitHub's generated notes.
const SECTIONS = [
  ["breaking", /breaking|inkompatib|incompatib/i],
  ["security", /secur|sicherheit/i],
  ["fixes", /fix|fehler|bug/i],
  ["improvements", /improv|verbessert|amélior/i],
  ["features", /^(new|neu|nouveau|added|features?|new features)$/i],
];
const SKIP = /^(new contributors|full changelog|all commits)/i;
const sectionOf = (heading) => (SECTIONS.find(([, re]) => re.test(heading)) || ["other"])[0];

const LIMITS = { versions: 20, items: 60, text: 400 };
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}
// One line of text: tags out, entities decoded, whitespace folded, no
// control characters, at most LIMITS.text characters.
function clean(text) {
  const plain = decode(
    String(text)
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[^>]*>/g, ""),
  )
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > LIMITS.text ? `${plain.slice(0, LIMITS.text - 1)}…` : plain;
}
// Markdown inline marks out: [text](url) → text, `code`, **bold**, _em_.
const unmark = (text) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|\W)[*_](\S.*?\S|\S)[*_](?=\W|$)/g, "$1$2");

// [{ heading, item }] in the order of the note.
function blocksOf(note) {
  let text = String(note || "")
    // Folded parts (the commit list) and what never is text.
    .replace(/<details\b[\s\S]*?<\/details\s*>/gi, "")
    .replace(/<(script|style|template|iframe|object|svg|math)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const blocks = [];
  if (/<(h[1-6]|li|p|ul|ol)\b/i.test(text)) {
    const re = /<(h[1-6]|li|p)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
    const found = [];
    for (let m; (m = re.exec(text)); ) found.push({ tag: m[1].toLowerCase(), text: clean(m[2]) });
    const lists = found.some((f) => f.tag === "li");
    for (const f of found) {
      if (!f.text) continue;
      if (f.tag[0] === "h") blocks.push({ heading: f.text });
      // Paragraphs count only in notes without lists ("Full changelog: …").
      else if (f.tag === "li" || !lists) blocks.push({ item: f.text });
    }
    return blocks;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (heading) blocks.push({ heading: clean(unmark(heading[1])) });
    else if (item) blocks.push({ item: clean(unmark(item[1])) });
    else if (!/^\*\*full (changelog|history)/i.test(line)) blocks.push({ item: clean(unmark(line)) });
  }
  return blocks.filter((b) => b.heading || b.item);
}

// A note → its sections: [{ key, title, items }]; items without a heading
// go into an untitled section.
function sectionsOf(note) {
  const sections = [];
  let current = null;
  let skipping = false;
  let count = 0;
  for (const block of blocksOf(note)) {
    if (block.heading) {
      skipping = SKIP.test(block.heading);
      current = null;
      if (!skipping) {
        current = { key: sectionOf(block.heading), title: block.heading, items: [] };
        sections.push(current);
      }
      continue;
    }
    if (skipping || count >= LIMITS.items) continue;
    if (!current) {
      current = { key: "other", title: "", items: [] };
      sections.push(current);
    }
    current.items.push(block.item);
    count++;
  }
  return sections.filter((s) => s.items.length);
}

// electron-updater's releaseNotes → [{ version, sections }], newest first:
// the versions after the installed one up to the update, those with text.
function notesFromRelease(releaseNotes, { current, next } = {}) {
  const list = Array.isArray(releaseNotes)
    ? releaseNotes.filter((r) => r && typeof r === "object").map((r) => ({ version: String(r.version || ""), note: r.note }))
    : typeof releaseNotes === "string"
      ? [{ version: String(next || ""), note: releaseNotes }]
      : [];
  return list
    .filter((r) => parse(r.version) && (!parse(current) || compareVersions(r.version, current) > 0) && (!parse(next) || compareVersions(r.version, next) <= 0))
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, LIMITS.versions)
    .map((r) => ({ version: r.version.replace(/^v/, ""), sections: sectionsOf(r.note) }))
    .filter((r) => r.sections.length);
}

// "Neuigkeiten nach Updates" (settings.js): everything, only the breaking
// changes (and only versions that have some), or nothing.
function notesForLevel(list, level) {
  if (level === "never" || !Array.isArray(list)) return [];
  if (level !== "breaking") return list;
  return list
    .map((r) => ({ version: r.version, sections: r.sections.filter((s) => s.key === "breaking") }))
    .filter((r) => r.sections.length);
}
const hasBreaking = (list) => list.some((r) => r.sections.some((s) => s.key === "breaking"));

// ---- The curated notes the app carries ----

// The languages a curated item may have (scripts/release-notes.mjs checks
// them; de and en always, the others optional).
const ITEM_LANGUAGES = ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"];
const CURATED_SECTIONS = ["breaking", "security", "features", "improvements", "fixes"];
// release-notes/*.json next to this file → { "1.4.7": data, … }. A file
// that cannot be read or is no object is left out (the feed's text then
// stands in for it).
function readBundled(dir = path.join(__dirname, "release-notes")) {
  const found = {};
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return found;
  }
  for (const name of names) {
    const m = /^(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.json$/.exec(name);
    if (!m) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (data && typeof data === "object" && !Array.isArray(data)) found[m[1]] = data;
    } catch {}
  }
  return found;
}
// One curated file → its sections in the given language: [{ key, title,
// items }], each item that language's line (for Brazilian Portuguese also the
// European one: notes before 1.6.3 have no other) or else the English one, with its
// issue numbers as in the release body ("… (#1032)."). Titles stay empty: the
// card names the sections in the app's language itself. The same limits and
// cleaning as the feed's notes: text only.
function curatedSections(data, locale) {
  if (!data || typeof data !== "object") return [];
  const lang = ITEM_LANGUAGES.includes(locale) ? locale : "en";
  const sections = [];
  let count = 0;
  for (const key of CURATED_SECTIONS) {
    const list = Array.isArray(data[key]) ? data[key] : [];
    const items = [];
    for (const item of list) {
      if (count >= LIMITS.items) break;
      if (!item || typeof item !== "object") continue;
      const line = (tag) => (typeof item[tag] === "string" ? item[tag].trim() : "");
      const own = line(lang) || (lang === "pt-BR" ? line("pt") : "");
      const text = own || (typeof item.en === "string" ? item.en.trim() : "");
      if (!text) continue;
      const issues = (Array.isArray(item.issues) ? item.issues : []).filter((n) => Number.isInteger(n) && n > 0).slice(0, 10);
      const [body, stop] = /[.。]$/.test(text) ? [text.slice(0, -1), text.slice(-1)] : [text, ""];
      const cleaned = clean(`${body}${issues.length ? ` (${issues.map((n) => `#${n}`).join(", ")})` : ""}${stop}`);
      if (!cleaned) continue;
      items.push(cleaned);
      count++;
    }
    if (items.length) sections.push({ key, title: "", items });
  }
  return sections;
}
// The curated file of a version: its own, or for a beta that of the release
// it leads to (release-notes/1.5.0.json for 1.5.0-beta.2).
function curatedOf(bundled, version) {
  const own = bundled && typeof bundled === "object" ? bundled : {};
  if (Object.hasOwn(own, version)) return own[version];
  const core = isPrerelease(version) ? coreOf(version) : null;
  return core && Object.hasOwn(own, core) ? own[core] : null;
}
// One entry per release: the betas of a release fall away once the release
// itself is in the list, and of several betas of one release only the newest
// stays – they all carry the same curated notes (newest first in, newest
// first out).
function collapseBetas(list) {
  const seen = new Set();
  return list.filter((r) => {
    const core = coreOf(r.version);
    if (seen.has(core)) return false;
    seen.add(core);
    return true;
  });
}
// The notes for the card in the app's language: the versions the feed named
// (after `from`, up to `current`) and the installed version itself, newest
// first; a version the app carries a curated file for in its own words, the
// others as the feed gave them. Only versions the feed knows (or the one
// installed): a file for a version that never was released stays unseen. A
// beta shows the file of its release (curatedOf), once per release
// (collapseBetas).
function localNotes(feed, { from, current, locale, bundled = {}, limit = 10 } = {}) {
  const inRange = (v) => parse(v) && (!parse(from) || compareVersions(v, from) > 0) && (!parse(current) || compareVersions(v, current) <= 0);
  const byVersion = new Map();
  for (const r of Array.isArray(feed) ? feed : [])
    if (r && typeof r.version === "string" && inRange(r.version) && Array.isArray(r.sections) && !byVersion.has(r.version)) byVersion.set(r.version, r);
  if (parse(current) && curatedOf(bundled, current) && !byVersion.has(current) && inRange(current)) byVersion.set(current, { version: current, sections: [] });
  return collapseBetas([...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version)))
    .slice(0, limit)
    .map((r) => {
      const data = curatedOf(bundled, r.version);
      const curated = data ? curatedSections(data, locale) : [];
      return curated.length ? { version: r.version, sections: curated } : { version: r.version, sections: r.sections };
    })
    .filter((r) => r.sections.length);
}

module.exports = { compareVersions, isPrerelease, coreOf, curatedOf, notesFromRelease, notesForLevel, hasBreaking, sectionsOf, readBundled, curatedSections, localNotes, ITEM_LANGUAGES };
