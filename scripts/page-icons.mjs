// Makes the page icons the search window draws (page-icons.js): one small
// SVG per symbol in pages/page-icons/<weight>/<Name>.svg and the classes
// that use them as a CSS mask in pages/page-icons.css – only the symbols
// Flowplan's pages can name (its named icons and its icon library), from
// @phosphor-icons/react (MIT, the package Flowplan's web app draws them
// with; its licence goes along as pages/page-icons/LICENSE).
//
// Usage: node scripts/page-icons.mjs [path to @phosphor-icons/react]
// (default: ../flowplan/node_modules/@phosphor-icons/react). The output is
// checked in; run again only when Flowplan's lists change.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const icons = require("../page-icons.js");
const source = process.argv[2] || join(root, "..", "flowplan", "node_modules", "@phosphor-icons", "react");
const out = join(root, "pages", "page-icons");

// The package's defs/<Name>.es.js hold a Map weight → React elements; read
// them with a stand-in for React that writes markup.
const escape = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const Fragment = Symbol("fragment");
const attr = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
function createElement(type, props, ...children) {
  const inner = children.flat().join("");
  if (type === Fragment) return inner;
  if (!/^(path|circle|line|polyline|polygon|rect|ellipse|g)$/.test(type)) throw new Error(`unexpected element ${type}`);
  const attrs = Object.entries(props || {})
    .filter(([k]) => /^[a-zA-Z]+$/.test(k))
    .map(([k, v]) => ` ${attr(k)}="${escape(v)}"`)
    .join("");
  return inner ? `<${type}${attrs}>${inner}</${type}>` : `<${type}${attrs}/>`;
}
function weightsOf(name) {
  const code = readFileSync(join(source, "dist", "defs", `${name}.es.js`), "utf8")
    .replace(/^import \* as (\w+) from "react";/m, "const $1 = React;")
    .replace(/export\s*\{\s*(\w+) as default\s*\};?\s*$/, "result = $1;");
  const context = { React: { createElement, Fragment }, Map, result: null };
  vm.runInNewContext(code, context, { timeout: 1000 });
  if (!(context.result instanceof Map)) throw new Error(`${name}: no weights`);
  return context.result;
}

rmSync(out, { recursive: true, force: true });
const css = [
  "/* Made by scripts/page-icons.mjs – do not edit. Phosphor Icons (MIT), see page-icons/LICENSE. */",
  ".page-icon {",
  "  display: block;",
  "  width: 18px;",
  "  height: 18px;",
  "  background: currentColor;",
  "  -webkit-mask: none center / contain no-repeat;",
  "  mask: none center / contain no-repeat;",
  "}",
];
let bytes = 0;
for (const [weight, name] of icons.symbolFiles()) {
  const body = weightsOf(name).get(weight);
  if (!body) throw new Error(`${name}: no ${weight}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">${body}</svg>\n`;
  if (/script|href|url\(|style|on[a-z]+=/i.test(svg)) throw new Error(`${name}: unexpected content`);
  mkdirSync(join(out, weight), { recursive: true });
  writeFileSync(join(out, weight, `${name}.svg`), svg);
  bytes += svg.length;
  const file = `page-icons/${weight}/${name}.svg`;
  css.push(`.${icons.symbolClass({ weight, name })} {`, `  -webkit-mask-image: url(${file});`, `  mask-image: url(${file});`, "}");
}
for (const color of icons.COLORS) css.push(`.page-icon.${icons.colorClass(color)} {`, `  background: ${color};`, "}");
writeFileSync(join(root, "pages", "page-icons.css"), `${css.join("\n")}\n`);
writeFileSync(join(out, "LICENSE"), readFileSync(join(source, "LICENSE"), "utf8"));
console.log(`${icons.symbolFiles().length} icons, ${Math.round(bytes / 1024)} KB`);
