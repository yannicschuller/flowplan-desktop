// "#" in quick capture (Flowplan #1122): while a "#word" is typed, a list
// under it suggests what the instance would read it as – into a page or
// today's journal entry the page's headings (`headings` of POST
// /api/capture/preview, Flowplan 0.14.3 and later: "#word" puts the capture
// under that heading), into a database the options of its tag properties
// (GET /api/capture/fields; which those are, the instance says since the
// properties carry `shorthand`). The same comparison as the instance's
// (lib/capture-parse.ts norm/matchHeading): case and accents do not count,
// "-" and "_" are spaces, and also without any spaces. Picking one writes
// "#" and the name with "-" for its spaces, so the instance matches it
// exactly. Plain functions for the capture page and test/features.mjs.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.flowplanHash = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const MAX_HEADINGS = 200;
  const MAX_LENGTH = 200;
  // Letters without a decomposition count as their base letters too.
  const FOLD = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
  const norm = (value) =>
    String(value)
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[øæœßłđðþı]/g, (c) => FOLD[c])
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  const compact = (value) => norm(value).replace(/ /g, "");
  // A character of a "#word" as the instance reads it (TAG in capture-parse.ts).
  const WORD_CHAR = /[\p{L}\p{N}_\-/]/u;
  const BEFORE = /[\s(,;]/;

  // `headings` of the preview: plain one-line text, bounded; null when the
  // instance did not send the field (older than 0.14.3, a database).
  function cleanHeadings(raw) {
    if (!Array.isArray(raw)) return null;
    const seen = new Set();
    const out = [];
    for (const h of raw.slice(0, MAX_HEADINGS)) {
      if (typeof h !== "string") continue;
      const title = h.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_LENGTH);
      if (!title || seen.has(title)) continue;
      seen.add(title);
      out.push(title);
    }
    return out;
  }

  // "#Morning routines" → "#Morning-routines": what the instance reads as one
  // word and matches to the heading; null when it cannot (nothing left, or
  // only digits – "#27" is an issue number).
  function hashWord(title) {
    const word = String(title)
      .replace(/[^\p{L}\p{N}_]+/gu, "-")
      .replace(/^[-_]+|-+$/g, "");
    if (!word || /^\d+$/.test(word) || !/^[\p{L}\p{N}_]/u.test(word)) return null;
    return `#${word}`;
  }

  // The "#word" the caret is in (or right behind): { start, end, query,
  // firstLine } – start at the "#", end after the word, query the typed
  // part after "#" up to the caret; null when the caret is in none.
  function hashToken(text, caret) {
    text = String(text);
    if (!Number.isInteger(caret) || caret < 1 || caret > text.length) return null;
    let i = caret;
    while (i > 0 && WORD_CHAR.test(text[i - 1])) i--;
    if (i < 1 || text[i - 1] !== "#") return null;
    const start = i - 1;
    if (start > 0 && !BEFORE.test(text[start - 1])) return null;
    // "##" or "#-…": not a word the instance reads.
    if (caret > i && !/[\p{L}\p{N}_]/u.test(text[i])) return null;
    let end = caret;
    while (end < text.length && WORD_CHAR.test(text[end])) end++;
    const newline = text.indexOf("\n");
    return { start, end, query: text.slice(i, caret), firstLine: newline < 0 || start < newline };
  }

  // Entries ({ label, word, … }) whose name fits what is typed: as the
  // instance compares, as a part of the name; those that start with it first.
  function filterSuggestions(items, query) {
    const key = norm(query);
    const tight = key.replace(/ /g, "");
    const scored = [];
    for (const item of items) {
      if (!item || !item.word) continue;
      const name = norm(item.label);
      const squeezed = name.replace(/ /g, "");
      let rank;
      if (!key) rank = 0;
      else if (name.startsWith(key) || squeezed.startsWith(tight)) rank = 0;
      else if (name.includes(key) || squeezed.includes(tight)) rank = 1;
      else continue;
      scored.push({ item, rank });
    }
    return scored.sort((a, b) => a.rank - b.rank).map((x) => x.item);
  }

  // The headings as entries of the list (the first of those that read the same).
  function headingItems(headings) {
    const seen = new Set();
    const out = [];
    for (const title of headings || []) {
      const word = hashWord(title);
      const key = compact(title);
      if (!word || seen.has(key)) continue;
      seen.add(key);
      out.push({ label: title, word, kind: "heading" });
    }
    return out;
  }

  // The options a database's "#tag" may name, as the instance looks for them.
  // An instance that says so (`shorthand` of capture-fields.js: the tag
  // properties in its order, how many options of each it matches): exactly
  // those – never the priority, also when only its options make it one.
  // An older one: multi-selects before selects, those named like tags first,
  // never a select named like the priority (it has "!"). Each option once,
  // with its property's name.
  const TAGGY = /tag|schlagw|étiquette|etiquette|label|kategorie|category|catégorie/i;
  function tagProperties(fieldInfo) {
    const all = fieldInfo && Array.isArray(fieldInfo.fields) ? fieldInfo.fields : [];
    const said = fieldInfo && fieldInfo.shorthand;
    if (said && Array.isArray(said.tags))
      return said.tags
        .map((id) => all.find((f) => f && f.id === id && (f.type === "multiselect" || f.type === "select") && Array.isArray(f.options)))
        .filter(Boolean)
        .map((f) => ({ f, options: f.options.slice(0, Number.isInteger(said.options) && said.options > 0 ? said.options : 0) }));
    return all
      .filter((f) => f && (f.type === "multiselect" || (f.type === "select" && !/prio/i.test(f.name))) && Array.isArray(f.options))
      .map((f, index) => ({ f, index }))
      .sort((a, b) => Number(b.f.type === "multiselect") - Number(a.f.type === "multiselect") || Number(TAGGY.test(b.f.name)) - Number(TAGGY.test(a.f.name)) || a.index - b.index)
      .map((x) => ({ f: x.f, options: x.f.options }));
  }
  function tagItems(fieldInfo) {
    const seen = new Set();
    const out = [];
    for (const { f, options } of tagProperties(fieldInfo))
      for (const option of options) {
        if (typeof option !== "string") continue;
        const word = hashWord(option);
        const key = compact(option);
        if (!word || seen.has(key)) continue;
        seen.add(key);
        out.push({ label: option, word, kind: "tag", sub: f.name });
      }
    return out;
  }

  // The list for the token at the caret: headings in the first line only
  // (the instance reads "#Heading" there), tags anywhere; none when the one
  // left is what is typed already ("#kunde" for "Kunde": Enter saves).
  function suggestionsFor({ text, caret, headings, fieldInfo, max = 50 }) {
    const token = hashToken(text, caret);
    if (!token) return null;
    const items = headings ? (token.firstLine ? headingItems(headings) : []) : tagItems(fieldInfo);
    if (!items.length) return null;
    const list = filterSuggestions(items, token.query).slice(0, max);
    if (!list.length) return null;
    const typed = String(text).slice(token.start + 1, token.end);
    if (list.length === 1 && compact(list[0].label) === compact(typed)) return null;
    return { token, items: list, kind: headings ? "heading" : "tag" };
  }

  // The token replaced by the chosen word and a space after it (unless one
  // follows already); the caret after that space.
  function applySuggestion(text, token, word) {
    text = String(text);
    const before = text.slice(0, token.start);
    const after = text.slice(token.end);
    const space = /^\s/.test(after) ? "" : " ";
    const value = `${before}${word}${space}${after}`;
    return { text: value, caret: before.length + word.length + 1 };
  }

  return { norm, cleanHeadings, hashWord, hashToken, filterSuggestions, headingItems, tagItems, suggestionsFor, applySuggestion };
});
