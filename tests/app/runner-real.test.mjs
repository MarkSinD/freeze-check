// Stop on the real script: after it, no curl of this run is left. Runs the bench scenario (slow).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pickImpl, scanArgs, childEnv, runProcess, realUname } from "../../app/runner.mjs";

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
        run = runProcess({
          cmd: pick.cmd, args: pick.args.concat(scanArgs({ mode: "full", link: "home", anyCountry: false, outPath: out }, pick.impl)),
          env: childEnv(process.env, { bench: bench.info }), outPath: out,
          onEvent: (e) => { if (e.type === "row" && ++rows === 5) res(); },
        });
      });
      run.stop();
      const r = await run.done;
      assert.equal(r.outcome, "stopped");
      await new Promise((res) => setTimeout(res, 3000));
      const left = [...curlPids()].filter((p) => !before.has(p));
      assert.deepEqual(left, [], "curl processes of this run are still alive");
      assert.ok(!(existsSync(out) && statSync(out).size > 0), "a stopped probe pass must not leave a result file");
    } finally {
      spawnSync("bash", ["-c", `kill ${Number(bench.pid)} 2>/dev/null`]); // a bash job id, not a Windows pid
    }
  });
}
