// The mover's window (data-mover.js, #7): where from, where to and how far
// the copy is, sent by the main process with every word already in the
// person's language; Cancel asks the main process to stop and undo.
const $ = (id) => document.getElementById(id);
const bridge = window.flowplanMove;

function render(view) {
  if (!view || typeof view !== "object") return;
  document.documentElement.lang = String(view.lang || "en");
  document.title = String(view.title || "Flowplan");
  $("title").textContent = String(view.title || "");
  $("from-label").textContent = String(view.fromLabel || "");
  $("from").textContent = String(view.from || "");
  $("to-label").textContent = String(view.toLabel || "");
  $("to").textContent = String(view.to || "");
  $("status").textContent = String(view.status || "");
  $("hint").textContent = String(view.hint || "");
  const bar = $("bar");
  // Without a value the bar shows that something happens (counting).
  if (typeof view.fraction === "number" && Number.isFinite(view.fraction)) bar.value = Math.max(0, Math.min(1, view.fraction));
  else bar.removeAttribute("value");
  const cancel = $("cancel");
  cancel.textContent = String(view.cancel || "");
  cancel.disabled = view.canCancel !== true;
}

$("cancel").addEventListener("click", () => {
  $("cancel").disabled = true;
  bridge?.cancel();
});
bridge?.onProgress(render);
