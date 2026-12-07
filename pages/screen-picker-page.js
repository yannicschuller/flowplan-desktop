// The screen picker of a call (screen-picker.js, flowplan#955): the screens
// and windows on two tabs, each with a 16:9 preview; one is chosen, Share
// hands its id back (and whether to share the computer's sound, where the
// app offers that), Cancel or Esc nothing.
//
// Keyboard: Tab moves between the tabs, the previews, the sound switch and
// the buttons. On the tabs ←/→ (Home/End) switch them; in the grid the
// arrow keys move the choice (↑/↓ by a row), Home/End to the first and last,
// Enter or a double click shares, Esc cancels.
const desktop = window.flowplanDesktop;
const { t } = window.flowplanStrings;
const KINDS = ["screens", "windows"];
let chosen = null;
let tab = "screens";
const share = document.getElementById("share");
const sound = document.getElementById("sound");
const tabs = Object.fromEntries(KINDS.map((kind) => [kind, document.getElementById(`tab-${kind}`)]));
const panels = Object.fromEntries(KINDS.map((kind) => [kind, document.getElementById(kind)]));
const grids = Object.fromEntries(KINDS.map((kind) => [kind, document.getElementById(`grid-${kind}`)]));
document.getElementById("tabs").setAttribute("aria-label", t("picker.kinds"));

const done = (id) => void desktop.picker.done(id, !!id && !document.getElementById("sound-row").hidden && sound.checked);
const cards = (kind = tab) => [...grids[kind].querySelectorAll(".picker-card")];
const kindOf = (id) => (String(id).startsWith("screen:") ? "screens" : "windows");

function choose(id) {
  chosen = id;
  for (const card of document.querySelectorAll(".picker-card")) {
    const on = card.dataset.id === id;
    card.classList.toggle("chosen", on);
    card.setAttribute("aria-checked", on ? "true" : "false");
    card.tabIndex = on ? 0 : -1;
  }
  share.disabled = !chosen;
}

// A tab shows its previews; the choice moves to its first one unless it is
// already there – Share always shares something the person sees.
function showTab(kind, { focus = false } = {}) {
  tab = kind;
  for (const k of KINDS) {
    const on = k === kind;
    tabs[k].setAttribute("aria-selected", on ? "true" : "false");
    tabs[k].tabIndex = on ? 0 : -1;
    tabs[k].classList.toggle("active", on);
    panels[k].hidden = !on;
  }
  document.getElementById("body").scrollTop = 0;
  if (!chosen || kindOf(chosen) !== kind) choose(cards(kind)[0]?.dataset.id || null);
  if (focus) tabs[kind].focus();
}

// A placeholder icon: a monitor for screens, a window frame for windows.
function glyph(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "picker-glyph");
  const shape = document.createElementNS(ns, "path");
  shape.setAttribute("d", kind === "screens" ? "M4 5h16v11H4zM9 20h6M12 16v4" : "M4 5h16v14H4zM4 9h16");
  svg.append(shape);
  return svg;
}

function card(source, kind) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "picker-card";
  button.dataset.id = source.id;
  button.setAttribute("role", "radio");
  button.setAttribute("aria-checked", "false");
  button.tabIndex = -1;
  const frame = document.createElement("span");
  frame.className = "picker-thumb";
  if (typeof source.thumbnail === "string" && source.thumbnail.startsWith("data:image/")) {
    const img = document.createElement("img");
    img.alt = "";
    img.src = source.thumbnail;
    frame.append(img);
  } else frame.append(glyph(kind));
  const label = document.createElement("span");
  label.className = "picker-label";
  if (kind === "windows" && typeof source.icon === "string" && source.icon.startsWith("data:image/")) {
    const icon = document.createElement("img");
    icon.className = "picker-icon";
    icon.alt = "";
    icon.src = source.icon;
    label.append(icon);
  } else label.append(glyph(kind));
  const name = document.createElement("span");
  name.className = "picker-name";
  name.textContent = source.name || t("picker.screen");
  // Long window titles end in "…" – the whole one as a tooltip.
  button.title = name.textContent;
  label.append(name);
  button.append(frame, label);
  button.addEventListener("click", () => choose(source.id));
  button.addEventListener("dblclick", () => done(source.id));
  return button;
}

desktop.picker.onSources((sources, options) => {
  const list = Array.isArray(sources) ? sources : [];
  for (const kind of KINDS) {
    const own = list.filter((s) => (kind === "screens" ? s.kind === "screen" : s.kind === "window"));
    grids[kind].replaceChildren(...own.map((s) => card(s, kind)));
    document.getElementById(`count-${kind}`).textContent = own.length ? String(own.length) : "";
    tabs[kind].hidden = !own.length;
  }
  // One kind only (no windows, or – rarely – no screens): no tabs.
  document.getElementById("tabs").hidden = KINDS.some((kind) => tabs[kind].hidden);
  document.getElementById("sound-row").hidden = options?.audio !== true;
  showTab(cards("screens").length ? "screens" : "windows");
  document.querySelector(".picker-card.chosen")?.focus();
});

share.addEventListener("click", () => chosen && done(chosen));
document.getElementById("cancel").addEventListener("click", () => done(null));
for (const kind of KINDS) tabs[kind].addEventListener("click", () => showTab(kind));

// The number of columns the grid lays out now (↑/↓ move by one row).
function columns(grid) {
  const template = getComputedStyle(grid).gridTemplateColumns;
  return Math.max(1, template.split(" ").filter(Boolean).length);
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") return void (event.preventDefault(), done(null));
  const target = event.target;
  const onCard = target instanceof Element && target.classList.contains("picker-card");
  const onTab = target instanceof Element && target.getAttribute("role") === "tab";
  if (event.key === "Enter" && chosen && (onCard || target === document.body)) {
    event.preventDefault();
    return done(chosen);
  }
  if (onTab) {
    const visible = KINDS.filter((kind) => !tabs[kind].hidden);
    const at = visible.indexOf(tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: visible.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    showTab(visible[(to + visible.length) % visible.length], { focus: true });
    return;
  }
  if (!onCard) return;
  const all = cards();
  const at = all.findIndex((c) => c.dataset.id === chosen);
  const row = columns(grids[tab]);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + row, ArrowUp: at - row, Home: 0, End: all.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  const next = all[Math.max(0, Math.min(all.length - 1, to))];
  if (next) {
    choose(next.dataset.id);
    next.focus();
    next.scrollIntoView({ block: "nearest" });
  }
});
