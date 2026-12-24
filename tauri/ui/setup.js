// The first start: the instance's address, checked by the app (src/main.rs connect).
const de = navigator.language.startsWith("de");
const t = (german, english) => (de ? german : english);
const ERRORS = {
  address: t("Das ist keine https-Adresse.", "This is not an https address."),
  redirect: t("Diese Adresse leitet weiter. Gib die Zieladresse ein.", "This address redirects. Enter the address it leads to."),
  proxy: t("Vor dieser Adresse verlangt etwas eine Anmeldung.", "Something in front of this address asks for a sign-in."),
  "not-flowplan": t("Unter dieser Adresse antwortet kein Flowplan.", "There is no Flowplan at this address."),
};
const $ = (id) => document.getElementById(id);
document.documentElement.lang = de ? "de" : "en";
$("label").textContent = t("Adresse deiner Flowplan-Instanz", "Address of your Flowplan instance");
$("submit").textContent = t("Verbinden", "Connect");
$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("submit").disabled = true;
  $("message").textContent = "";
  try {
    await window.__TAURI_INTERNALS__.invoke("connect", { address: $("address").value });
  } catch (error) {
    $("message").textContent = ERRORS[error] || t(`Nicht erreichbar (${error}).`, `Not reachable (${error}).`);
    $("submit").disabled = false;
  }
});
