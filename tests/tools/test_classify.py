"""tools/classify.py gives the same codes as the page.   python -I tests/tools/test_classify.py"""
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import classify as C  # noqa: E402

FX = os.path.join(ROOT, "tests", "fixtures")
COLS = ["verdict", "bytes", "asn", "owner", "brand", "country", "url", "stage", "http", "rc", "t_dns", "t_tcp", "t_tls",
        "t_first", "t_total", "ipv", "redirects", "tries"]
table = C.load_table()
n = 0


def rows(name):
    out = {}
    for line in open(os.path.join(FX, name), encoding="utf-8-sig").read().replace("\r", "").split("\n")[2:]:
        if line:
            r = dict(zip(COLS, line.split("\t")))
            out[r["url"]] = r
    return out


for line in open(os.path.join(FX, "EXPECTED-codes.tsv"), encoding="utf-8").read().splitlines()[1:]:
    f, url, first, final = line.split("\t")
    got = C.classify(table, rows(f)[url])["code"]
    assert got == final, (f, url, got, final)
    n += 1

control = C.parse_control(open(os.path.join(ROOT, "control", "points-status.tsv"), encoding="utf-8").read())
P = "https://3d477df34f86324c2e1a5a193464ec0c.ip.looking.house/100.mb"
Q = "https://04b1329002c5cbec1aef4264f3db89af.ip.looking.house/100.mb"
cases = [(P, "2026-11-20", {"state": "unknown"}), (P, "2026-11-25", {"state": "failed", "from": "2026-11-25", "to": "2026-11-27"}),
         (P, "2026-11-26", "failed"), (P, "2026-11-27", {"state": "ok"}), (P, "2027-02-01", {"state": "unknown"}),
         (P, None, {"state": "unknown"}), (Q, "2026-12-01", {"state": "failed", "from": "2026-11-25", "to": "н. в."})]
for url, d, exp in cases:
    got = C.status_at(control, url, d)
    assert (got["state"] == exp) if isinstance(exp, str) else (got == exp), (url, d, got, exp)
    n += 1

full = rows("v2-full.tsv")
stopped = C.classify(table, full["https://p08.invalid/100.mb"])
got_full = C.classify(table, full["https://p01.invalid/100.mb"])
failed = {"state": "failed", "from": "2026-11-25", "to": "2026-11-27"}
assert C.apply_control(table, stopped, failed)["code"] == "dead"
assert C.apply_control(table, got_full, failed)["code"] == "got_full"
assert C.apply_control(table, stopped, {"state": "unknown"})["code"] == "stopped"
n += 3
print(f"classify ok: {n}")
