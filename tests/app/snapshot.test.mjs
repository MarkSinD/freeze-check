// The snapshot of other participants: checked against its manifest; texts with their denominators.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { observations } from "../../app/app.mjs";
import { othersLines, othersSummaryText } from "../../app/ui/js/panel.mjs";

// The synthetic snapshot lives with the tests. The app itself ships no participant numbers until
// a checked snapshot is released (tasks T8.6, T8.7): invented numbers must never look like real ones.
const data = fileURLToPath(new URL("./data", import.meta.url));
const shipped = fileURLToPath(new URL("../../app/data", import.meta.url));
const copy = () => { const d = mkdtempSync(join(tmpdir(), "fc-data-")); cpSync(data, d, { recursive: true }); return d; };

test("the test snapshot is readable", () => {
  const o = observations(data);
  assert.equal(o.available, true);
  assert.equal(o.schema, 3);
});
test("the app never ships the synthetic snapshot", () => {
  assert.equal(existsSync(join(shipped, "snapshots", "synthetic")), false);
  if (!existsSync(join(shipped, "current.json"))) {
    assert.deepEqual(observations(shipped), { available: false, reason: "missing" });
    return;
  }
  const cur = JSON.parse(readFileSync(join(shipped, "current.json"), "utf8"));
  assert.notEqual(cur.snapshot, "synthetic");
  assert.equal(observations(shipped).available, true, "a shipped snapshot must pass its manifest check");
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
  assert.equal(l[0], "Others on home internet: received in 4 of 4 counted scans (5 people)");
  assert.match(l[1], /not counted: 1$/);
});
test("a hidden cell shows no numbers", () => {
  const l = othersLines(obs({ suppressed: true }), point, "home");
  assert.equal(l[0], "Others: too few participants, numbers are not shown");
});
test("one point per network says partly", () => {
  const l = othersLines(obs({ suppressed: true }), point, "home");
  assert.match(l[1], /partial — 1/);
  assert.match(l[1], /one point of the network/);
  assert.doesNotMatch(l[1], /mixed/);
});
test("no data for an office run", () => assert.deepEqual(othersLines(obs({ suppressed: true }), point, "office"), []));
test("summary and old data", () => {
  const o = obs({ suppressed: true });
  assert.deepEqual(othersSummaryText(o, "home", new Date("2026-12-10")), ["Participants' observations: 6 reports from 5 people, from 2026-11-10 to 2026-12-01."]);
  assert.equal(othersSummaryText(o, "home", new Date("2027-03-01")).length, 2);
});
