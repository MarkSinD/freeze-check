// The catalog, the display order and the run state.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadCatalog, displayOrder, NETS15 } from "../../app/catalog.mjs";
import { RunState } from "../../app/state.mjs";
import { parseLine } from "../../app/ui/js/stream.mjs";
import { parse } from "../../app/ui/js/parse.mjs";

const f = (p) => fileURLToPath(new URL(p, import.meta.url));

test("the real targets.tsv", () => {
  const c = loadCatalog(f("../../targets.tsv"));
  assert.equal(c.total, 435);
  assert.equal(c.quick, 205);
  assert.equal(c.points[0].id, 1);
  const full = displayOrder(c.points, "full");
  assert.equal(full.reduce((n, g) => n + g.ids.length, 0), 435);
  assert.equal(displayOrder(c.points, "quick").reduce((n, g) => n + g.ids.length, 0), 205);
  const first = full.filter((g) => g.in15).map((g) => g.asn);
  assert.deepEqual(first, NETS15.filter((a) => first.includes(a)));
  assert.ok(full.findIndex((g) => !g.in15) === first.length, "the 15 networks come first");
});

test("the replay targets", () => {
  const c = loadCatalog(f("../fixtures/replay-targets.tsv"));
  assert.equal(c.total, 14);
  assert.equal(c.quick, 5);
  assert.equal(new Set(c.points.map((p) => p.asn)).size, 5);
  assert.ok(c.points.filter((p) => p.asn === "AS16276" || p.asn === "AS24940").every((p) => p.in15));
  assert.deepEqual(displayOrder(c.points, "full").map((g) => g.asn), ["AS16276", "AS24940", "AS64500", "AS64501", "AS64502"]);
});

function replayState() {
  const st = new RunState(loadCatalog(f("../fixtures/replay-targets.tsv")));
  st.startRun({ id: "r1", mode: "full", link: "home", anyCountry: false });
  for (const l of readFileSync(f("../fixtures/stream-full.txt"), "utf8").split("\n")) { const e = parseLine(l); if (e) st.apply(e); }
  return st;
}

test("the state after a full stream", () => {
  const st = replayState();
  const s = st.snapshot();
  assert.equal(s.run.total, 14);
  assert.equal(Object.values(s.run.points).filter((p) => p.first).length, 14);
  assert.equal(Object.values(s.run.points).filter((p) => p.retries.length).length, 7);
  assert.equal(s.run.phase, "saving");
  const seqs = st.events.map((e) => e.seq);
  assert.deepEqual(seqs, seqs.map((_, i) => i + 1));
  assert.ok(st.eventsSince(10).every((e) => e.seq > 10));
});

test("finish adds the outcome, 14 finals and closed", () => {
  const st = replayState();
  const n = st.seq;
  const p = parse(readFileSync(f("../fixtures/stream-full.tsv"), "utf8"));
  st.finish({ outcome: "complete", hasFile: true, code: 0 }, p.rows);
  const ev = st.eventsSince(n);
  assert.equal(ev[0].type, "outcome");
  assert.equal(ev.filter((e) => e.type === "final").length, 14);
  assert.equal(ev.at(-1).type, "closed");
  assert.equal(st.snapshot().run.phase, "done");
});

test("a row with an unknown url", () => {
  const st = new RunState(loadCatalog(f("../fixtures/replay-targets.tsv")));
  st.startRun({ id: "r1", mode: "full", link: "home", anyCountry: false });
  const fields = Array(17).fill("0"); fields[6] = "https://elsewhere.invalid/";
  st.apply({ type: "row", fields });
  assert.deepEqual(st.snapshot().run.points, {});
  assert.equal(st.events.at(-1).code, "unknown-url");
});
