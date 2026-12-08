// A global shortcut for the microphone in a call (flowplan calls package):
// "Stummschalten im Anruf" in the settings (settings.js callMuteShortcut,
// off unless chosen). It is registered only while a call runs in one of
// the app's windows – the page says so (FlowplanDesktop.callActive, sent
// when it joins and leaves) – so it never takes the keys from other apps
// otherwise. Pressed, the window whose call started last gets the window
// event "flowplan:call-mute" and switches its microphone, whichever app is
// in front. Inside Flowplan ⌘/Ctrl+D does the same without the app.
//
// No Electron here (test/features.mjs): main.js passes globalShortcut and
// the windows' contents.
function createCallMute({ globalShortcut, onStatus = () => {} }) {
  let accelerator = null;
  let registered = null;
  let status = "off";
  // The pages with a running call, the latest last.
  const active = [];
  const press = () => {
    for (let i = active.length - 1; i >= 0; i--) {
      const contents = active[i];
      if (!contents || contents.isDestroyed?.()) {
        active.splice(i, 1);
        continue;
      }
      contents.send("flowplan:call-mute");
      return;
    }
  };
  function sync() {
    const want = accelerator && active.length ? accelerator : null;
    if (registered && registered !== want) {
      try {
        globalShortcut.unregister(registered);
      } catch {}
      registered = null;
    }
    if (want && !registered) {
      let ok = false;
      try {
        ok = globalShortcut.register(want, press);
      } catch {
        ok = false;
      }
      if (ok) registered = want;
      status = ok ? "ok" : "conflict";
    } else if (!accelerator) status = "off";
    else if (!want) status = "waiting";
    onStatus(status);
    return status;
  }
  return {
    // The setting changed (null: off).
    setAccelerator(next) {
      accelerator = next || null;
      return sync();
    },
    // A page joined or left its call (or closed).
    setActive(contents, on) {
      const at = active.indexOf(contents);
      if (at >= 0) active.splice(at, 1);
      if (on) active.push(contents);
      return sync();
    },
    // "ok": registered now; "waiting": set, registered during a call;
    // "conflict": another app has it; "off".
    status: () => (status === "ok" || status === "conflict" ? status : accelerator ? "waiting" : "off"),
    press,
    stop() {
      active.length = 0;
      sync();
    },
  };
}

module.exports = { createCallMute };
