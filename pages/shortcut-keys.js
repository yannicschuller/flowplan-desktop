// A pressed key combination as an Electron accelerator (settings, the
// setup step): the key with at least one modifier, Shift alone is none.
(function () {
  const KEYS = { Space: "Space", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Minus: "-", Equal: "=", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Backquote: "`" };
  function acceleratorOf(event, mac) {
    let key = null;
    if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
    else if (/^Digit[0-9]$/.test(event.code)) key = event.code.slice(5);
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(event.code)) key = event.code;
    else key = KEYS[event.code] || null;
    if (!key) return null;
    const mods = [];
    if (mac ? event.metaKey : event.ctrlKey) mods.push("CommandOrControl");
    if (mac && event.ctrlKey) mods.push("Control");
    if (!mac && event.metaKey) mods.push("Super");
    if (event.altKey) mods.push("Alt");
    if (event.shiftKey) mods.push("Shift");
    if (!mods.length || (mods.length === 1 && mods[0] === "Shift")) return null;
    return [...mods, key].join("+");
  }
  // Recording through the main process (shortcut-recording.js): the keys
  // arrive there before the menu and the page; one recording at a time.
  // start({ input, onValue, onEnd }) → a function that cancels it.
  let active = null;
  function start({ input, onValue, onEnd }) {
    const desktop = window.flowplanDesktop;
    if (active) active.end();
    const session = {
      end() {
        if (active !== session) return;
        active = null;
        void desktop.settings.record(false).catch(() => {});
        onEnd();
      },
    };
    session.message = (m) => {
      if (m.preview !== undefined) input.value = m.preview;
      else if (m.accelerator) {
        active = null;
        onEnd();
        onValue(m.accelerator);
      } else if (m.cancelled) {
        active = null;
        onEnd();
      }
    };
    // A key the main process did not take (it was not listening yet): read
    // here, the same way.
    const mac = desktop.platform === "darwin";
    const onKey = (event) => {
      if (active !== session) return;
      event.preventDefault();
      if (event.key === "Escape") return session.end();
      const value = acceleratorOf(event, mac);
      if (value) {
        session.end();
        onValue(value);
      }
    };
    input.addEventListener("keydown", onKey);
    const finish = onEnd;
    onEnd = () => {
      input.removeEventListener("keydown", onKey);
      finish();
    };
    active = session;
    input.value = "";
    input.focus();
    void desktop.settings.record(true).catch(() => session.end());
    return () => session.end();
  }
  if (typeof window !== "undefined") {
    window.flowplanDesktop?.settings?.onShortcutRecorded?.((m) => active?.message(m));
    window.flowplanShortcut = { acceleratorOf, start, keepFocus: (button) => button.addEventListener("mousedown", (e) => e.preventDefault()) };
  }
  if (typeof module !== "undefined") module.exports = { acceleratorOf };
})();
