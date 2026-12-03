// The field of squares: one per point, in groups (the article's networks, then countries), laid out
// to fill its container from edge to edge. Each group starts with a small label tile.
import { el, clear } from "./dom.mjs";
import { T } from "./i18n.mjs";
import { NETS15, displayOrder } from "./nets15.mjs";
import { pendingOutcome } from "./outcomes.mjs";

const BAD = new Set(["P", "S", "N"]);
const MIN_COUNTRY = 4; // a country with fewer squares joins "other countries"

function paint(cell, outcome) {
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

// Groups in display order: [{ name, title, ids }]. The 15 networks of the article first, as one
// group in the article's order; then countries, the biggest first; small countries together.
export function groupsOf(points, mode, names = { first: "15", other: "…" }) {
  const byId = new Map(points.map((p) => [p.id, p]));
  const nets = displayOrder(points, mode);
  const first = nets.filter((g) => g.in15).flatMap((g) => g.ids);
  const countries = new Map();
  for (const g of nets.filter((x) => !x.in15)) {
    for (const id of g.ids) {
      const c = byId.get(id).country;
      if (!countries.has(c)) countries.set(c, []);
      countries.get(c).push(id);
    }
  }
  const own = ([c, ids]) => ids.length >= MIN_COUNTRY && /[A-Za-z]/.test(c);
  const out = [];
  if (first.length) out.push({ name: names.first, title: names.first, ids: first });
  for (const [c, ids] of [...countries].filter(own).sort((a, b) => b[1].length - a[1].length)) out.push({ name: c, title: c, ids });
  const small = [...countries].filter((x) => !own(x)).flatMap(([, ids]) => ids);
  if (small.length) out.push({ name: names.other, title: names.other, ids: small });
  return out;
}

// Chooses columns, rows and the width of a label tile so that everything fills w × h with squares
// as close to square as it gets. sizes: number of squares per group.
export function fit(w, h, sizes) {
  const n = sizes.reduce((a, b) => a + b, 0);
  let best = null;
  for (const span of [1, 2, 3, 4]) {
    best = null;
    const c0 = Math.max(span, Math.round(Math.sqrt((n + span * sizes.length) * w / Math.max(1, h))));
    for (let cols = Math.max(span, c0 - 4); cols <= c0 + 4; cols++) {
      let pos = 0;
      for (const s of sizes) { const left = cols - (pos % cols); if (left < span) pos += left; pos += span + s; }
      const rows = Math.max(1, Math.ceil(pos / cols));
      const cw = w / cols, ch = h / rows;
      const score = Math.abs(Math.log(cw / ch));
      if (!best || score < best.score) best = { cols, rows, span, cw, ch, score };
    }
    if (best.cw * span >= 84) break; // the label is wide enough to read
  }
  return best;
}

// onSelect(point, cell) is called on click or Enter. opts.tip(point, outcome) returns the lines of
// the hover card as [class, text] pairs.
export function buildGrid(container, catalog, mode, table, onSelect, opts = {}) {
  clear(container);
  container.classList.add("mosaic");
  const byId = new Map(catalog.points.map((p) => [p.id, p]));
  const cells = new Map();
  const outcomes = new Map();
  const groups = groupsOf(catalog.points, mode, { first: T.grp15, other: T.grpOther });
  const order = [];
  const groupOf = new Map();
  const netCells = new Map();
  for (const g of groups) {
    g.count = el("span", { class: "gc" }, `0/${g.ids.length}`);
    g.label = el("div", { class: "glabel", title: g.title }, el("span", { class: "gn" }, g.name), g.count);
    for (const id of g.ids) {
      const p = byId.get(id);
      const cell = el("button", { class: "cell", type: "button", "data-id": id });
      paint(cell, pendingOutcome(table));
      cell.setAttribute("aria-label", T.cellLabel(p.brand, p.country, pendingOutcome(table).text));
      cells.set(id, cell);
      groupOf.set(id, g);
      if (!netCells.has(p.asn)) netCells.set(p.asn, []);
      netCells.get(p.asn).push(cell);
      order.push(id);
    }
  }

  // ---- layout: fills the container; runs again when its size changes ----
  let seq = [];
  let cols = 1;
  function layout() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h || !order.length) return;
    const f = fit(w, h, groups.map((g) => g.ids.length));
    cols = f.cols;
    const active = document.activeElement && container.contains(document.activeElement) ? document.activeElement : null;
    seq = [];
    const filler = () => el("span", { class: "cell fill", "aria-hidden": "true" });
    for (const g of groups) {
      const left = cols - (seq.length % cols);
      if (left < f.span) for (let i = 0; i < left; i++) seq.push(filler());
      g.label.style.gridColumn = `span ${f.span}`;
      seq.push(g.label);
      for (let i = 1; i < f.span; i++) seq.push(null); // the label takes these places
      for (const id of g.ids) seq.push(cells.get(id));
    }
    while (seq.length < f.cols * f.rows) seq.push(filler());
    container.style.gridTemplateColumns = `repeat(${f.cols}, 1fr)`;
    container.style.gridTemplateRows = `repeat(${f.rows}, 1fr)`;
    const side = Math.min(f.cw, f.ch);
    container.style.setProperty("--cell", `${Math.floor(side)}px`);
    container.dataset.size = side < 22 ? "s" : side < 40 ? "m" : "l";
    container.replaceChildren(...seq.filter(Boolean));
    if (active) active.focus();
  }
  layout();
  let observer = null;
  if (typeof ResizeObserver !== "undefined") {
    let t = null;
    observer = new ResizeObserver(() => { clearTimeout(t); t = setTimeout(layout, 60); });
    observer.observe(container);
  }

  // ---- the hover card and the highlight of one network ----
  const tip = el("div", { class: "tip", role: "tooltip", hidden: true });
  document.body.append(tip);
  let hot = [];
  function leave() {
    for (const c of hot) c.classList.remove("hot");
    hot = [];
    container.classList.remove("hover");
    tip.hidden = true;
  }
  function enter(cell) {
    leave();
    const p = byId.get(Number(cell.dataset.id));
    hot = netCells.get(p.asn) || [];
    for (const c of hot) c.classList.add("hot");
    container.classList.add("hover");
    if (!opts.tip) return;
    clear(tip);
    for (const [cls, text] of opts.tip(p, outcomes.get(p.id) || pendingOutcome(table))) tip.append(el("div", { class: cls }, text));
    tip.dataset.group = cell.dataset.group;
    tip.hidden = false;
    const r = cell.getBoundingClientRect();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const x = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    const y = r.bottom + 10 + th > window.innerHeight ? r.top - th - 10 : r.bottom + 10;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(Math.max(8, y))}px`;
  }
  const cellOf = (e) => (e.target.closest ? e.target.closest("button.cell") : null);
  const ac = new AbortController();
  const on = (type, fn) => container.addEventListener(type, fn, { signal: ac.signal });
  on("pointerover", (e) => { const c = cellOf(e); if (c) enter(c); else leave(); });
  on("pointerleave", leave);
  on("focusin", (e) => { const c = cellOf(e); if (c) enter(c); });
  on("focusout", leave);
  on("click", (e) => {
    const c = cellOf(e);
    if (!c) return;
    tip.hidden = true;
    if (onSelect) onSelect(byId.get(Number(c.dataset.id)), c);
  });
  // keyboard: left and right move along the order, up and down by a row of the field
  on("keydown", (e) => {
    const cell = cellOf(e);
    if (!cell) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
    if (!step) return;
    e.preventDefault();
    let j = seq.indexOf(cell) + step;
    const dir = step > 0 ? 1 : -1;
    while (j >= 0 && j < seq.length && !(seq[j] && seq[j].matches("button.cell"))) j += dir;
    if (j >= 0 && j < seq.length) seq[j].focus();
  });

  const stats = (ids) => {
    let got = 0, bad = 0, checked = 0;
    for (const id of ids) {
      const o = outcomes.get(id);
      if (!o) continue;
      checked++;
      if (o.group === "G" || o.group === "R") got++;
      if (BAD.has(o.group)) bad++;
    }
    return { got, bad, checked, all: ids.length };
  };
  let selected = null;
  return {
    setOutcome(id, outcome, point = byId.get(id)) {
      const cell = cells.get(id);
      if (!cell) return;
      const fresh = cell.dataset.code !== outcome.code;
      paint(cell, outcome);
      cell.setAttribute("aria-label", T.cellLabel(point.brand, point.country, outcome.text));
      outcomes.set(id, outcome);
      if (fresh) { cell.classList.remove("in"); void cell.offsetWidth; cell.classList.add("in"); }
      const g = groupOf.get(id);
      const s = stats(g.ids);
      g.count.textContent = `${s.got}/${s.checked}`;
      g.label.dataset.bad = s.bad ? "1" : "";
      g.label.title = `${g.title}: ${T.groupCount(s.got, s.checked)}`;
    },
    setRetrying(id, on) { const c = cells.get(id); if (c) c.classList.toggle("retrying", on); },
    counts() {
      const c = { checked: 0, G: 0, R: 0, P: 0, S: 0, N: 0, X: 0 };
      for (const o of outcomes.values()) { c.checked++; c[o.group]++; }
      return c;
    },
    // received and checked among the squares of one network
    net(asn) { return stats((netCells.get(asn) || []).map((c) => Number(c.dataset.id))); },
    select(id) {
      if (selected) selected.classList.remove("sel");
      selected = id === null ? null : cells.get(id) || null;
      if (selected) selected.classList.add("sel");
    },
    onlyBad(on) { container.classList.toggle("only-bad", !!on); },
    size: () => order.length,
    point: (id) => byId.get(id),
    focusFirst() { if (order.length) cells.get(order[0]).focus(); },
    // before another grid is built in the same container
    remove() { ac.abort(); if (observer) observer.disconnect(); tip.remove(); },
  };
}
