// "Was ist neu?" (#223) after the first start of a new version (updates.js):
// a small card in the corner of the window with the release notes of the
// versions in between – plain text from release-notes.js, put in as text
// nodes only, never as HTML. It shows what updates.js sends and never takes
// the focus by itself; opened from the About window or reached with F6 the
// keyboard is on the notes: the arrows scroll them, Escape closes.
const desktop = window.flowplanDesktop;
const title = document.getElementById("title"),
  detail = document.getElementById("detail"),
  notes = document.getElementById("notes"),
  actions = document.getElementById("actions");

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}
// [{ version, title, sections: [{ key, title, items }] }] → the notes list.
function renderNotes(list) {
  const parts = [];
  for (const release of Array.isArray(list) ? list : []) {
    const block = element("section", "notes-version");
    block.append(element("h3", "", release.title || release.version || ""));
    for (const section of release.sections || []) {
      const part = element("div", `notes-section ${/^[a-z]+$/.test(section.key) ? section.key : "other"}`);
      if (section.title) part.append(element("h4", "", section.title));
      const items = element("ul");
      for (const item of section.items || []) items.append(element("li", "", item));
      part.append(items);
      block.append(part);
    }
    parts.push(block);
  }
  notes.replaceChildren(...parts);
}

function render(view) {
  if (!view) return;
  title.textContent = view.title || "";
  detail.textContent = view.detail || "";
  renderNotes(view.notes);
  actions.replaceChildren(
    ...(view.actions || []).map((action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      button.dataset.action = action.id;
      button.className = action.primary ? "" : "secondary";
      button.addEventListener("click", () => void desktop.update.act(action.id));
      return button;
    }),
  );
}
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void desktop.update.act("close");
});
desktop.onFocusPane(() => notes.focus({ focusVisible: true }));
desktop.update.onState(render);
desktop.update.state().then(render);
