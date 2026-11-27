#!/usr/bin/env bash
# Offline checks for freeze-check v2: bash tests/run.sh   (about 2 minutes; needs python3)
# Uses the local bench tests/fake-freeze.py; the only outside request is a DNS query for
# nonexistent.invalid. Your proxy settings are kept, so the proxy check runs with them in place.
set -u
cd "$(dirname "$0")/.." || exit 2
FC=./freeze-check.sh
FAILED=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }

PY=python3; "$PY" -c 1 >/dev/null 2>&1 || PY=python
"$PY" -c 1 >/dev/null 2>&1 || { echo "python3 is needed for the bench"; exit 2; }
W=$(mktemp -d)
SRV=""
trap '[ -n "$SRV" ] && kill "$SRV" 2>/dev/null; if [ -n "${KEEP:-}" ]; then echo "work files kept in $W"; else rm -rf "$W"; fi' EXIT

echo "== syntax"
check "bash -n" bash -n "$FC"
if command -v shellcheck >/dev/null 2>&1; then
  check "shellcheck (errors)" shellcheck -S error "$FC"
else echo "skip  shellcheck is not installed"; fi

echo "== old results are read by the summary, same numbers as v1"
V1=""
if git rev-parse -q --verify 83c06c4 >/dev/null 2>&1; then
  V1="$W/v1.sh"; git show 83c06c4:freeze-check.sh | sed '/^case \${1:-} in/,$d' > "$V1"
  git show 83c06c4:targets.tsv > "$W/v1-targets.tsv"
fi
for f in data/2026-11/*.tsv; do
  bash "$FC" summary "$f" > "$W/new.out" 2> "$W/new.err"
  check "summary $f runs clean" test ! -s "$W/new.err"
  if [ -n "$V1" ]; then
    FREEZE_TARGETS="$W/v1-targets.tsv" bash -c 'source "$1"; summary "$2"' _ "$V1" "$f" > "$W/old.out" 2>/dev/null
    n=$(wc -l < "$W/old.out")
    check "summary $f starts with the v1 summary ($n lines)" \
      bash -c 'head -n "$1" "$2" | cmp -s - "$3"' _ "$n" "$W/new.out" "$W/old.out"
  fi
done

echo "== bench"
"$PY" tests/fake-freeze.py --targets "$W/targets.tsv" --seconds 900 > "$W/srv.log" 2>&1 &
SRV=$!
for _ in $(seq 1 50); do [ -s "$W/targets.tsv" ] && break; sleep 0.2; done
[ -s "$W/targets.tsv" ] || { cat "$W/srv.log"; echo "bench did not start"; exit 1; }
cat "$W/srv.log"

echo "-- scan (retries on)"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" \
  bash "$FC" scan --no-route-check --no-ask --out "$W/scan.tsv" > "$W/scan.out" 2>&1
R="$W/scan.tsv"
check "first 7 columns unchanged" bash -c 'sed -n 2p "$1" | cut -f1-7 | grep -qx "$(printf "verdict\tbytes\tasn\towner\tbrand\tcountry\turl")"' _ "$R"
check "new columns after url" bash -c 'sed -n 2p "$1" | cut -f8- | grep -qx "$(printf "stage\thttp\trc\tt_dns\tt_tcp\tt_tls\tt_first\tt_total\tipv\tredirects\ttries")"' _ "$R"
check "header keeps country/label/date first" grep -Eq '^# freeze-check scan country=RU label=- date=[0-9TZ:-]+ v=2 ' "$R"
for kv in "mode=full" "net=AS64496 Test Net PJSC" "link=-" "route=off" "proxy_env=" "tls=" "os=" "jobs=16" "retry=2"; do
  check "header has $kv" grep -q "^# .* $kv" "$R"
done
awk -F'\t' 'NR > 2 {
    split($5, e, ":"); split(e[2], x, "+"); want = x[1]; wv = x[2]
    res = ($8 == want && (wv == "" || $1 == wv)) ? "ok   " : "FAIL "
    printf "%s stage %-8s verdict %-6s tries %-4s http %s  %s (%s)\n", res, $8, $1, $18, $9, $7, $5
  }' "$R" | tee "$W/stages.txt"
grep -q '^FAIL' "$W/stages.txt" && bad "every bench target got its expected stage" || ok "every bench target got its expected stage"
for s in dns tcp tls noreply http body ok; do
  check "stage $s seen" bash -c 'cut -f8 "$1" | grep -qx "$2"' _ "$R" "$s"
done
check "FLAKY shows 1/3" bash -c 'awk -F"\t" "\$1 == \"FLAKY\" && \$18 == \"1/3\"" "$1" | grep -q .' _ "$R"
check "a hard failure shows 3/3" bash -c 'awk -F"\t" "\$8 == \"body\" && \$18 == \"3/3\"" "$1" | grep -q .' _ "$R"
check "ok points show 0/1" bash -c 'awk -F"\t" "\$8 == \"ok\" && \$1 != \"FLAKY\" && \$18 != \"0/1\"" "$1" | grep -q . && exit 1 || exit 0' _ "$R"
check "301 keeps the old verdict PASS (ERROR only in stage)" bash -c 'grep "/moved" "$1" | cut -f1,8 | grep -qx "$(printf "PASS\thttp")"' _ "$R"
check "ipv is only 4, 6 or -" bash -c 'awk -F"\t" "NR > 2 && \$16 !~ /^(4|6|-)\$/" "$1" | grep -q . && exit 1 || exit 0' _ "$R"
check "summary: flaky line" grep -q '^1 flaky' "$W/scan.out"
check "summary: stages line" grep -q 'Where the failed points stopped' "$W/scan.out"
check "summary: error answers line" grep -q '^Answered with an error instead of the file: 2 point(s) (HTTP 40[13] x1, HTTP 30[13] x1)' "$W/scan.out"
check "summary: 15 networks line" grep -q 'networks from the article: did not download at all here: Hetzner (1 of 1)' "$W/scan.out"
check "summary: comment line" grep -q '^freeze-check v2 | .* | AS64496 Test Net | тип не указан | full 13 | скачалось 5 | 15 сетей: не открылись 1 из 1 | обход: не проверялся$' "$W/scan.out"
check "summary command re-reads a v2 file" bash -c 'FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "^freeze-check v2 |"' _ "$FC" "$W/targets.tsv" "$R"

echo "-- proxy from the environment is ignored, --use-proxy takes it"
grep -E '^#|^asn|/ok	|/range	' "$W/targets.tsv" > "$W/t-ok.tsv"
HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 ALL_PROXY=http://127.0.0.1:9 \
  FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --no-route-check --no-ask --no-retry --out "$W/p1.tsv" > "$W/p1.out" 2>&1
check "proxy_env=yes in the header" grep -q ' proxy_env=yes ' "$W/p1.tsv"
check "warning line on screen" grep -q 'A proxy is set in your environment' "$W/p1.out"
check "direct connection downloads despite a dead proxy" bash -c '[ "$(awk -F"\t" "NR > 2 && \$8 == \"ok\"" "$1" | wc -l)" -eq 2 ]' _ "$W/p1.tsv"
HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 NO_PROXY= no_proxy= \
  FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --use-proxy --no-route-check --no-ask --no-retry --out "$W/p2.tsv" > "$W/p2.out" 2>&1
check "--use-proxy goes through the (dead) proxy" bash -c '! awk -F"\t" "NR > 2 && \$8 == \"ok\"" "$1" | grep -q .' _ "$W/p2.tsv"
check "--use-proxy is recorded as proxy_env=used" grep -q ' proxy_env=used ' "$W/p2.tsv"

echo "-- url"
B=$(sed -n 's#.*\(http://127\.0\.0\.1:[0-9]*\)/ok.*#\1#p' "$W/targets.tsv" | head -1)
FREEZE_COUNTRY=RU bash "$FC" url --tries 2 --no-route-check --no-ask --out "$W/url.tsv" "$B/body" "$B/small" > "$W/url.out" 2>&1
check "url: frozen with stage" grep -q 'FROZEN   0/2 ok, frozen at <= 16384 B \[body\]' "$W/url.out"
check "url: ok" grep -Eq 'OK +2/2 ok +http://127.0.0.1:[0-9]+/small' "$W/url.out"
check "url: v1 columns first" bash -c 'sed -n 2p "$1" | cut -f1-4 | grep -qx "$(printf "verdict\tbytes\ttry\turl")"' _ "$W/url.tsv"

echo "-- check-targets"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=FI bash "$FC" check-targets --no-retry --out "$W/ct.tsv" > "$W/ct.out" 2>&1
check "check-targets: redirect found" grep -q '^REDIRECT	301	162	' "$W/ct.tsv"
check "check-targets: 403 is DEAD-403" grep -q '^DEAD-403	403	' "$W/ct.tsv"
check "check-targets: freeze is FAIL-body" grep -q '^FAIL-body	' "$W/ct.tsv"
check "check-targets: summary line" grep -Eq '^13 test files: [0-9]+ OK' "$W/ct.out"

echo "-- real targets.tsv"
check "435 targets" bash -c '[ "$(grep -v "^#" targets.tsv | tail -n +2 | grep -c .)" -eq 435 ]'
check "abroad column last" bash -c 'grep -v "^#" targets.tsv | head -1 | grep -q "	abroad$"'
check "HostNamaste Canada marked DEAD-301" bash -c 'grep 0e92e527e857700d89cdf9d64e21a4ec targets.tsv | grep -q "	DEAD-301:2026-11-27$"'

echo
if [ "$FAILED" = 0 ]; then echo "ALL OK"; else echo "SOME CHECKS FAILED"; fi
exit "$FAILED"
