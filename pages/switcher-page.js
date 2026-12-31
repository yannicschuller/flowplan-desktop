// The search window (desk.js, #10): typing searches every profile's
// instance (debounced, the newest answer wins), ↑/↓ choose, Enter opens in
// the main window, ⌘/Ctrl+Enter in a window of its own, Esc closes. A ">"
// first lists the commands only.
const { t } = window.flowplanStrings;
const pageIcons = window.flowplanPageIcons;
const desktop = window.flowplanDesktop;
const $ = (id) => document.getElementById(id);
const input = $("query");
const list = $("results");
const mac = desktop.platform === "darwin";
let items = [];
let selected = 0;
let asked = 0;
let timer = null;

$("key-window").textContent = mac ? "⌘↵" : "Ctrl+↵";

const KIND_ICON = {
  document: "M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20zM14 3.5V8h4",
  database: "M4 5.5h16v13H4zM4 10h16M4 14.5h16M10 5.5v13",
  whiteboard: "M3.5 5h17v11h-17zM9 20l3-4 3 4",
  row: "M4 7h16M4 12h16M4 17h10",
  task: "M5 12.5l4 4 10-10",
  command: "M9 6 4 12l5 6M15 6l5 6-5 6",
};
function icon(kind) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", KIND_ICON[kind] || KIND_ICON.document);
  svg.append(path);
  return svg;
}
// A page's own icon (page-icons.js): an emoji as text, a symbol as a CSS
// mask of the app's own file (a fixed class, never markup), an uploaded
// image as a checked data: URL from the main process – the kind's default
// until it is there. Always in the same box.
const DATA_IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
function symbol(plan) {
  const node = document.createElement("span");
  node.className = ["page-icon", pageIcons.symbolClass(plan), pageIcons.colorClass(plan.color)].filter(Boolean).join(" ");
  node.setAttribute("aria-hidden", "true");
  return node;
}
function pageIcon(item) {
  const plan = pageIcons.cleanPlan(item.icon);
  if (!plan) return icon(item.kind);
  if (plan.type === "emoji") return element("span", { className: "switcher-emoji", textContent: plan.text });
  if (plan.type === "symbol") return symbol(plan);
  const box = element("span", { className: "switcher-image" }, [symbol(plan.fallback)]);
  void desktop.switcher
    .image(item.ref)
    .then((src) => {
      if (typeof src !== "string" || !DATA_IMAGE.test(src)) return;
      const img = element("img", { alt: "", draggable: false, src });
      img.addEventListener("load", () => box.replaceChildren(img), { once: true });
    })
    .catch(() => {});
  return box;
}
function element(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const kindLabel = (item) => (item.kind === "command" ? t("switcher.kind.command") : t(`switcher.kind.${item.kind}`));

// `none`: what is said where there is nothing to pick.
function render(none) {
  list.replaceChildren(
    ...items.map((item, i) => {
      const title = item.kind === "command" && item.id === "search-web" ? t("switcher.cmd.searchWeb", item.title) : item.title || t("switcher.untitled");
      const meta = [item.parent, item.due ? (item.overdue ? t("switcher.overdue") : t("switcher.dueToday")) : "", item.profile].filter(Boolean).join(" · ");
      const row = element("li", { id: `r${i}`, className: `switcher-item kind-${item.kind}${item.overdue ? " overdue" : ""}` }, [
        element("span", { className: "switcher-icon" }, [pageIcon(item)]),
        element("span", { className: "switcher-text" }, [element("strong", { textContent: title }), meta || item.snippet ? element("small", { textContent: meta || item.snippet }) : ""]),
        element("span", { className: "switcher-kind", textContent: kindLabel(item) }),
      ]);
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(i === selected));
      row.addEventListener("mousemove", () => {
        if (selected !== i) select(i);
      });
      row.addEventListener("click", (event) => open(i, event.metaKey || event.ctrlKey));
      return row;
    }),
  );
  input.setAttribute("aria-expanded", String(items.length > 0));
  input.setAttribute("aria-activedescendant", items.length ? `r${selected}` : "");
  $("empty").textContent = items.length ? "" : none;
}
function select(i) {
  selected = Math.max(0, Math.min(items.length - 1, i));
  for (const [n, row] of [...list.children].entries()) row.setAttribute("aria-selected", String(n === selected));
  list.children[selected]?.scrollIntoView({ block: "nearest" });
  input.setAttribute("aria-activedescendant", items.length ? `r${selected}` : "");
}
async function run() {
  const mine = ++asked;
  $("busy").hidden = false;
  try {
    const answer = await desktop.switcher.search(input.value);
    if (mine !== asked) return;
    items = answer.items;
    selected = 0;
    const problems = answer.problems || [];
    $("problems").textContent = problems.map((p) => t(p.kind === "signed-out" ? "switcher.signedOut" : p.kind === "offline" ? "switcher.offline" : "switcher.unavailable", p.profile)).join(" · ");
    render(t(input.value.trim() ? "switcher.nothing" : "switcher.start"));
  } catch {
    if (mine !== asked) return;
    // The hits of an earlier search go: Enter would open one of them.
    items = [];
    $("problems").textContent = "";
    render(t("switcher.failed"));
  } finally {
    if (mine === asked) $("busy").hidden = true;
  }
}
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void run();
  }, input.value.trim() ? 140 : 0);
}
function open(i, newWindow = false) {
  const item = items[i];
  if (!item) return;
  void desktop.switcher.open(item.ref, newWindow && item.kind !== "command");
}
input.addEventListener("input", schedule);
input.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "ArrowDown" || (event.key === "n" && event.ctrlKey)) {
    event.preventDefault();
    select(selected + 1);
  } else if (event.key === "ArrowUp" || (event.key === "p" && event.ctrlKey)) {
    event.preventDefault();
    select(selected - 1);
  } else if (event.key === "Home" && items.length && !input.value) {
    select(0);
  } else if (event.key === "Enter") {
    event.preventDefault();
    const newWindow = mac ? event.metaKey : event.ctrlKey;
    // Typed and Enter at once: the answer to what was typed first, then its top hit.
    if (timer || !$("busy").hidden) {
      clearTimeout(timer);
      timer = null;
      return void run().then(() => open(selected, newWindow));
    }
    open(selected, newWindow);
  } else if (event.key === "Escape") {
    event.preventDefault();
    if (input.value) {
      input.value = "";
      schedule();
    } else void desktop.switcher.close();
  }
});
// Shown again: the last text selected, the list fresh.
desktop.switcher.onShown(() => {
  input.focus();
  input.select();
  schedule();
});
input.focus();
schedule();
