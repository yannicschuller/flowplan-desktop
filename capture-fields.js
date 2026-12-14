// "+ Eigenschaft" in quick capture (Flowplan #821): any property of the
// target database – a relation, a select, a person, a date, a number, a
// checkbox, text … – set with a small picker under the text, shown as a chip
// like the shorthand's and sent with the save (`fields`). The instance says
// which properties the person may set (GET /api/capture/fields) and finds
// a relation's records by title (GET /api/capture/records); it checks every
// value again with the person's rights when the capture is saved. What it
// answers is checked here before the window sees it: known types, plain
// text, bounded lists. Plain functions, for test/features.mjs.

const TYPES = new Set(["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "person", "relation"]);
const MAX_FIELDS = 60;
const MAX_OPTIONS = 500;
// Options of a property the instance's shorthand matches when it does not say.
const SHORTHAND_OPTIONS = 200;
const MAX_MEMBERS = 500;
const MAX_RECORDS = 20;
// What travels with a save: as many properties as the instance takes.
const MAX_VALUES = 30;
const MAX_VALUE_JSON = 20_000;
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const text = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

// GET /api/capture/fields → { fields, members } for the picker; null for
// anything else (an older instance, a page or a journal has none). From an
// instance that says what its shorthand takes as a "#tag" (Flowplan
// lib/capture-fields.ts: `shorthand` per select, `shorthandTags`,
// `shorthandOptions`) also `shorthand: { tags, options }` – the tag
// properties in the order the instance looks a tag up and how many options
// of each it matches – for the "#" list (capture-hash.js).
function cleanFields(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.fields)) return null;
  const fields = [];
  for (const f of raw.fields.slice(0, MAX_FIELDS)) {
    if (!f || typeof f !== "object" || typeof f.id !== "string" || !ID.test(f.id) || !TYPES.has(f.type)) continue;
    const name = text(f.name, 120);
    if (!name) continue;
    const field = { id: f.id, name, type: f.type };
    if (f.type === "select" || f.type === "multiselect") field.options = (Array.isArray(f.options) ? f.options : []).filter((o) => typeof o === "string" && o.length <= 1000).slice(0, MAX_OPTIONS);
    if ((f.type === "select" || f.type === "multiselect") && (f.shorthand === "tag" || f.shorthand === "priority" || f.shorthand === null)) field.shorthand = f.shorthand;
    if (f.type === "person" || f.type === "relation") field.multiple = f.multiple === true;
    if (f.type === "date") field.noTime = f.noTime === true;
    if (f.type === "relation") field.database = text(f.relation?.title, 120);
    fields.push(field);
  }
  const members = (Array.isArray(raw.members) ? raw.members : [])
    .filter((m) => m && typeof m.id === "string" && ID.test(m.id))
    .slice(0, MAX_MEMBERS)
    .map((m) => ({ id: m.id, name: text(m.name, 120) || m.id }));
  if (!Array.isArray(raw.shorthandTags)) return { fields, members };
  const tagIds = new Set(fields.filter((f) => f.shorthand === "tag").map((f) => f.id));
  const tags = [...new Set(raw.shorthandTags.filter((id) => typeof id === "string" && tagIds.has(id)))];
  const options = Number.isInteger(raw.shorthandOptions) && raw.shorthandOptions > 0 ? Math.min(raw.shorthandOptions, MAX_OPTIONS) : SHORTHAND_OPTIONS;
  return { fields, members, shorthand: { tags, options } };
}

// GET /api/capture/records → [{ id, title }].
function cleanRecords(raw) {
  return (Array.isArray(raw?.records) ? raw.records : [])
    .filter((r) => r && typeof r.id === "string" && UUID.test(r.id))
    .slice(0, MAX_RECORDS)
    .map((r) => ({ id: r.id, title: text(r.title, 300) || "…" }));
}

// The values the window sends to save, by property id: JSON values only,
// bounded; the instance decides what fits.
function cleanValues(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const out = {};
  for (const [key, value] of Object.entries(input)) {
    if (Object.keys(out).length >= MAX_VALUES) break;
    if (!ID.test(key) || value === undefined) continue;
    const ok =
      value === null ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value)) ||
      typeof value === "string" ||
      (Array.isArray(value) && value.length <= 100 && value.every((v) => typeof v === "string"));
    if (ok && JSON.stringify(value).length <= MAX_VALUE_JSON) out[key] = value;
  }
  return out;
}

module.exports = { cleanFields, cleanRecords, cleanValues, TYPES, MAX_VALUES };
