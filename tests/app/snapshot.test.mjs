// The snapshot of other participants: checked against its manifest; texts with their denominators.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { observations } from "../../app/app.mjs";
import { othersLines, othersSummaryText } from "../../app/ui/js/panel.mjs";

const data = fileURLToPath(new URL("../../app/data", import.meta.url));
const copy = () => { const d = mkdtempSync(join(tmpdir(), "fc-data-")); cpSync(data, d, { recursive: true }); return d; };

test("the shipped snapshot is readable", () => {
  const o = observations(data);
  assert.equal(o.available, true);
  assert.equal(o.schema, 3);
});
test("a changed byte is refused", () => {
  const d = copy();
  const p = join(d, "snapshots", "synthetic", "observations.json");
  writeFileSync(p, readFileSync(p, "utf8").replace('"people": 5', '"people": 6'));
  assert.deepEqual(observations(d), { available: false, reason: "hash" });
});
test("an unknown schema is refused", () => {
  const d = copy();
  const dir = join(d, "snapshots", "synthetic");
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  m.schema = 99;
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m));
  assert.equal(observations(d).reason, "schema");
});
test("no data folder", () => {
  const d = copy();
  rmSync(join(d, "snapshots"), { recursive: true });
  assert.equal(observations(d).reason, "missing");
});

const obs = (home) => ({ available: true, generated: "2026-12-02", totals: { home: { reports: 6, people: 5, from: "2026-11-10", to: "2026-12-01" } },
  targets: [{ url: "u", home, mobile: { suppressed: true } }], networks: [{ asn: "AS1", home: { measured: 5, people: 5, received: 3, mixed: 1, failed: 1, no_data: 0, points_seen_min: 1, points_seen_max: 1 } }] });
const point = { url: "u", asn: "AS1" };

test("assessed is the denominator, not measured", () => {
  const l = othersLines(obs({ measured: 5, assessed: 4, people: 5, G: 4, R: 0, P: 0, S: 0, N: 0, X: 1 }), point, "home");
  assert.equal(l[0], "У других на домашнем интернете: получено у 4 из 4 оценённых замеров (5 человек)");
  assert.match(l[1], /вне оценки: 1$/);
});
test("a hidden cell shows no numbers", () => {
  const l = othersLines(obs({ suppressed: true }), point, "home");
  assert.equal(l[0], "У других: мало участников, числа не показаны");
});
test("one point per network says partly", () => {
  const l = othersLines(obs({ suppressed: true }), point, "home");
  assert.match(l[1], /частично — 1/);
  assert.match(l[1], /одна точка сети/);
  assert.doesNotMatch(l[1], /смешано/);
});
test("no data for an office run", () => assert.deepEqual(othersLines(obs({ suppressed: true }), point, "office"), []));
test("summary and old data", () => {
  const o = obs({ suppressed: true });
  assert.deepEqual(othersSummaryText(o, "home", new Date("2026-12-10")), ["Наблюдения участников: 6 отчётов от 5 человек, с 2026-11-10 по 2026-12-01."]);
  assert.equal(othersSummaryText(o, "home", new Date("2027-03-01")).length, 2);
});
