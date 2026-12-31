// The app's own words in German, English, Spanish, French, Hindi, Polish,
// European and Brazilian Portuguese, Russian, Simplified and Traditional Chinese, chosen by the system language
// (app.getLocale(); English when the language is another one). The words live in locales/<language>.json (one flat
// { "area.key": "text" } catalogue per language; German is written first,
// English is what translations start from, translate.flowplan.org edits
// them). Used by the main process (require, which reads the catalogues) and
// by the app's own pages (<script>), which get the language in their address
// (?lang=de) and the catalogues from the preload (window.flowplanDesktop
// .strings, asked from main.js once before the page runs: the sandboxed
// pages cannot read files themselves).
(function (root, factory) {
  if (typeof module === "object" && module.exports)
    module.exports = factory({
      de: require("./locales/de.json"),
      en: require("./locales/en.json"),
      es: require("./locales/es.json"),
      fr: require("./locales/fr.json"),
      hi: require("./locales/hi.json"),
      pl: require("./locales/pl.json"),
      pt: require("./locales/pt.json"),
      "pt-BR": require("./locales/pt-BR.json"),
      ru: require("./locales/ru.json"),
      zh: require("./locales/zh.json"),
      "zh-Hant": require("./locales/zh-Hant.json"),
    }, require("./locales/generated/en-US.json"));
  else root.flowplanStrings = factory((root.flowplanDesktop && root.flowplanDesktop.strings) || {});
})(typeof self !== "undefined" ? self : this, function (catalogues, american = {}) {
  const LOCALES = ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"];
  const FALLBACK = "en";
  // Chinese written in Traditional characters (Taiwan, Hong Kong, Macau) gets
  // its own catalogue, zh-Hant (Taiwan's usage), never the Simplified one.
  const TRADITIONAL = ["hant", "tw", "hk", "mo"];
  // "de-CH", "fr_CA", "en-US" → "de", "fr", "en"; "es", "es-ES", "es-419",
  // "es-MX" and every other Spanish → "es" (one neutral Spanish for Spain and
  // Latin America); "hi", "hi-IN" → "hi" (standard Hindi in Devanagari);
  // "pt-BR" → "pt-BR" (Brazilian Portuguese), "pt", "pt-PT", "pt-AO" and
  // every other Portuguese → "pt" (European); "zh", "zh-CN",
  // "zh-Hans", "zh-SG" → "zh"; "zh-TW", "zh-HK", "zh-MO", "zh-Hant" →
  // "zh-Hant"; anything else → "en".
  function pickLocale(value) {
    const [short, ...rest] = String(value || "")
      .toLowerCase()
      .split(/[-_]/);
    if (short === "zh" && rest.some((part) => TRADITIONAL.includes(part)) && !rest.includes("hans")) return "zh-Hant";
    if (short === "pt" && rest.includes("br")) return "pt-BR";
    return LOCALES.includes(short) ? short : FALLBACK;
  }
  // The system's language for setLocale: app.getLocale(), except where
  // Chromium turned a bare "pt" into "pt-BR" – Linux systems in Portugal name
  // "pt" first (LANGUAGE=pt:pt_BR:en). `preferred`: app.getPreferredSystemLanguages().
  function systemLocale(appLocale, preferred = []) {
    if (pickLocale(appLocale) !== "pt-BR") return appLocale;
    const first = (Array.isArray(preferred) ? preferred : []).find((tag) => /^pt(?:[-_]|$)/i.test(String(tag)));
    return first && /^pt$/i.test(first) ? "pt" : appLocale;
  }
  // The language tag for <html lang> and Intl: "zh-Hans" so Chromium picks
  // Simplified Chinese glyphs and formats ("zh-Hant" keeps its own, for
  // Traditional ones), "pt-PT" for European Portuguese
  // formats ("pt" alone is Brazilian Portuguese; "pt-BR" keeps its own).
  const tagOf = (locale) => (locale === "zh" ? "zh-Hans" : locale === "pt" ? "pt-PT" : locale);
  // The language the instance's shorthand parser knows (de, en, fr): Spanish,
  // Hindi, Polish, Portuguese, Russian and Chinese shorthand is read the English way
  // ("tomorrow 3pm", month/day like 3/15). What the capture sends to an
  // instance: an older one never gets a code it does not know ("pt-BR").
  const serverLocale = (locale) => (["de", "en", "fr"].includes(locale) ? locale : FALLBACK);
  // The catalogues as one table, key → [one text per LOCALES], in English's
  // order.
  // A text that is missing or empty in a catalogue is "" here, and t() takes
  // the English one instead.
  const catalogue = (lang) => (catalogues && typeof catalogues[lang] === "object" && catalogues[lang]) || {};
  const STRINGS = {};
  for (const key of Object.keys(catalogue(FALLBACK)))
    STRINGS[key] = LOCALES.map((lang) => {
      const text = catalogue(lang)[key];
      return typeof text === "string" ? text : "";
    });

  // locales/en.json is British; a system in English (US) reads the texts it
  // spells differently from locales/generated/en-US.json. They go into the
  // English catalogue itself, so the app's pages get them as well.
  const british = catalogue(FALLBACK);
  function spellEnglish(value) {
    if (!Object.keys(american).length) return;
    const english = /^en[-_]us\b/i.test(String(value || "")) ? { ...british, ...american } : british;
    catalogues[FALLBACK] = english;
    for (const key of Object.keys(STRINGS)) STRINGS[key][LOCALES.indexOf(FALLBACK)] = english[key] || "";
  }

  let current = FALLBACK;
  function setLocale(value) {
    current = pickLocale(value);
    spellEnglish(value);
    return current;
  }
  const locale = () => current;
  function format(template, args) {
    return template.replace(/\{(\d+)\}/g, (match, index) => (index < args.length ? String(args[index]) : match));
  }
  // t("updates.available", "1.2.3") in the current language; a missing key
  // comes back as the key so a typo shows instead of hiding. A text that says
  // how many ({0}, a number) may have a "<key>.one" beside it, read where the
  // language uses its form for one ("1 capture"; French also "0 capture").
  const has = (key) => Object.prototype.hasOwnProperty.call(STRINGS, key);
  function t(key, ...args) {
    if (!has(key)) return key;
    const lang = STRINGS[key][LOCALES.indexOf(current)] ? current : FALLBACK;
    const at = LOCALES.indexOf(lang);
    const one = typeof args[0] === "number" && has(`${key}.one`) && new Intl.PluralRules(tagOf(lang)).select(args[0]) === "one" && STRINGS[`${key}.one`][at];
    return format(one || STRINGS[key][at], args);
  }
  // Fills a document: data-i18n (text), data-i18n-placeholder,
  // data-i18n-aria (aria-label), and the title.
  function apply(doc) {
    doc.documentElement.lang = tagOf(current);
    for (const node of doc.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
    for (const node of doc.querySelectorAll("[data-i18n-placeholder]")) node.placeholder = t(node.dataset.i18nPlaceholder);
    for (const node of doc.querySelectorAll("[data-i18n-aria]")) node.setAttribute("aria-label", t(node.dataset.i18nAria));
    const title = doc.querySelector("title[data-i18n-title]");
    if (title) doc.title = t(title.dataset.i18nTitle);
  }
  return { LOCALES, STRINGS, CATALOGUES: catalogues, pickLocale, systemLocale, setLocale, locale, tagOf, serverLocale, t, apply };
});
