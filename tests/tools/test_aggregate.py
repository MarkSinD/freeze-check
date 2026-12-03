"""aggregate.py on the synthetic table, and the difference rule.   python -I tests/tools/test_aggregate.py"""
import json
import os
import sys
import tempfile

sys.stdout.reconfigure(encoding="utf-8")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import aggregate as A  # noqa: E402
import diff_snapshots as D  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
rows = A.read_rows(os.path.join(HERE, "synthetic-rows.tsv"))
obs = A.build(rows, "2026-12-02", control={})
exp = json.load(open(os.path.join(HERE, "synthetic-expected.json"), encoding="utf-8"))
assert obs == exp, json.dumps(obs, ensure_ascii=False, indent=1)
t1, t2 = tempfile.mkdtemp(), tempfile.mkdtemp()
m1 = A.write(A.build(A.read_rows(os.path.join(HERE, "synthetic-rows.tsv")), "2026-12-02", control={}), t1)
m2 = A.write(A.build(A.read_rows(os.path.join(HERE, "synthetic-rows.tsv")), "2026-12-02", control={}), t2)
assert m1["snapshot"] == m2["snapshot"], "not deterministic"
print("aggregate ok")

# ---- the difference rule (T8.4) ----
def cell(people, **g):
    base = {"measured": people, "assessed": people, "people": people, "G": 0, "R": 0, "P": 0, "S": 0, "N": 0, "X": 0}
    base.update(g)
    return base


def snap(home, gen):
    return {"generated": gen, "totals": {"home": cell(10), "mobile": {"suppressed": True}},
            "targets": [{"url": "u", "home": home, "mobile": {"suppressed": True}}], "networks": []}


cases = [
    (cell(5, G=4, N=1), cell(6, G=4, N=2), "old"),
    (cell(5, G=5), cell(8, G=7, S=1), "new"),
    ({"suppressed": True}, cell(5, G=5), "new"),
    (cell(6, G=6), cell(6, G=5, S=1), "new"),
    (cell(6, G=6), {"suppressed": True}, "old"),
    (None, cell(5, G=5), "new"),
    # the same people, one more report: it would show that one report's result
    (cell(6, G=6), dict(cell(6, G=6, S=1), measured=7, assessed=7), "old"),
    # the same people, three more reports: still only people already counted
    (cell(6, G=6), dict(cell(6, G=6, S=3), measured=9, assessed=9), "old"),
    # three new people together with new reports from old ones
    (cell(6, G=6), dict(cell(9, G=8, S=3), measured=11, assessed=11), "new"),
]
n = 0
for old, new, want in cases:
    releases = [] if old is None else [snap(old, "2026-12-01")]
    out, _, _ = D.apply(snap(new, "2026-12-08"), releases)
    got = out["targets"][0]["home"]
    if want == "new":
        assert got == new, (old, new, got)
    else:
        assert got.get("held") and {k: v for k, v in got.items() if k != "held"} == old, (old, new, got)
    n += 1
# the totals follow the same rule, by their "reports"
old_t = {"reports": 10, "people": 10}
for new_t, want in (({"reports": 11, "people": 10}, "old"), ({"reports": 14, "people": 13}, "new"), ({"reports": 10, "people": 10}, "new")):
    prev = snap(cell(5, G=5), "2026-12-01"); prev["totals"]["home"] = dict(old_t)
    cur = snap(cell(5, G=5), "2026-12-08"); cur["totals"]["home"] = dict(new_t)
    got = D.apply(cur, [prev])[0]["totals"]["home"]
    if want == "new":
        assert got == new_t, (new_t, got)
    else:
        assert got == {**old_t, "held": True}, (new_t, got)
    n += 1
print(f"diff ok: {n}")
