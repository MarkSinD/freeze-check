"""Keeps a new snapshot from revealing one or two people through the difference with older releases.

    python -I tools/diff_snapshots.py NEW/observations.json --published FOLDER --out RESULT/observations.json

FOLDER holds one subfolder per earlier release, each with observations.json. For every cell (a point
or a network for home or mobile, and the totals) the last release where the cell had numbers is the
reference. New numbers go out only in two cases: at least three new people joined the cell, or
neither the people nor the reports changed (then only the classification or the control journal
moved the numbers). In every other case the old numbers stay (with "held": true): one or two new
people, fewer people, a hidden cell, or new reports from people who were already counted. The last
case matters: the same number of people with one more report would show that one report's result.
"""
import argparse
import json
import os


def published(folder):
    out = []
    if folder and os.path.isdir(folder):
        for name in sorted(os.listdir(folder)):
            p = os.path.join(folder, name, "observations.json")
            if os.path.exists(p):
                out.append(json.load(open(p, encoding="utf-8")))
    out.sort(key=lambda o: o.get("generated", ""))
    return out


def has_numbers(cell):
    return isinstance(cell, dict) and "people" in cell and not cell.get("suppressed")


def reports_of(cell):
    """Reports behind a cell: "measured" for a point or a network, "reports" for the totals."""
    return cell.get("measured", cell.get("reports", 0))


def decide(new, old):
    """new, old: cells; old is the last published cell with numbers or None. Returns (cell, held)."""
    if old is None:
        return new, False
    if not has_numbers(new):
        return {**old, "held": True}, True
    dp = new["people"] - old["people"]
    dr = reports_of(new) - reports_of(old)
    if dp >= 3 or (dp == 0 and dr == 0):
        return new, False
    return {**old, "held": True}, True


def last_old(releases, getter):
    for rel in reversed(releases):
        try:
            cell = getter(rel)
        except (KeyError, StopIteration):
            continue
        if has_numbers(cell):
            return {k: v for k, v in cell.items() if k != "held"}
    return None


def apply(new, releases):
    held = updated = 0
    out = json.loads(json.dumps(new))

    def one(cell, getter):
        nonlocal held, updated
        res, h = decide(cell, last_old(releases, getter))
        if h:
            held += 1
        elif has_numbers(res):
            updated += 1
        return res

    for link in list(out["totals"]):
        out["totals"][link] = one(out["totals"][link], lambda r, l=link: r["totals"][l])
    for kind, key in (("targets", "url"), ("networks", "asn")):
        for item in out[kind]:
            for link in ("home", "mobile"):
                item[link] = one(item[link], lambda r, k=kind, kk=key, v=item[key], l=link: next(x for x in r[k] if x[kk] == v)[l])
    return out, updated, held


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("new")
    ap.add_argument("--published", default="")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    out, updated, held = apply(json.load(open(a.new, encoding="utf-8")), published(a.published))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    print(f"updated {updated}, held {held}")


if __name__ == "__main__":
    main()
