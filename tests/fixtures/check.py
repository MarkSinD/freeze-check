#!/usr/bin/env python3
"""Checks tests/fixtures against MANIFEST.tsv: every file is there, unchanged, with .invalid hosts only.

    python -I tests/fixtures/check.py
"""
import hashlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
EXPECTED_FILES = 31


def main():
    errors = []
    with open(os.path.join(HERE, "MANIFEST.tsv"), encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    cols = lines[0].split("\t")
    rows = [dict(zip(cols, l.split("\t"))) for l in lines[1:] if l]
    if len(rows) != EXPECTED_FILES:
        errors.append(f"manifest lists {len(rows)} files, expected {EXPECTED_FILES}")
    for r in rows:
        path = os.path.join(HERE, r["file"])
        if not os.path.exists(path):
            errors.append(f"missing: {r['file']}")
            continue
        with open(path, "rb") as fh:
            data = fh.read()
        if hashlib.sha256(data).hexdigest() != r["sha256"]:
            errors.append(f"changed: {r['file']}")
        if r["format"] not in ("v1", "v2", "targets"):
            continue
        text = data.decode("utf-8-sig").replace("\r", "")
        url_col = 4 if r["format"] == "targets" else 6
        for i, line in enumerate(text.split("\n"), 1):
            if not line or line.startswith("#") or i <= 2:
                continue
            f = line.split("\t")
            if len(f) <= url_col:
                continue
            host = f[url_col].split("://", 1)[-1].split("/", 1)[0]
            if not host.endswith(".invalid"):
                errors.append(f"{r['file']} line {i}: host {host} is not .invalid")
    if errors:
        print("\n".join(errors))
        sys.exit(1)
    print(f"fixtures ok: {len(rows)}")


if __name__ == "__main__":
    main()
