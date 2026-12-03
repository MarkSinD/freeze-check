"""The outcome table (app/ui/js/outcomes-table.json) read from Python: the same codes as the page.

Mirrors app/ui/js/outcomes.mjs and app/ui/js/control.mjs. The rules live only in the table.
"""
import datetime
import json
import os

TABLE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "app", "ui", "js", "outcomes-table.json")


def load_table(path=TABLE):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def scheme_of(url):
    return "http" if str(url or "").lower().startswith("http://") else "https"


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return float("nan")


def _matches(when, row):
    for k, want in when.items():
        if k == "verdict" and row.get("verdict") not in want:
            return False
        if k == "stage" and row.get("stage") not in want:
            return False
        if k == "scheme" and scheme_of(row.get("url")) not in want:
            return False
        if k == "bytes_min" and not _num(row.get("bytes")) >= want:
            return False
        if k == "t_tls_min" and not _num(row.get("t_tls")) >= want:
            return False
    return True


def classify(table, row, fmt="v2", first_pass=False):
    if fmt == "v1":
        r = table["v1"].get(row.get("verdict"), table["v1"]["*"])
        return {"code": r["code"], "group": r["group"]}
    for rule in table["rules"]:
        if first_pass and "FLAKY" in rule["when"].get("verdict", []):
            continue
        if _matches(rule["when"], row):
            return {"code": rule["code"], "group": rule["group"]}
    raise ValueError("outcome table has no catch-all rule")


def parse_control(text):
    out = {}
    for line in str(text).split("\n"):
        line = line.rstrip("\r")
        if not line or line.startswith("#") or line.startswith("url\t"):
            continue
        f = line.split("\t")
        if len(f) < 3 or len(f[1]) != 10:
            continue
        out.setdefault(f[0], []).append((f[1], f[2]))
    for v in out.values():
        v.sort()
    return out


def status_at(control, url, date):
    lst = control.get(url) if control else None
    if not date or not lst:
        return {"state": "unknown"}
    i = -1
    for k, (d, _) in enumerate(lst):
        if d <= date:
            i = k
    if i < 0:
        return {"state": "unknown"}
    gap = (datetime.date.fromisoformat(date) - datetime.date.fromisoformat(lst[i][0])).days
    if gap > 45:
        return {"state": "unknown"}
    if lst[i][1] == "ok":
        return {"state": "ok"}
    first = i
    while first > 0 and lst[first - 1][1] != "ok":
        first -= 1
    to = "н. в."
    for d, s in lst[i + 1:]:
        if s == "ok":
            to = d
            break
    return {"state": "failed", "from": lst[first][0], "to": to}


def apply_control(table, outcome, st):
    if not st or st.get("state") != "failed" or outcome["group"] in ("G", "R"):
        return outcome
    d = table["dead"]
    return {"code": d["code"], "group": d["group"], "was": outcome}
