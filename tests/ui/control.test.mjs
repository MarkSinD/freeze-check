// statusAt() on the real control journal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseControl, statusAt } from "../../app/ui/js/control.mjs";

const control = parseControl(readFileSync(new URL("../../control/points-status.tsv", import.meta.url), "utf8"));
const P = "https://3d477df34f86324c2e1a5a193464ec0c.ip.looking.house/100.mb";
const Q = "https://04b1329002c5cbec1aef4264f3db89af.ip.looking.house/100.mb";

test("before the first observation", () => assert.equal(statusAt(control, P, "2026-11-20").state, "unknown"));
test("on the day of the failure", () => assert.deepEqual(statusAt(control, P, "2026-11-25"), { state: "failed", from: "2026-11-25", to: "2026-11-27" }));
test("between the failure and the recovery", () => assert.equal(statusAt(control, P, "2026-11-26").state, "failed"));
test("on the day of the recovery", () => assert.equal(statusAt(control, P, "2026-11-27").state, "ok"));
test("too long after the last observation", () => assert.equal(statusAt(control, P, "2027-02-01").state, "unknown"));
test("no date", () => assert.equal(statusAt(control, P, null).state, "unknown"));
test("still failing", () => assert.deepEqual(statusAt(control, Q, "2026-12-01"), { state: "failed", from: "2026-11-25", to: "н. в." }));
test("a point that is not in the journal", () => assert.equal(statusAt(control, "https://x.invalid/", "2026-12-01").state, "unknown"));
