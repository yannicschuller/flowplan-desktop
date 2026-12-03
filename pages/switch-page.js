// The picture between two profiles (switch-cover.js): the target profile's
// name on the app's background. Its words come in the address (the page has
// no bridge); #out fades it away. The same picture covers the window at the
// app's start until the instance has drawn (phase "start"): there the mark
// stacks, between two profiles it flows (flowplan#851, pages/style.css).
const params = new URLSearchParams(location.search);
document.documentElement.lang = params.get("lang") === "zh" ? "zh-Hans" : params.get("lang") === "pt" ? "pt-PT" : params.get("lang") || "en";
document.getElementById("name").textContent = params.get("name") || "";
document.getElementById("text").textContent = params.get("text") || "";
document.title = params.get("text") || "Flowplan";
document.body.classList.add(params.get("phase") === "in" ? "in" : "cover");
if (params.get("phase") === "start") document.getElementById("mark").setAttribute("class", "mark stack");
const leave = () => {
  if (location.hash === "#out") document.body.classList.add("out");
};
leave();
window.addEventListener("hashchange", leave);
