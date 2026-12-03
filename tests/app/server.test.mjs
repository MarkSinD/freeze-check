// The local server: request checks, headers, routes, the event stream.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { startApp, request, waitDone, RUN, here } from "./helpers.mjs";

const H = ["content-security-policy", "referrer-policy", "x-content-type-options", "cache-control"];
let A;
test.before(async () => { A = await startApp(); });
test.after(async () => { await A.close(); });
const r = (o) => request(A.port, o);

test("static page with the four headers", async () => {
  const x = await r({ path: "/" });
  assert.equal(x.status, 200);
  for (const h of H) assert.ok(x.headers[h], h);
  assert.match(x.headers["content-security-policy"], /frame-ancestors 'none'/);
});
test("health has no key and names the instance", async () => {
  assert.deepEqual((await r({ path: "/health" })).json, { app: "freeze-check", instance: "test0001" });
});
for (const p of ["/package.json", "/targets.tsv", "/../package.json", "/js/..%2f..%2fpackage.json", "/app.mjs"]) {
  test(`no file outside the page: ${p}`, async () => assert.equal((await r({ path: p })).status, 404));
}
test("wrong Host", async () => assert.equal((await r({ path: "/", host: "evil.example:1" })).status, 403));
test("DNS rebinding Host with the right port", async () => {
  const x = await r({ path: "/api/state", key: true, host: `evil.example:${A.port}` });
  assert.deepEqual([x.status, x.json.error], [403, "host"]);
});
test("foreign Origin", async () => assert.equal((await r({ path: "/api/state", key: true, origin: "http://evil.example" })).json.error, "origin"));
test("Origin null", async () => assert.equal((await r({ path: "/api/state", key: true, origin: "null" })).status, 403));
test("X-Forwarded-Host does not help", async () => {
  const x = await r({ path: "/api/state", key: true, host: "evil.example", headers: { "X-Forwarded-Host": `127.0.0.1:${A.port}` } });
  assert.equal(x.status, 403);
});
for (const [m, p] of [["GET", "/api/catalog"], ["GET", "/api/state"], ["POST", "/api/run"], ["GET", "/api/events?since=0"], ["POST", "/api/stop"], ["GET", "/api/result"], ["POST", "/api/quit"]]) {
  test(`${m} ${p} without a key`, async () => assert.equal((await r({ method: m, path: p, key: false })).status, 401));
  test(`${m} ${p} with a wrong key`, async () => assert.equal((await r({ method: m, path: p, key: "b".repeat(64) })).status, 401));
}
test("wrong method", async () => assert.equal((await r({ method: "GET", path: "/api/run", key: true })).status, 405));
test("a body over 4 KB", async () => assert.equal((await r({ method: "POST", path: "/api/run", key: true, body: "x".repeat(5000) })).status, 413));
test("run with an extra url field", async () => assert.equal((await r({ method: "POST", path: "/api/run", key: true, body: { ...RUN, url: "http://x" } })).status, 400));
test("run with a bad mode", async () => assert.equal((await r({ method: "POST", path: "/api/run", key: true, body: { ...RUN, mode: "turbo" } })).status, 400));
test("stop with nothing running", async () => assert.equal((await r({ method: "POST", path: "/api/stop", key: true })).status, 409));
test("refusals do not change the state", async () => {
  const before = (await r({ path: "/api/state", key: true })).text;
  await r({ method: "POST", path: "/api/run", key: false, body: RUN });
  await r({ method: "POST", path: "/api/run", key: true, origin: "http://evil.example", body: RUN });
  await r({ method: "POST", path: "/api/run", key: true, host: `evil.example:${A.port}`, body: RUN });
  assert.equal((await r({ path: "/api/state", key: true })).text, before);
});

test("catalog", async () => {
  const c = (await r({ path: "/api/catalog", key: true })).json;
  assert.equal(c.total, 14);
  assert.equal(c.points.length, 14);
  assert.ok(c.points.every((p) => p.url));
  assert.ok(Array.isArray(c.control));
  assert.equal(c.appVersion, "1.0.0");
});

test("a full run, a second run refused, the result file", async () => {
  const x = await r({ method: "POST", path: "/api/run", key: true, body: RUN });
  assert.equal(x.status, 201);
  assert.equal((await r({ method: "POST", path: "/api/run", key: true, body: RUN })).status, 409);
  const s = await waitDone(A.port);
  assert.deepEqual([s.run.outcome, s.run.hasFile], ["complete", true]);
  assert.equal(Object.values(s.run.points).filter((p) => p.final).length, 14);
  const f = await r({ path: "/api/result", key: true });
  assert.equal(f.text, readFileSync(here("../fixtures/stream-full.tsv"), "utf8"));
});

test("events: numbered, complete, closed at the end; a second reader from a mid point", async () => {
  const s0 = (await r({ path: "/api/state", key: true })).json;
  const ev = (await r({ path: `/api/events?since=0`, key: true })).text.trim().split("\n").map((l) => JSON.parse(l));
  const seqs = ev.map((e) => e.seq);
  assert.deepEqual(seqs, seqs.map((_, i) => seqs[0] + i));
  assert.equal(ev.filter((e) => e.type === "row").length, 14);
  assert.equal(ev.filter((e) => e.type === "retry").length, 14);
  assert.equal(ev.filter((e) => e.type === "outcome").length, 1);
  assert.equal(ev.filter((e) => e.type === "final").length, 14);
  assert.equal(ev.at(-1).type, "closed");
  const k = ev[10].seq;
  const tail = (await r({ path: `/api/events?since=${k}`, key: true })).text.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(tail[0].seq, k + 1);
  assert.equal(tail.at(-1).seq, s0.seq);
});
test("since must be a number", async () => assert.equal((await r({ path: "/api/events?since=x", key: true })).status, 400));
