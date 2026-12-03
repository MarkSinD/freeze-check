// Stop ends this run and nothing else.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runProcess } from "../../app/runner.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

test("stop ends the run quickly and leaves other processes alone", async () => {
  const d = mkdtempSync(join(tmpdir(), "fc-stop-"));
  const full = readFileSync(here("../fixtures/stream-full.txt"), "utf8").split("\n");
  const rows = full.filter((l) => l.startsWith("@fc row ")).slice(0, 3);
  writeFileSync(join(d, "hang.txt"), ["@fc start 2", "@fc plan mode=full total=14 retry=2", ...rows, "#sleep 60000", "@fc end complete code=0", ""].join("\n"));
  const other = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "ignore" });
  const events = [];
  const t0 = Date.now();
  let run;
  await new Promise((res) => {
    run = runProcess({
      cmd: process.execPath, args: [here("../scenario/replay.mjs"), join(d, "hang.txt"), "--out", join(d, "r.tsv"), "--delay", "0"],
      env: process.env, outPath: join(d, "r.tsv"),
      onEvent: (e) => { events.push(e); if (e.type === "row" && events.filter((x) => x.type === "row").length === 1) res(); },
    });
  });
  run.stop();
  const r = await run.done;
  assert.equal(r.outcome, "stopped");
  assert.ok(Date.now() - t0 < 5000, "stop took too long");
  assert.doesNotThrow(() => process.kill(other.pid, 0), "an unrelated process was killed");
  other.kill();
});
