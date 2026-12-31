// The green "Update" button in the top right corner of the window
// (updates.js): there once an update is ready (a click restarts and
// installs) or a new version is there to download by hand (a click opens
// the download). Its tooltip names the version. In its place, after a check
// someone asked for, the pill (updates.js pill()): "Suche nach Updates …"
// with a spinner (a still "…" with reduced motion), the answer with a check
// mark, a version to download with its link, or no connection with
// "Erneut" – read out (role=status), faded out when it goes. The download
// is no text pill but the button's 32 px with a ring filling around the
// arrow (role=progressbar, the percentage in its tooltip and label), which
// becomes the green button once the update is ready. It shows what
// updates.js sends and never takes the focus by itself (F6 brings it,
// window-panes.js); after a click the
// main process gives the focus back to the page. The view is as wide as
// what it shows: the page tells the main process, which leaves the page as
// much room in its top bar (insetRight).
//
// The tip (updates.js tip()): under the ring or the button, on hover and on
// keyboard focus – the download's progress ("Flowplan 1.5.2 wird geladen",
// "42 % – 18 von 43 MB" and a bar), or what a click on the button does
// ("Wird beim Neustart installiert …"). A click or tap on the ring keeps it
// open; another click, Escape (the focus back to the page) or a click
// elsewhere closes it. A click on the button keeps its action (restart,
// download). While it is open the page tells the main process its size and
// the view grows over the page (the page's room stays the button's).
const desktop = window.flowplanDesktop;
const button = document.getElementById("update");
const pillBox = document.getElementById("pill");
const pillText = document.getElementById("pill-text");
const pillAction = document.getElementById("pill-action");
const pillDismiss = document.getElementById("pill-dismiss");
const ring = document.getElementById("ring");
const ringFill = document.getElementById("ring-fill");
const tipBox = document.getElementById("tip");
const tipTitle = document.getElementById("tip-title");
const tipDetail = document.getElementById("tip-detail");
const tipBar = document.getElementById("tip-bar");
const still = window.matchMedia("(prefers-reduced-motion: reduce)");
let leaving = null;

// The width the view needs: the pill's, the ring's, else the button's, else
// nothing; with the tip open also the tip's size, measured from the view's
// right edge and top (the row above it and the shadow's room included).
const TIP_ROOM = 8;
let lastReport = "";
let resizedAt = 0;
function report() {
  const shown = [pillBox, ring, button].find((element) => !element.hidden) || null;
  const width = shown ? shown.getBoundingClientRect().width : 0;
  let size = null;
  if (shown && !tipBox.hidden) {
    const box = tipBox.getBoundingClientRect();
    size = { width: Math.ceil(Math.max(width, document.documentElement.clientWidth - box.left)), height: Math.ceil(box.bottom + TIP_ROOM) };
  }
  // Only a change goes to the window: each new size moves the view, and
  // Chromium then tells the page the pointer left it although it did not
  // (the download's progress renders several times a second).
  const sent = JSON.stringify([width, size]);
  if (sent === lastReport) return;
  lastReport = sent;
  resizedAt = performance.now();
  void desktop.update.size?.(width, size);
}

// ---- The tip ----
let tipView = null;
let pinned = false;
let opening = null;
let closing = null;
// What the tip stands under: the ring, else the button.
const anchor = () => (!ring.hidden ? ring : !button.hidden ? button : null);
function renderTip(view) {
  tipView = view && typeof view === "object" ? view : null;
  if (!tipView) return closeTip(false);
  tipTitle.textContent = tipView.title || "";
  tipDetail.textContent = tipView.detail || "";
  const percent = Number(tipView.percent);
  tipBar.hidden = !Number.isFinite(percent);
  if (!tipBar.hidden) tipBar.value = Math.max(0, Math.min(100, percent));
}
function openTip(pin = false) {
  clearTimeout(opening);
  clearTimeout(closing);
  if (!tipView || !anchor()) return;
  pinned = pinned || pin;
  if (!tipBox.hidden) return;
  tipBox.hidden = false;
  report();
}
function closeTip(send = true) {
  clearTimeout(opening);
  clearTimeout(closing);
  settle();
  pinned = false;
  if (tipBox.hidden) return;
  tipBox.hidden = true;
  if (send) report();
}
// Hover: a short wait before it opens, a shorter one before it goes (the
// pointer may cross into the tip).
function hoverIn() {
  clearTimeout(closing);
  settle();
  if (tipBox.hidden) opening = setTimeout(() => openTip(false), 250);
}
// Right after the view changed its size a "pointer left" says nothing:
// the next move decides (inside the ring, the button or the tip: it stays),
// and without one the tip goes after a while.
const RESIZE_GRACE = 400;
let unsure = null;
const inside = (x, y) =>
  [ring, button, tipBox].some((element) => {
    if (element.hidden) return false;
    const r = element.getBoundingClientRect();
    return x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4;
  });
function settle() {
  clearTimeout(unsure);
  unsure = null;
}
document.addEventListener("pointermove", (event) => {
  if (!unsure) return;
  settle();
  if (!inside(event.clientX, event.clientY)) hoverOut();
});
function hoverOut() {
  clearTimeout(opening);
  if (pinned || tipBox.hidden) return;
  if (performance.now() - resizedAt < RESIZE_GRACE) {
    settle();
    unsure = setTimeout(() => {
      unsure = null;
      hoverOut();
    }, 3000);
    return;
  }
  closing = setTimeout(() => {
    // Kept while the keyboard is on the ring or the button.
    if (!pinned && !document.querySelector("#ring:focus-visible, #update:focus-visible")) closeTip();
  }, 200);
}
for (const element of [ring, button]) {
  element.addEventListener("pointerenter", hoverIn);
  element.addEventListener("pointerleave", hoverOut);
  // Keyboard focus shows it too (not the focus of a press: the click decides).
  element.addEventListener("focus", () => element.matches(":focus-visible") && openTip(false));
  element.addEventListener("blur", () => !pinned && closeTip());
}
tipBox.addEventListener("pointerenter", () => {
  clearTimeout(closing);
  settle();
});
tipBox.addEventListener("pointerleave", hoverOut);
// A click or tap on the ring: open and keep it; again: closed.
function toggleTip() {
  if (pinned) return closeTip();
  openTip(true);
}
ring.addEventListener("click", toggleTip);
ring.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  toggleTip();
});
// Escape closes it and hands the keyboard back to the page.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || tipBox.hidden) return;
  event.preventDefault();
  closeTip();
  void desktop.update.act("page");
});
// A press on the view's empty part (over the page while the tip is open),
// or anywhere outside the view: closed.
document.addEventListener("pointerdown", (event) => {
  if (!tipBox.hidden && !event.target.closest?.("#tip, #ring, #update")) closeTip();
});
window.addEventListener("blur", () => closeTip());

function renderButton(view) {
  button.hidden = !view;
  if (!view) return;
  // The tip says it; a tooltip of the system's on top of it would say it twice.
  button.title = tipView ? "" : view.tooltip || "";
  button.setAttribute("aria-label", view.tooltip || view.label || "");
  button.dataset.action = view.action === "download" ? "download" : "restart";
}
// The download: the ring fills up to its percentage, said in the tooltip.
function renderRing(view) {
  ring.hidden = !view;
  if (!view) return;
  const percent = Math.max(0, Math.min(100, Math.round(Number(view.percent) || 0)));
  ringFill.setAttribute("stroke-dashoffset", String(100 - percent));
  ring.setAttribute("aria-valuenow", String(percent));
  ring.setAttribute("aria-label", view.text || "");
  ring.title = tipView ? "" : view.text || "";
  if (tipView?.detail) ring.setAttribute("aria-valuetext", tipView.detail);
  else ring.removeAttribute("aria-valuetext");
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
        button.hidden = !lastButton || !ring.hidden;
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
  const pill = content?.pill || null;
  const compact = !!pill?.compact;
  renderTip(content?.tip || null);
  // The ring takes the button's place at once (same size, no fade); a text
  // pill before it goes without one.
  if (compact) {
    clearTimeout(leaving);
    pillBox.hidden = true;
    pillBox.classList.remove("leaving");
  }
  renderButton(lastButton);
  renderRing(compact ? pill : null);
  renderPill(compact ? null : pill);
  // While the pill or the ring is there, it stands in the button's place.
  if (!pillBox.hidden || !ring.hidden) button.hidden = true;
  // A text pill has no tip; the tip goes when what it stood under goes.
  if (!anchor() || !pillBox.hidden) closeTip(false);
  for (const element of [ring, button]) {
    if (tipView && !element.hidden) element.setAttribute("aria-describedby", "tip");
    else element.removeAttribute("aria-describedby");
  }
  report();
}
button.addEventListener("click", () => void desktop.update.act("update"));
pillAction.addEventListener("click", () => void desktop.update.act(pillAction.dataset.id === "retry" ? "retry" : "update"));
pillDismiss.addEventListener("click", () => void desktop.update.act("dismiss"));
// F6 went to this view (window-panes.js): the button, the ring, or the pill's.
desktop.onFocusPane(() => [ring, button, pillAction, pillDismiss].find((element) => element.checkVisibility())?.focus({ focusVisible: true }));
desktop.update.onState(render);
desktop.update.state().then(render);
