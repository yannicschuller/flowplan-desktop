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
  $("copy").textContent = model.copy;
  $("copy").title = model.copyHint;
  $("copy").dataset.copied = model.copied;
  document.body.classList.toggle("beta", model.beta === true);
  fit();
}
for (const button of links) button.addEventListener("click", () => void desktop.about.open(button.dataset.id));
$("copy").addEventListener("click", async () => {
  const done = await desktop.about.copy().catch(() => false);
  if (!done) return;
  clearTimeout(copiedTimer);
  $("copied").textContent = $("copy").dataset.copied || "";
  copiedTimer = setTimeout(() => ($("copied").textContent = ""), 2000);
});
desktop.about
  .info()
  .then((model) => {
    render(model);
    return desktop.about.server();
  })
  .then(render)
  .catch(() => {});
