// The screen picker of a call (screen-picker.js, flowplan#955): the screens
// and windows with a preview; one is chosen, Share hands its id back,
// Cancel or Esc nothing. Arrow keys move the choice, Enter shares.
const desktop = window.flowplanDesktop;
let chosen = null;
const share = document.getElementById("share");
const done = (id) => void desktop.picker.done(id);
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
desktop.picker.onSources((sources) => {
  const list = Array.isArray(sources) ? sources : [];
  for (const kind of ["screens", "windows"]) {
    const grid = document.getElementById(kind);
    grid.textContent = "";
    for (const source of list.filter((s) => (kind === "screens" ? s.kind === "screen" : s.kind === "window"))) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "picker-card";
      card.dataset.id = source.id;
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", "false");
      const img = document.createElement("img");
      img.alt = "";
      if (typeof source.thumbnail === "string" && source.thumbnail.startsWith("data:image/")) img.src = source.thumbnail;
      const name = document.createElement("span");
      name.textContent = source.name || window.flowplanStrings.t("picker.screen");
      // Long window titles end in "…" – the whole one as a tooltip.
      name.title = name.textContent;
      card.append(img, name);
      card.addEventListener("click", () => choose(source.id));
      card.addEventListener("dblclick", () => done(source.id));
      grid.append(card);
    }
  }
  document.getElementById("windows-section").hidden = !list.some((s) => s.kind === "window");
  const first = list[0];
  if (first) choose(first.id);
  document.querySelector(".picker-card.chosen")?.focus();
});
share.addEventListener("click", () => chosen && done(chosen));
document.getElementById("cancel").addEventListener("click", () => done(null));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") return done(null);
  if (event.key === "Enter" && chosen) return done(chosen);
  if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) return;
  const cards = [...document.querySelectorAll(".picker-card")];
  const at = cards.findIndex((c) => c.dataset.id === chosen);
  const next = cards[Math.max(0, Math.min(cards.length - 1, at + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1)))];
  if (next) {
    choose(next.dataset.id);
    next.focus();
    event.preventDefault();
  }
});
