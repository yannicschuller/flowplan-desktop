// The keyboard's place where a page draws a list anew or switches a button
// off for a moment: both take the focused control away, and the next Tab
// would start at the top of the page.
// Text fields with what was typed in the one before, not as it is saved
// (trimmed there) and maybe not finished.
const typing = new WeakSet();
window.flowplanFocus = {
  // Draws a list whose rows have a data-id, and focuses the same control of
  // the same row again, the caret where it was. The row went: the first
  // control of the one in its place, or `fallback`.
  keep(list, draw, fallback = null) {
    const active = document.activeElement;
    const rows = () => [...list.querySelectorAll("[data-id]")];
    const controls = (row) => [...(row?.querySelectorAll("input, select, button") || [])];
    const row = list.contains(active) ? active.closest("[data-id]") : null;
    const at = rows().indexOf(row);
    const control = controls(row).indexOf(active);
    const caret = control >= 0 && active.type === "text" ? [active.selectionStart, active.selectionEnd] : null;
    // Taken away while someone types in it, a field says "change" (and is
    // saved): the new one goes on with that text, not with the one before,
    // also when the answer to that draws the list again.
    let typed = typing.has(active) ? active.value : null;
    const changed = () => (typed = active.value);
    if (caret) active.addEventListener("change", changed);
    draw();
    if (control < 0) return;
    active.removeEventListener("change", changed);
    const same = rows().find((r) => r.dataset.id === row.dataset.id);
    const next = (same ? controls(same)[control] : controls(rows()[Math.min(at, rows().length - 1)])[0]) || fallback;
    next?.focus();
    if (!same || !caret || next?.type !== "text") return;
    if (typed !== null) {
      next.value = typed;
      typing.add(next);
      next.addEventListener("change", () => typing.delete(next), { once: true });
    }
    next.setSelectionRange(...caret);
  },
  // Before a button goes off while something runs; what it returns brings
  // the focus back afterwards, unless it is somewhere else by then.
  hold() {
    const active = document.activeElement;
    return () => {
      if (document.activeElement === document.body) active.focus();
    };
  },
};
