// F6 and Shift+F6, as in browsers: the keyboard goes round the parts of a
// window that are views of their own – the page, the quick capture hint,
// the update button, "Was ist neu?" and the instance rail. Tab stays inside
// one view, so without this key only the mouse reaches the others. A window
// that is its page alone leaves the key to the page.
const isPaneKey = (input) => input?.type === "keyDown" && input.key === "F6" && !input.control && !input.meta && !input.alt;

// `panes`: [{ contents, focus() }] in the order of the key, the page first;
// the one after (`back`: before) the one with the keyboard.
function nextPane(panes, contents, back = false) {
  const at = panes.findIndex((pane) => pane.contents === contents);
  if (at < 0 || panes.length < 2) return null;
  return panes[(at + (back ? -1 : 1) + panes.length) % panes.length];
}

// panesOf(contents): the panes of the window this one is in, or [].
function setupPanes({ app, panesOf }) {
  app.on("web-contents-created", (_event, contents) =>
    contents.on("before-input-event", (event, input) => {
      if (!isPaneKey(input)) return;
      const next = nextPane(panesOf(contents), contents, input.shift);
      if (!next) return;
      event.preventDefault();
      if (!input.isAutoRepeat) next.focus();
    }),
  );
}

module.exports = { isPaneKey, nextPane, setupPanes };
