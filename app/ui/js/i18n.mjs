// The language of the pages: English unless the address says ?lang=ru. Nothing is stored.
import { T as en } from "./text.en.mjs";
import { T as ru } from "./text.ru.mjs";
import { setOutcomeLocale } from "./outcomes.mjs";

export const lang = typeof location !== "undefined" && new URLSearchParams(location.search).get("lang") === "ru" ? "ru" : "en";
export const T = lang === "ru" ? ru : en;
export const langQuery = lang === "ru" ? "?lang=ru" : "";
setOutcomeLocale(lang === "ru" ? null : en.outcome);

// Sets the page language and title; page is "run" | "report" | "method".
export function applyLang(page) {
  document.documentElement.lang = lang;
  document.title = T.pageTitles[page];
}
