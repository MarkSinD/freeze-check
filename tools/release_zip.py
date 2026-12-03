"""Builds the release archive so that the same commit always gives the same bytes.

    python -I tools/release_zip.py 1.0.0     -> dist/freeze-check-1.0.0.zip and dist/MANIFEST-release.txt

The archive holds the files npm would package (the "files" list of package.json) plus package.json.
The bytes come from the commit (git show HEAD:path), not from the working folder: line endings and
local edits cannot change them. Entries are sorted, stored without compression and carry one fixed
date, so the SHA-256 of the archive depends on the commit only and can be compared with a reviewed one.
"""
import hashlib
import json
import os
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIXED_DATE = (1980, 1, 1, 0, 0, 0)


def git(*args):
    return subprocess.run(["git", "-C", ROOT, *args], check=True, stdout=subprocess.PIPE).stdout


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: release_zip.py VERSION")
    version = sys.argv[1]
    name = f"freeze-check-{version}"
    pkg = json.loads(git("show", "HEAD:package.json").decode("utf-8"))
    wanted = [f.rstrip("/") for f in pkg["files"]] + ["package.json"]
    paths = sorted(set(p for p in git("ls-files", "-z", "--", *wanted).decode("utf-8").split("\0")
                       if p and os.path.basename(p) != ".gitkeep"))
    if not paths:
        sys.exit("no files to package")
    dirty = git("status", "--porcelain", "--", *wanted).decode("utf-8").strip()
    if dirty:
        print("WARNING: uncommitted changes are NOT in the archive (it is built from the commit):", file=sys.stderr)
        print(dirty, file=sys.stderr)
    os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
    out = os.path.join(ROOT, "dist", name + ".zip")
    lines = []
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        for p in paths:
            data = git("show", "HEAD:" + p)
            info = zipfile.ZipInfo(f"{name}/{p}", FIXED_DATE)
            info.create_system = 3
            info.external_attr = 0o644 << 16
            info.compress_type = zipfile.ZIP_STORED
            z.writestr(info, data)
            lines.append(f"{hashlib.sha256(data).hexdigest()}  {name}/{p}")
    with open(os.path.join(ROOT, "dist", "MANIFEST-release.txt"), "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    digest = hashlib.sha256(open(out, "rb").read()).hexdigest()
    print(f"dist/{name}.zip  {digest}")


if __name__ == "__main__":
    main()
