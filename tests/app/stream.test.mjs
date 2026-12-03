// parseLine() on the recorded streams.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseLine } from "../../app/ui/js/stream.mjs";

const lines = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url), "utf8").split("\n").filter(Boolean);

test("full stream", () => {
  const ev = lines("stream-full.txt").map(parseLine).filter(Boolean);
  assert.equal(ev.filter((e) => e.type === "row").length, 14);
  assert.equal(ev.filter((e) => e.type === "retry").length, 14);
  assert.equal(ev.filter((e) => e.type === "bad").length, 0);
  assert.deepEqual(ev.at(-1), { type: "end", outcome: "complete", code: 0 });
  assert.deepEqual(ev.find((e) => e.type === "plan"), { type: "plan", mode: "full", total: 14, retry: "2" });
});
test("ordinary text and player commands are not events", () => {
  assert.equal(parseLine("Checking 14 points, 16 at a time"), null);
  assert.equal(parseLine("#sleep 300"), null);
});
test("a short row is bad", () => assert.equal(parseLine("@fc row a\tb").type, "bad"));
test("CR at the end changes nothing", () => {
  assert.deepEqual(parseLine("@fc end complete code=0\r"), parseLine("@fc end complete code=0"));
});
test("unknown word is bad", () => assert.equal(parseLine("@fc hello").type, "bad"));
test("incomplete stream warns", () => {
  const ev = lines("stream-incomplete.txt").map(parseLine).filter(Boolean);
  assert.ok(ev.some((e) => e.type === "warn" && e.code === "missing-points"));
  assert.deepEqual(ev.at(-1), { type: "end", outcome: "incomplete", code: 1 });
});
test("info", () => assert.deepEqual(parseLine("@fc info country=RU route=direct"), { type: "info", country: "RU", route: "direct" }));
