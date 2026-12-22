// A stand-in for native/touch-id: the same commands and JSON, no Secure
// Enclave. FAKE_TOUCH_ID names a JSON file { available, answer } read on every
// start: `answer` "ok" (default), "cancelled", "missing" … is what "open"
// says. FAKE_TOUCH_ID_LOG gets one line per start with the arguments (never
// the input). Used by test/touch-id.mjs.
import { appendFileSync, readFileSync } from "node:fs";

const state = process.env.FAKE_TOUCH_ID ? JSON.parse(readFileSync(process.env.FAKE_TOUCH_ID, "utf8")) : {};
const args = process.argv.slice(2);
if (process.env.FAKE_TOUCH_ID_LOG) appendFileSync(process.env.FAKE_TOUCH_ID_LOG, `${JSON.stringify(args)}\n`);
const out = (value) => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exitCode = value.error ? 1 : 0;
};
let text = "";
for await (const chunk of process.stdin) text += chunk;
const flip = (data) => Buffer.from(Buffer.from(data, "base64").map((byte) => byte ^ 0x5a)).toString("base64");

if (args[0] === "status") out({ available: state.available !== false });
else if (args[0] === "seal") out({ key: Buffer.from("fake enclave key").toString("base64"), sealed: flip(JSON.parse(text).secret) });
else if (args[0] === "open") {
  const request = JSON.parse(text);
  if (state.answer && state.answer !== "ok") out({ error: state.answer });
  else if (!request.reason) out({ error: "failed" });
  else setTimeout(() => out({ secret: flip(request.sealed) }), state.delay || 0);
} else out({ error: "usage" });
