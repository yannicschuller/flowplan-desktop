// The start window of an update (updates.js): the Flowplan mark and one
// short line – "Wird aktualisiert …" while an update that was downloaded
// earlier installs, "Startet …" while the new version opens. The page has
// no bridge: both texts come in its address, the phase as its fragment.
const params = new URLSearchParams(location.search);
const lang = params.get("lang") || "en";
document.documentElement.lang = lang === "zh" ? "zh-Hans" : lang === "pt" ? "pt-PT" : lang;
const text = document.getElementById("text");
function show() {
  const line = params.get(location.hash === "#starting" ? "starting" : "updating") || "";
  text.textContent = line;
  document.title = line ? `Flowplan – ${line}` : "Flowplan";
}
show();
window.addEventListener("hashchange", show);
