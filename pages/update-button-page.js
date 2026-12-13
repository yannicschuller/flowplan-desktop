// The green "Update" button in the top right corner of the window
// (updates.js): there once an update is ready (a click restarts and
// installs) or a new version is there to download by hand (a click opens
// the download). Its tooltip names the version. In its place, after a check
// someone asked for, the pill (updates.js pill()): "Suche nach Updates …"
// with a spinner (a still "…" with reduced motion), the answer with a check
// mark, the download's percentage, a version to download with its link, or
// no connection with "Erneut" – read out (role=status), faded out when it
// goes. It shows what updates.js sends and never takes the focus by itself;
// after a click the main process gives the focus back to the page. The view
// is as wide as what it shows: the page tells the main process.
const desktop = window.flowplanDesktop;
const button = document.getElementById("update");
const pillBox = document.getElementById("pill");
const pillText = document.getElementById("pill-text");
const pillAction = document.getElementById("pill-action");
const pillDismiss = document.getElementById("pill-dismiss");
const still = window.matchMedia("(prefers-reduced-motion: reduce)");
let leaving = null;

// The width the view needs: the pill's, else the button's, else nothing.
function report() {
  const shown = !pillBox.hidden ? pillBox : !button.hidden ? button : null;
  void desktop.update.size?.(shown ? shown.getBoundingClientRect().width : 0);
}
function renderButton(view) {
  button.hidden = !view;
  if (!view) return;
  button.title = view.tooltip || "";
  button.setAttribute("aria-label", view.tooltip || view.label || "");
  button.dataset.action = view.action === "download" ? "download" : "restart";
}
function renderPill(view) {
  clearTimeout(leaving);
  if (!view) {
    if (pillBox.hidden) return;
    // Faded out first, then the button (if any) takes its place.
    pillBox.classList.add("leaving");
    leaving = setTimeout(
      () => {
        pillBox.hidden = true;
        pillBox.classList.remove("leaving");
        button.hidden = !lastButton;
        report();
      },
      still.matches ? 0 : 220,
    );
    return;
  }
  pillBox.classList.remove("leaving");
  pillBox.hidden = false;
  pillBox.dataset.kind = view.kind || "";
  pillText.textContent = view.text || "";
  pillAction.hidden = !view.action;
  if (view.action) {
    pillAction.textContent = view.action.label || "";
    pillAction.dataset.id = view.action.id;
  }
  pillDismiss.hidden = !view.dismiss;
  if (view.dismiss) {
    pillDismiss.title = view.dismiss;
    pillDismiss.setAttribute("aria-label", view.dismiss);
  }
}
let lastButton = null;
function render(content) {
  lastButton = content?.button || null;
  renderButton(lastButton);
  renderPill(content?.pill || null);
  // While the pill is there, it stands in the button's place.
  if (!pillBox.hidden) button.hidden = true;
  report();
}
button.addEventListener("click", () => void desktop.update.act("update"));
pillAction.addEventListener("click", () => void desktop.update.act(pillAction.dataset.id === "retry" ? "retry" : "update"));
pillDismiss.addEventListener("click", () => void desktop.update.act("dismiss"));
desktop.update.onState(render);
desktop.update.state().then(render);
