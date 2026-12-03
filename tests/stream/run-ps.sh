#!/usr/bin/env bash
# The --stream checks for freeze-check.ps1 (Windows only), and bash vs PowerShell on the scenario.
#   bash tests/stream/run-ps.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
if ! command -v powershell.exe >/dev/null 2>&1 || ! command -v cygpath >/dev/null 2>&1; then
  echo "skip  no PowerShell here"; exit 0
fi
PSRUN="powershell.exe -NoProfile -ExecutionPolicy Bypass -File freeze-check.ps1"
FC="$PSRUN" WINPATHS=1 bash tests/stream/run.sh
FAILED=$?

echo "== bash and PowerShell give the same outcomes on the scenario"
W=$(mktemp -d)
B1="" B2=""
trap 'kill $B1 $B2 2>/dev/null; rm -rf "$W"' EXIT
mkdir -p "$W/sh" "$W/ps"
eval "$(bash tests/scenario/start.sh "$W/sh")"; B1=$BENCH_PID
FREEZE_TARGETS="$SCN" FREEZE_IPINFO="$B/ipinfo" FREEZE_TRACE="$B/trace" FREEZE_IPECHO="$B/whoami-ru" RETRY_PAUSE=0.2 \
  bash ./freeze-check.sh scan --stream --no-ask --out "$W/sh/r.tsv" > "$W/sh/r.out" 2>&1
INFO_SH=$INFO
eval "$(bash tests/scenario/start.sh "$W/ps")"; B2=$BENCH_PID
FREEZE_TARGETS="$(cygpath -w "$SCN")" FREEZE_IPINFO="$B/ipinfo" FREEZE_TRACE="$B/trace" FREEZE_IPECHO="$B/whoami-ru" RETRY_PAUSE=0.2 \
  $PSRUN scan --stream --no-ask --out "$(cygpath -w "$W/ps/r.tsv")" > "$W/ps/r.out" 2>&1
INFO_PS=$INFO
# compare by path on the bench (ports differ between the two benches); tcp_or_tls and tls are one stage here
norm() { awk -F'\t' 'NR > 2 { u = $7; sub(/^https?:\/\/127\.0\.0\.1:[0-9]+/, "", u); if (u == "/100.mb") u = ($7 ~ /^https/) ? ":silent" : ":closed"
         st = ($8 == "tcp_or_tls") ? "tls" : $8; print u "\t" $1 "\t" st "\t" $9 "\t" $18 }' "$1" | sort; }
if diff <(norm "$W/sh/r.tsv") <(norm "$W/ps/r.tsv") > "$W/diff.txt"; then echo "ok    verdict, stage, http and tries match on every point"
else echo "FAIL  bash and PowerShell differ:"; cat "$W/diff.txt"; FAILED=1; fi
CR=$(printf '\r')
if ! grep '^@fc' "$W/ps/r.out" | grep -q "$CR"; then echo "ok    no CR in the PowerShell service lines"
else echo "FAIL  CR in the PowerShell service lines:"; grep -n '^@fc' "$W/ps/r.out" | grep "$CR" | cat -A | cut -c1-160 | head -5; FAILED=1; fi
node tests/scenario/codes.mjs "$W/sh/r.tsv" "$INFO_SH" > /dev/null && node tests/scenario/codes.mjs "$W/ps/r.tsv" "$INFO_PS" \
  && echo "ok    both match the scenario" || { echo "FAIL  scenario codes"; FAILED=1; }
exit $FAILED
