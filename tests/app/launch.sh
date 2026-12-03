#!/usr/bin/env bash
# Starts the app outside this repository in three ways and runs the bench scenario through its API:
# a fresh git clone with npm start, the release zip with npm start, the npm package with npx.
#   bash tests/app/launch.sh        (a few minutes; builds dist/ first)
set -u
cd "$(dirname "$0")/../.." || exit 2
F=$(pwd)
FAILED=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }
NPM=npm; NPX=npx
if [ "$(uname -s | cut -c1-5)" = MINGW ] || [ "$(uname -s | cut -c1-4)" = MSYS ]; then NPM=npm.cmd; NPX=npx.cmd; fi
W="$(mktemp -d)/my folder"
mkdir -p "$W/home" "$W/bench"
eval "$(bash tests/scenario/start.sh "$W/bench")" || exit 1
trap 'kill "$BENCH_PID" 2>/dev/null' EXIT
INFOW=$INFO; command -v cygpath >/dev/null 2>&1 && INFOW=$(cygpath -w "$INFO")

# drive NAME DIR COMMAND...: start the app in DIR, run the scenario, check, quit
drive() {
  local name=$1 dir=$2; shift 2
  local log="$W/$name.log" line port key i st
  rm -rf "$W/home/freeze-check"
  ( cd "$dir" && FREEZE_CHECK_HOME="$W/home" FREEZE_CHECK_TEST=1 "$@" --no-open --port 0 --test-bench "$INFOW" > "$log" 2>&1 ) &
  for i in $(seq 1 100); do grep -q 'Откройте: ' "$log" 2>/dev/null && break; sleep 0.3; done
  line=$(grep -m1 'Откройте: ' "$log")
  [ -n "$line" ] || { bad "$name: the app did not start"; cat "$log"; return; }
  port=$(printf '%s' "$line" | sed 's/.*127\.0\.0\.1:\([0-9]*\).*/\1/'); key=${line##*#k=}
  api() { curl --noproxy '*' -s -H "X-FC-Key: $key" "$@"; }
  api -X POST -H 'Content-Type: application/json' -d '{"mode":"full","link":"home","anyCountry":false}' "http://127.0.0.1:$port/api/run" > /dev/null
  for i in $(seq 1 200); do
    st=$(api "http://127.0.0.1:$port/api/state")
    case $st in *'"phase":"done"'*) break ;; esac
    sleep 1
  done
  case $st in *'"outcome":"complete"'*) ok "$name: the scenario completes" ;; *) bad "$name: outcome: $(printf '%s' "$st" | grep -o '"outcome":"[a-z-]*"')" ;; esac
  if ls "$W/home/freeze-check/results/"scan-*.tsv > /dev/null 2>&1; then ok "$name: the result is in the home folder"
  else bad "$name: no result file in the home folder"; fi
  [ ! -d "$dir/results" ] && [ ! -d "$dir/node_modules/freeze-check/results" ] && ok "$name: nothing written next to the app" || bad "$name: a result next to the app"
  api -X POST "http://127.0.0.1:$port/api/quit" > /dev/null
  sleep 1
}

check_sh() { # a freeze-check.sh from an archive: shebang, no CR
  if [ "$(head -n 1 "$1")" = "#!/usr/bin/env bash" ] && ! grep -q "$(printf '\r')" "$1"; then ok "$2: freeze-check.sh has LF and its first line"
  else bad "$2: freeze-check.sh is changed"; fi
}

echo "== git clone + npm start"
git clone -q --branch "$(git branch --show-current)" "$F" "$W/clone" && drive clone "$W/clone" "$NPM" start --silent --

echo "== release zip + npm start"
bash tools/release-zip.sh 1.0.0 > "$W/zip.txt"
PY=python3; "$PY" -c 1 >/dev/null 2>&1 || PY=python
mkdir -p "$W/zip"
( cd "$W/zip" && "$PY" -I -m zipfile -e "$F/dist/freeze-check-1.0.0.zip" . )
check_sh "$W/zip/freeze-check-1.0.0/freeze-check.sh" zip
drive zip "$W/zip/freeze-check-1.0.0" "$NPM" start --silent --
Z1=$(sha256sum dist/freeze-check-1.0.0.zip | cut -d' ' -f1)
bash tools/release-zip.sh 1.0.0 > /dev/null
Z2=$(sha256sum dist/freeze-check-1.0.0.zip | cut -d' ' -f1)
if [ "$Z1" = "$Z2" ]; then ok "zip: two builds give the same archive"; else bad "zip: two builds differ ($Z1, $Z2)"; fi

echo "== npm pack + npx"
mkdir -p "$W/pkg"
TGZ=$("$NPM" pack --silent --pack-destination "$W" 2>/dev/null | tail -n 1)
( cd "$W/pkg" && "$NPM" install --offline --no-audit --no-fund --silent "$W/$TGZ" > /dev/null 2>&1 )
check_sh "$W/pkg/node_modules/freeze-check/freeze-check.sh" tgz
drive tgz "$W/pkg" "$NPX" --offline freeze-check

echo "== hashes"
echo "zip  $(sha256sum dist/freeze-check-1.0.0.zip | cut -d' ' -f1)"
echo "tgz  $(sha256sum "$W/$TGZ" | cut -d' ' -f1)"
exit $FAILED
