#!/usr/bin/env bash
# Checks of the --stream mode (docs/app/stream-protocol.md) on the 14-point bench scenario.
#   bash tests/stream/run.sh
# FC     the script to check (default: bash ./freeze-check.sh)
# MAINFC the same script from main, for the "no stream, same file" check (default: built from git)
# WINPATHS=1  pass Windows paths (for freeze-check.ps1)
set -u
cd "$(dirname "$0")/../.." || exit 2
FAILED=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
W=$(mktemp -d)
BENCHES=""
trap 'for p in $BENCHES; do kill "$p" 2>/dev/null; done; rm -rf "$W"' EXIT

FC=${FC:-bash ./freeze-check.sh}
WINPATHS=${WINPATHS:-0}
if [ -z "${MAINFC:-}" ]; then
  if [ "$WINPATHS" = 1 ]; then git show main:freeze-check.ps1 > "$W/main.ps1"; MAINFC="powershell.exe -NoProfile -ExecutionPolicy Bypass -File $(cygpath -w "$W/main.ps1")"
  else git show main:freeze-check.sh > "$W/main.sh"; MAINFC="bash $W/main.sh"; fi
fi
p() { if [ "$WINPATHS" = 1 ]; then cygpath -w "$1"; else printf '%s' "$1"; fi; }

# A fresh bench for every run: /flaky remembers how often it was asked.
bench() { mkdir -p "$W/$1"; eval "$(bash tests/scenario/start.sh "$W/$1")"; BENCHES="$BENCHES $BENCH_PID"; }
envs() { echo "FREEZE_TARGETS=$(p "$1") FREEZE_IPINFO=$B/ipinfo FREEZE_TRACE=$B/trace FREEZE_IPECHO=$B/whoami-ru RETRY_PAUSE=0.2"; }
stamp() { local l t; while IFS= read -r l; do printf -v t '%(%s)T' -1; printf '%s %s\n' "$t" "$l"; done; }
fields() { awk -F'\t' 'NR > 2 { print $7 "\t" $1 "\t" $2 "\t" $8 "\t" $9 "\t" $18 }' "$1" | sort; }

echo "== 1. no --stream: no service lines, the same file as main"
bench b1
env $(envs "$SCN") FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" FREEZE_IPINFO= \
  $FC scan --no-ask --no-route-check --out "$(p "$W/b1/new.tsv")" > "$W/b1/new.out" 2>&1
check "no @fc lines without --stream" bash -c '! grep -q "^@fc" "$1"' _ "$W/b1/new.out"
bench b1m
env $(envs "$SCN") FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" FREEZE_IPINFO= \
  $MAINFC scan --no-ask --no-route-check --out "$(p "$W/b1m/main.tsv")" > "$W/b1m/main.out" 2>&1
sed "s#127\.0\.0\.1:[0-9]*#BENCH#" "$W/b1/new.tsv" > "$W/b1/new.n"; sed "s#127\.0\.0\.1:[0-9]*#BENCH#" "$W/b1m/main.tsv" > "$W/b1m/main.n"
check "verdict, bytes, stage, http and tries match main by url" bash -c 'diff <(awk -F"\t" "NR>2{print \$7\"\t\"\$1\"\t\"\$8\"\t\"\$9\"\t\"\$18}" "$1" | sort) <(awk -F"\t" "NR>2{print \$7\"\t\"\$1\"\t\"\$8\"\t\"\$9\"\t\"\$18}" "$2" | sort)' _ "$W/b1/new.n" "$W/b1m/main.n"
check "the header matches main except the date" bash -c '[ "$(head -1 "$1" | sed "s/ date=[^ ]* / /")" = "$(head -1 "$2" | sed "s/ date=[^ ]* / /")" ]' _ "$W/b1/new.tsv" "$W/b1m/main.tsv"

echo "== 2. a normal stream"
bench b2
env $(envs "$SCN") $FC scan --stream --no-ask --link home --out "$(p "$W/b2/s.tsv")" 2>/dev/null | tr -d '\r' | stamp > "$W/b2/s.out"
echo "exit=${PIPESTATUS[0]}" > "$W/b2/code"
L=$(cut -d' ' -f2- "$W/b2/s.out")
printf '%s\n' "$L" > "$W/b2/lines"
check "the first service line is start 2" bash -c '[ "$(grep "^@fc" "$1" | head -1)" = "@fc start 2" ]' _ "$W/b2/lines"
check "as many rows as the plan says (14)" bash -c '[ "$(grep -c "^@fc row " "$1")" = 14 ] && grep -q "^@fc plan mode=full total=14 retry=2$" "$1"' _ "$W/b2/lines"
check "the rows name the same points as the file" bash -c 'diff <(grep "^@fc row " "$1" | sed "s/^@fc row //" | cut -f7 | sort) <(awk -F"\t" "NR>2{print \$7}" "$2" | sort)' _ "$W/b2/lines" "$W/b2/s.tsv"
check "14 retry rows after retry-start 7" bash -c '[ "$(grep -c "^@fc retry " "$1")" = 14 ] && grep -q "^@fc retry-start 7$" "$1"' _ "$W/b2/lines"
check "one saved line, and the file is there" bash -c '[ "$(grep -c "^@fc saved " "$1")" = 1 ] && [ -s "$2" ]' _ "$W/b2/lines" "$W/b2/s.tsv"
check "the last line is end complete code=0, the exit code is 0" bash -c '[ "$(tail -n 1 "$1")" = "@fc end complete code=0" ] && grep -q "^exit=0$" "$2"' _ "$W/b2/lines" "$W/b2/code"
check "the first row came at least 5 s before the end" bash -c 'f=$(grep " @fc row " "$1" | head -1 | cut -d" " -f1); l=$(tail -n 1 "$1" | cut -d" " -f1); [ $((l - f)) -ge 5 ]' _ "$W/b2/s.out"
check "every row has 17 fields" bash -c '[ -z "$(grep "^@fc row \|^@fc retry " "$1" | sed "s/^@fc [a-z]* //" | awk -F"\t" "NF != 17")" ]' _ "$W/b2/lines"
check "the codes match the scenario" node tests/scenario/codes.mjs "$W/b2/s.tsv" "$INFO" --first "$W/b2/lines"

echo "== 3. --no-retry"
bench b3
env $(envs "$SCN") $FC scan --stream --no-ask --no-retry --out "$(p "$W/b3/s.tsv")" 2>/dev/null | tr -d '\r' > "$W/b3/lines"
check "retry-skip off, no retries" bash -c 'grep -q "^@fc retry-skip off$" "$1" && ! grep -q "^@fc retry-start\|^@fc retry " "$1"' _ "$W/b3/lines"

echo "== 4. nothing downloads"
bench b4
CL=$(sed -n 's/.*"closed": \([0-9]*\).*/\1/p' "$INFO")
{ head -2 "$SCN"; for i in $(seq 1 20); do printf 'AS64999\tDead Net\tScenario\tLocal\thttp://127.0.0.1:%s/p%s\t-\t-\n' "$CL" "$i"; done; } > "$W/b4/dead.tsv"
env $(envs "$W/b4/dead.tsv") $FC scan --stream --no-ask --out "$(p "$W/b4/s.tsv")" 2>/dev/null | tr -d '\r' > "$W/b4/lines"
check "nothing-downloaded and retry-skip skipped" bash -c 'grep -q "^@fc warn nothing-downloaded$" "$1" && grep -q "^@fc retry-skip skipped$" "$1" && [ "$(tail -n 1 "$1")" = "@fc end complete code=0" ]' _ "$W/b4/lines"

echo "== 5. an incomplete run"
if [ "$WINPATHS" = 1 ]; then echo "skip  the incomplete outcome is checked for bash only"
else
  ( export FREEZE_SOURCE_ONLY=1 FREEZE_TARGETS="$SCN"; . ./freeze-check.sh
    FC_STREAM=1; trap 'fc_end_line $?' EXIT
    OUT="$W/inc.tsv"; start_work
    printf 'x\n' > "$FC_WORK/raw"; save_out "$FC_WORK/raw"
    MISS_POINTS=1; finish ) > "$W/inc.out" 2>&1
  echo "code=$?" >> "$W/inc.out"
  check "saved, then end incomplete code=1, exit 1" bash -c 'grep -q "^@fc saved .*inc.tsv$" "$1" && grep -q "^@fc end incomplete code=1$" "$1" && grep -q "^code=1$" "$1"' _ "$W/inc.out"
fi

echo "== 6. not in Russia"
env FREEZE_TARGETS="$(p "$SCN")" FREEZE_COUNTRY=FI $FC scan --stream --no-ask --no-route-check --out "$(p "$W/fi.tsv")" 2>/dev/null | tr -d '\r' > "$W/fi.lines"
check "end refused-country code=2, no file" bash -c '[ "$(grep "^@fc" "$1" | tail -n 1)" = "@fc end refused-country code=2" ] && [ ! -e "$2" ]' _ "$W/fi.lines" "$W/fi.tsv"

echo "== 7. no target list"
env FREEZE_TARGETS="$(p "$W/nonexistent.tsv")" $FC scan --stream 2>/dev/null | tr -d '\r' > "$W/nt.lines"
check "start, then end error code=2" bash -c '[ "$(grep "^@fc" "$1" | head -1)" = "@fc start 2" ] && [ "$(grep "^@fc" "$1" | tail -n 1)" = "@fc end error code=2" ]' _ "$W/nt.lines"

echo "== 8. --link mobile"
bench b8
env $(envs "$SCN") $FC scan --stream --no-ask --no-retry --link mobile --out "$(p "$W/b8/s.tsv")" 2>/dev/null | tr -d '\r' > "$W/b8/lines"
check "link=mobile in the header, one saved line" bash -c 'head -1 "$1" | grep -q " link=mobile " && [ "$(grep -c "^@fc saved " "$2")" = 1 ]' _ "$W/b8/s.tsv" "$W/b8/lines"

exit $FAILED
