// Reads a freeze-check scan result (format v1 or v2) and refuses everything else with a reason.
// Works in the browser and in Node.
import { classify } from "./outcomes.mjs";

export const LIMITS = { bytes: 5 * 1024 * 1024, rows: 5000 };
const COLS_V1 = ["verdict", "bytes", "asn", "owner", "brand", "country", "url"];
const COLS_V2 = COLS_V1.concat(["stage", "http", "rc", "t_dns", "t_tcp", "t_tls", "t_first", "t_total", "ipv",
  "redirects", "tries"]);
const KEYS = ["mode", "net", "link", "route", "proxy_env", "tls", "os", "jobs", "retry", "expected", "missing",
  "missing_retries", "curl", "impl", "method"];
const NUM_HEAD = ["jobs", "expected", "missing", "missing_retries"];
const NUM_ROW = ["bytes", "t_dns", "t_tcp", "t_tls", "t_first", "t_total", "redirects"];

const clean = (s) => String(s || "").replace(/^\ufeff/, "").replace(/\r$/, "");
const fail = (error, detail = "") => ({ ok: false, error, detail });

export function parseHeader(firstLine, secondLine) {
  const line = clean(firstLine);
  const second = clean(secondLine);
  if (!line) return fail("empty");
  const real = line.startsWith("# freeze-check scan country=");
  // November 2026 research files: comment lines, then the seven v1 columns or the same with "time"
  if (!real && line.startsWith("#") && (second === COLS_V1.join("\t") || second === COLS_V1.concat("time").join("\t"))) {
    return fail("research-format");
  }
  const cmd = /^# freeze-check (\S+)/.exec(line);
  if (cmd && cmd[1] !== "scan") return fail("not-scan", cmd[1]);
  if (!real) return fail("not-freeze-check");
  const country = (/^# freeze-check scan country=(\S+) label=/.exec(line) || [])[1] || "";
  const labelStart = line.indexOf(" label=");
  const re = / date=(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ) v=(\d+) mode=/g;
  let m, last = null;
  while ((m = re.exec(line))) last = m;
  if (last) {
    if (last[2] !== "2") return fail("unsupported-version", last[2]);
    const header = { country, label: line.slice(labelStart + 7, last.index), date: last[1], v: 2 };
    const rest = line.slice(last.index + ` date=${last[1]} v=2`.length);
    // value of a key runs until the next known key that follows it
    const found = [];
    let from = 0;
    for (const k of KEYS) {
      const at = rest.indexOf(` ${k}=`, from);
      if (at >= 0) { found.push([k, at]); from = at + k.length + 2; }
    }
    found.forEach(([k, at], i) => {
      const end = i + 1 < found.length ? found[i + 1][1] : rest.length;
      const val = rest.slice(at + k.length + 2, end);
      header[k] = NUM_HEAD.includes(k) ? Number(val) : val;
    });
    return { ok: true, format: "v2", header };
  }
  const v1 = / date=(\S+)$/.exec(line);
  if (v1) {
    const at = line.lastIndexOf(" date=");
    return { ok: true, format: "v1", header: { country, label: line.slice(labelStart + 7, at), date: v1[1] } };
  }
  return fail("not-freeze-check");
}

export function parse(text) {
  const s = String(text || "");
  if (s.length > LIMITS.bytes) return fail("too-big");
  const lines = s.replace(/^\ufeff/, "").split("\n").map((l) => l.replace(/\r$/, ""));
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  const firstData = lines.slice(1, 5).find((l) => !l.startsWith("#")) || "";
  const head = parseHeader(lines[0] || "", firstData);
  if (!head.ok) return head;
  const columns = (lines[1] || "").split("\t");
  const need = head.format === "v2" ? COLS_V2 : COLS_V1;
  for (let i = 0; i < need.length; i++) if (columns[i] !== need[i]) return fail("no-columns");
  const warnings = [];
  if (columns.length > need.length) warnings.push({ code: "extra-column", line: 2 });
  const data = lines.slice(2);
  if (data.length > LIMITS.rows) return fail("too-big");
  const rows = [];
  const seen = new Set();
  data.forEach((l, i) => {
    const line = i + 3;
    const f = l.split("\t");
    if (f.length !== columns.length) { warnings.push({ code: "bad-row", line }); return; }
    const row = { line };
    need.forEach((name, k) => { row[name] = f[k]; });
    for (const n of NUM_ROW) {
      if (!(n in row)) continue;
      if (!/^\d+$/.test(row[n])) { warnings.push({ code: "bad-row", line }); return; }
      row[n] = Number(row[n]);
    }
    if (seen.has(row.url)) { row.dup = true; warnings.push({ code: "dup-url", line }); }
    seen.add(row.url);
    rows.push(row);
  });
  const h = head.header;
  return {
    ok: true, format: head.format, header: h, columns, rows, warnings,
    counts: {
      rows: rows.length, unique: seen.size,
      expected: head.format === "v2" ? h.expected : null, missing: head.format === "v2" ? h.missing : null,
    },
  };
}

// Outcomes by unique point (rows marked dup are not counted).
export function groupCounts(table, parsed) {
  const c = { G: 0, R: 0, P: 0, S: 0, N: 0, X: 0 };
  for (const r of parsed.rows) {
    if (r.dup) continue;
    c[classify(table, r, { format: parsed.format }).group]++;
  }
  return c;
}
