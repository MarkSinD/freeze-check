// Small DOM helpers. Text always goes in through textContent, never as HTML.
export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

export function header(T, current, lang = "en") {
  const link = (href, text, id) => el("a", { href, "data-nav": true, "aria-current": id === current ? "page" : null }, text);
  return el("header", { class: "top" },
    el("span", { class: "brand" }, T.appName),
    el("nav", {}, link("/", T.navRun, "run"), link("/report.html", T.navReport, "report"), link("/method.html", T.navMethod, "method")),
    el("span", { class: "langs" }, ...["en", "ru"].map((l) => el("a", { href: l === "ru" ? "?lang=ru" : "?", "data-setlang": l,
      hreflang: l, "aria-current": l === lang ? "true" : null }, l.toUpperCase()))));
}
