// The grid: one square per point, grouped by network, the 15 networks of the article first.
import { el, clear } from "./dom.mjs";
import { T } from "./text.ru.mjs";
import { NETS15, displayOrder } from "./nets15.mjs";
import { pendingOutcome } from "./outcomes.mjs";

function paint(cell, table, outcome) {
  const c = table.colors[outcome.color] || table.colors.white;
  cell.style.backgroundColor = outcome.color === "white" ? "" : c.fill;
  cell.style.color = outcome.color === "white" ? "" : c.ink;
  cell.dataset.code = outcome.code;
  cell.dataset.group = outcome.group || "";
  cell.textContent = outcome.icon;
}

// Points of a result file, for the grid when there is no catalog from the server.
export function catalogFromRows(parsed) {
  const seen = new Set();
  const points = [];
  for (const r of parsed.rows) {
    if (r.dup || seen.has(r.url)) continue;
    seen.add(r.url);
    points.push({ id: points.length + 1, asn: r.asn, owner: r.owner, brand: r.brand, country: r.country, url: r.url,
      scheme: /^http:\/\//i.test(r.url) ? "http" : "https", in15: NETS15.includes(r.asn), quick: true });
  }
  return { points, total: points.length, nets15: NETS15 };
}

// onSelect(point) is called on click or Enter.
export function buildGrid(container, catalog, mode, table, onSelect) {
  clear(container);
  const byId = new Map(catalog.points.map((p) => [p.id, p]));
  const cells = new Map();
  const groupOf = new Map();
  const groups = displayOrder(catalog.points, mode);
  const order = [];
  const blocks = [[T.block15, groups.filter((g) => g.in15)], [T.blockRest, groups.filter((g) => !g.in15)]];
  for (const [title, list] of blocks) {
    if (!list.length) continue;
    const block = el("section", { class: "block" }, el("h3", {}, title));
    for (const g of list) {
      const count = el("span", { class: "gcount" }, T.groupCount(0, 0));
      const row = el("div", { class: "cells", role: "group", "aria-label": `${g.owner} · ${g.asn}` });
      const info = { count, ids: g.ids, outcomes: new Map() };
      for (const id of g.ids) {
        const p = byId.get(id);
        const cell = el("button", { class: "cell", type: "button", "data-id": id });
        paint(cell, table, pendingOutcome(table));
        cell.title = T.cellLabel(p.brand, p.country, table.pending.text);
        cell.setAttribute("aria-label", cell.title);
        cell.addEventListener("click", () => onSelect && onSelect(p, cell));
        cells.set(id, cell);
        groupOf.set(id, info);
        order.push(id);
        row.append(cell);
      }
      block.append(el("div", { class: "group" }, el("div", { class: "ghead" }, el("span", { class: "gname" }, `${g.owner} · ${g.asn}`), count), row));
    }
    container.append(block);
  }
  // keyboard: arrows move along the order, up and down jump a row of the same group
  container.addEventListener("keydown", (e) => {
    const cell = e.target.closest && e.target.closest("button.cell");
    if (!cell) return;
    const i = order.indexOf(Number(cell.dataset.id));
    let j = null;
    if (e.key === "ArrowRight") j = i + 1;
    else if (e.key === "ArrowLeft") j = i - 1;
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const perRow = Math.max(1, Math.round(cell.parentElement.clientWidth / (cell.offsetWidth + 4)));
      j = i + (e.key === "ArrowDown" ? perRow : -perRow);
    }
    if (j === null) return;
    e.preventDefault();
    j = Math.max(0, Math.min(order.length - 1, j));
    cells.get(order[j]).focus();
  });

  const counts = () => {
    const c = { checked: 0, G: 0, R: 0, P: 0, S: 0, N: 0, X: 0 };
    for (const info of new Set(groupOf.values())) for (const o of info.outcomes.values()) { c.checked++; c[o.group]++; }
    return c;
  };
  return {
    setOutcome(id, outcome, point = byId.get(id)) {
      const cell = cells.get(id);
      if (!cell) return;
      paint(cell, table, outcome);
      cell.title = T.cellLabel(point.brand, point.country, outcome.text);
      cell.setAttribute("aria-label", cell.title);
      const info = groupOf.get(id);
      info.outcomes.set(id, outcome);
      const got = [...info.outcomes.values()].filter((o) => o.group === "G" || o.group === "R").length;
      info.count.textContent = T.groupCount(got, info.outcomes.size);
    },
    setRetrying(id, on) { const c = cells.get(id); if (c) c.classList.toggle("retrying", on); },
    counts,
    point: (id) => byId.get(id),
    focusFirst() { if (order.length) cells.get(order[0]).focus(); },
  };
}
