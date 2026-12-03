#!/usr/bin/env bash
# Builds the release archive: the same files as the npm package plus package.json.
#   bash tools/release-zip.sh 1.0.0      -> dist/freeze-check-1.0.0.zip and dist/MANIFEST-release.txt
set -eu
cd "$(dirname "$0")/.."
V=${1:?usage: release-zip.sh VERSION}
NAME="freeze-check-$V"
PY=python3; "$PY" -c 1 >/dev/null 2>&1 || PY=python
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/$NAME" dist
FILES=$(node -e 'for (const f of require("./package.json").files) console.log(f)')
for f in $FILES package.json; do
  f=${f%/}
  if [ -d "$f" ]; then mkdir -p "$T/$NAME/$f"; cp -R "$f/." "$T/$NAME/$f/"; else cp "$f" "$T/$NAME/$f"; fi
done
find "$T/$NAME" -name .gitkeep -delete
rm -f "dist/$NAME.zip"
( cd "$T" && "$PY" -I -m zipfile -c "$NAME.zip" "$NAME" )
mv "$T/$NAME.zip" "dist/$NAME.zip"
( cd "$T" && find "$NAME" -type f | sort | while read -r f; do printf '%s  %s\n' "$(sha256sum "$f" | cut -d' ' -f1)" "$f"; done ) > dist/MANIFEST-release.txt
echo "dist/$NAME.zip  $(sha256sum "dist/$NAME.zip" | cut -d' ' -f1)"
