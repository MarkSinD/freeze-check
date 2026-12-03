// The outcome table: shape, unique codes, readable colours.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const table = JSON.parse(readFileSync(new URL("../../app/ui/js/outcomes-table.json", import.meta.url), "utf8"));

function lum(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test("table header", () => {
  assert.equal(typeof table.version, "string");
  assert.equal(table.limit, 262144);
});

test("every rule is complete and points at a known group", () => {
  for (const r of table.rules) {
    for (const k of ["when", "code", "group", "icon", "text"]) assert.ok(k in r, `${r.code} lacks ${k}`);
    assert.ok(r.group in table.groups, `${r.code}: unknown group ${r.group}`);
  }
});

test("the last rule catches everything and is unknown", () => {
  const last = table.rules.at(-1);
  assert.deepEqual(last.when, {});
  assert.equal(last.code, "unknown");
});

test("codes do not repeat", () => {
  const codes = table.rules.map((r) => r.code);
  assert.equal(new Set(codes).size, codes.length);
});

test("icons are readable on their fill", () => {
  for (const [name, c] of Object.entries(table.colors)) {
    const need = name === "white" ? 3 : 4.5;
    assert.ok(contrast(c.fill, c.ink) >= need, `${name}: ${contrast(c.fill, c.ink).toFixed(2)} < ${need}`);
  }
});
