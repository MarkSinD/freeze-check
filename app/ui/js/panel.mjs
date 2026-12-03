// The details panel of one point.
import { el, clear } from "./dom.mjs";
import { T } from "./text.ru.mjs";
import { details } from "./outcomes.mjs";

// What other participants saw for this point and its network, as lines of text.
// obs: /api/observations answer; link: "home" | "mobile"
export function othersLines(obs, point, link) {
  if (!obs || !obs.available || !T.others.where[link]) return [];
  const out = [];
  const t = (obs.targets || []).find((x) => x.url === point.url);
  if (t && t[link]) {
    const c = t[link];
    if (c.suppressed) out.push(T.others.few);
    else out.push(T.others.point(T.others.where[link], c.G + c.R, c.assessed, c.people), T.others.rest(c));
  }
  const n = (obs.networks || []).find((x) => x.asn === point.asn);
  if (n && n[link] && !n[link].suppressed) out.push(T.others.net(n[link], n[link].points_seen_max === 1));
  return out;
}

// The summary line above the grid, and a note when the data are older than 60 days.
export function othersSummaryText(o, l, now = new Date()) {
  if (!o || !o.available || !o.totals || !o.totals[l] || !o.totals[l].reports) return [];
  const t = o.totals[l];
  const out = [T.others.summary(t.reports, t.people, t.from, t.to)];
  if (o.generated && (now - new Date(o.generated + "T00:00:00Z")) / 86400000 > 60) out.push(T.others.stale);
  return out;
}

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
    : [[T.lHost, point.brand], [T.lNet, `${point.owner} · ${point.asn}`], [T.lCountry, point.country], [T.lWhat, T.panelNoResult]];
  for (const [k, v] of pairs) dl.append(el("dt", {}, k), el("dd", {}, v));
  box.append(dl);
  if (outcome && (outcome.code === "retry_ok" || (outcome.was && outcome.was.code === "retry_ok"))) box.append(el("p", { class: "note" }, T.panelFirstTry));
  for (const n of opts.extra || []) box.append(n);
  box.onkeydown = (e) => { if (e.key === "Escape") close.click(); };
  close.focus();
}
