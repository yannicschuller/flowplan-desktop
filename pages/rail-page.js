// The instance rail (#12): draws what main.js sends (rail.cleanItems
// shapes it there; checked again here), switches on a click, reorders by
// dragging (or Alt+↑/↓), and asks for the native menu on a right-click.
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
  }));
}
// What a screen reader and the tooltip say: name, host, unread, state, shortcut.
function describe(item) {
  const parts = [item.name === item.host || !item.host ? item.name : `${item.name} – ${item.host}`];
  if (item.count) parts.push(t("rail.unread", item.count));
  if (item.signedOut) parts.push(t("rail.signedOut"));
  else if (!item.loaded) parts.push(t("rail.asleep"));
  return parts.join(", ");
}
function render() {
  const focused = document.activeElement?.dataset?.id;
  list.replaceChildren();
  items.forEach((item, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `rail-item hue-${item.hue}`;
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
    const tile = document.createElement("span");
    tile.className = "tile";
    tile.textContent = item.initials;
    button.append(tile);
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
  if (focused) list.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus();
}
function show(next) {
  items = clean(next);
  render();
}
bridge.onState(show);
void bridge.items().then(show);
