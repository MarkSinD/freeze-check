// The "Замер" page: the form, then the live grid fed by the server's event stream.
import { T } from "./text.ru.mjs";
import { el, clear, header } from "./dom.mjs";
import { takeKey, withKey, wireNav } from "./key.mjs";
import { makeApi } from "./api.mjs";
import { buildGrid } from "./grid.mjs";
import { showPanel, othersLines, othersSummaryText } from "./panel.mjs";
import { classify, applyControl, rowObject } from "./outcomes.mjs";
import { statusAt } from "./control.mjs";

const $ = (id) => document.getElementById(id);
let table, catalog, api, grid, control, obs = null;
let mode = "quick", link = null;
const pointRows = new Map(); // id -> { row, outcome, format }
const retried = new Set();
let total = 0, retryTotal = 0;
const shownWarns = new Set();
let pending = [];
let flushTimer = null;
const today = () => new Date().toISOString().slice(0, 10);

function controlMap(list) {
  const m = new Map();
  for (const o of list || []) { if (!m.has(o.url)) m.set(o.url, []); m.get(o.url).push({ date: o.date, status: o.status }); }
  for (const l of m.values()) l.sort((a, b) => (a.date < b.date ? -1 : 1));
  return m;
}

function legend() {
  const box = clear($("legend"));
  const sw = { "·": "white", "✓": "green", "↻": "yellow", "½": "yellow", "■ ◌": "red", "×": "dark", "–": "light" };
  for (const [icon, text] of T.legend) {
    const c = table.colors[sw[icon]];
    const s = el("span", { class: "sw" }, icon.split(" ")[0]);
    if (sw[icon] !== "white") { s.style.backgroundColor = c.fill; s.style.color = c.ink; }
    box.append(el("span", {}, s, text));
  }
  if (!box.nextElementSibling || !box.nextElementSibling.classList.contains("legend-note")) box.after(el("p", { class: "legend-note" }, T.legendNote));
}

function counters() {
  const c = grid.counts();
  $("status").textContent = T.checked(c.checked, total || "…") + (retryTotal ? ` · ${T.retries(retried.size, retryTotal)}` : "");
  const box = clear($("counters"));
  for (const g of ["G", "R", "P", "S", "N", "X"]) box.append(el("span", {}, `${T.groups[g]}: `, el("b", {}, String(c[g]))));
}

function schedule(fn) {
  pending.push(fn);
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; const p = pending; pending = []; for (const f of p) f(); counters(); }, 100);
}

function warn(code) {
  if (shownWarns.has(code)) return;
  shownWarns.add(code);
  $("warns").append(el("div", { class: "warn", role: "status" }, T.warns[code] || code));
}

function setPoint(id, fields, firstPass) {
  const row = rowObject(fields);
  let outcome = classify(table, row, { format: "v2", firstPass });
  if (!firstPass) outcome = applyControl(table, outcome, statusAt(control, row.url, today()));
  pointRows.set(id, { row, outcome });
  grid.setOutcome(id, outcome);
}

function onEvent(ev) {
  switch (ev.type) {
    case "plan": total = ev.total; schedule(() => {}); break;
    case "row": schedule(() => setPoint(ev.id, ev.fields, true)); break;
    case "retry-start": retryTotal = ev.count; schedule(() => {}); break;
    case "retry": schedule(() => { retried.add(ev.id); grid.setRetrying(ev.id, true); }); break;
    case "warn": schedule(() => warn(ev.code)); break;
    case "info": break;
    case "final": schedule(() => { setPoint(ev.id, ev.fields, false); grid.setRetrying(ev.id, false); }); break;
    case "outcome": schedule(() => showOutcome(ev)); break;
    default: break;
  }
}

function showOutcome(ev) {
  $("stop").hidden = true;
  const box = clear($("outcome"));
  box.hidden = false;
  const report = el("button", { type: "button", onclick: () => { location.href = withKey("/report.html"); } }, T.seeReport);
  const again = el("button", { type: "button", class: "secondary", onclick: () => { location.replace(withKey("/")); location.reload(); } }, T.again);
  let text;
  if (ev.outcome === "complete") text = T.done.complete;
  else if (ev.outcome === "incomplete") text = T.done.incomplete;
  else if (ev.outcome === "stopped") text = ev.hasFile ? T.done.stoppedFile : T.done.stoppedNoFile;
  else if (ev.outcome === "refused-country") text = T.done.refused(lastInfo ? lastInfo.country : "?");
  else text = T.done.error;
  box.append(el("p", { class: "status" }, text));
  if (ev.hasFile) box.append(report);
  if (ev.outcome === "refused-country") {
    box.append(el("button", { type: "button", onclick: () => begin(true) }, T.anyway));
  } else if (!ev.hasFile) box.append(again);
  box.setAttribute("tabindex", "-1");
  box.focus();
}

let lastInfo = null;
function openPanel(point, cell) {
  const got = pointRows.get(point.id);
  const extra = othersLines(obs, point, link).map((t) => el("p", { class: "note" }, t));
  showPanel($("panel"), table, point, got ? got.row : null, got ? got.outcome : null, { onClose: () => cell.focus(), extra });
}

async function follow(since) {
  try {
    await api.events(since, (ev) => { if (ev.type === "info") lastInfo = ev; onEvent(ev); });
  } catch {
    $("warns").append(el("div", { class: "warn", role: "status" }, T.lostConnection));
  }
}

function showRun(runMode) {
  $("start").hidden = true;
  $("run").hidden = false;
  $("stop").textContent = T.stop;
  $("stop").onclick = async () => { $("stop").disabled = true; await api.stop(); };
  legend();
  othersSummary();
  grid = buildGrid($("grid"), catalog, runMode, table, openPanel);
  counters();
}

async function begin(anyCountry = false) {
  const before = await api.state();
  const r = await api.run({ mode, link, anyCountry });
  if (r.status !== 201) return;
  pointRows.clear(); retried.clear(); shownWarns.clear(); total = 0; retryTotal = 0;
  clear($("warns")); $("outcome").hidden = true; $("stop").hidden = false; $("stop").disabled = false;
  showRun(mode);
  follow(before.seq);
}

function othersSummary() {
  const box = $("others") || el("div", { id: "others" });
  clear(box);
  for (const t of othersSummaryText(obs, link)) box.append(el("p", { class: "note" }, t));
  $("legend").before(box);
}

function form() {
  const box = clear($("start"));
  box.hidden = false;
  const startBtn = el("button", { type: "button", disabled: true, onclick: () => begin(false) }, T.start);
  const radio = (name, value, text, checked) => el("label", {},
    el("input", { type: "radio", name, value, checked, onchange: () => { if (name === "link") { link = value; startBtn.disabled = false; } else mode = value; } }), " ", text);
  box.append(
    el("h1", {}, T.title),
    el("fieldset", {}, el("legend", {}, T.link),
      radio("link", "home", T.linkHome), radio("link", "mobile", T.linkMobile), radio("link", "office", T.linkOffice)),
    el("fieldset", {}, el("legend", {}, T.mode),
      radio("mode", "quick", T.modeQuick(catalog.quick), true), radio("mode", "full", T.modeFull(catalog.total))),
    el("div", { class: "what" }, el("h2", {}, T.whatHappens),
      el("p", {}, T.what1), el("p", {}, T.what2), el("p", {}, T.what3), el("p", {}, T.what4(catalog.resultsDir)), el("p", {}, T.what5(catalog.impl))),
    startBtn);
}

async function main() {
  $("top").append(header(T, "run"));
  wireNav();
  const key = takeKey();
  if (!key) { const b = $("nokey"); b.hidden = false; b.append(el("p", { class: "status" }, T.noKey)); return; }
  api = makeApi(key);
  table = await (await fetch("js/outcomes-table.json")).json();
  catalog = await api.catalog();
  control = controlMap(catalog.control);
  try { obs = await api.observations(); } catch { obs = null; }
  const st = await api.state();
  if (st.run && st.run.phase !== "done") {
    mode = st.run.mode;
    link = st.run.link;
    total = st.run.total;
    retryTotal = st.run.retryTotal;
    showRun(st.run.mode);
    for (const w of st.run.warns) warn(w);
    for (const [id, p] of Object.entries(st.run.points)) {
      if (p.final) setPoint(Number(id), p.final, false);
      else if (p.first) setPoint(Number(id), p.first, true);
      if (p.retries.length && !p.final) { retried.add(Number(id)); grid.setRetrying(Number(id), true); }
    }
    counters();
    follow(st.seq);
  } else form();
}

main();
