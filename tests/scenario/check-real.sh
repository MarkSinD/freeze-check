#!/usr/bin/env bash
# Runs the real freeze-check.sh on the 14-point scenario of the test bench and checks the codes.
#   bash tests/scenario/check-real.sh        (about a minute)
set -u
cd "$(dirname "$0")/../.." || exit 2
W=$(mktemp -d)
eval "$(bash tests/scenario/start.sh "$W")" || exit 1
trap 'kill "$BENCH_PID" 2>/dev/null; rm -rf "$W"' EXIT
FREEZE_TARGETS="$SCN" FREEZE_IPINFO="$B/ipinfo" FREEZE_TRACE="$B/trace" FREEZE_IPECHO="$B/whoami-ru" RETRY_PAUSE=0.2 \
  bash ./freeze-check.sh scan --no-ask --out "$W/real.tsv" > "$W/real.out" 2>&1
node tests/scenario/codes.mjs "$W/real.tsv" "$INFO"
