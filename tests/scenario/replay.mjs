// Plays a recorded --stream output back, line by line, like freeze-check.sh would print it.
//   node tests/scenario/replay.mjs STREAM.txt --out RESULT.tsv [--delay MS]
// "#sleep N" pauses, "#exit N" quits with that code. "@fc saved {OUT}" first copies STREAM.tsv
// (the same name with .tsv) to --out. The exit code comes from the last "@fc end ... code=N".
import { readFileSync, copyFileSync, existsSync } from "node:fs";

const args = process.argv.slice(2);
const file = args[0];
const opt = (name, def) => { const i = args.indexOf(name); return i > 0 ? args[i + 1] : def; };
const out = opt("--out", "");
const delay = Number(opt("--delay", "20"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (s) => new Promise((r) => process.stdout.write(s, r));

const lines = readFileSync(file, "utf8").split("\n");
if (lines.at(-1) === "") lines.pop();
let code = 0;
for (const line of lines) {
  if (line.startsWith("#sleep ")) { await sleep(Number(line.slice(7))); continue; }
  if (line.startsWith("#exit ")) process.exit(Number(line.slice(6)));
  let text = line;
  if (line.startsWith("@fc saved ")) {
    const src = file.replace(/\.txt$/, ".tsv");
    if (out && existsSync(src)) copyFileSync(src, out);
    text = line.replace("{OUT}", out);
  } else text = line.replace("{OUT}", out);
  const m = /^@fc end \S+ code=(\d+)$/.exec(text);
  if (m) code = Number(m[1]);
  await write(text + "\n");
  if (delay > 0) await sleep(delay);
}
process.exit(code);
