const { t } = window.flowplanStrings;
const params = new URLSearchParams(location.search);
const server = params.get("server");
if (server)
  document.getElementById("detail").textContent = t("offline.detail", server, params.get("error") || t("offline.unknownError"));
// Trying again, the mark's layers flow until the instance's page (or this
// page, anew) is there (flowplan#851).
const retry = () => {
  document.getElementById("mark").classList.add("flow");
  window.flowplanDesktop.retry();
};
document.getElementById("retry").addEventListener("click", retry);
// Another profile, or another address, from here too.
document.getElementById("profiles").addEventListener("click", () => window.flowplanDesktop.showProfiles());
// Try again by itself when the connection comes back.
window.addEventListener("online", retry);
