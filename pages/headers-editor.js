// The custom HTTP headers of a profile (flowplan#860) as a small table: rows
// of name and value under their column names, added and removed, checked with the rules of
// custom-headers.js (loaded before this as window.flowplanHeaders). Used by
// the setup ("Erweitert") and "Profile verwalten …". The page never gets a
// saved value: a saved header shows its name and an empty value field –
// left empty, the main process keeps the value ({ name, keep: true }).
window.flowplanHeaderEditor = function headerEditor(container, { names = [] } = {}) {
  const { t } = window.flowplanStrings;
  const rules = window.flowplanHeaders;
  // The column names, shown once there is a row.
  const head = document.createElement("div");
  head.className = "header-head";
  head.setAttribute("aria-hidden", "true");
  for (const key of ["headers.name", "headers.value"]) head.append(Object.assign(document.createElement("span"), { textContent: t(key) }));
  const list = document.createElement("div");
  list.className = "header-rows";
  const add = document.createElement("button");
  add.type = "button";
  add.className = "secondary small-button";
  add.textContent = `+ ${t("headers.add")}`;
  container.replaceChildren(head, list, add);
  let made = 0;

  function row(name = "", saved = false) {
    const item = document.createElement("div");
    item.className = "header-row";
    if (saved) item.dataset.keep = name;
    const nameInput = document.createElement("input");
    nameInput.className = "header-name";
    nameInput.value = name;
    nameInput.maxLength = 64;
    nameInput.autocomplete = "off";
    nameInput.spellcheck = false;
    nameInput.placeholder = t("headers.name");
    nameInput.setAttribute("aria-label", t("headers.name"));
    const valueInput = document.createElement("input");
    valueInput.className = "header-value";
    valueInput.type = "password";
    valueInput.maxLength = 4096;
    valueInput.autocomplete = "off";
    valueInput.spellcheck = false;
    valueInput.placeholder = saved ? t("headers.keep") : t("headers.value");
    valueInput.title = valueInput.placeholder;
    valueInput.setAttribute("aria-label", t("headers.value"));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button header-remove";
    remove.textContent = "×";
    remove.title = t("headers.remove");
    remove.setAttribute("aria-label", `${t("headers.remove")}: ${name || t("headers.name")}`);
    remove.addEventListener("click", () => {
      item.remove();
      update();
    });
    const problem = document.createElement("div");
    problem.className = "error header-problem";
    problem.id = `header-problem-${++made}`;
    problem.setAttribute("role", "alert");
    // Another name is another header: the saved value does not go along.
    nameInput.addEventListener("input", () => {
      remove.setAttribute("aria-label", `${t("headers.remove")}: ${nameInput.value.trim() || t("headers.name")}`);
      if (item.dataset.keep && nameInput.value.trim().toLowerCase() !== item.dataset.keep.toLowerCase()) {
        delete item.dataset.keep;
        valueInput.placeholder = t("headers.value");
      }
    });
    item.append(nameInput, valueInput, remove, problem);
    list.append(item);
    update();
    return item;
  }
  function update() {
    add.disabled = list.children.length >= rules.MAX_HEADERS;
    head.hidden = !list.children.length;
  }
  add.addEventListener("click", () => row().querySelector("input").focus());
  for (const name of names) row(name, true);
  update();

  const rowsOf = () =>
    [...list.children].map((item) => {
      const name = item.querySelector(".header-name").value;
      const value = item.querySelector(".header-value").value;
      return item.dataset.keep && !value.trim() ? { name, keep: true } : { name, value };
    });
  return {
    // What goes to the main process (checked there again).
    rows: rowsOf,
    // Shows what is wrong per row (names only); true when all is fine.
    check() {
      const rows = rowsOf();
      // A kept value is there, the page just does not know it.
      const saved = rows.filter((r) => r.keep).map((r) => ({ name: r.name.trim(), value: "kept" }));
      const { problems } = rules.checkHeaders(rows, saved);
      [...list.children].forEach((item, index) => {
        const problem = problems[index];
        item.querySelector(".header-problem").textContent = problem ? t(`headers.${problem}`, rows[index].name.trim() || "–", rules.MAX_HEADERS) : "";
        // Which of the two it is about: the value, or the name.
        for (const input of item.querySelectorAll("input")) {
          const wrong = !!problem && input.classList.contains(problem.startsWith("value") ? "header-value" : "header-name");
          if (wrong) input.setAttribute("aria-invalid", "true");
          else input.removeAttribute("aria-invalid");
          if (wrong) input.setAttribute("aria-describedby", item.querySelector(".header-problem").id);
          else input.removeAttribute("aria-describedby");
        }
      });
      return !problems.some(Boolean);
    },
    // After check(): to the first field that is wrong.
    focusWrong: () => list.querySelector("[aria-invalid]")?.focus(),
    count: () => rowsOf().filter((r) => r.name.trim()).length,
  };
};
