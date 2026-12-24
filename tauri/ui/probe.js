// What this web view can do of what Flowplan's pages use. Two answers per
// line, because they differ: `exists` (the interface is there) and `worked`
// (true: tried and it did what it should; false: tried and it did not;
// null: could not be tried here, `detail` says why).
//
// Runs from scripts/probe.mjs (http://localhost, like an instance) and from
// the app's own page (--probe=<file>, tauri://localhost). There, service
// worker and cache need http, and the app's CSP and capabilities stop the audio
// worklet, the CSS lines with a style sheet and the notification.
"use strict";
const results = {};
const served = /^https?:$/.test(location.protocol) && location.hostname !== "tauri.localhost";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const within = (ms, promise, what = "no answer") => Promise.race([promise, sleep(ms).then(() => Promise.reject(new Error(`${what} after ${ms / 1000} s`)))]);
const message = (error) => `${error?.name || "Error"}: ${error?.message || error}`.slice(0, 300);
const NOT_HERE = (reason) => ({ worked: null, detail: reason });

// run: returns true/false, or { worked, detail }; an exception is "did not work".
async function test(name, exists, run) {
  document.getElementById("log").textContent += `${name}\n`;
  const entry = (results[name] = { exists: false, worked: null, detail: "" });
  try {
    entry.exists = !!exists();
  } catch (error) {
    entry.detail = message(error);
  }
  if (!entry.exists) return void (entry.worked = false);
  if (!run) return void (entry.detail = "only looked up");
  try {
    const value = await within(20000, Promise.resolve().then(run));
    if (typeof value === "object" && value) Object.assign(entry, value);
    else entry.worked = !!value;
  } catch (error) {
    entry.worked = false;
    entry.detail = message(error);
  }
}

// Something only a click may start: the app around the page runs
// window.__gesture(name) as if clicked when the title asks for it.
const waiting = new Map();
window.__gesture = (name) => waiting.get(name)?.();
let gestures = 0;
function clicked(run) {
  const name = `g${++gestures}`;
  return within(10000, new Promise((resolve, reject) => {
    waiting.set(name, () => {
      waiting.delete(name);
      try {
        Promise.resolve(run()).then(resolve, reject);
      } catch (error) {
        reject(error);
      }
    });
    document.title = `gesture:${name}`;
  }), "no answer to a click");
}

const worker = (source) => new Worker(URL.createObjectURL(new Blob([source], { type: "text/javascript" })));

// Frames that arrive in a <video> (not only a stream object).
async function plays(stream) {
  const video = document.createElement("video");
  Object.assign(video, { muted: true, playsInline: true, srcObject: stream });
  document.body.append(video);
  try {
    void video.play().catch(() => {});
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      if (video.videoWidth > 0 && video.currentTime > 0.2) return `${video.videoWidth}x${video.videoHeight}`;
    }
    return "";
  } finally {
    video.remove();
  }
}

// ---- WebRTC: two connections in this page ----

const context2d = document.getElementById("canvas").getContext("2d");
let tick = 0;
setInterval(() => {
  context2d.fillStyle = `hsl(${(tick += 7) % 360} 70% 50%)`;
  context2d.fillRect(0, 0, 320, 240);
}, 33);
function drawnTracks() {
  const audio = new AudioContext();
  const tone = audio.createOscillator();
  const out = audio.createMediaStreamDestination();
  tone.connect(out);
  tone.start();
  void audio.resume();
  return [...document.getElementById("canvas").captureStream(30).getVideoTracks(), ...out.stream.getAudioTracks()];
}
async function loopback({ tracks = [], channel = false, prepare } = {}) {
  const [a, b] = [new RTCPeerConnection(prepare?.config), new RTCPeerConnection(prepare?.config)];
  try {
    a.onicecandidate = (e) => e.candidate && b.addIceCandidate(e.candidate).catch(() => {});
    b.onicecandidate = (e) => e.candidate && a.addIceCandidate(e.candidate).catch(() => {});
    const remote = new MediaStream();
    b.ontrack = (e) => {
      prepare?.receiver(e.receiver);
      remote.addTrack(e.track);
    };
    for (const track of tracks) {
      const sender = a.addTrack(track, new MediaStream([track]));
      prepare?.sender(sender);
    }
    let echoed = null;
    if (channel) {
      b.ondatachannel = (e) => (e.channel.onmessage = (m) => e.channel.send(`${m.data}!`));
      const data = a.createDataChannel("probe");
      echoed = new Promise((resolve) => {
        data.onopen = () => data.send("hello");
        data.onmessage = (m) => resolve(m.data === "hello!");
      });
    }
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription);
    if (channel && !(await within(8000, echoed, "the data channel stayed silent"))) return { worked: false, detail: "wrong echo" };
    if (!tracks.length) return { worked: true, detail: a.connectionState };
    const size = tracks.some((t) => t.kind === "video") ? await plays(remote) : "";
    // Counted until enough arrived: a busy computer needs a moment.
    let [audio, video, codecs] = [0, 0, []];
    const enough = () => tracks.every((t) => (t.kind === "audio" ? audio : video) > 5);
    for (let i = 0; i < 12 && !enough(); i++) {
      await sleep(i ? 500 : 0);
      [audio, video, codecs] = [0, 0, []];
      for (const s of (await b.getStats()).values()) {
        if (s.type === "codec") codecs.push(s.mimeType);
        if (s.type !== "inbound-rtp") continue;
        if (s.kind === "audio") audio += s.packetsReceived || 0;
        else video += s.framesDecoded || 0;
      }
    }
    const shown = !!size || !tracks.some((t) => t.kind === "video");
    return { worked: enough() && shown, detail: `${size} frames=${video} audio packets=${audio} ${[...new Set(codecs)].join(" ")} state=${a.connectionState}`.trim() };
  } finally {
    a.close();
    b.close();
  }
}
// Every encoded frame turned over on one side and back on the other: only a
// receiver whose transform ran can show it. libwebrtc needs the first bytes.
const FLIP = `
const flip = new TransformStream({ transform(frame, controller) {
  const bytes = new Uint8Array(frame.data.slice(0));
  for (let i = 12; i < bytes.length; i++) bytes[i] ^= 0x55;
  frame.data = bytes.buffer;
  controller.enqueue(frame);
} });`;
const transforms = {
  script: () => {
    const helper = () => worker(`onrtctransform = (event) => { ${FLIP} event.transformer.readable.pipeThrough(flip).pipeTo(event.transformer.writable); };`);
    const attach = (side) => (side.transform = new RTCRtpScriptTransform(helper(), {}));
    return { sender: attach, receiver: attach };
  },
  streams: () => {
    const attach = (side) => {
      const flip = new Function(`${FLIP} return flip;`)();
      const { readable, writable } = side.createEncodedStreams();
      readable.pipeThrough(flip).pipeTo(writable);
    };
    return { config: { encodedInsertableStreams: true }, sender: attach, receiver: attach };
  },
};

async function calls() {
  const media = () => navigator.mediaDevices;
  let mic = null;
  let camera = null;
  await test("getUserMedia (microphone)", () => media()?.getUserMedia, async () => {
    mic = await media().getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    return { worked: mic.getAudioTracks()[0].readyState === "live", detail: mic.getAudioTracks()[0].label };
  });
  await test("getUserMedia (camera)", () => media()?.getUserMedia, async () => {
    camera = await media().getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 } } });
    const size = await plays(camera);
    return { worked: !!size, detail: `${camera.getVideoTracks()[0].label} ${size || "no picture"}` };
  });
  await test("enumerateDevices", () => media()?.enumerateDevices, async () => {
    const all = await media().enumerateDevices();
    return { worked: all.some((d) => d.deviceId), detail: all.map((d) => d.kind).join(" ") || "none" };
  });
  let screen = null;
  await test("getDisplayMedia (screen sharing)", () => media()?.getDisplayMedia, async () => {
    screen = await clicked(() => media().getDisplayMedia({ video: true, audio: false }));
    const size = await plays(screen);
    return { worked: !!size, detail: `${screen.getVideoTracks()[0].label} ${size || "no picture"}` };
  });
  const rtc = () => typeof RTCPeerConnection !== "undefined";
  await test("RTCPeerConnection: data channel", rtc, () => loopback({ channel: true }));
  await test("RTCPeerConnection: audio, video and data channel (drawn picture, tone)", rtc, () => loopback({ tracks: drawnTracks(), channel: true }));
  await test("RTCPeerConnection: camera and microphone", rtc, () => (camera && mic ? loopback({ tracks: [...camera.getTracks(), ...mic.getTracks()] }) : NOT_HERE("no camera or microphone")));
  await test("RTCPeerConnection: shared screen", rtc, () => (screen ? loopback({ tracks: screen.getVideoTracks() }) : NOT_HERE("no shared screen")));
  await test("Encoded transform (RTCRtpScriptTransform)", () => typeof RTCRtpScriptTransform !== "undefined", () => loopback({ tracks: drawnTracks(), prepare: transforms.script() }));
  await test("Encoded transform (createEncodedStreams, Chromium's older one)", () => rtc() && "createEncodedStreams" in RTCRtpSender.prototype, () => loopback({ tracks: drawnTracks(), prepare: transforms.streams() }));
  await test("MediaRecorder (voice notes)", () => typeof MediaRecorder !== "undefined", async () => {
    const types = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].filter((type) => MediaRecorder.isTypeSupported(type));
    if (!mic && !window.AudioContext) return NOT_HERE("no sound to record");
    const recorder = new MediaRecorder(new MediaStream(mic ? mic.getAudioTracks() : drawnTracks().filter((track) => track.kind === "audio")), types[0] ? { mimeType: types[0] } : {});
    const parts = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((done) => (recorder.onstop = done));
    recorder.start();
    await sleep(1200);
    recorder.stop();
    await stopped;
    const size = parts.reduce((sum, part) => sum + part.size, 0);
    return { worked: size > 500, detail: `${types.join(", ") || "no type"}; ${size} bytes` };
  });
  await test("captureStream of a canvas (camera effects)", () => HTMLCanvasElement.prototype.captureStream, async () => !!(await plays(document.getElementById("canvas").captureStream(30))));
  await test("setSinkId (choosing the speaker)", () => "setSinkId" in HTMLMediaElement.prototype);
  await test("AudioWorklet (noise suppression)", () => window.AudioWorkletNode, async () => {
    const audio = new AudioContext();
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob(["registerProcessor('p', class extends AudioWorkletProcessor { process() { this.port.postMessage(1); return false; } })"], { type: "text/javascript" })));
    const node = new AudioWorkletNode(audio, "p");
    node.connect(audio.destination);
    const ran = new Promise((done) => (node.port.onmessage = () => done(true)));
    await clicked(() => audio.resume());
    return within(4000, ran);
  });
  await test("Picture in picture (call window)", () => "requestPictureInPicture" in HTMLVideoElement.prototype && document.pictureInPictureEnabled);
  await test("documentPictureInPicture (call window with controls)", () => "documentPictureInPicture" in window);
  for (const track of [mic, camera, screen].flatMap((stream) => stream?.getTracks() || [])) track.stop();
}

async function storage() {
  await test("Secure context", () => isSecureContext, () => true);
  await test("WebSocket", () => window.WebSocket, () => {
    if (!served) return NOT_HERE("needs scripts/probe.mjs");
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://${location.host}/socket`);
      socket.onopen = () => socket.send("hello");
      socket.onmessage = (e) => (resolve(e.data === "hello"), socket.close());
      socket.onerror = () => reject(new Error("connection failed"));
    });
  });
  await test("EventSource (live updates)", () => window.EventSource, () => {
    if (!served) return NOT_HERE("needs scripts/probe.mjs");
    return new Promise((resolve, reject) => {
      const source = new EventSource("/events");
      source.onmessage = (e) => (resolve(e.data === "hello"), source.close());
      source.onerror = () => reject(new Error("connection failed"));
    });
  });
  await test("Service worker (offline use)", () => navigator.serviceWorker, async () => {
    await navigator.serviceWorker.register("sw.js");
    await within(5000, navigator.serviceWorker.ready, "not active");
    for (let i = 0; i < 30 && !navigator.serviceWorker.controller; i++) await sleep(100);
    return (await (await fetch("/from-the-worker")).text()) === "worker";
  });
  await test("Cache storage", () => window.caches, async () => {
    const cache = await caches.open("probe");
    await cache.put("/kept", new Response("kept"));
    return (await (await cache.match("/kept")).text()) === "kept";
  });
  const db = () => new Promise((resolve, reject) => {
    const open = indexedDB.open("probe", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("s");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const kept = async (value) => {
    const base = await db();
    const run = (mode, act) => new Promise((resolve, reject) => {
      const request = act(base.transaction("s", mode).objectStore("s"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await run("readwrite", (s) => s.put(value, "k"));
    return run("readonly", (s) => s.get("k"));
  };
  await test("IndexedDB", () => window.indexedDB, async () => (await (await kept(new Blob(["blob"]))).text()) === "blob");
  await test("IndexedDB with a CryptoKey that cannot be exported", () => window.indexedDB && crypto.subtle, async () => {
    const key = await kept(await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
    return (await crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, key, new Uint8Array(4))).byteLength === 20;
  });
  await test("OPFS", () => navigator.storage?.getDirectory, async () => {
    const root = await navigator.storage.getDirectory();
    const file = await root.getFileHandle("probe.txt", { create: true });
    if (!file.createWritable) return { worked: false, detail: "no createWritable" };
    const out = await file.createWritable();
    await out.write("kept");
    await out.close();
    return (await (await file.getFile()).text()) === "kept";
  });
  await test("Persistent storage", () => navigator.storage?.persist, async () => ({ worked: await navigator.storage.persist(), detail: navigator.storage.estimate ? `quota ${Math.round((await navigator.storage.estimate()).quota / 1e9)} GB` : "no estimate()" }));
  await test("Web Locks", () => navigator.locks, () => navigator.locks.request("probe", async () => true));
  await test("BroadcastChannel", () => window.BroadcastChannel, () => new Promise((resolve) => {
    const [one, two] = [new BroadcastChannel("probe"), new BroadcastChannel("probe")];
    two.onmessage = (e) => resolve(e.data === 1);
    one.postMessage(1);
  }));
  await test("WebAssembly (streaming, SIMD)", () => window.WebAssembly, async () => {
    const add = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 7, 1, 96, 2, 127, 127, 1, 127, 3, 2, 1, 0, 7, 5, 1, 1, 97, 0, 0, 10, 9, 1, 7, 0, 32, 0, 32, 1, 106, 11]);
    const simd = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
    const { instance } = await WebAssembly.instantiateStreaming(new Response(add, { headers: { "Content-Type": "application/wasm" } }));
    return { worked: instance.exports.a(2, 3) === 5, detail: `SIMD ${WebAssembly.validate(simd)}` };
  });
}

async function cryptography() {
  const s = crypto.subtle;
  const bytes = (n) => crypto.getRandomValues(new Uint8Array(n));
  const check = (name, run) => test(`WebCrypto ${name}`, () => s, run);
  await check("SHA-256", async () => (await s.digest("SHA-256", bytes(8))).byteLength === 32);
  await check("AES-GCM", async () => {
    const key = await s.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
    const iv = bytes(12);
    return new TextDecoder().decode(await s.decrypt({ name: "AES-GCM", iv }, key, await s.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("ok")))) === "ok";
  });
  await check("HMAC", async () => {
    const key = await s.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const data = bytes(8);
    return s.verify("HMAC", key, await s.sign("HMAC", key, data), data);
  });
  for (const name of ["HKDF", "PBKDF2"])
    await check(name, async () => {
      const base = await s.importKey("raw", bytes(32), name, false, ["deriveBits"]);
      const rest = name === "HKDF" ? { info: bytes(8) } : { iterations: 1000 };
      return (await s.deriveBits({ name, hash: "SHA-256", salt: bytes(16), ...rest }, base, 256)).byteLength === 32;
    });
  await check("X25519", async () => {
    const [one, two] = [await s.generateKey("X25519", false, ["deriveBits"]), await s.generateKey("X25519", false, ["deriveBits"])];
    const [x, y] = await Promise.all([s.deriveBits({ name: "X25519", public: two.publicKey }, one.privateKey, 256), s.deriveBits({ name: "X25519", public: one.publicKey }, two.privateKey, 256)]);
    return x.byteLength === 32 && String(new Uint8Array(x)) === String(new Uint8Array(y));
  });
}

async function interfaceParts() {
  await test("Clipboard text", () => navigator.clipboard?.writeText, async () => {
    await clicked(() => navigator.clipboard.writeText("probe"));
    return { worked: (await clicked(() => navigator.clipboard.readText())) === "probe" };
  });
  await test("Clipboard HTML and picture (ClipboardItem)", () => window.ClipboardItem && navigator.clipboard?.write, async () => {
    const png = await new Promise((done) => document.getElementById("canvas").toBlob(done, "image/png"));
    await clicked(() => navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob(["<b>x</b>"], { type: "text/html" }), "image/png": png })]));
    const items = await clicked(() => navigator.clipboard.read());
    const types = items.flatMap((item) => [...item.types]);
    return { worked: types.includes("text/html") && types.includes("image/png"), detail: types.join(" ") };
  });
  await test("Dropping files (made-up event)", () => window.DataTransfer && "webkitGetAsEntry" in DataTransferItem.prototype, () => {
    const box = document.getElementById("box");
    const data = new DataTransfer();
    data.items.add(new File(["x"], "x.txt", { type: "text/plain" }));
    let found = "";
    box.addEventListener("drop", (e) => (found = e.dataTransfer.files[0]?.name || ""), { once: true });
    box.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true }));
    return { worked: found === "x.txt", detail: "a real drag from the file manager was not tried" };
  });
  await test("Pointer events", () => window.PointerEvent && "setPointerCapture" in Element.prototype, () => ({ worked: null, detail: `getCoalescedEvents ${"getCoalescedEvents" in PointerEvent.prototype}, pressure ${"pressure" in PointerEvent.prototype}; no real pointer here` }));
  await test("Pointer Lock", () => "requestPointerLock" in Element.prototype, async () => {
    const locked = new Promise((resolve, reject) => {
      document.addEventListener("pointerlockchange", () => resolve(!!document.pointerLockElement), { once: true });
      document.addEventListener("pointerlockerror", () => reject(new Error("pointerlockerror")), { once: true });
    });
    locked.catch(() => {});
    await clicked(() => document.getElementById("box").requestPointerLock());
    const value = await within(4000, locked, "no pointerlockchange");
    document.exitPointerLock();
    return value;
  });
  await test("Full screen", () => document.documentElement.requestFullscreen, async () => {
    if (!document.fullscreenEnabled) return { worked: false, detail: "fullscreenEnabled is false" };
    const before = `${innerWidth}x${innerHeight}`;
    await clicked(() => document.documentElement.requestFullscreen());
    await sleep(1500);
    const now = `${innerWidth}x${innerHeight}`;
    const worked = !!document.fullscreenElement && Math.abs(innerHeight - screen.height) < 4;
    await document.exitFullscreen().catch(() => {});
    await sleep(1000);
    return { worked, detail: `${before} -> ${now}, screen ${screen.width}x${screen.height}` };
  });
  await test("View Transitions", () => document.startViewTransition, async () => {
    let ran = false;
    const transition = document.startViewTransition(() => void (ran = true));
    await transition.ready;
    const animated = document.getAnimations().length > 0;
    await transition.finished;
    return { worked: ran && animated, detail: `animations ${animated}` };
  });
  await test("Notification", () => window.Notification, async () => {
    const permission = await clicked(() => Notification.requestPermission());
    if (permission !== "granted") return { worked: false, detail: `permission ${permission}` };
    return new Promise((resolve) => {
      const shown = new Notification("Probe");
      shown.onshow = () => (resolve({ worked: true, detail: "onshow" }), shown.close());
      shown.onerror = () => resolve({ worked: false, detail: "onerror" });
      // Tauri's notification plugin puts a class of its own in place, which hands
      // the text to the system and never reports back.
      setTimeout(() => resolve({ worked: null, detail: `permission ${permission}, sent, but neither onshow nor onerror` }), 2500);
    });
  });
  await test("Web Push", () => window.PushManager);
  await test("WebGL 2", () => window.WebGL2RenderingContext, () => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return { worked: false, detail: "no context" };
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return { worked: true, detail: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "" };
  });
  await test("OffscreenCanvas", () => window.OffscreenCanvas, () => !!new OffscreenCanvas(4, 4).getContext("2d"));
  await test("Writing WebP pictures", () => HTMLCanvasElement.prototype.toBlob, async () => {
    const blob = await new Promise((done) => document.getElementById("canvas").toBlob(done, "image/webp"));
    return { worked: blob.type === "image/webp", detail: `got ${blob.type}` };
  });
  for (const [name, type] of [["H.264 and AAC", 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'], ["VP9 and Opus", 'video/webm; codecs="vp9, opus"'], ["AV1", 'video/mp4; codecs="av01.0.04M.08"']])
    await test(`Playing ${name}`, () => document.createElement("video").canPlayType(type) !== "");
  await test("EyeDropper", () => window.EyeDropper);
  await test("requestIdleCallback", () => window.requestIdleCallback, () => new Promise((done) => requestIdleCallback(() => done(true))));
  await test("Choosing a folder (webkitdirectory)", () => "webkitdirectory" in HTMLInputElement.prototype);
}

async function styles() {
  const box = document.getElementById("box");
  const real = (name, exists, css, value, read = () => getComputedStyle(box).outlineWidth) =>
    test(`CSS ${name}`, exists, () => {
      const sheet = document.createElement("style");
      sheet.textContent = css;
      document.head.append(sheet);
      const got = read();
      sheet.remove();
      return { worked: typeof value === "function" ? value(got) : got === value, detail: String(got) };
    });
  const line = "outline: 3px solid";
  await real(":has()", () => CSS.supports("selector(:has(a))"), `body:has(h1) #box { ${line} }`, "3px");
  await real("container queries", () => CSS.supports("container-type: inline-size"), `body { container-type: inline-size } @container (width > 10px) { #box { ${line} } }`, "3px");
  await real("color-mix()", () => CSS.supports("color: color-mix(in srgb, red, blue)"), "#box { color: color-mix(in srgb, #fff 50%, #000) }", (v) => /0\.5|12[78]/.test(v), () => getComputedStyle(box).color);
  await real("dvh", () => CSS.supports("height: 100dvh"), "#box { height: 50dvh !important }", (v) => Math.abs(parseFloat(v) - innerHeight / 2) < 1, () => getComputedStyle(box).height);
  for (const [name, query] of Object.entries({
    subgrid: "grid-template-columns: subgrid", "text-wrap: balance": "text-wrap: balance", "text-wrap: pretty": "text-wrap: pretty", "field-sizing": "field-sizing: content",
    "backdrop-filter": "backdrop-filter: blur(2px)", "scroll-driven animations": "animation-timeline: scroll()", "interpolate-size": "interpolate-size: allow-keywords",
    "::details-content": "selector(::details-content)", "::highlight()": "selector(::highlight(x))", "scrollbar-width": "scrollbar-width: thin", "scrollbar-gutter": "scrollbar-gutter: stable",
    "light-dark()": "color: light-dark(red, blue)", "content-visibility": "content-visibility: auto", "transition-behavior": "transition-behavior: allow-discrete", "view-transition-name": "view-transition-name: x",
    "mask-image": "mask-image: linear-gradient(red, blue)", "overscroll-behavior": "overscroll-behavior: contain", zoom: "zoom: 1.5", "app-region (moving the window by the page)": "-webkit-app-region: drag",
  }))
    await test(`CSS ${name}`, () => CSS.supports(query));
  await test("CSS @starting-style", () => window.CSSStartingStyleRule);
  await test("CSS @property", () => CSS.registerProperty);
  await test("CSS.highlights (search hits)", () => CSS.highlights);
  await test("Popover", () => "popover" in HTMLElement.prototype, () => {
    const pop = Object.assign(document.createElement("div"), { popover: "auto", textContent: "x" });
    document.body.append(pop);
    pop.showPopover();
    const open = pop.matches(":popover-open");
    pop.remove();
    return open;
  });
}

// Last: a system dialog may stay open over the page.
async function passkeys() {
  await test("WebAuthn (passkeys)", () => window.PublicKeyCredential, async () => {
    const platform = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 3000);
    const answer = await clicked(() =>
      navigator.credentials.create({
        signal: abort.signal,
        publicKey: { challenge: new Uint8Array(32), rp: { name: "Probe" }, user: { id: new Uint8Array(8), name: "probe", displayName: "probe" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 3000 },
      }),
    ).then(() => "created", message);
    return { worked: answer === "created" ? true : null, detail: `platform authenticator ${platform}; create(): ${answer}` };
  });
}

(async () => {
  const started = Date.now();
  let failure = "";
  try {
    for (const part of [storage, cryptography, calls, interfaceParts, styles, passkeys]) await part();
  } catch (error) {
    failure = message(error);
  }
  const version = (name) => new RegExp(`${name}/[\\d.]+`).exec(navigator.userAgent)?.[0];
  const engine = [version("Electron"), version("Edg"), version("Chrome") || version("Version"), version("AppleWebKit")].filter(Boolean).join(" ");
  const json = JSON.stringify(
    { address: location.origin, userAgent: navigator.userAgent, brands: navigator.userAgentData?.brands, engine, seconds: (Date.now() - started) / 1000, failure, commands: !!window.__TAURI_INTERNALS__, results },
    null,
    2,
  );
  if (served) await fetch("/result", { method: "POST", body: json });
  else await window.__TAURI_INTERNALS__.invoke("probe_done", { json });
})();
