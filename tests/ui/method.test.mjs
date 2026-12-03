// The method page mentions every outcome and keeps the agreed sentences.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const page = read("../../app/ui/method.html").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const table = JSON.parse(read("../../app/ui/js/outcomes-table.json"));
const words = (t) => t.replace(/\{[^}]*\}/g, "").split(/[\s,;():]+/).filter(Boolean).slice(0, 2).join(" ");

test("every outcome text is on the page", () => {
  const texts = table.rules.map((r) => r.text).concat([table.dead.text]);
  const missing = texts.map(words).filter((w) => !page.includes(w));
  assert.deepEqual(missing, []);
});
test("the agreed sentences", () => {
  for (const s of read("./words-allow.txt").split("\n").filter(Boolean)) assert.ok(page.includes(s), s);
  assert.ok(page.includes("Это результат одного подключения."));
  assert.ok(page.includes("Причина сбоя не устанавливается"));
});
