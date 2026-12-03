// The NDJSON splitter used by the page.
import test from "node:test";
import assert from "node:assert/strict";
import { ndjsonSplitter } from "../../app/ui/js/api.mjs";

test("objects cut between pieces", () => {
  const got = [];
  const s = ndjsonSplitter((o) => got.push(o));
  s.push('{"a":1}\n{"b"');
  s.push(':2}\n');
  s.end();
  assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
});
test("empty lines are skipped, the last line without a newline is kept", () => {
  const got = [];
  const s = ndjsonSplitter((o) => got.push(o));
  s.push('\n{"a":1}\n\n{"b":2}');
  s.end();
  assert.deepEqual(got, [{ a: 1 }, { b: 2 }]);
});
