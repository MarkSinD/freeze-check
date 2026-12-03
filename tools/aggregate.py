"""Builds observations.json (what other participants saw) from an anonymised rows.tsv.

    python -I tools/aggregate.py ROWS.tsv --generated YYYY-MM-DD --out FOLDER

rows.tsv columns: report person link date route format url asn verdict bytes stage http t_tls
(no operators, regions, nicknames, issue numbers, notes or times). A cell with fewer than five
different people is published as {"suppressed": true}. Running it twice gives identical files.
"""
import argparse
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import classify as C  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LINKS = ["home", "mobile"]
THRESHOLD = 5


def read_rows(path):
    lines = open(path, encoding="utf-8").read().replace("\r", "").split("\n")
    cols = lines[0].split("\t")
    return [dict(zip(cols, l.split("\t"))) for l in lines[1:] if l]


def build(rows, generated, control=None):
    table = C.load_table()
    control = control if control is not None else C.parse_control(
        open(os.path.join(ROOT, "control", "points-status.tsv"), encoding="utf-8").read())
    for r in rows:
        o = C.classify(table, {"verdict": r["verdict"], "bytes": r["bytes"], "stage": r["stage"], "url": r["url"],
                               "t_tls": r.get("t_tls") or 0}, r["format"])
        o = C.apply_control(table, o, C.status_at(control, r["url"], r.get("date") or None))
        r["group"] = o["group"]

    def per_link(link):
        return [r for r in rows if r["link"] == link]

    totals = {}
    for link in LINKS:
        rs = per_link(link)
        reps = {r["report"]: r for r in rs}
        dates = sorted(r["date"] for r in reps.values() if r.get("date"))
        totals[link] = {
            "reports": len(reps), "people": len({r["person"] for r in rs}),
            "route_unconfirmed": sum(1 for r in reps.values() if r.get("route", "") in ("", "unknown", "off")),
            "from": dates[0] if dates else "", "to": dates[-1] if dates else "",
        }

    def target_cell(rs):
        people = len({r["person"] for r in rs})
        if people < THRESHOLD:
            return {"suppressed": True}
        g = {k: sum(1 for r in rs if r["group"] == k) for k in "GRPSNX"}
        return {"measured": len(rs), "assessed": len(rs) - g["X"], "people": people,
                "G": g["G"], "R": g["R"], "P": g["P"], "S": g["S"], "N": g["N"], "X": g["X"]}

    def network_cell(rs):
        people = len({r["person"] for r in rs})
        if people < THRESHOLD:
            return {"suppressed": True}
        by_report = {}
        for r in rs:
            by_report.setdefault(r["report"], []).append(r["group"])
        c = {"received": 0, "mixed": 0, "failed": 0, "no_data": 0}
        for groups in by_report.values():
            ev = [g for g in groups if g != "X"]
            if not ev:
                c["no_data"] += 1
            elif all(g in ("G", "R") for g in ev):
                c["received"] += 1
            elif all(g in ("S", "N") for g in ev):
                c["failed"] += 1
            else:
                c["mixed"] += 1
        seen = [len(v) for v in by_report.values()]
        return {"measured": len(by_report), "people": people, **c,
                "points_seen_min": min(seen), "points_seen_max": max(seen)}

    urls = sorted({r["url"] for r in rows})
    asns = sorted({r["asn"] for r in rows})
    targets = [{"url": u, **{link: target_cell([r for r in per_link(link) if r["url"] == u]) for link in LINKS}} for u in urls]
    networks = [{"asn": a, **{link: network_cell([r for r in per_link(link) if r["asn"] == a]) for link in LINKS}} for a in asns]
    return {"schema": 3, "generated": generated, "classifier": table["version"], "totals": totals,
            "targets": targets, "networks": networks}


def write(obs, out):
    os.makedirs(out, exist_ok=True)
    data = (json.dumps(obs, ensure_ascii=False, indent=1) + "\n").encode("utf-8")
    with open(os.path.join(out, "observations.json"), "wb") as fh:
        fh.write(data)
    digest = hashlib.sha256(data).hexdigest()
    man = {"snapshot": digest[:16], "schema": 3, "generated": obs["generated"], "files": {"observations.json": digest}}
    with open(os.path.join(out, "manifest.json"), "wb") as fh:
        fh.write((json.dumps(man, indent=1) + "\n").encode("utf-8"))
    return man


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("rows")
    ap.add_argument("--generated", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    man = write(build(read_rows(a.rows), a.generated), a.out)
    print(f"snapshot {man['snapshot']}")


if __name__ == "__main__":
    main()
