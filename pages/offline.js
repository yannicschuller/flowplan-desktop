const { t } = window.flowplanStrings;
const params = new URLSearchParams(location.search);
const server = params.get("server");
const error = params.get("error") || t("offline.unknownError");
// The address answered, but not Flowplan: the reverse proxy's 502, 503 or 504
// while the instance starts anew, e.g. during an update.
if (server && /^HTTP 5\d\d$/.test(error)) {
  document.title = t("offline.restartTitle");
  document.querySelector("h1").textContent = t("offline.restartHeading");
  document.getElementById("detail").textContent = t("offline.restartDetail", server, error);
} else if (server) document.getElementById("detail").textContent = t("offline.detail", server, error);
// Trying again, the page says so and the mark's layers flow until the
// instance's page (or this page, anew) is there (flowplan#851).
const button = document.getElementById("retry"),
  mark = document.getElementById("mark"),
  waiting = document.getElementById("waiting");
const retry = async (pressed = false) => {
  waiting.textContent = t("offline.retrying");
  mark.classList.add("flow");
  if ((await window.flowplanDesktop.retry(pressed)) !== false) return;
  // Nothing loads (the certificate declined once more): as before.
  waiting.textContent = t("offline.waiting");
  mark.classList.remove("flow");
};
button.addEventListener("click", () => retry(true));
// This page anew, "Erneut versuchen" did not help: said, and the button still
// has the focus.
if (params.get("again")) {
  waiting.textContent = `${t("offline.stillNot")} ${t("offline.waiting")}`;
  button.focus();
}
// Another profile, or another address, from here too.
document.getElementById("profiles").addEventListener("click", () => window.flowplanDesktop.showProfiles());
// Try again by itself when the connection comes back.
window.addEventListener("online", () => retry());
// "Reload" (⌘R, Ctrl+R) means the instance, not this page again.
if (performance.getEntriesByType("navigation")[0]?.type === "reload") retry();
// And without anyone pressing anything: once Flowplan answers its health
// check. Only while the page is seen; one question at a time.
let asking = false;
const look = async () => {
  if (asking || document.hidden) return;
  asking = true;
  try {
    if (await window.flowplanDesktop.instanceUp()) retry();
  } catch {
  } finally {
    asking = false;
  }
};
setInterval(look, 4000);
document.addEventListener("visibilitychange", look);
