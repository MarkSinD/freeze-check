// runProcess() with the stream player: events, one outcome, the file, a split UTF-8 character.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProcess } from "../../app/runner.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const player = here("../scenario/replay.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "fc-run-"));

async function play(name, extra = []) {
  const out = join(tmp(), "r.tsv");
  const events = [];
  const r = runProcess({ cmd: process.execPath, args: [player, here(`../fixtures/${name}`), "--out", out, "--delay", "0", ...extra], env: process.env, outPath: out, onEvent: (e) => events.push(e) });
  return { ...(await r.done), events };
}

test("complete", async () => {
  const r = await play("stream-full.txt");
  assert.deepEqual([r.outcome, r.hasFile, r.code], ["complete", true, 0]);
  assert.equal(r.events.filter((e) => e.type === "row").length, 14);
  assert.equal(r.events.filter((e) => e.type === "retry").length, 14);
});
test("incomplete", async () => {
  const r = await play("stream-incomplete.txt");
  assert.deepEqual([r.outcome, r.hasFile, r.code], ["incomplete", true, 1]);
});
test("crash", async () => {
  const r = await play("stream-crash.txt");
  assert.deepEqual([r.outcome, r.hasFile, r.code], ["error", false, 71]);
});
test("a character split between two chunks", async () => {
  const d = tmp();
  const js = join(d, "split.mjs");
  writeFileSync(js, `const b = Buffer.from("@fc warn проверка\\n@fc end complete code=0\\n", "utf8");
process.stdout.write(b.subarray(0, 14)); setTimeout(() => { process.stdout.write(b.subarray(14)); }, 200);`);
  const events = [];
  const r = runProcess({ cmd: process.execPath, args: [js], env: process.env, outPath: join(d, "none.tsv"), onEvent: (e) => events.push(e) });
  await r.done;
  // "проверка" is not a valid warn code, so it arrives as bad-line; what matters is one event, not two
  assert.equal(events.length, 2);
  assert.deepEqual(events[1], { type: "end", outcome: "complete", code: 0 });
});

test("complete without a result file is an error, not a success", async () => {
  const d = mkdtempSync(join(tmpdir(), "fc-nofile-"));
  const r = await runProcess({
    cmd: process.execPath, args: ["-e", "console.log('@fc start 2'); console.log('@fc end complete code=0')"],
    env: process.env, outPath: join(d, "none.tsv"), onEvent() {},
  }).done;
  assert.deepEqual([r.outcome, r.hasFile, r.code], ["error", false, 0]);
});
