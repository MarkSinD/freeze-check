// The cleaned file: rebuilt from checked values, reference fields from the list, no free text.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "../../app/ui/js/parse.mjs";
import { buildClean } from "../../app/ui/js/clean.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const table = JSON.parse(read("../../app/ui/js/outcomes-table.json"));
const fx = (n) => parse(read(`../fixtures/${n}`));
const catalog = { points: Array.from({ length: 20 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  return { url: `${i + 1 === 11 ? "http" : "https"}://p${n}.invalid/100.mb`, asn: "AS64999", owner: "CATALOG OWNER", brand: `Catalog ${n}`, country: "Catland" };
}) };

test("v2-full: 19 rows (the weird stage is dropped), list fields, clean header", () => {
  const r = buildClean(table, fx("v2-full.tsv"), catalog);
  assert.equal(r.rows, 19);
  const p = parse(r.text);
  assert.equal(p.ok, true);
  assert.deepEqual(p.warnings, []);
  assert.ok(p.rows.every((x) => x.owner === "CATALOG OWNER"));
  assert.match(r.text.split("\n")[0], / label=- date=2026-12-01T10:00:00Z v=2 mode=full net=AS64496 link=home /);
  assert.equal(r.line, "freeze-check app | 2026-12-01 | AS64496 | home | full 19 | получено 7 (при повторе 2) | частично 1 | данные перестали идти 4 | соединение не установлено 4 | вне оценки 3");
  assert.ok(r.removed.includes("строк с неверными значениями: 1"));
  assert.ok(r.removed.includes("название сети оператора"));
});
test("secret marks never pass", () => {
  const r = buildClean(table, fx("secret-marks.tsv"), catalog);
  assert.ok(!r.text.includes("SECRET-MARK"));
  assert.ok(!r.line.includes("SECRET-MARK"));
  for (const s of ["заметка (label)", "название сети оператора", "строк с адресами вне списка: 1", "лишних колонок: 1"]) assert.ok(r.removed.includes(s), s);
});
test("a duplicate is dropped", () => {
  const r = buildClean(table, fx("v2-dup-url.tsv"), catalog);
  assert.equal(r.rows, 19);
  assert.ok(r.removed.includes("повторов точек: 1"));
});
test("html in a file never reaches the cleaned file", () => assert.ok(!buildClean(table, fx("html-injection.tsv"), catalog).text.includes("<")));
test("v1 is refused", () => assert.throws(() => buildClean(table, fx("v1.tsv"), catalog), (e) => e.code === "v1-not-supported"));
test("a huge byte count is dropped", () => {
  const p = fx("v2-full.tsv");
  p.rows[0] = { ...p.rows[0], bytes: 999999999 };
  const r = buildClean(table, p, catalog);
  assert.equal(r.rows, 18);
  assert.ok(r.removed.includes("строк с неверными значениями: 2"));
});
test("a long net and a strange curl version are cut", () => {
  const p = fx("v2-full.tsv");
  p.header = { ...p.header, curl: "8.5.0 <b>x</b>", tls: "Open SSL!", os: "linux" };
  const first = buildClean(table, p, catalog).text.split("\n")[0];
  assert.match(first, / tls=unknown /);
  assert.match(first, / curl=unknown$/);
});

// A header field that the scripts fill from a fixed list must not carry a free word.
const withHeader = (changes) => {
  const p = fx("v2-full.tsv");
  Object.assign(p.header, changes);
  return buildClean(table, p, catalog).text.split("\n")[0];
};
test("tls, os and curl take only values the scripts write", () => {
  const h = withHeader({ tls: "ivanov", os: "mylaptop", curl: "petrov-home", retry: "123456" });
  assert.match(h, / tls=unknown os=other /);
  assert.match(h, / retry=unknown /);
  assert.match(h, / curl=unknown$/);
  assert.ok(!/ivanov|mylaptop|petrov/.test(h));
});
test("real tls, os and curl values pass", () => {
  const h = withHeader({ tls: "schannel", os: "windows", curl: "8.11.0", retry: "off" });
  assert.match(h, / tls=schannel os=windows /);
  assert.match(h, / retry=off /);
  assert.match(h, / curl=8\.11\.0$/);
});
test("an address in the curl field does not pass", () => {
  for (const bad of ["198.51.100.7", "8.11", "8.11.0-DEV", "2001:db8::1"]) {
    const r = buildClean(table, Object.assign(fx("v2-full.tsv"), {}), catalog);
    const p = fx("v2-full.tsv");
    p.header.curl = bad;
    const out = buildClean(table, p, catalog);
    assert.match(out.text.split("\n")[0], / curl=unknown$/, bad);
    assert.ok(!out.text.includes(bad) && !out.line.includes(bad), bad);
    assert.ok(r.text.length > 0);
  }
});
