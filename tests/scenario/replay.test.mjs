// The stream player: exit codes, the copied result file, no end line after a crash.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fx = (n) => new URL(`../fixtures/${n}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const player = new URL("./replay.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function play(name) {
  const out = join(mkdtempSync(join(tmpdir(), "fc-replay-")), "r.tsv");
  const r = spawnSync(process.execPath, [player, fx(name), "--out", out, "--delay", "0"], { encoding: "utf8" });
  return { ...r, out };
}

test("full stream", () => {
  const r = play("stream-full.txt");
  assert.equal(r.status, 0);
  assert.equal(r.stdout.split("\n").filter((l) => l.startsWith("@fc row ")).length, 14);
  assert.ok(existsSync(r.out));
  assert.equal(readFileSync(r.out, "utf8"), readFileSync(fx("stream-full.tsv"), "utf8"));
  assert.ok(r.stdout.includes(`@fc saved ${r.out}`));
});

test("incomplete stream", () => {
  const r = play("stream-incomplete.txt");
  assert.equal(r.status, 1);
  assert.equal(readFileSync(r.out, "utf8"), readFileSync(fx("stream-incomplete.tsv"), "utf8"));
});

test("crash", () => {
  const r = play("stream-crash.txt");
  assert.equal(r.status, 71);
  assert.ok(!existsSync(r.out));
  assert.ok(!r.stdout.includes("@fc end"));
});
