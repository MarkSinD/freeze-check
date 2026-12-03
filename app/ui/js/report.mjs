// The "Итог" page: the last run of the app, or any result file opened from the disk.
import { T, lang, applyLang } from "./i18n.mjs";
import { el, clear, header } from "./dom.mjs";
import { takeKey, wireNav } from "./key.mjs";
import { makeApi } from "./api.mjs";
import { parse, LIMITS } from "./parse.mjs";
import { classify, applyControl } from "./outcomes.mjs";
import { statusAt } from "./control.mjs";
import { buildGrid, catalogFromRows } from "./grid.mjs";
import { showPanel, othersLines } from "./panel.mjs";
import { showShare } from "./share.mjs";

const $ = (id) => document.getElementById(id);
let table;
let control = new Map();
let obs = null;
let serverCatalog = null;

export function controlMap(list) {
  const m = new Map();
  for (const o of list || []) { if (!m.has(o.url)) m.set(o.url, []); m.get(o.url).push({ date: o.date, status: o.status }); }
  for (const l of m.values()) l.sort((a, b) => (a.date < b.date ? -1 : 1));
  return m;
}

function showError(code, detail) {
  const msg = T.errors[code];
  const box = $("error");
  box.hidden = false;
  box.textContent = typeof msg === "function" ? msg(detail) : msg || code;
  $("result").hidden = true;
}

function legend() {
  const box = clear($("legend"));
  const sw = { "·": "white", "✓": "green", "↻": "yellow", "½": "yellow", "■ ◌": "red", "×": "dark", "–": "light" };
  for (const [icon, text] of T.legend) {
    if (icon === "·") continue;
    const s = el("span", { class: `sw c-${sw[icon]}` }, icon.split(" ")[0]);
    box.append(el("span", {}, s, text));
  }
}

function routeText(h, format) {
  if (format === "v1") return T.notRecorded;
  if (h.route === "split" || (h.country && h.country !== "RU" && /^[A-Z]{2}$/.test(h.country))) return T.routeOut;
  if (h.route === "direct") return T.routeDirect;
  return T.routeUnknown;
}

export function render(parsed, extra = {}) {
  $("error").hidden = true;
  $("result").hidden = false;
  const h = parsed.header;
  const v1 = parsed.format === "v1";
  const date = (h.date || "").slice(0, 10);
  // passport
  const pass = [
    [T.pDate, h.date || "—"], [T.pFormat, `v${v1 ? 1 : 2}`],
    [T.pMode, v1 ? T.notRecorded : T.modeNames[h.mode] || h.mode || "—"],
    [T.pLink, v1 ? T.notRecorded : T.linkNames[h.link] || T.notSet],
    [T.pCountry, h.country || "—"], [T.pRoute, routeText(h, parsed.format)],
    [T.pImpl, v1 ? T.notRecorded : h.impl === "ps" ? T.implPs : T.implSh],
  ];
  const dl = el("dl", {});
  for (const [k, v] of pass) dl.append(el("dt", {}, k), el("dd", {}, v));
  clear($("passport")).append(dl);
  // completeness
  const c = parsed.counts;
  const box = clear($("complete"));
  box.append(el("p", {}, T.completeness(c.rows, c.unique, c.expected ?? "—", c.missing ?? "—")));
  const dups = parsed.warnings.some((w) => w.code === "dup-url");
  if ((c.missing || 0) > 0 || dups || (c.expected && c.unique < c.expected)) box.append(el("div", { class: "warn", role: "status" }, T.incomplete));
  $("one").textContent = T.oneConnection;
  clear($("v1note"));
  if (v1) $("v1note").append(el("p", { class: "note" }, T.v1note));
  // outcomes per unique point
  const catalog = catalogFromRows(parsed);
  const rowOf = new Map();
  for (const r of parsed.rows) if (!r.dup && !rowOf.has(r.url)) rowOf.set(r.url, r);
  const counts = { G: 0, R: 0, P: 0, S: 0, N: 0, X: 0 };
  const items = catalog.points.map((p) => {
    const row = rowOf.get(p.url);
    let o = classify(table, row, { format: parsed.format });
    if (!v1) o = applyControl(table, o, statusAt(control, row.url, date));
    counts[o.group]++;
    return { p, row, o };
  });
  $("counts").textContent = T.countsLine(counts);
  const sb = $("shareBtn");
  $("share").hidden = true;
  sb.textContent = T.share.button;
  sb.hidden = !(parsed.format === "v2" && serverCatalog);
  sb.onclick = () => showShare($("share"), table, parsed, serverCatalog);
  legend();
  const grid = buildGrid($("grid"), catalog, "full", table, (p, cell) => {
    grid.select(p.id);
    const it = items[p.id - 1];
    const extra = othersLines(obs, p, h.link).map((t) => el("p", { class: "note" }, t));
    showPanel($("panel"), table, p, it.row, it.o, { format: parsed.format, onClose: () => { grid.select(null); cell.focus(); }, extra });
  });
  for (const it of items) grid.setOutcome(it.p.id, it.o);
  // the table, its filter and search
  let group = "", query = "";
  const tbl = $("points");
  const draw = () => {
    clear(tbl);
    tbl.append(el("thead", {}, el("tr", {}, T.cols.map((x) => el("th", {}, x)))));
    const tb = el("tbody", {});
    for (const it of items) {
      if (group && it.o.group !== group) continue;
      const hay = `${it.p.brand} ${it.p.owner} ${it.p.asn} ${it.p.country}`.toLowerCase();
      if (query && !hay.includes(query)) continue;
      tb.append(el("tr", {}, el("td", {}, it.p.brand), el("td", {}, `${it.p.owner} · ${it.p.asn}`), el("td", {}, it.p.country),
        el("td", {}, it.o.text), el("td", {}, String(it.row.bytes)), el("td", {}, it.row.tries || "—")));
    }
    tbl.append(tb);
  };
  $("tableTitle").textContent = T.tableTitle;
  const f = clear($("filters"));
  const btns = [];
  for (const [g, name] of [["", T.all], ...Object.entries(T.groups)]) {
    const b = el("button", { type: "button", class: "secondary", "aria-pressed": g === "" ? "true" : "false",
      onclick: () => { group = g; for (const x of btns) x.setAttribute("aria-pressed", x === b ? "true" : "false"); draw(); } }, name);
    btns.push(b); f.append(b);
  }
  const s = $("search");
  s.placeholder = T.search; s.setAttribute("aria-label", T.search); s.value = "";
  s.oninput = () => { query = s.value.trim().toLowerCase(); draw(); };
  draw();
  // warnings of the parser
  const w = clear($("warnings"));
  for (const x of parsed.warnings) {
    const m = T.errors[x.code];
    w.append(el("p", { class: "note" }, typeof m === "function" ? m(x.line) : m || x.code));
  }
  $("where").textContent = extra.where || "";
}

function showText(text, where) {
  const p = parse(text);
  if (!p.ok) { showError(p.error, p.detail); return; }
  render(p, { where });
}

async function main() {
  applyLang("report");
  $("top").append(header(T, "report", lang));
  wireNav();
  $("title").textContent = T.reportTitle;
  $("open").textContent = T.openFile;
  $("hint").textContent = T.pickFile;
  $("open").onclick = () => $("file").click();
  table = await (await fetch("js/outcomes-table.json")).json();
  $("file").onchange = async () => {
    const file = $("file").files[0];
    if (!file) return;
    if (file.size > LIMITS.bytes) { showError("too-big"); return; }
    const text = await file.text();
    $("file").value = "";
    showText(text, T.fileName(file.name));
  };
  const key = takeKey();
  if (!key) return;
  const api = makeApi(key);
  try {
    const [st, cat] = [await api.state(), await api.catalog()];
    control = controlMap(cat.control);
    serverCatalog = cat;
    try { obs = await api.observations(); } catch { obs = null; }
    if (st.run && st.run.hasFile) showText(await api.result(), T.savedIn(cat.resultsDir));
  } catch { /* no server data: the file picker still works */ }
}

main();
