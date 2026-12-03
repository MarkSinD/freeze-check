// Builds the file a person may send: rebuilt from checked values, not copied from the original.
// Reference fields come from the app's list of points; free text never passes. Works in Node too.
import { groupCounts } from "./parse.mjs";

const COLS = ["verdict", "bytes", "asn", "owner", "brand", "country", "url", "stage", "http", "rc", "t_dns", "t_tcp",
  "t_tls", "t_first", "t_total", "ipv", "redirects", "tries"];
const ORDER = ["country", "label", "date", "v", "mode", "net", "link", "route", "proxy_env", "tls", "os", "jobs", "retry",
  "expected", "missing", "missing_retries", "curl"];
const STAGES = ["dns", "tcp", "tcp_or_tls", "tls", "noreply", "http", "empty", "body", "ok"];
const VERDICTS = ["PASS", "SLOW", "FROZEN", "NONE", "FLAKY"];
const intIn = (v, lo, hi) => /^\d+$/.test(String(v)) && Number(v) >= lo && Number(v) <= hi;

function cleanHeader(h) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(h.date || "")) throw Object.assign(new Error("bad-date"), { code: "bad-date" });
  if (!["quick", "full"].includes(h.mode)) throw Object.assign(new Error("bad-header"), { code: "bad-header" });
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  // Only values the scripts can write: a free word could carry a name or a note.
  const TLS = ["schannel", "securetransport", "libressl", "openssl", "gnutls", "mbedtls", "wolfssl", "rustls", "unknown"];
  const OS = ["linux", "macos", "windows", "other"];
  const num = (v) => (intIn(v, 0, 100000) ? String(Number(v)) : "0");
  const net = (/^(AS\d+)/.exec(h.net || "") || [])[1] || "unknown";
  const f = {
    country: /^[A-Z]{2}$/.test(h.country || "") ? h.country : "??",
    label: "-", date: h.date.slice(0, 13) + ":00:00Z", v: "2", mode: h.mode, net,
    link: pick(h.link, ["home", "mobile", "office", "-"], "-"),
    route: pick(h.route, ["direct", "split", "unknown", "off"], "unknown"),
    proxy_env: pick(h.proxy_env, ["no", "yes", "used"], "unknown"),
    tls: pick(h.tls, TLS, "unknown"), os: pick(h.os, OS, "other"), jobs: num(h.jobs),
    retry: /^(\d{1,2}|off|skipped)$/.test(String(h.retry || "")) ? String(h.retry) : "unknown",
    expected: num(h.expected), missing: num(h.missing), missing_retries: num(h.missing_retries),
    curl: /^\d{1,2}\.\d{1,3}\.\d{1,3}$/.test(h.curl || "") ? h.curl : "unknown",   // three numbers; four would be an address
  };
  let line = "# freeze-check scan " + ORDER.map((k) => `${k}=${f[k]}`).join(" ");
  if (h.impl === "ps") line += " impl=ps";
  return { line, fields: f };
}

function validRow(r) {
  return VERDICTS.includes(r.verdict) && STAGES.includes(r.stage) && /^\d{3}$/.test(r.http) && intIn(r.rc, 0, 255)
    && intIn(r.bytes, 0, 300000) && ["t_dns", "t_tcp", "t_tls", "t_first", "t_total"].every((k) => intIn(r[k], 0, 600000))
    && ["4", "6", "-"].includes(r.ipv) && intIn(r.redirects, 0, 50) && /^\d\/\d$/.test(r.tries || "");
}

// parsed: parse() of a v2 file; catalog: { points: [{url, asn, owner, brand, country}] }
// returns { text, line, removed: [strings], rows }
export function buildClean(table, parsed, catalog, T) {
  if (parsed.format !== "v2") throw Object.assign(new Error("v1-not-supported"), { code: "v1-not-supported" });
  const head = cleanHeader(parsed.header);
  const byUrl = new Map(catalog.points.map((p) => [p.url, p]));
  const kept = [];
  let outside = 0, invalid = 0, dups = 0;
  for (const r of parsed.rows) {
    if (r.dup) { dups++; continue; }
    const p = byUrl.get(r.url);
    if (!p) { outside++; continue; }
    if (!validRow(r)) { invalid++; continue; }
    kept.push({ ...r, asn: p.asn, owner: p.owner, brand: p.brand, country: p.country, url: p.url });
  }
  const text = [head.line, COLS.join("\t"), ...kept.map((r) => COLS.map((c) => String(r[c])).join("\t"))].join("\n") + "\n";
  const c = groupCounts(table, { format: "v2", rows: kept });
  const f = head.fields;
  const line = `freeze-check app | ${f.date.slice(0, 10)} | ${f.net} | ${f.link} | ${f.mode} ${kept.length} | получено ${c.G + c.R} (при повторе ${c.R}) | частично ${c.P} | данные перестали идти ${c.S} | соединение не установлено ${c.N} | вне оценки ${c.X}`;
  const h = parsed.header;
  const removed = [];
  const say = T || {};
  if (h.label && h.label !== "-") removed.push(say.rmLabel || "заметка (label)");
  if (h.date && h.date.slice(13) !== ":00:00Z") removed.push(say.rmTime || "минуты и секунды времени запуска");
  if (h.net && h.net !== f.net) removed.push(say.rmNet || "название сети оператора");
  if (outside) removed.push((say.rmOutside || ((n) => `строк с адресами вне списка: ${n}`))(outside));
  if (invalid) removed.push((say.rmInvalid || ((n) => `строк с неверными значениями: ${n}`))(invalid));
  const extra = parsed.columns.length - COLS.length;
  if (extra > 0) removed.push((say.rmColumns || ((n) => `лишних колонок: ${n}`))(extra));
  if (dups) removed.push((say.rmDups || ((n) => `повторов точек: ${n}`))(dups));
  return { text, line, removed, rows: kept.length };
}
