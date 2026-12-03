// What npm would put into the package: the app and the scripts, nothing from tests, tools or docs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

test("npm pack --dry-run", () => {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const r = spawnSync(npm, ["pack", "--dry-run", "--json", "--offline", "--ignore-scripts"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(r.status, 0, r.stderr);
  const files = JSON.parse(r.stdout)[0].files.map((f) => f.path.split("\\").join("/"));
  for (const need of ["package.json", "app/main.mjs", "app/ui/index.html", "app/ui/js/outcomes-table.json", "control/points-status.tsv",
    "freeze-check.sh", "freeze-check.ps1", "targets.tsv", "README.md", "README.ru.md", "LICENSE"]) {
    assert.ok(files.includes(need), `missing ${need}`);
  }
  const extra = files.filter((f) => /^(tests|tools|docs|data|dist|\.github)\//.test(f));
  assert.deepEqual(extra, []);
  // test data and placeholders stay out of what people install
  assert.deepEqual(files.filter((f) => /synthetic|\.gitkeep$/.test(f)), []);
});
