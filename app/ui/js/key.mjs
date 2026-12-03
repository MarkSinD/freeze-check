// The run key: taken from #k=... once, removed from the address bar, kept in memory only.
import { langQuery } from "./i18n.mjs";

let key = null;

export function takeKey() {
  if (key) return key;
  const m = /^#k=([0-9a-f]{64})$/.exec(location.hash);
  if (m) {
    key = m[1];
    history.replaceState(null, "", location.pathname + langQuery);
  }
  return key;
}

// Links between the app pages carry the key in the fragment, so it is not lost and never sent.
export function withKey(href) {
  return key ? `${href}${langQuery}#k=${key}` : href + langQuery;
}

export function wireNav(root = document) {
  for (const a of root.querySelectorAll("a[data-nav]")) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      location.href = withKey(a.getAttribute("href"));
    });
  }
  // the language switch: the same page with another ?lang, the key stays in the fragment
  for (const a of root.querySelectorAll("a[data-setlang]")) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const q = a.getAttribute("data-setlang") === "ru" ? "?lang=ru" : "";
      location.href = location.pathname + q + (key ? `#k=${key}` : "");
    });
  }
}
