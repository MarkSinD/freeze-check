#!/usr/bin/env bash
# Builds the release archive: the same files as the npm package plus package.json.
#   bash tools/release-zip.sh 1.0.0      -> dist/freeze-check-1.0.0.zip and dist/MANIFEST-release.txt
# The work is done by tools/release_zip.py: the archive is built from the commit and is the same
# byte for byte every time, so its SHA-256 can be compared with a reviewed one.
set -eu
cd "$(dirname "$0")/.."
V=${1:?usage: release-zip.sh VERSION}
PY=python3; "$PY" -c 1 >/dev/null 2>&1 || PY=python
"$PY" -I tools/release_zip.py "$V"
