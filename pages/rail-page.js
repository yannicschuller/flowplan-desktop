// The instance rail (#12): draws what main.js sends (rail.cleanItems
// shapes it there; checked again here), switches on a click, reorders by
// dragging (or Alt+↑/↓), and asks for the native menu on a right-click. F6
// brings the keyboard here, F6 or Escape back to the page (window-panes.js).
const { t } = window.flowplanStrings;
const bridge = window.flowplanRail;
const list = document.getElementById("rail");
const add = document.getElementById("add");
list.setAttribute("aria-label", t("rail.label"));
add.setAttribute("aria-label", t("rail.add"));
add.title = t("rail.add");
add.addEventListener("click", () => void bridge.add());

let items = [];
let dragging = null;

const text = (value, max) => String(value ?? "").slice(0, max);
// The tile's look (rail.tileOf, checked there; again here): its kind, its
// colour, an emoji or an image as a data URL – nothing from elsewhere (the
// page's CSP allows images from data: and the app only).
const KINDS = ["initials", "emoji", "symbol", "image"];
const STATUSES = ["", "offline", "call", "dnd"];
function cleanTile(tile, initials) {
  const kind = KINDS.includes(tile?.kind) ? tile.kind : "initials";
  const color = /^#[0-9a-f]{6}$/.test(tile?.color) ? tile.color : "";
  const src = typeof tile?.src === "string" && tile.src.length <= 300_000 && /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/.test(tile.src) ? tile.src : "";
  const out = { kind, color, src, text: kind === "emoji" ? text(tile?.text, 16) : initials, ink: tile?.ink === "dark" ? "dark" : "light", source: text(tile?.source, 12) };
  if ((kind === "symbol" || kind === "image") && !src) return { ...out, kind: "initials", text: initials };
  if (kind === "symbol" && !src.startsWith("data:image/svg+xml;")) return { ...out, kind: "initials", text: initials };
  if (kind === "image" && src.startsWith("data:image/svg+xml;")) return { ...out, kind: "initials", text: initials };
  if (kind === "emoji" && !out.text) return { ...out, kind: "initials", text: initials };
  return out;
}
function clean(list) {
  return (Array.isArray(list) ? list : []).slice(0, 20).map((item) => ({
    id: text(item?.id, 32),
    name: text(item?.name, 60),
    host: text(item?.host, 253),
    initials: text(item?.initials, 4) || "?",
    hue: Number.isInteger(item?.hue) && item.hue >= 0 && item.hue < 8 ? item.hue : 0,
    unread: text(item?.unread, 3),
    count: Number.isInteger(item?.count) && item.count > 0 ? item.count : 0,
    active: item?.active === true,
    loaded: item?.loaded === true,
    signedOut: item?.signedOut === true,
    shortcut: text(item?.shortcut, 12),
    tile: cleanTile(item?.tile, text(item?.initials, 4) || "?"),
    status: STATUSES.includes(item?.status) ? item.status : "",
    workspace: text(item?.workspace, 80),
  }));
}
// This computer offline: every tile says so at once (main.js follows with
// its own state a moment later).
const offlineNow = () => navigator.onLine === false;
const statusOf = (item) => (offlineNow() ? "offline" : item.status);
// What a screen reader and the tooltip say: name, host, unread, state, shortcut.
function describe(item) {
  const parts = [item.name === item.host || !item.host ? item.name : `${item.name} – ${item.host}`];
  if (item.workspace && item.workspace !== item.name) parts[0] += ` (${item.workspace})`;
  if (item.count) parts.push(t("rail.unread", item.count));
  const status = statusOf(item);
  if (status) parts.push(t(`tile.status.${status}`));
  if (item.signedOut) parts.push(t("rail.signedOut"));
  else if (!item.loaded) parts.push(t("rail.asleep"));
  return parts.join(", ");
}
// The tile's face: initials or an emoji as text, a symbol or an image as an
// <img> (no remote address ever: data URLs only). Its colour through a
// custom property – no style attribute (the CSP).
function face(item) {
  const tile = document.createElement("span");
  tile.className = `tile kind-${item.tile.kind}`;
  if (item.tile.color) {
    tile.classList.add("has-color");
    tile.style.setProperty("--tile-color", item.tile.color);
  }
  if (item.tile.kind === "symbol" || item.tile.kind === "image") {
    const img = document.createElement("img");
    img.alt = "";
    img.draggable = false;
    img.src = item.tile.src;
    tile.append(img);
  } else tile.textContent = item.tile.text;
  return tile;
}
// The dot by the badge: offline (grey ring), in a call (green), do not
// disturb (a moon). Always there, hidden when none: nothing moves.
function dot(item) {
  const status = statusOf(item);
  const node = document.createElement("span");
  node.className = `dot${status ? ` dot-${status}` : ""}`;
  node.setAttribute("aria-hidden", "true");
  if (status === "dnd") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M10.6 2.4a5.8 5.8 0 1 0 3 9.9A6.3 6.3 0 0 1 10.6 2.4Z");
    svg.append(path);
    node.append(svg);
  }
  return node;
}
function render() {
  const focused = document.activeElement?.dataset?.id;
  const focusVisible = document.activeElement?.matches(":focus-visible");
  list.replaceChildren();
  items.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `rail-item hue-${item.hue} ink-${item.tile.ink}`;
    button.classList.toggle("active", item.active);
    button.classList.toggle("asleep", !item.loaded);
    button.classList.toggle("signed-out", item.signedOut);
    button.dataset.id = item.id;
    button.dataset.index = String(index);
    button.draggable = true;
    if (item.active) button.setAttribute("aria-current", "page");
    const label = describe(item);
    button.setAttribute("aria-label", label);
    button.title = item.shortcut ? `${label} (${item.shortcut})` : label;
    button.dataset.tile = item.tile.kind;
    button.dataset.status = statusOf(item);
    button.append(face(item), dot(item));
    if (item.unread) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = item.unread;
      button.append(badge);
    }
    button.addEventListener("click", () => void bridge.select(item.id));
    button.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      void bridge.menu(item.id);
    });
    // Alt+↑ / Alt+↓ moves the profile (the keyboard's drag).
    button.addEventListener("keydown", (event) => {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        return void bridge.menu(item.id);
      }
      if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        const to = index + (event.key === "ArrowUp" ? -1 : 1);
        if (to >= 0 && to < items.length) void bridge.reorder(item.id, to);
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        const buttons = [...list.querySelectorAll(".rail-item")];
        buttons[(index + (event.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    });
    button.addEventListener("dragstart", (event) => {
      dragging = item.id;
      button.classList.add("dragging");
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", item.id);
    });
    button.addEventListener("dragend", () => {
      dragging = null;
      for (const node of list.querySelectorAll(".dragging, .drop-before, .drop-after")) node.classList.remove("dragging", "drop-before", "drop-after");
    });
    button.addEventListener("dragover", (event) => {
      if (!dragging || dragging === item.id) return;
      event.preventDefault();
      const box = button.getBoundingClientRect();
      const before = event.clientY < box.top + box.height / 2;
      button.classList.toggle("drop-before", before);
      button.classList.toggle("drop-after", !before);
    });
    button.addEventListener("dragleave", () => button.classList.remove("drop-before", "drop-after"));
    button.addEventListener("drop", (event) => {
      if (!dragging || dragging === item.id) return;
      event.preventDefault();
      const box = button.getBoundingClientRect();
      const before = event.clientY < box.top + box.height / 2;
      const from = items.findIndex((i) => i.id === dragging);
      // The index in the list without the dragged one.
      let to = index + (before ? 0 : 1);
      if (from < to) to -= 1;
      void bridge.reorder(dragging, to);
    });
    list.append(button);
  });
  if (focused) list.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ focusVisible });
}
function show(next) {
  items = clean(next);
  render();
}
bridge.onState(show);
bridge.onFocus(() => (list.querySelector(".rail-item.active") || add).focus({ focusVisible: true }));
void bridge.items().then(show);
// Connection lost or back: the dots at once, then main.js's own state.
for (const event of ["online", "offline"])
  window.addEventListener(event, () => {
    render();
    void bridge.items().then(show);
  });
