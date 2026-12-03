// Stop on the real script: within seconds no curl of this run is left. Runs the bench scenario.
// The run must END because it was stopped, not because its curls ran into their own timeouts:
// the test bounds the time. On Windows the scan runs inside the job object, as in the app.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync, spawn } from "node:child_process";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { pickImpl, scanArgs, childEnv, runProcess, realUname, jobWrap } from "../../app/runner.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const win = process.platform === "win32";

function curlPids() {
  if (win) {
    const r = spawnSync("tasklist", ["/FI", "IMAGENAME eq curl.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" });
    return new Set((r.stdout || "").split("\n").map((l) => l.split(",")[1]).filter(Boolean).map((s) => s.replace(/"/g, "")));
  }
  const r = spawnSync("pgrep", ["curl"], { encoding: "utf8" });
  return new Set((r.stdout || "").split("\n").filter(Boolean));
}

function startBench(dir) {
  const r = spawnSync("bash", [join(root, "tests/scenario/start.sh"), dir.split("\\").join("/")], { encoding: "utf8" });
  const v = Object.fromEntries(r.stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const info = JSON.parse(readFileSync(join(dir, "bench.json"), "utf8"));
  return { pid: v.BENCH_PID, info };
}

const impls = win ? ["sh", "ps"] : ["sh"];
for (const forced of impls) {
  test(`stop on the real script (${forced})`, { timeout: 120000 }, async () => {
    const d = mkdtempSync(join(tmpdir(), "fc-real-"));
    const bench = startBench(d);
    try {
      const pick = pickImpl({ platform: process.platform, env: process.env, exists: existsSync, uname: realUname, root }, forced);
      const out = join(d, "r.tsv");
      const before = curlPids();
      let rows = 0, run;
      await new Promise((res) => {
        let spec = {
          cmd: pick.cmd, args: pick.args.concat(scanArgs({ mode: "full", link: "home", anyCountry: false, outPath: out }, pick.impl)),
          env: childEnv(process.env, { bench: bench.info }),
        };
        if (win) spec = jobWrap(spec, spec.env, root);
        run = runProcess({ ...spec, outPath: out, onEvent: (e) => { if (e.type === "row" && ++rows === 5) res(); } });
      });
      assert.ok([...curlPids()].some((p) => !before.has(p)), "the scan should have curls running at this point");
      const t0 = Date.now();
      run.stop();
      const r = await run.done;
      assert.equal(r.outcome, "stopped");
      assert.ok(Date.now() - t0 < 5000, `the run ended ${Date.now() - t0} ms after Stop: its processes were not killed`);
      await new Promise((res) => setTimeout(res, 1000));
      const left = [...curlPids()].filter((p) => !before.has(p));
      assert.deepEqual(left, [], "curl processes of this run are still alive");
      assert.ok(!(existsSync(out) && statSync(out).size > 0), "a stopped probe pass must not leave a result file");
    } finally {
      spawnSync("bash", ["-c", `kill ${Number(bench.pid)} 2>/dev/null`]); // a bash job id, not a Windows pid
    }
  });
}

// The whole app: Quit during a real scan ends the scan's processes first, then frees the lock.
function call(port, key, method, path, body) {
  return new Promise((res, rej) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { Host: `127.0.0.1:${port}`, "X-FC-Key": key };
    if (data) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = Buffer.byteLength(data); }
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (r) => {
      let t = ""; r.on("data", (c) => { t += c; }); r.on("end", () => { try { res(JSON.parse(t)); } catch { res(null); } });
    });
    req.on("error", rej);
    if (data) req.write(data);
    req.end();
  });
}

test("quit during a real scan: no curl of the scan is left, the lock is gone", { timeout: 120000 }, async () => {
  const d = mkdtempSync(join(tmpdir(), "fc-quit-"));
  const bench = startBench(d);
  try {
    const before = curlPids();
    const app = spawn(process.execPath, [join(root, "app", "main.mjs"), "--no-open", "--port", "0", "--test-bench", join(d, "bench.json")],
      { env: { ...process.env, FREEZE_CHECK_HOME: d, FREEZE_CHECK_TEST: "1" }, stdio: ["ignore", "pipe", "ignore"] });
    const exited = new Promise((res) => app.on("close", res));
    const line = await new Promise((res) => { let o = ""; app.stdout.on("data", (c) => { o += c; if (o.includes("\n")) res(o.split("\n")[0]); }); });
    const m = /127\.0\.0\.1:(\d+)\/#k=([0-9a-f]{64})/.exec(line);
    assert.ok(m, line);
    const [port, key] = [Number(m[1]), m[2]];
    await call(port, key, "POST", "/api/run", { mode: "full", link: "home", anyCountry: false });
    for (let i = 0; i < 300; i++) {
      const st = await call(port, key, "GET", "/api/state");
      if (st && st.run && Object.keys(st.run.points).length >= 5) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok([...curlPids()].some((p) => !before.has(p)), "the scan should have curls running at this point");
    const t0 = Date.now();
    await call(port, key, "POST", "/api/quit");
    assert.equal(await exited, 0);
    assert.ok(Date.now() - t0 < 10000, "quit took too long");
    await new Promise((r) => setTimeout(r, 1000));
    assert.deepEqual([...curlPids()].filter((p) => !before.has(p)), [], "curl processes of the scan outlived the app");
    assert.equal(existsSync(join(d, "freeze-check", "app.lock")), false, "the lock is still there");
  } finally {
    spawnSync("bash", ["-c", `kill ${Number(bench.pid)} 2>/dev/null`]);
  }
});
