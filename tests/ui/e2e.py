#!/usr/bin/env python3
"""Browser checks of the app (Playwright, Chromium). Run from the repo root in Git Bash:

    python -I tests/ui/e2e.py            all scenarios
    python -I tests/ui/e2e.py full stop  only these

Every scenario starts the app in a test mode with its own home folder, opens the printed address
and checks the page. Every request of the page is recorded: it must go to this app only.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FX = os.path.join(ROOT, "tests", "fixtures")
from playwright.sync_api import sync_playwright  # noqa: E402

# "bash" by name would start WSL on Windows (CreateProcess looks in System32 first): take it from PATH
BASH = shutil.which("bash") or "bash"
ADDR = re.compile(r"Open: (http://127\.0\.0\.1:(\d+)/)#k=([0-9a-f]{64})")
FAILED = []


def expected_codes(name):
    out = []
    for line in open(os.path.join(FX, "EXPECTED-codes.tsv"), encoding="utf-8").read().splitlines()[1:]:
        f = line.split("\t")
        if f[0] == name:
            out.append((f[1], f[3]))
    return out


class App:
    def __init__(self, *args, ui=None):
        self.home = tempfile.mkdtemp(prefix="fc-e2e-")
        env = dict(os.environ, FREEZE_CHECK_HOME=self.home, FREEZE_CHECK_TEST="1")
        cmd = ["node", os.path.join(ROOT, "app", "main.mjs"), "--no-open", "--port", "0", *args]
        if ui:
            cmd += ["--test-ui", ui]
        self.p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True, encoding="utf-8")
        line = self.p.stdout.readline()
        m = ADDR.search(line)
        if not m:
            raise RuntimeError(f"no address: {line!r}")
        self.base, self.port, self.key = m.group(1), m.group(2), m.group(3)
        self.url = f"{self.base}?lang=ru#k={self.key}"

    def close(self):
        self.p.kill()
        self.p.wait()


def record(page, base):
    reqs = []
    page.on("request", lambda r: reqs.append((r.method, r.url, r.post_data)))
    return reqs


def foreign(reqs, base):
    return [u for _, u, _ in reqs if not u.startswith(base)]


def wait_text(page, text, timeout=30000):
    page.wait_for_function("t => document.body.innerText.includes(t)", arg=text, timeout=timeout)


def start_run(page, link="home", mode=None):
    page.check(f"input[name=link][value={link}]")
    if mode:
        page.check(f"input[name=mode][value={mode}]")
    page.click("text=Начать")


def codes(page):
    return page.eval_on_selector_all("button.cell", "els => els.map(e => [Number(e.dataset.id), e.dataset.code])")


def check(name, cond, detail=""):
    if not cond:
        FAILED.append(f"{name}: {detail}")
        print(f"FAIL  {name} {detail}")
    return cond


# ---------------- scenarios ----------------

def sc_full(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "60")
    try:
        page = b.new_page()
        reqs = record(page, app.base)
        page.goto(app.url)
        page.wait_for_selector("text=Начать")
        check("full: the start button waits for a connection type", page.is_disabled("text=Начать"))
        start_run(page, mode="full")
        page.wait_for_selector("button.cell")
        n0 = page.locator("button.cell").count()
        check("full: 14 white squares before the first result", n0 == 14, str(n0))
        groups = page.eval_on_selector_all(".glabel .gn", "els => els.map(e => e.textContent)")
        check("full: the article's networks first", groups[:1] == ["Сети из статьи"], str(groups))
        box = page.evaluate("(() => { const g = document.getElementById('grid').getBoundingClientRect(); return [g.left, g.right, g.bottom, innerWidth, innerHeight]; })()")
        check("full: the field reaches the edges of the window", box[0] <= 1 and box[1] >= box[3] - 1 and box[2] >= box[4] - 1, str(box))
        # some squares coloured while the slow first point is still white
        page.wait_for_function("() => document.querySelectorAll('button.cell:not([data-code=pending])').length >= 5")
        first = page.get_attribute("button.cell[data-id='1']", "data-code")
        check("full: squares colour while the slow point is still white", first == "pending", first)
        mx = 0
        for _ in range(200):
            st = page.text_content("#status") or ""
            m = re.search(r"Проверено (\d+)", st)
            if m:
                mx = max(mx, int(m.group(1)))
            if page.is_visible("#outcome"):
                break
            time.sleep(0.1)
        wait_text(page, "Замер завершён.")
        check("full: checked never goes over 14", mx <= 14, str(mx))
        got = dict(codes(page))
        exp = expected_codes("stream-full.tsv")
        cat = json.loads(page.evaluate("""async k => JSON.stringify(await (await fetch('/api/catalog', {headers: {'X-FC-Key': k}})).json())""", app.key))
        url_id = {p["url"]: p["id"] for p in cat["points"]}
        bad = [(u, got.get(url_id[u]), c) for u, c in exp if got.get(url_id[u]) != c]
        check("full: every square has the expected final code", not bad, str(bad))
        check("full: requests go to this app only", not foreign(reqs, app.base), str(foreign(reqs, app.base)))
        # details panel
        page.click("button.cell[data-id='3']")
        txt = page.inner_text("#panel")
        check("full: panel of point 3", "Передача остановилась на 15 КБ" in txt and "Соединение (TCP), почти пинг" in txt and "40 мс" in txt, txt[:200])
        page.keyboard.press("Escape")
        check("full: Esc closes the panel", page.is_hidden("#panel"))
        page.click("button.cell[data-id='8']")
        check("full: point 8 notes the first try", "первой, неудачной попытки" in page.inner_text("#panel"))
        page.keyboard.press("Escape")
        page.focus("button.cell[data-id='1']")
        page.keyboard.press("ArrowRight")
        fid = page.evaluate("document.activeElement.dataset.id")
        check("full: arrow right moves the focus", fid == "2", str(fid))
        check("full: no key left in the address bar", "#k=" not in page.url, page.url)
    finally:
        app.close()


def sc_incomplete(b):
    app = App("--test-replay", os.path.join(FX, "stream-incomplete.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер неполный")
        check("incomplete: point 14 stays white", page.get_attribute("button.cell[data-id='14']", "data-code") == "pending")
    finally:
        app.close()


def sc_crash(b):
    app = App("--test-replay", os.path.join(FX, "stream-crash.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер не удался")
        check("crash: the error text", True)
    finally:
        app.close()


def hang_file():
    full = open(os.path.join(FX, "stream-full.txt"), encoding="utf-8").read().split("\n")
    rows = [l for l in full if l.startswith("@fc row ")][:3]
    d = tempfile.mkdtemp(prefix="fc-hang-")
    p = os.path.join(d, "hang.txt")
    open(p, "w", encoding="utf-8", newline="\n").write("\n".join(["@fc start 2", "@fc plan mode=full total=14 retry=2", *rows, "#sleep 60000", "@fc end complete code=0", ""]))
    open(os.path.join(d, "replay-targets.tsv"), "w", encoding="utf-8", newline="\n").write(open(os.path.join(FX, "replay-targets.tsv"), encoding="utf-8").read())
    return p


def sc_stop(b):
    app = App("--test-replay", hang_file(), "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page, mode="full")
        page.wait_for_function("() => document.querySelectorAll('button.cell:not([data-code=pending])').length >= 3")
        page.click("#stop")
        wait_text(page, "Замер остановлен, файл не сохранён.")
        check("stop: text shown", True)
        # "start again" must bring the form back with the key kept, not the "open the link again" page
        page.click("text=Начать заново")
        page.wait_for_selector("input[name=link]")
        check("stop: start again shows the form", page.locator("#nokey").is_hidden())
        check("stop: the key is not left in the address", "#k=" not in page.url)
    finally:
        app.close()


def sc_second_tab(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "80")
    try:
        p1 = b.new_page()
        p1.goto(app.url)
        start_run(p1, mode="full")
        p1.wait_for_function("() => document.querySelectorAll('button.cell:not([data-code=pending])').length >= 4")
        p2 = b.new_page()
        p2.goto(app.url)
        wait_text(p1, "Замер завершён.")
        wait_text(p2, "Замер завершён.")
        c1, c2 = sorted(codes(p1)), sorted(codes(p2))
        check("second tab: the same squares in both tabs", c1 == c2, f"{c1} {c2}")
    finally:
        app.close()


def sc_nokey(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"))
    try:
        page = b.new_page()
        reqs = record(page, app.base)
        page.goto(app.base + "?lang=ru")
        wait_text(page, "Откройте ссылку из терминала ещё раз")
        api = [u for _, u, _ in reqs if "/api/" in u]
        check("no key: no API requests", not api, str(api))
        check("no key: no form", page.locator("text=Начать").count() == 0)
    finally:
        app.close()


def sc_refused(b):
    d = tempfile.mkdtemp(prefix="fc-fi-")
    p = os.path.join(d, "fi.txt")
    open(p, "w", encoding="utf-8", newline="\n").write("@fc start 2\n@fc info country=FI route=off\n@fc end refused-country code=2\n")
    open(os.path.join(d, "replay-targets.tsv"), "w", encoding="utf-8", newline="\n").write(open(os.path.join(FX, "replay-targets.tsv"), encoding="utf-8").read())
    app = App("--test-replay", p, "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page)
        wait_text(page, "Подключение выходит не из России (FI)")
        check("refused: the button to run anyway", page.locator("text=Всё равно проверить").count() == 1)
    finally:
        app.close()


def sc_real(b):
    w = tempfile.mkdtemp(prefix="fc-real-")
    out = subprocess.run([BASH, os.path.join(ROOT, "tests", "scenario", "start.sh"), w.replace("\\", "/")], capture_output=True, text=True).stdout
    env = dict(l.split("=", 1) for l in out.strip().splitlines())
    info = os.path.join(w, "bench.json")
    app = App("--test-bench", info)
    try:
        page = b.new_page()
        reqs = record(page, app.base)
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер завершён.", timeout=150000)
        got = dict(codes(page))
        exp = json.load(open(os.path.join(ROOT, "tests", "scenario", "expected.json"), encoding="utf-8"))["points"]
        bad = [(e["n"], got.get(e["n"]), e["final"]) for e in exp if got.get(e["n"]) not in [e["final"]] + e.get("alt", [])]
        check("real: the real script gives the expected squares", not bad, str(bad))
        check("real: requests go to this app only", not foreign(reqs, app.base), str(foreign(reqs, app.base)))
    finally:
        app.close()
        subprocess.run([BASH, "-c", f"kill {env.get('BENCH_PID', '0')} 2>/dev/null"])


# ---------------- the report page (stage 5) ----------------

def manifest():
    lines = open(os.path.join(FX, "MANIFEST.tsv"), encoding="utf-8").read().splitlines()
    cols = lines[0].split("\t")
    return [dict(zip(cols, l.split("\t"))) for l in lines[1:] if l]


ERR_TEXT = {"unsupported-version": "не поддерживается", "research-format": "исследовательский файл", "not-scan": "а не скан",
            "not-freeze-check": "Это не файл результатов freeze-check", "no-columns": "нет строки с именами колонок",
            "empty": "Файл пустой", "too-big": "Файл слишком большой"}


def open_file(page, name):
    page.set_input_files("#file", os.path.join(FX, name))


def sc_report(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        reqs = record(page, app.base)
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер завершён.")
        page.click("text=Посмотреть итог")
        wait_text(page, "Строк в файле")
        t = page.inner_text("main")
        for s in ["2026-12-01T10:00:00Z", "полный", "домашний", "сервер в проверяемой сети видит российский адрес",
                  "Строк в файле: 14. Точек: 14. Ожидалось: 14. Без результата: 0.", "Это результат одного подключения.",
                  "получено 7 из 12 оценённых (из них при повторе 1); частично 1; данные перестали идти 2; соединение не установлено 2; вне оценки 2",
                  "Файл сохранён в папке"]:
            check(f"report: shows «{s[:40]}»", s in t)
        check("report: 14 squares", page.locator("button.cell").count() == 14)
        page.click("#filters button:has-text('данные перестали идти')")
        check("report: the filter leaves 2 rows", page.locator("#points tbody tr").count() == 2)
        page.click("#filters button:has-text('все')")
        page.fill("#search", "hetzner")
        check("report: search hetzner leaves 2 rows", page.locator("#points tbody tr").count() == 2)
        check("report: no key in the address bar", "#k=" not in page.url, page.url)
        check("report: requests go to this app only", not foreign(reqs, app.base))
    finally:
        app.close()


def sc_files(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"))
    try:
        page = b.new_page()
        dialogs = []
        page.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
        page.goto(app.base + "report.html?lang=ru")
        for e in manifest():
            if e["format"] not in ("v1", "v2") and not e["result"].startswith("error:"):
                continue
            open_file(page, e["file"])
            page.wait_for_timeout(150)
            t = page.inner_text("main")
            if e["result"].startswith("error:"):
                code = e["result"][6:]
                check(f"files: {e['file']} shows its error", ERR_TEXT[code] in t, t[:120])
            else:
                g = {k: int(e[k]) for k in "GRPSNX"}
                line = f"получено {g['G'] + g['R']} из {g['G'] + g['R'] + g['P'] + g['S'] + g['N']} оценённых"
                check(f"files: {e['file']} counts", line in t, t[:300])
        open_file(page, "v2-missing.tsv"); page.wait_for_timeout(150)
        check("files: missing points warn", "Замер неполный" in page.inner_text("main"))
        open_file(page, "v2-dup-url.tsv"); page.wait_for_timeout(150)
        check("files: a duplicate warns", "Замер неполный" in page.inner_text("main"))
        open_file(page, "v1.tsv"); page.wait_for_timeout(150)
        check("files: v1 note", "В формате v1" in page.inner_text("main"))
        open_file(page, "html-injection.tsv"); page.wait_for_timeout(300)
        check("files: no alert from a file", not dialogs, str(dialogs))
        check("files: html shown as text", "<img src=x onerror=alert(1)>" in page.inner_text("main"))
    finally:
        app.close()


def sc_headers(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"))
    try:
        page = b.new_page()
        for path in ["", "report.html", "method.html"]:
            r = page.goto(app.base + path + ("?lang=ru" if path else ""))
            h = r.headers
            ok = all(k in h for k in ["content-security-policy", "referrer-policy", "x-content-type-options", "cache-control"])
            check(f"headers: {path or '/'}", ok and "frame-ancestors 'none'" in h["content-security-policy"], str(h))
    finally:
        app.close()


def sc_private_file(b, ui=None, expect_leak=False):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), ui=ui)
    try:
        page = b.new_page()
        page.goto(app.url.replace("/?lang=ru#", "/report.html?lang=ru#"))
        page.wait_for_selector("#open")
        reqs = record(page, app.base)
        open_file(page, "secret-marks.tsv")
        page.wait_for_timeout(500)
        leak = [u for _, u, body in reqs if "SECRET-MARK" in (u + (body or ""))]
        if expect_leak:
            return bool(leak)
        check("private file: no request after choosing a file", not reqs, str(reqs))
        check("private file: no mark leaves the page", not leak, str(leak))
        st = page.evaluate("async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length]")
        check("private file: browser storage untouched", st == [0, 0, 0], str(st))
    finally:
        app.close()


def sc_private(b):
    sc_private_file(b)


def sc_negative(b):
    import shutil as sh
    d = tempfile.mkdtemp(prefix="fc-badui-")
    ui = os.path.join(d, "ui")
    sh.copytree(os.path.join(ROOT, "app", "ui"), ui)
    p = os.path.join(ui, "js", "report.mjs")
    s = open(p, encoding="utf-8").read()
    s = s.replace('    showText(text, T.fileName(file.name));', '    fetch("/api/state", { method: "POST", body: text });\n    showText(text, T.fileName(file.name));')
    open(p, "w", encoding="utf-8", newline="\n").write(s)
    caught = sc_private_file(b, ui=ui, expect_leak=True)
    check("negative control: a page that sends the file is caught", caught)


def sc_width(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        page.set_viewport_size({"width": 360, "height": 740})
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер завершён.")
        for path in ["", "report.html", "method.html"]:
            if path:
                page.goto(app.base + path + ("?lang=ru" if path else ""))
            w = page.evaluate("document.documentElement.scrollWidth")
            check(f"width 360: {path or '/'} fits", w <= 360, str(w))
    finally:
        app.close()


def sc_keyboard(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер завершён.")
        for _ in range(60):
            page.keyboard.press("Tab")
            if page.evaluate("document.activeElement && document.activeElement.classList.contains('cell')"):
                break
        on = page.evaluate("document.activeElement.classList.contains('cell')")
        check("keyboard: Tab reaches a square", on)
        style = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
        check("keyboard: the focused square shows a ring", style != "none", style)
        page.keyboard.press("Enter")
        check("keyboard: Enter opens the details", page.is_visible("#panel"))
    finally:
        app.close()


def sc_big(b):
    app = App("--no-open")
    try:
        page = b.new_page()
        page.goto(app.url)
        page.wait_for_selector("text=Начать")
        t = page.inner_text("#start")
        check("big: the form shows 205 and 435", "205 точек" in t and "435 точек" in t, t[:200])
        page.goto(app.base + "report.html?lang=ru")
        page.wait_for_selector("#open")
        t0 = time.time()
        open_file(page, "v2-435.tsv")
        page.wait_for_function("() => document.querySelectorAll('button.cell').length === 435")
        dt = time.time() - t0
        check("big: 435 squares in under a second", dt < 1.0, f"{dt:.2f} s")
    finally:
        app.close()


# ---------------- sending (stage 9) ----------------

def sc_share(b):
    app = App("--test-replay", os.path.join(FX, "stream-full.txt"), "--test-delay", "0")
    try:
        page = b.new_page()
        page.goto(app.url)
        start_run(page, mode="full")
        wait_text(page, "Замер завершён.")
        page.click("text=Посмотреть итог")
        wait_text(page, "Строк в файле")
        page.click("#shareBtn")
        line = page.input_value("#shareLine")
        check("share: the summary line", line.startswith("freeze-check app | 2026-12-01 | AS64496 | home | full 14 |"), line)
        with page.expect_download() as dl:
            page.click("text=Сохранить файл")
        saved = open(dl.value.path(), encoding="utf-8").read()
        check("share: the saved file is what the page shows", saved == page.input_value("#shareFile"))
        href = page.get_attribute("text=Открыть форму отчёта", "href")
        check("share: the form address is fixed", href == "https://github.com/MarkSinD/freeze-check/issues/new?template=freeze-check-result.yml", href)
        rel = page.get_attribute("text=Открыть форму отчёта", "rel")
        check("share: the form opens without a referrer", rel and "noreferrer" in rel, str(rel))
        reqs = record(page, app.base)
        open_file(page, "secret-marks.tsv")
        page.wait_for_timeout(200)
        page.click("#shareBtn")
        page.wait_for_timeout(200)
        check("share: no mark in the cleaned file", "SECRET-MARK" not in page.input_value("#shareFile") + page.input_value("#shareLine"))
        check("share: no request carries a mark", not [u for _, u, body in reqs if "SECRET-MARK" in (u + (body or ""))])
        open_file(page, "v1.tsv")
        page.wait_for_timeout(200)
        check("share: no button for v1", page.is_hidden("#shareBtn"))
    finally:
        app.close()


SCENARIOS = {"share": sc_share, "full": sc_full, "incomplete": sc_incomplete, "crash": sc_crash, "stop": sc_stop, "second-tab": sc_second_tab,
             "no-key": sc_nokey, "refused": sc_refused, "real": sc_real,
             "report": sc_report, "files": sc_files, "headers": sc_headers, "private": sc_private, "negative": sc_negative,
             "width": sc_width, "keyboard": sc_keyboard, "big": sc_big}


def main():
    names = sys.argv[1:] or list(SCENARIOS)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx = b.new_context()
        for n in names:
            before = len(FAILED)
            try:
                SCENARIOS[n](ctx)
            except Exception as e:  # noqa: BLE001
                FAILED.append(f"{n}: {e}")
                print(f"FAIL  {n}: {e}")
            if len(FAILED) == before:
                print(f"ok    {n}")
        b.close()
    sys.exit(1 if FAILED else 0)


if __name__ == "__main__":
    main()
