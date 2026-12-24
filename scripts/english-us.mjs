// Writes locales/generated/en-US.json: the English texts American English spells
// differently (scripts/american-english.mjs). `npm run english-us`; with
// --check it only says whether the file is up to date.
import { readFileSync, writeFileSync } from "node:fs";
import { americanEnglish } from "./american-english.mjs";

const file = (path) => new URL(`../${path}`, import.meta.url);
const english = JSON.parse(readFileSync(file("locales/en.json"), "utf8"));
const american = Object.fromEntries(
  Object.entries(english)
    .map(([key, text]) => [key, americanEnglish(text)])
    .filter(([key, text]) => text !== english[key]),
);
const text = `${JSON.stringify(american, null, 2)}\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(file("locales/generated/en-US.json"), "utf8") !== text) {
    console.error("locales/generated/en-US.json is not up to date: npm run english-us");
    process.exit(1);
  }
} else writeFileSync(file("locales/generated/en-US.json"), text);
