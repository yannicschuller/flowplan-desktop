// Recording a new shortcut (settings, the setup step). The keys are taken
// in the main process from the window's own input (before-input-event),
// before the app menu and before the page, so a combination the menu or
// the page would act on still arrives. While recording, the app's own
// global shortcuts are paused, so pressing the current one (or another
// of the app's) records it instead of opening its window; they come back
// when the recording ends: a key was taken, Escape, "Abbrechen", the
// window lost focus or closed.
//
// No Electron here (test/features.mjs): main.js passes pause/resume, the
// label and how a window of the contents is found.
const { acceleratorOf } = require("./pages/shortcut-keys");

function createShortcutRecording({ mac, pause, resume, label, windowOf = () => null }) {
  let session = null;

  // The modifiers held so far as people read them ("⌘⇧…"), for the field.
  function previewOf(input) {
    const mods = [];
    if (mac ? input.meta : input.control) mods.push("CommandOrControl");
    if (mac && input.control) mods.push("Control");
    if (!mac && input.meta) mods.push("Super");
    if (input.alt) mods.push("Alt");
    if (input.shift) mods.push("Shift");
    return mods.length ? label([...mods, "…"].join("+")) : "";
  }

  function stop(reason = "cancel") {
    if (!session) return;
    const { contents, onInput, onBlur, onGone, win } = session;
    session = null;
    try {
      contents.removeListener("before-input-event", onInput);
      contents.removeListener("destroyed", onGone);
      win?.removeListener?.("blur", onBlur);
    } catch {}
    try {
      resume();
    } catch {}
    if (reason === "cancel" && !contents.isDestroyed?.()) contents.send("flowplan:shortcut-recorded", { cancelled: true });
  }

  function start(contents) {
    if (session) stop(session.contents === contents ? "restart" : "cancel");
    const onInput = (event, input) => {
      if (input.type !== "keyDown") return;
      event.preventDefault();
      if (input.key === "Escape" && !input.meta && !input.control && !input.alt && !input.shift) return stop("cancel");
      const accelerator = acceleratorOf({ code: input.code, metaKey: !!input.meta, ctrlKey: !!input.control, altKey: !!input.alt, shiftKey: !!input.shift }, mac);
      if (!accelerator) return void contents.send("flowplan:shortcut-recorded", { preview: previewOf(input) });
      stop("taken");
      contents.send("flowplan:shortcut-recorded", { accelerator });
    };
    const onBlur = () => stop("cancel");
    const onGone = () => stop("cancel");
    const win = windowOf(contents);
    session = { contents, onInput, onBlur, onGone, win };
    contents.on("before-input-event", onInput);
    contents.once("destroyed", onGone);
    win?.once?.("blur", onBlur);
    pause();
  }

  return {
    // The page asks (true: start, false: stop), from its own contents.
    set(contents, on) {
      if (on) start(contents);
      else if (session?.contents === contents) stop("stopped");
      return !!session;
    },
    active: () => !!session,
    stop,
  };
}

module.exports = { createShortcutRecording };
