// classify(), details() and the time rules against the fixtures and their expected codes.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classify, details, connectTime, tlsTime, rowObject, applyControl } from "../../app/ui/js/outcomes.mjs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const table = JSON.parse(read("../../app/ui/js/outcomes-table.json"));

function rows(name) {
  return read(`../fixtures/${name}`).replace(/^﻿/, "").split("\n")
    .map((l) => l.replace(/\r$/, "")).filter((l, i) => l && i > 1 && !l.startsWith("#"))
    .map((l) => rowObject(l.split("\t")));
}
const expected = read("../fixtures/EXPECTED-codes.tsv").split("\n").slice(1).filter(Boolean)
  .map((l) => { const [file, url, first, final] = l.split("\t"); return { file, url, first, final }; });

for (const file of ["v2-full.tsv", "v2-mobile.tsv", "stream-full.tsv"]) {
  test(`final codes of ${file}`, () => {
    const byUrl = new Map(rows(file).map((r) => [r.url, r]));
    const exp = expected.filter((e) => e.file === file);
    assert.ok(exp.length > 0);
    for (const e of exp) assert.equal(classify(table, byUrl.get(e.url), { format: "v2" }).code, e.final, e.url);
  });
}

test("v1 codes", () => {
  const v1 = rows("v1.tsv").map((r) => classify(table, r, { format: "v1" }).code);
  assert.deepEqual(v1, ["got_v1", "partial", "stopped_v1", "none_v1"]);
});

test("texts with kilobytes", () => {
  const full = rows("v2-full.tsv");
  assert.equal(classify(table, full[2], { format: "v2" }).text, "Получен весь ответ, 10 КБ — меньше целевого объёма");
  assert.equal(classify(table, full[7], { format: "v2" }).text, "Передача остановилась на 15 КБ");
});

test("first pass skips the retry rule", () => {
  const line = read("../fixtures/stream-full.txt").split("\n").find((l) => l.startsWith("@fc row ") && l.includes("s08.invalid"));
  const r = rowObject(line.slice("@fc row ".length).split("\t"));
  assert.equal(classify(table, r, { format: "v2", firstPass: true }).code, "no_reply_tls");
  const flaky = { ...r, verdict: "FLAKY" };
  assert.equal(classify(table, flaky, { format: "v2", firstPass: true }).code, "no_reply_tls");
  assert.equal(classify(table, flaky, { format: "v2" }).code, "retry_ok");
});

test("colour comes from the group", () => {
  const full = rows("v2-full.tsv");
  assert.equal(classify(table, full[9], { format: "v2" }).color, "red");
  assert.equal(classify(table, full[11], { format: "v2" }).color, "dark");
});

// ---- times and details ----
const base = { url: "https://x.invalid/", t_dns: 20, t_tcp: 60, t_tls: 140 };
test("connect: tcp minus dns", () => assert.equal(connectTime(base), "40 мс"));
test("connect: no dns step", () => assert.equal(connectTime({ ...base, t_dns: 0, t_tcp: 120 }), "120 мс от начала запроса"));
test("connect: no tcp", () => assert.equal(connectTime({ ...base, t_tcp: 0 }), "—"));
test("tls: tls minus tcp", () => assert.equal(tlsTime(base), "80 мс"));
test("tls: negative is a dash", () => assert.equal(tlsTime({ ...base, t_tcp: 300, t_tls: 250 }), "—"));
test("tls: plain http", () => assert.equal(tlsTime({ ...base, url: "http://x.invalid/" }), "не применяется"));

function detail(row, label) {
  return Object.fromEntries(details(table, row, { format: "v2" }))[label];
}
const one = rows("v2-full.tsv")[9];
test("http 000", () => assert.equal(detail(one, "Код HTTP"), "ответа не было"));
test("tries 2/3", () => assert.equal(detail({ ...one, tries: "2/3" }, "Попытки"), "неудачных 2 из 3"));
test("no tries yet", () => { const r = { ...one }; delete r.tries; assert.equal(detail(r, "Попытки"), "первая попытка"); });
test("ipv dash", () => assert.equal(detail({ ...one, ipv: "-" }, "Адрес"), "—"));
test("v1 details are short", () => {
  const r = rows("v1.tsv")[0];
  assert.deepEqual(details(table, r, { format: "v1" }).map((p) => p[0]), ["Хостинг", "Сеть", "Страна", "Что произошло", "Получено"]);
});

test("applyControl", () => {
  const stopped = classify(table, rows("v2-full.tsv")[7], { format: "v2" });
  const got = classify(table, rows("v2-full.tsv")[0], { format: "v2" });
  const failed = { state: "failed", from: "2026-11-25", to: "2026-11-27" };
  const dead = applyControl(table, stopped, failed);
  assert.equal(dead.code, "dead");
  assert.equal(dead.text, "Точка не отвечала и в контроле (2026-11-25 — 2026-11-27)");
  assert.equal(dead.was.code, "stopped");
  assert.equal(applyControl(table, got, failed).code, "got_full");
  assert.equal(applyControl(table, stopped, { state: "unknown" }).code, "stopped");
});
