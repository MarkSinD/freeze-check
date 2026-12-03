// Turns one result row into an outcome: code, group, colour, icon, text.
// The rules live only in outcomes-table.json; this module just reads them.
// Works in the browser and in Node: no imports.

export const COLS_V2 = ["verdict", "bytes", "asn", "owner", "brand", "country", "url", "stage", "http", "rc",
  "t_dns", "t_tcp", "t_tls", "t_first", "t_total", "ipv", "redirects", "tries"];
const NUMERIC = new Set(["bytes", "t_dns", "t_tcp", "t_tls", "t_first", "t_total", "redirects"]);

// Texts of another language: { now, texts: { code: text }, labels: {...} }. null means the Russian
// texts of outcomes-table.json and of this module.
let L = null;
export function setOutcomeLocale(l) { L = l || null; }
const say = (code, text) => (L && L.texts[code]) || text;

export function schemeOf(url) {
  return /^http:\/\//i.test(String(url || "")) ? "http" : "https";
}

export function pendingOutcome(table) {
  const p = table.pending;
  return { code: p.code, group: p.group, color: p.color, icon: p.icon, text: say(p.code, p.text) };
}

// fields: 17 or 18 strings in the order of COLS_V2. Numbers become numbers.
export function rowObject(fields) {
  const o = {};
  COLS_V2.forEach((name, i) => {
    if (i >= fields.length) return;
    o[name] = NUMERIC.has(name) ? Number(fields[i]) : fields[i];
  });
  return o;
}

function fill(text, row, extra = {}) {
  const kb = Math.floor(Number(row.bytes || 0) / 1024);
  const v = { kb, http: row.http, verdict: row.verdict, stage: row.stage, ...extra };
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in v && v[k] !== undefined ? String(v[k]) : m));
}

function matches(when, row) {
  for (const [k, want] of Object.entries(when)) {
    if (k === "verdict" && !want.includes(row.verdict)) return false;
    if (k === "stage" && !want.includes(row.stage)) return false;
    if (k === "scheme" && !want.includes(schemeOf(row.url))) return false;
    if (k === "bytes_min" && !(Number(row.bytes) >= want)) return false;
    if (k === "t_tls_min" && !(Number(row.t_tls) >= want)) return false;
  }
  return true;
}

function out(table, rule, row, extra, key = rule.code) {
  return {
    code: rule.code, group: rule.group, color: table.groups[rule.group].color, icon: rule.icon,
    text: fill(say(key, rule.text), row, extra),
  };
}

// opts: { format: "v1" | "v2", firstPass: false }
export function classify(table, row, opts = {}) {
  if (opts.format === "v1") {
    const r = table.v1[row.verdict] || table.v1["*"];
    return out(table, r, row, undefined, r.code === "unknown" ? "unknown_v1" : r.code);
  }
  for (const rule of table.rules) {
    if (opts.firstPass && rule.when.verdict && rule.when.verdict.includes("FLAKY")) continue;
    if (matches(rule.when, row)) return out(table, rule, row);
  }
  throw new Error("outcome table has no catch-all rule");
}

// The control journal says the point failed from abroad on that date: the row is out of the count.
// st: result of statusAt() from control.mjs.
export function applyControl(table, outcome, st) {
  if (!st || st.state !== "failed" || outcome.group === "G" || outcome.group === "R") return outcome;
  const d = table.dead;
  return {
    code: d.code, group: d.group, color: table.groups[d.group].color, icon: d.icon,
    text: fill(say(d.code, d.text), {}, { from: st.from, to: L && st.to === "н. в." ? L.now : st.to }), was: outcome,
  };
}

// ---- details for the panel ----
const ms = (n) => `${n} ${L ? L.labels.ms : "мс"}`;

export function connectTime(row) {
  const d = Number(row.t_dns), t = Number(row.t_tcp);
  if (t > 0 && d > 0 && t >= d) return ms(t - d);
  if (t > 0 && d === 0) return `${t} ${L ? L.labels.fromStart : "мс от начала запроса"}`;
  return "—";
}

export function tlsTime(row) {
  if (schemeOf(row.url) === "http") return L ? L.labels.na : "не применяется";
  const t = Number(row.t_tcp), s = Number(row.t_tls);
  if (s > 0 && t > 0 && s >= t) return ms(s - t);
  return "—";
}

function tries(row) {
  const m = /^(\d+)\/(\d+)$/.exec(String(row.tries || ""));
  if (L) return m ? L.labels.failedOf(m[1], m[2]) : L.labels.firstTry;
  return m ? `неудачных ${m[1]} из ${m[2]}` : "первая попытка";
}

// Pairs [label, value] in the order of the details panel (specs/ui.md).
export function details(table, row, opts = {}) {
  const o = classify(table, row, opts);
  const l = L ? L.labels : { host: "Хостинг", net: "Сеть", country: "Страна", what: "Что произошло", got: "Получено", bytes: "байт",
    proto: "Протокол", tcp: "Соединение (TCP), почти пинг", tls: "TLS", first: "До первого байта", total: "Всего",
    http: "Код HTTP", noAnswer: "ответа не было", curl: "Код curl", addr: "Адрес", tries: "Попытки" };
  const base = [
    [l.host, row.brand],
    [l.net, `${row.owner} · ${row.asn}`],
    [l.country, row.country],
    [l.what, opts.outcome ? opts.outcome.text : o.text],
    [l.got, `${row.bytes} ${l.bytes}`],
  ];
  if (opts.format === "v1") return base;
  return base.concat([
    [l.proto, schemeOf(row.url)],
    [l.tcp, connectTime(row)],
    [l.tls, tlsTime(row)],
    [l.first, Number(row.t_first) > 0 ? ms(row.t_first) : "—"],
    [l.total, ms(row.t_total)],
    [l.http, row.http === "000" ? l.noAnswer : String(row.http)],
    [l.curl, String(row.rc)],
    [l.addr, row.ipv === "4" ? "IPv4" : row.ipv === "6" ? "IPv6" : "—"],
    [l.tries, tries(row)],
  ]);
}
