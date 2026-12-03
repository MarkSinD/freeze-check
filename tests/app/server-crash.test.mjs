// A run that dies halfway: outcome error, no result file.
import test from "node:test";
import assert from "node:assert/strict";
import { startApp, request, waitDone, RUN } from "./helpers.mjs";

test("crash", async () => {
  const A = await startApp("stream-crash.txt");
  try {
    assert.equal((await request(A.port, { method: "POST", path: "/api/run", key: true, body: RUN })).status, 201);
    const s = await waitDone(A.port);
    assert.deepEqual([s.run.outcome, s.run.hasFile], ["error", false]);
    assert.equal((await request(A.port, { path: "/api/result", key: true })).status, 404);
  } finally { await A.close(); }
});
