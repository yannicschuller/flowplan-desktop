// A page's icon as the search window draws it. Flowplan stores a page's
// (or record's) icon as one string (flowplan lib/page-link-icons.ts
// iconType, components/ui.tsx PageIcon):
//
//   - an emoji ("🏭");
//   - a named icon: the default of a kind ("file", "table", "whiteboard",
//     "journal" …) or an older symbol ("hand", "rocket" …) – a Phosphor icon,
//     regular weight;
//   - a symbol of the icon library, "icon:<Name>:<#colour>" – a Phosphor
//     icon, duotone, in that colour;
//   - an uploaded image, "/api/files/<id>" (on the profile's own instance).
//
// The symbols are the app's own files (pages/page-icons/, made by
// scripts/page-icons.mjs from @phosphor-icons/react, MIT): the page draws
// them as a CSS mask of a fixed class – never SVG from the network, never
// markup. An uploaded image is fetched with the profile's own session from
// its own instance and shown as a checked data: URL (desk.js); until it is
// there, and when it cannot be had, the kind's default. Anything else: the
// kind's default too – never the word itself.
//
// Plain functions without Electron, for test/desk.mjs and the page.

// Named icons (components/ui.tsx `icons`) → Phosphor names; unknown ones
// draw FileText there too.
const NAMED = {
  file: "FileText",
  table: "Table",
  book: "BookOpen",
  rocket: "Rocket",
  hand: "HandWaving",
  folder: "Folder",
  flag: "Flag",
  idea: "Lightbulb",
  notes: "Notebook",
  stack: "Stack",
  whiteboard: "PresentationChart",
  dashboard: "Gauge",
  notebook: "NotePencil",
  workflow: "FlowArrow",
  journal: "Notebook",
  day: "CalendarBlank",
  record: "Rows",
};
// The icon library (components/library-icons.tsx `libraryIcons`).
const LIBRARY = [
  "House", "Briefcase", "Rocket", "Lightbulb", "Star", "Heart", "Flag", "Target", "Trophy", "Calendar",
  "Clock", "Bell", "Book", "BookOpen", "Notebook", "NotePencil", "FileText", "Folder", "Archive", "Tag",
  "Bookmark", "CheckCircle", "ListChecks", "Kanban", "ChartBar", "ChartLine", "ChartPie", "Table", "Database", "Code",
  "Terminal", "Bug", "Gear", "Wrench", "Hammer", "Lock", "Key", "Shield", "Users", "User",
  "UserCircle", "ChatCircle", "Envelope", "Phone", "Globe", "MapPin", "Airplane", "Car", "Train", "Coffee",
  "Pizza", "ShoppingCart", "CreditCard", "Money", "Bank", "Receipt", "Gift", "Camera", "Image", "MusicNote",
  "FilmSlate", "GameController", "PaintBrush", "Palette", "PencilSimple", "Sparkle", "Sun", "Moon", "Cloud", "Leaf",
  "Tree", "Flower", "Fire", "Lightning", "Atom", "Flask", "GraduationCap", "Student", "Buildings", "Storefront",
  "Handshake", "Megaphone", "Newspaper", "Question", "Info", "Warning", "Compass", "Cube", "Plant", "Package",
  "Wallet", "Stethoscope", "Barbell",
];
// The library's colours (lib/icon-library.ts iconColors); another colour
// draws in the muted text colour.
const COLORS = ["#646c79", "#337ea9", "#448361", "#cb912f", "#d9730d", "#d44c47", "#c14c8a", "#9065b0", "#9f6b53", "#282d36"];
// A kind's own icon when the page has none (lib/page-link-icons.ts KIND_DEFAULTS).
const KIND_DEFAULTS = { document: "file", database: "table", whiteboard: "whiteboard", journal: "journal", dashboard: "dashboard", notebook: "notebook", workflow: "workflow", record: "record", row: "record" };

const GENERIC = new Set(["file", "table", "whiteboard", "journal", "dashboard", "notebook", "workflow", "record"]);
const MAX_VALUE = 64;
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|[0-9#*]️?⃣/u;
const LIBRARY_VALUE = /^icon:([A-Za-z]{1,40})(?::(#[0-9a-fA-F]{6}))?$/;
const IMAGE = /^\/api\/files\/[\w-]{1,80}$/;

const kindDefault = (kind) => ({ type: "symbol", weight: "regular", name: NAMED[KIND_DEFAULTS[kind] || "file"], color: null });

// What to draw for `value` of a hit of `kind` (document, database,
// whiteboard, row; journal days as "journal"):
//   { type: "emoji", text }
//   { type: "symbol", weight: "regular" | "duotone", name, color: "#rrggbb" | null }
//   { type: "image", path, fallback: <symbol> }
function iconPlan(value, kind = "document") {
  const icon = typeof value === "string" ? value.trim() : "";
  if (!icon || icon.length > 200) return kindDefault(kind);
  const library = LIBRARY_VALUE.exec(icon);
  if (library) {
    if (!LIBRARY.includes(library[1])) return kindDefault(kind);
    const color = library[2]?.toLowerCase();
    return { type: "symbol", weight: "duotone", name: library[1], color: COLORS.includes(color) ? color : null };
  }
  if (icon.startsWith("icon:")) return kindDefault(kind);
  if (IMAGE.test(icon)) return { type: "image", path: icon, fallback: kindDefault(kind) };
  if (icon.length <= MAX_VALUE && EMOJI.test(icon) && !/[\u0000-\u001f\u007f<>]/.test(icon)) return { type: "emoji", text: icon };
  // A kind's name ("file", "whiteboard") stands for "no own icon": on a
  // page it names the page's kind (a dashboard, a journal), elsewhere the
  // hit's kind decides (a database or record named "file").
  if (GENERIC.has(icon) && kind !== "document") return kindDefault(kind);
  if (Object.hasOwn(NAMED, icon)) return { type: "symbol", weight: "regular", name: NAMED[icon], color: null };
  return kindDefault(kind);
}

// A plan as it came over the bridge, checked again (the page trusts only
// names of the app's own files and the library's colours).
function cleanPlan(plan) {
  if (!plan || typeof plan !== "object") return null;
  if (plan.type === "emoji") return typeof plan.text === "string" && plan.text.length <= MAX_VALUE && EMOJI.test(plan.text) ? { type: "emoji", text: plan.text } : null;
  if (plan.type === "symbol") {
    const known = plan.weight === "duotone" ? LIBRARY.includes(plan.name) : plan.weight === "regular" && Object.values(NAMED).includes(plan.name);
    if (!known) return null;
    return { type: "symbol", weight: plan.weight, name: plan.name, color: COLORS.includes(plan.color) ? plan.color : null };
  }
  if (plan.type === "image") {
    const fallback = cleanPlan(plan.fallback);
    return fallback?.type === "symbol" ? { type: "image", fallback } : null;
  }
  return null;
}

// The files the app ships: [weight, name] of every symbol a plan can name.
function symbolFiles() {
  const regular = [...new Set(Object.values(NAMED))].map((name) => ["regular", name]);
  const duotone = LIBRARY.map((name) => ["duotone", name]);
  return [...regular, ...duotone];
}
// The CSS class of a symbol (pages/page-icons.css) and of a colour.
const symbolClass = (plan) => `pi-${plan.weight === "duotone" ? "d" : "r"}-${plan.name}`;
const colorClass = (color) => (color ? `pc-${color.slice(1)}` : "");

if (typeof module === "object" && module.exports) module.exports = { NAMED, LIBRARY, COLORS, KIND_DEFAULTS, iconPlan, cleanPlan, symbolFiles, symbolClass, colorClass };
else globalThis.flowplanPageIcons = { cleanPlan, symbolClass, colorClass };
