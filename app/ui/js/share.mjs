// "Подготовить к отправке": shows the exact bytes that would leave, and lets the person send them.
import { T } from "./i18n.mjs";
import { el, clear } from "./dom.mjs";
import { buildClean } from "./clean.mjs";

export const FORM_URL = "https://github.com/MarkSinD/freeze-check/issues/new?template=freeze-check-result.yml";

// box: the share section; parsed: parse() result; catalog: /api/catalog answer
export function showShare(box, table, parsed, catalog) {
  clear(box);
  box.hidden = false;
  if (parsed.format !== "v2") { box.append(el("p", {}, T.share.v1)); return; }
  let r;
  try { r = buildClean(table, parsed, catalog, T.share.say); } catch (e) { box.append(el("p", {}, T.share.v1)); return; }
  box.append(el("h2", {}, T.share.title), el("h3", {}, T.share.removed));
  const ul = el("ul", {});
  for (const x of r.removed.length ? r.removed : [T.share.nothing]) ul.append(el("li", {}, x));
  box.append(ul);
  const line = el("textarea", { readonly: true, rows: 3, id: "shareLine", "aria-label": T.share.line }, r.line);
  const copied = el("span", { class: "note", "aria-live": "polite" });
  const copy = el("button", { type: "button", class: "secondary", onclick: async () => {
    try { await navigator.clipboard.writeText(r.line); copied.textContent = ` ${T.share.copied}`; } catch { line.select(); }
  } }, T.share.copy);
  const file = el("textarea", { readonly: true, rows: 10, id: "shareFile", "aria-label": T.share.file }, r.text);
  const name = `freeze-check-${parsed.header.date.slice(0, 10)}.tsv`;
  const save = el("button", { type: "button", class: "secondary", onclick: () => {
    const url = URL.createObjectURL(new Blob([file.value], { type: "text/tab-separated-values;charset=utf-8" }));
    const a = el("a", { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } }, T.share.save);
  const form = el("a", { href: FORM_URL, target: "_blank", rel: "noopener noreferrer" }, T.share.form);
  box.append(el("h3", {}, T.share.line), line, el("p", {}, copy, copied),
    el("h3", {}, T.share.file), file, el("p", {}, save),
    el("p", {}, T.share.public), el("p", {}, form));
}
