#!/usr/bin/env bash
# Starts the test bench with the 14-point app scenario. Prints shell assignments for eval:
#   eval "$(bash tests/scenario/start.sh "$W")"
# sets BENCH_PID, B (bench address), SCN (scenario targets file), INFO (bench.json).
set -u
W=${1:?usage: start.sh WORK_DIR}
HERE=$(cd "$(dirname "$0")/../.." && pwd)
PY=python3; "$PY" -c 1 >/dev/null 2>&1 || PY=python
rm -f "$W/bench.json"
"$PY" -I "$HERE/tests/fake-freeze.py" --targets "$W/targets.tsv" --scenario-targets "$W/scenario.tsv" \
  --info "$W/bench.json" --seconds 900 > "$W/bench.log" 2>&1 &
PID=$!
for _ in $(seq 1 50); do [ -s "$W/bench.json" ] && break; sleep 0.2; done
[ -s "$W/bench.json" ] || { echo "echo 'bench did not start' >&2; false"; exit 1; }
B=$(sed -n 's/.*"base": "\([^"]*\)".*/\1/p' "$W/bench.json")
printf 'BENCH_PID=%q\nB=%q\nSCN=%q\nINFO=%q\n' "$PID" "$B" "$W/scenario.tsv" "$W/bench.json"
