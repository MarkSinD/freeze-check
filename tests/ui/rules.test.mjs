// Rules of the interface files (specs/ui.md, section 1): words, HTML sinks, storage, outside links.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, mkdtempSync, cpSync, writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const UI = fileURLToPath(new URL("../../app/ui", import.meta.url));
const allow = readFileSync(new URL("./words-allow.txt", import.meta.url), "utf8").split("\n").filter(Boolean);
const BANNED_WORDS = ["vpn", "впн", "обход", "рекомендуем", "лучший", "купить", "подходит всем", "надёжный хостер",
  "bypass", "circumvent", "we recommend", "best host", "buy now"];
const SINKS = ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "localStorage", "sessionStorage", "indexedDB", "caches."];
const OK_URLS = ["http://127.0.0.1", "https://github.com/MarkSinD/freeze-check/issues/new"];

function files(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if ([".html", ".mjs"].includes(extname(n))) out.push(p);
  }
  return out;
}

export function problems(dir) {
  const found = [];
  for (const f of files(dir)) {
    let text = readFileSync(f, "utf8");
    for (const s of allow) text = text.split(s).join("");
    const low = text.toLowerCase();
    for (const w of BANNED_WORDS) if (low.includes(w)) found.push(`${f}: word "${w}"`);
    for (const s of SINKS) if (text.includes(s)) found.push(`${f}: ${s}`);
    for (const m of text.matchAll(/https?:\/\/[^\s"'`)<]+/g)) if (!OK_URLS.some((u) => m[0].startsWith(u))) found.push(`${f}: url ${m[0]}`);
    if (f.endsWith(".html")) {
      if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(text)) found.push(`${f}: inline script`);
      if (/\son(click|load|error|input|change)=/i.test(text)) found.push(`${f}: inline handler`);
    }
    // Russian lives in text.ru.mjs; outcomes.mjs and control.mjs hold the detail labels and "н. в." of the
    // specification, because Node tests and the data build use them without a page
    const RU_OK = ["text.ru.mjs", "outcomes.mjs", "control.mjs", "clean.mjs"]; // clean.mjs: the fixed format of the summary line
    if (f.endsWith(".mjs") && !RU_OK.some((n) => f.endsWith(n)) && /[А-Яа-яЁё]/.test(text.replace(/\/\/.*$/gm, ""))) found.push(`${f}: Russian text outside text.ru.mjs`);
  }
  return found;
}

test("the interface follows the rules", () => assert.deepEqual(problems(UI), []));

test("the check catches a broken copy", () => {
  const d = mkdtempSync(join(tmpdir(), "fc-rules-"));
  cpSync(UI, d, { recursive: true });
  writeFileSync(join(d, "js", "bad.mjs"), 'export function f(el, x) { el.innerHTML = x; }\n// рекомендуем\nconst t = "рекомендуем";\n');
  const p = problems(d);
  assert.ok(p.some((x) => x.includes("innerHTML")), "innerHTML not caught");
  assert.ok(p.some((x) => x.includes("рекомендуем")), "word not caught");
});
