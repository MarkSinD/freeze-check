// Compares a result file of the 14-point scenario with tests/scenario/expected.json.
//   node tests/scenario/codes.mjs RESULT.tsv bench.json [--first STREAM.txt]
// Prints "scenario ok: 14" or the differences (exit code 1). "alt" in expected.json lists codes that
// are also right: curl builds differ in how they report a TLS handshake that never answers.
import { readFileSync } from "node:fs";
import { parse, groupCounts } from "../../app/ui/js/parse.mjs";
import { classify, rowObject } from "../../app/ui/js/outcomes.mjs";

const [resultPath, infoPath] = process.argv.slice(2);
const table = JSON.parse(readFileSync(new URL("../../app/ui/js/outcomes-table.json", import.meta.url), "utf8"));
const exp = JSON.parse(readFileSync(new URL("./expected.json", import.meta.url), "utf8"));
const info = JSON.parse(readFileSync(infoPath, "utf8"));

function pathOf(url) {
  const port = Number((/:(\d+)\//.exec(url) || [])[1]);
  if (port === info.silent) return ":silent";
  if (port === info.closed) return ":closed";
  return url.replace(/^https?:\/\/[^/]+/, "");
}

const errors = [];
const p = parse(readFileSync(resultPath, "utf8"));
if (!p.ok) errors.push(`result file: ${p.error}`);
else {
  const byPath = new Map(p.rows.map((r) => [pathOf(r.url), r]));
  for (const e of exp.points) {
    const r = byPath.get(e.path);
    if (!r) { errors.push(`point ${e.n} ${e.path}: no row`); continue; }
    const code = classify(table, r, { format: "v2" }).code;
    if (code !== e.final && !(e.alt || []).includes(code)) errors.push(`point ${e.n} ${e.path}: ${code}, expected ${e.final}`);
  }
  const c = groupCounts(table, p);
  for (const k of Object.keys(exp.groups)) if (c[k] !== exp.groups[k]) errors.push(`group ${k}: ${c[k]}, expected ${exp.groups[k]}`);
  const firstIdx = process.argv.indexOf("--first");
  if (firstIdx > 0) {
    const lines = readFileSync(process.argv[firstIdx + 1], "utf8").split("\n").filter((l) => l.startsWith("@fc row "));
    for (const l of lines) {
      const r = rowObject(l.slice(8).replace(/\r$/, "").split("\t"));
      const e = exp.points.find((x) => x.path === pathOf(r.url));
      const code = classify(table, r, { format: "v2", firstPass: true }).code;
      if (e && code !== e.first && !(e.alt || []).includes(code)) errors.push(`first pass ${e.n} ${e.path}: ${code}, expected ${e.first}`);
    }
  }
}
if (errors.length) { console.log(errors.join("\n")); process.exit(1); }
console.log(`scenario ok: ${exp.points.length}`);
