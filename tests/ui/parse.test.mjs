// parseHeader() and parse() against every sample in tests/fixtures/MANIFEST.tsv.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseHeader, parse, groupCounts, LIMITS } from "../../app/ui/js/parse.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const table = JSON.parse(read("../../app/ui/js/outcomes-table.json"));
const fx = (n) => read(`../fixtures/${n}`);
const head = (n) => { const l = fx(n).split("\n"); return parseHeader(l[0], l[1] || ""); };

test("v2 header", () => {
  const h = head("v2-full.tsv");
  assert.equal(h.format, "v2");
  assert.equal(h.header.net, "AS64496 Test Net PJSC");
  assert.equal(h.header.expected, 20);
  assert.equal(h.header.link, "home");
});
test("impl=ps", () => assert.equal(head("v2-ps.tsv").header.impl, "ps"));
test("a label cannot fake the date", () => {
  const h = head("v2-label-trap.tsv");
  assert.equal(h.format, "v2");
  assert.equal(h.header.date, "2026-12-01T10:00:00Z");
  assert.ok(h.header.label.startsWith("my home date=2020"));
});
test("BOM and CRLF", () => assert.equal(head("v2-crlf-bom.tsv").format, "v2"));
test("v1 header", () => { const h = head("v1.tsv"); assert.equal(h.format, "v1"); assert.equal(h.header.date, "2026-11-10T15:49:43Z"); });
test("version 99", () => assert.deepEqual(head("v2-major99.tsv"), { ok: false, error: "unsupported-version", detail: "99" }));
for (const n of ["cdn.tsv", "url.tsv"]) test(`${n} is not a scan`, () => assert.equal(head(n).error, "not-scan"));
test("research format", () => assert.equal(head("research-time.tsv").error, "research-format"));
for (const n of ["broken-header.tsv", "not-a-result.txt"]) test(`${n} is not freeze-check`, () => assert.equal(head(n).error, "not-freeze-check"));
test("empty", () => assert.equal(head("empty.tsv").error, "empty"));

// ---- whole files against the manifest ----
const man = fx("MANIFEST.tsv").split("\n").filter(Boolean);
const cols = man[0].split("\t");
const entries = man.slice(1).map((l) => Object.fromEntries(l.split("\t").map((v, i) => [cols[i], v])));
for (const e of entries.filter((x) => x.format === "v1" || x.format === "v2" || x.result.startsWith("error:"))) {
  test(`manifest: ${e.file}`, () => {
    const p = parse(fx(e.file));
    if (e.result.startsWith("error:")) {
      assert.equal(p.ok, false);
      assert.equal(p.error, e.result.slice(6));
      return;
    }
    assert.equal(p.ok, true, p.error);
    const codes = [...new Set(p.warnings.map((w) => w.code))].sort().join(",") || "-";
    assert.equal(codes, e.warnings);
    assert.equal(p.counts.rows, Number(e.rows));
    const c = groupCounts(table, p);
    for (const k of "GRPSNX") assert.equal(c[k], Number(e[k]), `${k}`);
  });
}

test("duplicates count once", () => {
  const p = parse(fx("v2-dup-url.tsv"));
  assert.equal(p.counts.rows, 21);
  assert.equal(p.counts.unique, 20);
});
test("missing points", () => {
  const p = parse(fx("v2-missing.tsv"));
  assert.deepEqual([p.counts.expected, p.counts.missing, p.counts.rows], [20, 3, 17]);
});
test("too many bytes", () => assert.equal(parse("x".repeat(LIMITS.bytes + 1)).error, "too-big"));
