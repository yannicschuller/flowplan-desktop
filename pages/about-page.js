// "Über Flowplan" (about.js): shows what the main process sends – as text
// only – and asks it for the rest: the instance's version, a link by its
// id, the details to the clipboard. The window is as high as the page.
const desktop = window.flowplanDesktop;
const $ = (id) => document.getElementById(id);
const links = [...document.querySelectorAll(".about-link")];
let copiedTimer = null;

function fit() {
  void desktop.about.size(Math.ceil(document.documentElement.getBoundingClientRect().height));
}
function render(model) {
  if (!model) return;
  $("version").textContent = model.version;
  $("instance").textContent = model.instance;
  $("others").textContent = model.others || "";
  $("others").hidden = !model.others;
  $("copyright").textContent = model.copyright;
  for (const button of links) {
    const link = (model.links || []).find((l) => l.id === button.dataset.id);
    button.textContent = link ? link.label : "";
    button.hidden = !link;
  }
  $("copy-rest").textContent = model.copy;
  $("copy-done").textContent = model.copied;
  $("copy").title = model.copyHint;
  if (!copiedTimer) $("copy").setAttribute("aria-label", model.copy);
  document.body.classList.toggle("beta", model.beta === true);
  fit();
}
// The button turns green with a check mark (style.css); what it says is read out.
function showCopied(on) {
  const copied = $("copy-done").textContent;
  $("copy").toggleAttribute("data-copied", on);
  $("copy").setAttribute("aria-label", on ? copied : $("copy-rest").textContent);
  $("copied").textContent = on ? copied : "";
}
for (const button of links) button.addEventListener("click", () => void desktop.about.open(button.dataset.id));
$("copy").addEventListener("click", async () => {
  const done = await desktop.about.copy().catch(() => false);
  if (!done) return;
  clearTimeout(copiedTimer);
  showCopied(true);
  copiedTimer = setTimeout(() => {
    copiedTimer = null;
    showCopied(false);
  }, 2000);
});
desktop.about
  .info()
  .then((model) => {
    render(model);
    return desktop.about.server();
  })
  .then(render)
  .catch(() => {});
