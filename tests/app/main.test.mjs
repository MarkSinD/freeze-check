// app/main.mjs as a process: the address line, the port, the lock, npm start.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { here } from "./helpers.mjs";

const main = here("../../app/main.mjs");
const replay = here("../fixtures/stream-full.txt");
const ADDR = /^Откройте: http:\/\/127\.0\.0\.1:(\d+)\/#k=([0-9a-f]{64})$/;

function launch(args, home, cmd = process.execPath, pre = [main]) {
  const p = spawn(cmd, [...pre, ...args], { env: { ...process.env, FREEZE_CHECK_HOME: home }, shell: cmd !== process.execPath });
  let out = "";
  const first = new Promise((res) => {
    p.stdout.on("data", (c) => { out += c; const l = out.split("\n")[0]; if (out.includes("\n")) res(l.trim()); });
    p.on("close", (code) => res(`exit ${code}: ${out}`));
  });
  p.stderr.on("data", (c) => { out += c; });
  const done = new Promise((res) => p.on("close", (code) => res(code)));
  return { p, first, done, out: () => out };
}
const home = () => mkdtempSync(join(tmpdir(), "fc-home-"));
const stop = (l) => { l.p.kill(); return l.done; };

test("the address line, printed once", async () => {
  const h = home();
  const l = launch(["--no-open", "--port", "0", "--test-replay", replay], h);
  const line = await l.first;
  assert.match(line, ADDR);
  const key = ADDR.exec(line)[2];
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(l.out().split(key).length - 1, 1);
  await stop(l);
});

test("port 3000 busy: a free port is used", async (t) => {
  const busy = http.createServer(() => {});
  const ok = await new Promise((r) => { busy.once("error", () => r(false)); busy.listen(3000, "127.0.0.1", () => r(true)); });
  if (!ok) { t.skip("port 3000 is used by something else here"); return; }
  const l = launch(["--no-open", "--test-replay", replay], home());
  const line = await l.first;
  const m = ADDR.exec(line);
  assert.ok(m, line);
  assert.notEqual(m[1], "3000");
  await stop(l);
  busy.close();
});

test("--port with a busy port", async () => {
  const busy = http.createServer(() => {});
  await new Promise((r) => busy.listen(0, "127.0.0.1", r));
  const l = launch(["--no-open", "--port", String(busy.address().port), "--test-replay", replay], home());
  assert.equal(await l.done, 1);
  assert.match(l.out(), /Порт \d+ занят/);
  busy.close();
});

test("a second copy exits with code 3; a stale lock does not stop a start", async () => {
  const h = home();
  const a = launch(["--no-open", "--port", "0", "--test-replay", replay], h);
  assert.match(await a.first, ADDR);
  const b = launch(["--no-open", "--port", "0", "--test-replay", replay], h);
  assert.equal(await b.done, 3);
  await stop(a);
  const h2 = home();
  mkdirSync(join(h2, "freeze-check"), { recursive: true });
  writeFileSync(join(h2, "freeze-check", "app.lock"), JSON.stringify({ pid: 1, port: 9, instance: "dead" }));
  const c = launch(["--no-open", "--port", "0", "--test-replay", replay], h2);
  assert.match(await c.first, ADDR);
  await stop(c);
});

test("npm start prints the address too", async () => {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const l = launch(["start", "--silent", "--", "--no-open", "--port", "0", "--test-replay", `"${replay}"`], home(), npm, []);
  const line = await l.first;
  assert.match(line, ADDR);
  if (process.platform === "win32") {
    const { spawnSync } = await import("node:child_process");
    spawnSync("taskkill", ["/T", "/F", "/PID", String(l.p.pid)]);
  } else l.p.kill();
});

test("a clean exit removes the lock", async () => {
  const h = home();
  const l = launch(["--no-open", "--port", "0", "--test-replay", replay], h);
  const m = ADDR.exec(await l.first);
  await new Promise((res) => {
    const req = http.request({ host: "127.0.0.1", port: Number(m[1]), method: "POST", path: "/api/quit", headers: { Host: `127.0.0.1:${m[1]}`, "X-FC-Key": m[2] } }, (r) => { r.resume(); r.on("end", res); });
    req.end();
  });
  await l.done;
  assert.ok(!existsSync(join(h, "freeze-check", "app.lock")));
});
