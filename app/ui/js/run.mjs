// The scan page: a summary on top, the field of squares on the whole screen, fed by the server's
// event stream; the start form lies over the empty field.
import { T, lang, applyLang } from "./i18n.mjs";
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
const pointRows = new Map(); // id -> { row, outcome }
const retried = new Set();
let total = 0, retryTotal = 0;
const shownWarns = new Set();
let pending = [];
let flushTimer = null;
let startedAt = 0, clockTimer = null, onlyBad = false;
let ended = null; // the outcome event, shown once "closed" says the final rows are in
const today = () => new Date().toISOString().slice(0, 10);

function controlMap(list) {
  const m = new Map();
  for (const o of list || []) { if (!m.has(o.url)) m.set(o.url, []); m.get(o.url).push({ date: o.date, status: o.status }); }
  for (const l of m.values()) l.sort((a, b) => (a.date < b.date ? -1 : 1));
  return m;
}

function legend() {
  const box = clear($("legend"));
  box.hidden = false;
  const sw = { "·": "white", "✓": "green", "↻": "yellow", "½": "yellow", "■ ◌": "red", "×": "dark", "–": "light" };
  for (const [icon, text] of T.legend) box.append(el("span", {}, el("span", { class: `sw c-${sw[icon]}` }, icon.split(" ")[0]), text));
  box.title = T.legendNote;
}

const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
function clock() { if (startedAt) $("clock").textContent = T.elapsed(span(Date.now() - startedAt)); }
function startClock() {
  startedAt = Date.now();
  clearInterval(clockTimer);
  clockTimer = setInterval(clock, 1000);
  clock();
}

// The summary: three big numbers, then the progress line.
function counters() {
  const c = grid.counts();
  const all = total || grid.size();
  $("status").textContent = T.checked(c.checked, total || "…") + (retryTotal ? ` · ${T.retries(retried.size, retryTotal)}` : "");
  const bad = c.P + c.S + c.N;
  const box = clear($("counters"));
  const stat = (cls, n, name, extra = {}) => el(extra.onclick ? "button" : "div", { class: `stat ${cls}`, type: extra.onclick ? "button" : null, ...extra },
    el("b", {}, String(n)), el("span", {}, name));
  box.append(
    stat("ok", c.G + c.R, T.sum.ok),
    stat(`bad${bad ? " has" : ""}`, bad, T.sum.bad, { title: T.onlyBad, "aria-pressed": onlyBad ? "true" : "false",
      onclick: () => { onlyBad = !onlyBad; grid.onlyBad(onlyBad); counters(); } }),
    stat("wait", Math.max(0, all - c.checked), T.sum.wait));
  if (c.X) box.append(stat("skip", c.X, T.sum.skip));
  $("bar").style.width = `${all ? Math.min(100, (100 * c.checked) / all) : 0}%`;
}

function schedule(fn) {
  pending.push(fn);
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; const p = pending; pending = []; for (const f of p) f(); counters(); }, 100);
}

function toast(text) {
  const close = el("button", { type: "button", class: "x", "aria-label": T.panelClose, onclick: () => box.remove() }, "×");
  const box = el("div", { class: "warn", role: "status" }, el("span", {}, text), close);
  $("warns").append(box);
}
function warn(code) {
  if (shownWarns.has(code)) return;
  shownWarns.add(code);
  toast(T.warns[code] || code);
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
    // the final rows of the file come after "outcome"; the card counts them, so it waits for "closed"
    case "outcome": ended = ev; break;
    case "closed": if (ended) { const e = ended; ended = null; schedule(() => showOutcome(e)); } break;
    default: break;
  }
}

function showOutcome(ev) {
  $("stop").hidden = true;
  clearInterval(clockTimer);
  $("grid").classList.remove("scanning");
  if (startedAt) {
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    $("clock").textContent = T.finishedAt(hm, span(now - startedAt));
  }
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
  box.dataset.outcome = ev.outcome;
  box.append(el("p", { class: "status" }, text));
  const c = grid.counts();
  if (c.checked) box.append(el("p", { class: "note" }, T.countsLine(c)));
  for (const t of othersSummaryText(obs, link)) box.append(el("p", { class: "note" }, t));
  const acts = el("div", { class: "acts" });
  if (ev.hasFile) acts.append(report);
  if (ev.outcome === "refused-country") acts.append(el("button", { type: "button", onclick: () => begin(true) }, T.anyway));
  else if (!ev.hasFile) acts.append(again);
  box.append(acts);
  box.setAttribute("tabindex", "-1");
  box.focus();
}

let lastInfo = null;
// The hover card: what, where, and the one number that matters most.
function tipLines(point, outcome) {
  const got = pointRows.get(point.id);
  const lines = [["t1", point.brand], ["t2", `${point.owner} · ${point.asn} · ${point.country}`], ["t3", outcome.text]];
  if (got && Number(got.row.t_total) > 0) lines.push(["t2", `${Math.floor(Number(got.row.bytes) / 1024)} KB · ${got.row.t_total} ms`]);
  lines.push(["t4", T.tipHint]);
  return lines;
}

function openPanel(point, cell) {
  const got = pointRows.get(point.id);
  const n = grid.net(point.asn);
  const extra = [];
  if (n.checked) extra.push(el("p", { class: "note strong" }, T.netLine(n.got, n.checked, n.all)));
  for (const t of othersLines(obs, point, link)) extra.push(el("p", { class: "note" }, t));
  extra.push(el("p", { class: "note" }, T.legendNote));
  const next = el("p", { class: "note" }, `${T.next} `,
    el("a", { href: "/report.html", "data-nav": true }, T.navReport), " · ", el("a", { href: "/method.html", "data-nav": true }, T.navMethod));
  wireNav(next);
  extra.push(next);
  grid.select(point.id);
  showPanel($("panel"), table, point, got ? got.row : null, got ? got.outcome : null, { onClose: () => { grid.select(null); cell.focus(); }, extra });
}

async function follow(since) {
  try {
    await api.events(since, (ev) => { if (ev.type === "info") lastInfo = ev; onEvent(ev); });
  } catch {
    toast(T.lostConnection);
  }
}

function field(runMode) {
  if (grid) grid.remove();
  $("panel").hidden = true;
  onlyBad = false;
  grid = buildGrid($("grid"), catalog, runMode, table, openPanel, { tip: tipLines });
}

function showRun(runMode) {
  $("start").hidden = true;
  $("run").hidden = false;
  $("stop").textContent = T.stop;
  $("stop").onclick = async () => { $("stop").disabled = true; await api.stop(); };
  legend();
  field(runMode);
  $("grid").classList.add("scanning");
  startClock();
  counters();
}

async function begin(anyCountry = false) {
  const before = await api.state();
  const r = await api.run({ mode, link, anyCountry });
  if (r.status !== 201) return;
  pointRows.clear(); retried.clear(); shownWarns.clear(); total = 0; retryTotal = 0; ended = null;
  clear($("warns")); $("outcome").hidden = true; $("stop").hidden = false; $("stop").disabled = false;
  showRun(mode);
  follow(before.seq);
}

function form() {
  const box = clear($("start"));
  box.hidden = false;
  field(mode);
  const startBtn = el("button", { type: "button", class: "go", disabled: true, onclick: () => begin(false) }, T.start);
  const radio = (name, value, text, checked) => el("label", {},
    el("input", { type: "radio", name, value, checked, onchange: () => {
      if (name === "link") { link = value; startBtn.disabled = false; } else { mode = value; field(mode); }
    } }), " ", text);
  box.append(
    el("h1", {}, T.title),
    el("p", { class: "lead" }, T.lead),
    el("div", { class: "pick" },
      el("fieldset", {}, el("legend", {}, T.link),
        radio("link", "home", T.linkHome), radio("link", "mobile", T.linkMobile), radio("link", "office", T.linkOffice)),
      el("fieldset", {}, el("legend", {}, T.mode),
        radio("mode", "quick", T.modeQuick(catalog.quick), true), radio("mode", "full", T.modeFull(catalog.total)))),
    startBtn,
    el("div", { class: "what" }, el("h2", {}, T.whatHappens),
      el("p", {}, T.what1), el("p", {}, T.what2), el("p", {}, T.what3), el("p", {}, T.what4(catalog.resultsDir)), el("p", {}, T.what5(catalog.impl))));
}

async function main() {
  applyLang("run");
  $("top").append(header(T, "run", lang));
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
