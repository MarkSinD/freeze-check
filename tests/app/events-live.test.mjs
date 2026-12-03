// A reader that connects before the run starts gets every event live, up to "closed".
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startApp, request, RUN, KEY } from "./helpers.mjs";

test("live events", async () => {
  const A = await startApp("stream-full.txt", 20);
  try {
    const seq = (await request(A.port, { path: "/api/state", key: true })).json.seq;
    const got = new Promise((res, rej) => {
      const req = http.request({ host: "127.0.0.1", port: A.port, path: `/api/events?since=${seq}`,
        headers: { Host: `127.0.0.1:${A.port}`, "X-FC-Key": KEY } }, (r) => {
        let text = "";
        r.on("data", (c) => { text += c; });
        r.on("end", () => res(text.trim().split("\n").map((l) => JSON.parse(l))));
      });
      req.on("error", rej);
      req.end();
    });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await request(A.port, { method: "POST", path: "/api/run", key: true, body: RUN })).status, 201);
    const ev = await got;
    assert.equal(ev[0].type, "started");
    assert.equal(ev.filter((e) => e.type === "row").length, 14);
    assert.equal(ev.filter((e) => e.type === "final").length, 14);
    assert.equal(ev.at(-1).type, "closed");
  } finally { await A.close(); }
});
