// For test/data-folder-app.mjs only: loaded with `electron -r` before the
// app, so a dialog the app shows at `ready` – before Playwright can reach the
// main process – is answered and recorded instead of shown.
// FLOWPLAN_TEST_DIALOG_ANSWERS: the answers in order ("1,2"); the last one
// repeats. FLOWPLAN_TEST_DIALOG_LOG: a file that gets one JSON line per
// dialog (message, detail, buttons).
// FLOWPLAN_TEST_RELAUNCH_LOG: app.relaunch() only writes a line there (the
// test plays the next start itself). FLOWPLAN_TEST_COPY_DELAY: milliseconds
// each copied file takes, so the mover's window can be watched and
// cancelled (data-mover.js).
const { app, dialog } = require("electron");
const fs = require("node:fs");

const answers = String(process.env.FLOWPLAN_TEST_DIALOG_ANSWERS || "0")
  .split(",")
  .map(Number);
const log = process.env.FLOWPLAN_TEST_DIALOG_LOG;
dialog.showMessageBox = async (...args) => {
  const options = args.length > 1 ? args[1] : args[0];
  const response = answers.length > 1 ? answers.shift() : answers[0];
  if (log) fs.appendFileSync(log, `${JSON.stringify({ message: options.message, detail: options.detail, buttons: options.buttons, response })}\n`);
  return { response, checkboxChecked: false };
};
const relaunchLog = process.env.FLOWPLAN_TEST_RELAUNCH_LOG;
if (relaunchLog) app.relaunch = (options) => fs.appendFileSync(relaunchLog, `${JSON.stringify({ pid: process.pid, args: options?.args ?? null })}\n`);
const delay = Number(process.env.FLOWPLAN_TEST_COPY_DELAY) || 0;
if (delay) {
  const copyFile = fs.promises.copyFile;
  fs.promises.copyFile = async (...args) => {
    await new Promise((done) => setTimeout(done, delay));
    return copyFile.apply(fs.promises, args);
  };
}
