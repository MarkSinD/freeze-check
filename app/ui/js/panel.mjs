// The details panel of one point.
import { el, clear } from "./dom.mjs";
import { T } from "./text.ru.mjs";
import { details } from "./outcomes.mjs";

// box: the panel element; point: catalog point; row: result row object or null; outcome: shown outcome
// opts: { format, onClose, extra: [nodes] }
export function showPanel(box, table, point, row, outcome, opts = {}) {
  clear(box);
  box.hidden = false;
  const close = el("button", { type: "button", class: "close", onclick: () => { box.hidden = true; if (opts.onClose) opts.onClose(); } }, T.panelClose);
  box.append(el("div", { class: "phead" }, el("h3", {}, point.brand), close));
  const dl = el("dl", {});
  const pairs = row
    ? details(table, row, { format: opts.format || "v2", outcome })
    : [["Хостинг", point.brand], ["Сеть", `${point.owner} · ${point.asn}`], ["Страна", point.country], ["Что произошло", T.panelNoResult]];
  for (const [k, v] of pairs) dl.append(el("dt", {}, k), el("dd", {}, v));
  box.append(dl);
  if (outcome && (outcome.code === "retry_ok" || (outcome.was && outcome.was.code === "retry_ok"))) box.append(el("p", { class: "note" }, T.panelFirstTry));
  for (const n of opts.extra || []) box.append(n);
  box.onkeydown = (e) => { if (e.key === "Escape") close.click(); };
  close.focus();
}
