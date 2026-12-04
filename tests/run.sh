#!/usr/bin/env bash
# Offline checks for freeze-check v2: bash tests/run.sh   (about 3 minutes; needs python3)
# Uses the local bench tests/fake-freeze.py, which also plays ipinfo.io, Cloudflare's trace and the
# "what is my IP" services. The only outside request is a DNS query for nonexistent.invalid.
# KEEP=1 keeps the work files.
set -u
cd "$(dirname "$0")/.." || exit 2
FC=./freeze-check.sh
FAILED=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; FAILED=1; }
check() { local what=$1; shift; if "$@"; then ok "$what"; else bad "$what"; fi; }
col() { awk -F'\t' -v u="$2" -v c="$3" '$0 !~ /^#/ && index($0, u) { print $c; exit }' "$1"; }
export -f col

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

V1=""
if git rev-parse -q --verify 83c06c4 >/dev/null 2>&1; then
  V1="$W/v1.sh"; git show 83c06c4:freeze-check.sh > "$V1"
  sed '/^case \${1:-} in/,$d' "$V1" > "$W/v1lib.sh"
  git show 83c06c4:targets.tsv > "$W/v1-targets.tsv"
else echo "skip  no git history: v1 comparisons are not run"; fi

echo "== old results are read by the summary"
for f in data/2026-11/*.tsv; do
  bash "$FC" summary "$f" > "$W/new.out" 2> "$W/new.err"
  check "summary $f runs clean" test ! -s "$W/new.err"
  if grep -v '^#' "$f" | head -n 1 | grep -q '	asn	'; then
    if [ -n "$V1" ]; then
      FREEZE_TARGETS="$W/v1-targets.tsv" bash -c 'source "$1"; summary "$2"' _ "$W/v1lib.sh" "$f" > "$W/old.out" 2>/dev/null
      n=$(wc -l < "$W/old.out")
      check "summary $f starts with the v1 summary ($n lines)" \
        bash -c 'head -n "$1" "$2" | cmp -s - "$3"' _ "$n" "$W/new.out" "$W/old.out"
    fi
  else
    check "summary $f is read as a url/cdn result" grep -Eq '^[0-9]+ OK, [0-9]+ with problems' "$W/new.out"
    if [ -n "$V1" ]; then
      # v1 summarised url/cdn files with the awk program inside check_urls; take it from v1 itself
      "$PY" -c 'import sys; t = open(sys.argv[1], encoding="utf-8").read(); t = t[t.index("check_urls() {"):]
a = t.index("  awk -F\x27\\t\x27 \x27\n") + len("  awk -F\x27\\t\x27 \x27\n"); b = t.index("    }\x27 \"$OUT\"", a)
open(sys.argv[2], "w", encoding="utf-8", newline="\n").write(t[a:b] + "    }\n")' "$V1" "$W/v1url.awk"
      awk -F'\t' -f "$W/v1url.awk" "$f" > "$W/old.out"
      n=$(wc -l < "$W/old.out")
      check "summary $f starts with what v1 printed for it ($n lines)" \
        bash -c '[ "$1" -gt 3 ] && head -n "$1" "$2" | cmp -s - "$3"' _ "$n" "$W/new.out" "$W/old.out"
    fi
  fi
done
check "old research verdict ZERO is reported" grep -q 'Not counted above: 16 ZERO' \
  <(bash "$FC" summary data/2026-11/scan-eu-control.tsv)

echo "== bench"
"$PY" tests/fake-freeze.py --targets "$W/targets.tsv" --seconds 3600 > "$W/srv.log" 2>&1 &
SRV=$!
for _ in $(seq 1 50); do [ -s "$W/targets.tsv" ] && break; sleep 0.2; done
[ -s "$W/targets.tsv" ] || { cat "$W/srv.log"; echo "bench did not start"; exit 1; }
cat "$W/srv.log"
B=$(sed -n 's#.*\(http://127\.0\.0\.1:[0-9]*\)/ok.*#\1#p' "$W/targets.tsv" | head -1)
CLOSED=$(sed -n 's/.*closed \([0-9]*\);.*/\1/p' "$W/srv.log")
SILENT=$(sed -n 's/.*silent tcp \([0-9]*\),.*/\1/p' "$W/srv.log")
N=$(grep -v '^#' "$W/targets.tsv" | tail -n +2 | grep -c .)

echo "-- scan (retries on)"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" \
  bash "$FC" scan --no-route-check --no-ask --out "$W/scan.tsv" > "$W/scan.out" 2>&1
R="$W/scan.tsv"
check "first 7 columns unchanged" bash -c 'sed -n 2p "$1" | cut -f1-7 | grep -qx "$(printf "verdict\tbytes\tasn\towner\tbrand\tcountry\turl")"' _ "$R"
check "new columns after url" bash -c 'sed -n 2p "$1" | cut -f8- | grep -qx "$(printf "stage\thttp\trc\tt_dns\tt_tcp\tt_tls\tt_first\tt_total\tipv\tredirects\ttries")"' _ "$R"
check "header keeps country/label/date first" grep -Eq '^# freeze-check scan country=RU label=- date=[0-9TZ:-]+ v=2 ' "$R"
for kv in "mode=full" "net=AS64496 Test Net PJSC" "link=-" "route=off" "proxy_env=" "tls=" "os=" "jobs=16" "retry=2" \
          "expected=$N" "missing=0" "missing_retries=0" "curl=[0-9][0-9.]*$"; do
  check "header has $kv" grep -q "^# .* $kv" "$R"
done
check "every point has a row" bash -c '[ "$(grep -vc "^#\|^verdict" "$1")" -eq "$2" ]' _ "$R" "$N"
awk -F'\t' 'NR > 2 {
    split($5, e, ":"); split(e[2], x, "+"); want = x[1]; wv = x[2]
    # a newer curl (Schannel on Windows runners) sees TCP open under a stalled TLS and says tls itself
    res = (($8 == want || (want == "tcp_or_tls" && $8 == "tls")) && (wv == "" || $1 == wv)) ? "ok   " : "FAIL "
    printf "%s stage %-8s verdict %-6s tries %-4s http %s rc %-3s %s (%s)\n", res, $8, $1, $18, $9, $10, $7, $5
  }' "$R" | tee "$W/stages.txt"
if grep -q '^FAIL' "$W/stages.txt"; then bad "every bench target got its expected stage"; else ok "every bench target got its expected stage"; fi
# Does this curl tell a stalled TLS from a closed port on its own? Then tcp_or_tls never comes up.
TLS_SEEN_BY_CURL=0
awk -F'\t' '$5 == "expect:tcp_or_tls" && $8 == "tls"' "$R" | grep -q . && TLS_SEEN_BY_CURL=1
for s in dns tcp tcp_or_tls tls noreply http empty body ok; do
  [ "$s" = tcp_or_tls ] && [ "$TLS_SEEN_BY_CURL" = 1 ] && continue
  check "stage $s seen" bash -c 'cut -f8 "$1" | grep -qx "$2"' _ "$R" "$s"
done
check "FLAKY shows 1/3" bash -c 'awk -F"\t" "\$1 == \"FLAKY\" && \$18 == \"1/3\"" "$1" | grep -q .' _ "$R"
check "a hard failure shows 3/3" bash -c 'awk -F"\t" "\$8 == \"body\" && \$18 == \"3/3\"" "$1" | grep -q .' _ "$R"
check "ok points show 0/1" bash -c '! awk -F"\t" "NR > 2 && \$8 == \"ok\" && \$1 != \"FLAKY\" && \$18 != \"0/1\"" "$1" | grep -q .' _ "$R"
check "301 keeps the old verdict PASS (error only in stage)" bash -c '[ "$(col "$1" /moved 1)/$(col "$1" /moved 8)" = PASS/http ]' _ "$R"
check "cut file: SLOW, rc 18" bash -c '[ "$(col "$1" /cut-large 1)/$(col "$1" /cut-large 10)" = SLOW/18 ]' _ "$R"
check "ipv is only 4, 6 or -" bash -c '! awk -F"\t" "NR > 2 && \$16 !~ /^(4|6|-)\$/" "$1" | grep -q .' _ "$R"
check "summary: error pages not counted as downloaded" \
  grep -q '^16 points: 3 downloaded, 2 slow but alive, 1 frozen, 6 got nothing, 3 answered with an error or an empty file, 1 flaky\.$' "$W/scan.out"
check "summary: flaky line" grep -q '^1 flaky' "$W/scan.out"
check "summary: stages line" grep -q 'Where the failed points stopped' "$W/scan.out"
check "summary: error answers line, codes sorted" grep -q '^Answered with an error instead of the file: 2 point(s) (HTTP 301 x1, HTTP 403 x1)' "$W/scan.out"
check "summary: empty file line" grep -q '^Answered with an empty file: 1 point' "$W/scan.out"
check "summary: 15 networks line" grep -q 'networks from the article: did not download at all here: Hetzner (1 of 1)' "$W/scan.out"
check "summary: comment line" grep -q '^freeze-check v2 | .* | AS64496 Test Net | тип не указан | full 16 | скачалось 6 | 15 сетей: не открылись 1 из 1 | обход: не проверялся$' "$W/scan.out"
check "summary command re-reads a v2 file" bash -c 'FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "^freeze-check v2 |"' _ "$FC" "$W/targets.tsv" "$R"
check "a complete file has no INCOMPLETE line" bash -c '! grep -q INCOMPLETE "$1"' _ "$W/scan.out"
sed '1s/ missing=0 / missing=1 /' "$R" > "$W/inc1.tsv"
check "a re-read file with missing points says INCOMPLETE" bash -c 'FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "^INCOMPLETE: 1 of"' _ "$FC" "$W/targets.tsv" "$W/inc1.tsv"
sed '$d' "$R" > "$W/inc2.tsv"
check "a re-read file with a lost row says INCOMPLETE" bash -c 'FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "^INCOMPLETE: 1 of $4 point"' _ "$FC" "$W/targets.tsv" "$W/inc2.tsv" "$N"

if [ -n "$V1" ]; then
  echo "-- the verdict column is the same as in v1"
  sed 's/^country() {.*}$/country() { echo RU; }/' "$V1" > "$W/v1-offline.sh"
  grep -v '/flaky	' "$W/targets.tsv" > "$W/t-cmp.tsv"
  env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy \
    FREEZE_TARGETS="$W/t-cmp.tsv" bash "$W/v1-offline.sh" scan --out "$W/v1.tsv" > /dev/null 2>&1
  FREEZE_TARGETS="$W/t-cmp.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --no-retry --no-route-check --no-ask --out "$W/v2.tsv" > /dev/null 2>&1
  awk -F'\t' 'FNR == 1 { fi++ } /^#|^verdict/ { next } fi == 1 { a[$7] = $1; next } { if (a[$7] != $1) { print $7, a[$7], $1; d++ } } END { exit d > 0 }' \
    "$W/v1.tsv" "$W/v2.tsv" > "$W/vdiff.txt"
  check "v1 and v2 give the same verdict on every bench target" test ! -s "$W/vdiff.txt"
  cat "$W/vdiff.txt"
fi

echo "-- connection refused stays tcp even if the port opens a moment later"
FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"; tcp_ms() { echo 5; }; export -f tcp_ms
  probe "$(printf "AS1\to\tb\tc\thttps://127.0.0.1:%s/x" "$2")"' _ "$FC" "$CLOSED" > "$W/rc7.tsv" 2>&1
check "rc 7 with a later open port is still tcp" bash -c '[ "$(cut -f8,10 "$1")" = "$(printf "tcp\t7")" ]' _ "$W/rc7.tsv"
for tc in 5 0; do
  FREEZE_SOURCE_ONLY=1 MAXT=3 bash -c 'source "$1"; eval "tcp_ms() { echo $3; }"; export -f tcp_ms
    probe "$(printf "AS1\to\tb\tc\thttps://127.0.0.1:%s/x" "$2")"' _ "$FC" "$SILENT" "$tc" > "$W/rc28-$tc.tsv" 2>&1
done
if [ "$TLS_SEEN_BY_CURL" = 1 ]; then
  # this curl saw TCP open, so no extra connection is made and the stage is tls whatever it would say
  check "a timeout after TCP opened is tls (curl saw the connection)" bash -c '[ "$(cut -f8,10 "$1")" = "$(printf "tls\t28")" ]' _ "$W/rc28-5.tsv"
  check "a timeout after TCP opened stays tls whatever a later connection does" bash -c '[ "$(cut -f8,10 "$1")" = "$(printf "tls\t28")" ]' _ "$W/rc28-0.tsv"
else
  check "a timeout with TCP open now is tcp_or_tls, not tls" bash -c '[ "$(cut -f8,10 "$1")" = "$(printf "tcp_or_tls\t28")" ]' _ "$W/rc28-5.tsv"
  check "a timeout with TCP closed now is tcp" bash -c '[ "$(cut -f8,10 "$1")" = "$(printf "tcp\t28")" ]' _ "$W/rc28-0.tsv"
fi

echo "-- re-checks that give no result are not counted as success"
printf 'NONE\t0\tAS1\to\tb\tc\thttp://127.0.0.1:1/x\ttcp\t000\t7\t1\t0\t0\t0\t2000\t-\t0\n' > "$W/miss.tsv"
FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"; RETRY=2; RETRY_PAUSE=0; export RETRY_PAUSE
  probe() { :; }; export -f probe; retry_failed "$2" 2>/dev/null; echo "MISSING=$MISS_RETRY"' _ "$FC" "$W/miss.tsv" > "$W/miss.out"
check "missing re-checks are reported" grep -q '^MISSING=2$' "$W/miss.out"
check "missing re-checks do not make FLAKY" bash -c '[ "$(cut -f1,18 "$1")" = "$(printf "NONE\t1/1")" ]' _ "$W/miss.tsv"
printf 'NONE\t0\tAS1\to\tb\tc\thttp://127.0.0.1:1/x\ttcp\t000\t7\t1\t0\t0\t0\t2000\t-\t0\n' > "$W/cut.tsv"
FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"; RETRY=2; RETRY_PAUSE=0; export RETRY_PAUSE
  probe() { printf "PASS\t262144\tAS1\to\tb\tc\thttp://127.0.0.1:1/x\tok\t200\t0\n"; }; export -f probe
  retry_failed "$2" 2>/dev/null; echo "MISSING=$MISS_RETRY"' _ "$FC" "$W/cut.tsv" > "$W/cut.out"
check "a re-check line cut short is no result" grep -q '^MISSING=2$' "$W/cut.out"
check "a re-check line cut short does not make FLAKY" bash -c '[ "$(cut -f1,18 "$1")" = "$(printf "NONE\t1/1")" ]' _ "$W/cut.tsv"
FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"
  probe() { case $1 in *one*) printf "PASS\t262144\tAS1\to\tb\tc\thttp://x/one\tok\t200\t0\t1\n" ;; *) printf "PASS\t262144\tAS1\to\tb\tc\thttp://x/two\tok\t200\t0\t1\t1\t0\t2\t3\t4\t0\n" ;; esac; }
  export -f probe; probe_list "$(printf "AS1\to\tb\tc\thttp://x/one\nAS1\to\tb\tc\thttp://x/two")" "$2" 2>/dev/null
  echo "MISS=$MISS_POINTS EXPECTED=$EXPECTED"' _ "$FC" "$W/pl.tsv" > "$W/pl.out"
check "a main-pass line cut short is dropped and counted" grep -q '^MISS=1 EXPECTED=2$' "$W/pl.out"
check "only the whole main-pass line is kept" bash -c '[ "$(wc -l < "$1" | tr -d " ")" = 1 ] && grep -q "/two" "$1"' _ "$W/pl.tsv"

echo "-- results that cannot be written stop the run before measuring"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --no-ask --no-route-check --out "$W/nope/x.tsv" > "$W/nope.out" 2>&1
check "unwritable --out exits with an error" test $? -eq 2
check "unwritable --out prints no Results line" bash -c '! grep -q "^Results:" "$1"' _ "$W/nope.out"
mkdir -p "$W/is-a-folder"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --no-ask --no-route-check --out "$W/is-a-folder" > "$W/dir.out" 2>&1
check "a folder as --out exits with an error" test $? -eq 2
check "a folder as --out prints no Results line" bash -c '! grep -q "^Results:" "$1" && [ -z "$(ls -A "$2")" ]' _ "$W/dir.out" "$W/is-a-folder"

echo "-- bypass check, country and network through the fake services"
grep -E '^#|^asn|/ok	|/range	' "$W/targets.tsv" > "$W/t-ok.tsv"
run_route() { # echo-path out label
  FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_IPINFO="$B/ipinfo" FREEZE_TRACE="$B/trace" FREEZE_IPECHO="$B/$1" \
    bash "$FC" scan --no-ask --no-retry --label "$3" --out "$W/$2.tsv" > "$W/$2.out" 2>&1
}
run_route whoami-ru r-direct "week route=split"
check "route=direct for a Russian address" grep -q ' route=direct ' "$W/r-direct.tsv"
check "country and network from ipinfo" grep -q '^# freeze-check scan country=RU .* net=AS64496 Test Net PJSC ' "$W/r-direct.tsv"
check "a label cannot fake route=split" bash -c '! grep -q "WARNING: part of your traffic" "$1" && grep -q "обход: нет" "$1"' _ "$W/r-direct.out"
check "the label loses its =" grep -q ' label=week route:split date=' "$W/r-direct.tsv"
sed '1s/ label=week route:split date=/ label=week date=old route=split date=/' "$W/r-direct.tsv" > "$W/oldlabel.tsv"
sed '1s/ label=week route:split date=/ label=x date=2026-01-01T00:00:00Z v=2 mode=quick route=split date=/' "$W/r-direct.tsv" > "$W/fakedate.tsv"
check "a label with a whole fake date= v=2 tail cannot fake split" \
  bash -c 'grep -q "label=x date=2026-01-01T00:00:00Z v=2" "$3" && ! FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "WARNING: part of your traffic"' _ "$FC" "$W/t-ok.tsv" "$W/fakedate.tsv"
check "an old-style label with date= and route= cannot fake split" \
  bash -c 'grep -q "label=week date=old route=split" "$3" && ! FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "WARNING: part of your traffic"' _ "$FC" "$W/t-ok.tsv" "$W/oldlabel.tsv"
run_route whoami-foreign r-split x
check "route=split for a foreign address" grep -q ' route=split ' "$W/r-split.tsv"
check "split starts the summary with a warning" grep -q '^WARNING: part of your traffic' "$W/r-split.out"
run_route whoami-v6 r-v6 x
check "route=split for a foreign IPv6 address" grep -q ' route=split ' "$W/r-v6.tsv"
run_route whoami-junk r-junk x
check "route=unknown when the answer is not an address" grep -q ' route=unknown ' "$W/r-junk.tsv"
run_route whoami-nocc r-nocc x
check "route=unknown when the answer has no country code" grep -q ' route=unknown ' "$W/r-nocc.tsv"
run_route whoami-lower r-lower x
check "route=unknown when the country code is not two capital letters" grep -q ' route=unknown ' "$W/r-lower.tsv"
check "the address seen by the echo service is never saved or printed" \
  bash -c '! cat "$1"/r-*.tsv "$1"/r-*.out | grep -Eq "198\.51\.100\.7|203\.0\.113\.9|2001:db8::1"' _ "$W"
FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_IPINFO="$B/broken" FREEZE_TRACE="$B/trace" \
  bash "$FC" scan --no-ask --no-retry --no-route-check --out "$W/trace.tsv" > "$W/trace.out" 2>&1
check "country falls back to the Cloudflare trace" grep -q '^# freeze-check scan country=RU .* net=unknown ' "$W/trace.tsv"

echo "-- address check"
for a in 1.2.3.4 255.255.255.255 ::1 2001:db8::1 1:2:3:4:5:6:7:8 ::ffff:1.2.3.4 1:2:3:4:5:6:1.2.3.4 \
         ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255; do
  check "is_ip accepts $a" bash -c 'FREEZE_SOURCE_ONLY=1; source "$1"; printf "%s\n" "$2" | is_ip' _ "$FC" "$a"
done
for a in face dead:beef 01.2.3.4 1.2.3.256 1.2.3 1::2::3 2001:db8:::1 1:2:3:4:5:6:7:8:9 ::ffff:1.2.3.999 \
         1:2:3:4:5:6:7:1.2.3.4 12345::1 "1.2.3.4 x"; do
  check "is_ip rejects $a" bash -c 'FREEZE_SOURCE_ONLY=1; source "$1"; ! printf "%s\n" "$2" | is_ip' _ "$FC" "$a"
done

echo "-- TLS library: a backend in brackets or only named in CURL_SSL_BACKEND is not used"
mkdir -p "$W/fakebin"
printf '#!/bin/sh\necho "curl 8.0.0 (x86_64-pc-linux-gnu) libcurl/8.0.0 OpenSSL/3.0.0 (Schannel) zlib/1.3"\n' > "$W/fakebin/curl"
chmod +x "$W/fakebin/curl"
tlsof() { PATH="$W/fakebin:$PATH" CURL_SSL_BACKEND=${1:-} FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"; net_setup; echo "$TLS $FC_NOREVOKE"' _ "$FC"; }
check "OpenSSL with Schannel in brackets: openssl, no --ssl-no-revoke" test "$(tlsof)" = "openssl 0"
check "CURL_SSL_BACKEND=schannel on a curl built with it: schannel" test "$(tlsof schannel)" = "schannel 1"
printf '#!/bin/sh\necho "curl 8.0.0 (x86_64-pc-linux-gnu) libcurl/8.0.0 OpenSSL/3.0.0 zlib/1.3"\n' > "$W/fakebin/curl"
check "CURL_SSL_BACKEND=schannel on a curl without it: openssl" test "$(tlsof schannel)" = "openssl 0"
rm -rf "$W/fakebin"

echo "-- proxy from the environment is ignored, --use-proxy takes it"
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
FREEZE_COUNTRY=RU bash "$FC" url --tries 2 --no-route-check --no-ask --out "$W/url.tsv" \
  "$B/body" "$B/small" "$B/forbidden" "$B/zero-complete" > "$W/url.out" 2>&1
check "url: frozen with stage" grep -q 'FROZEN   0/2 ok, frozen at <= 16384 B \[body\]' "$W/url.out"
check "url: ok" grep -Eq 'OK +2/2 ok +http://127.0.0.1:[0-9]+/small' "$W/url.out"
check "url: 403 is an error, not OK" grep -Eq 'HTTP ERR 0/2 ok \[http 403\] +http://127.0.0.1:[0-9]+/forbidden' "$W/url.out"
check "url: empty file is an error, not OK" grep -Eq 'HTTP ERR 0/2 ok \[empty\] +http://127.0.0.1:[0-9]+/zero-complete' "$W/url.out"
check "url: v1 columns first" bash -c 'sed -n 2p "$1" | cut -f1-4 | grep -qx "$(printf "verdict\tbytes\ttry\turl")"' _ "$W/url.tsv"

echo "-- check-targets"
FREEZE_TARGETS="$W/targets.tsv" FREEZE_COUNTRY=FI bash "$FC" check-targets --no-retry --out "$W/ct.tsv" > "$W/ct.out" 2>&1
check "check-targets: redirect found" grep -q '^REDIRECT	301	162	' "$W/ct.tsv"
check "check-targets: 403 is DEAD-403" grep -q '^DEAD-403	403	' "$W/ct.tsv"
check "check-targets: empty file is EMPTY" grep -q '^EMPTY	200	0	empty	' "$W/ct.tsv"
check "check-targets: cut file is PARTIAL" bash -c 'grep "/cut-large" "$1" | grep -q "^PARTIAL	200	100000	"' _ "$W/ct.tsv"
check "check-targets: freeze is FAIL-body" grep -q '^FAIL-body	' "$W/ct.tsv"
check "check-targets: summary line" grep -Eq "^$N test files: [0-9]+ OK" "$W/ct.out"
check "check-targets: 8 at a time by default" grep -q ' jobs=8 ' "$W/ct.tsv"
check "check-targets: a complete answer under 256 KB is SHORT, not OK" bash -c 'grep "/small" "$1" | grep -q "^SHORT	200	10240	"' _ "$W/ct.tsv"
printf 'asn\towner\tbrand\tcountry\turl\thome_ru\tmobile_ru\tabroad\n' > "$W/one.tsv"
printf 'AS1\tTest\tTest\tLocal\t%s/error-then-partial\t-\t-\tPASS\n' "$B" >> "$W/one.tsv"
FREEZE_COUNTRY=FI FREEZE_TARGETS="$W/one.tsv" RETRY_PAUSE=0 bash "$FC" check-targets --out "$W/partial-control.tsv" > "$W/partial-control.out" 2>&1
check "check-targets: no whole file in three attempts is PARTIAL, not FLAKY" \
  bash -c 'awk -F"\t" "NR == 3" "$1" | grep -q "^PARTIAL	"' _ "$W/partial-control.tsv"

echo "-- an old curl stops the run instead of giving wrong verdicts"
mkdir -p "$W/oldcurl"
printf '#!/bin/sh\necho "curl 7.61.1 (x86_64-redhat-linux-gnu) libcurl/7.61.1 OpenSSL/1.1.1k zlib/1.2.11"\n' > "$W/oldcurl/curl"
chmod +x "$W/oldcurl/curl"
PATH="$W/oldcurl:$PATH" FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_COUNTRY=RU bash "$FC" scan --no-ask --no-route-check --out "$W/oldcurl.tsv" > "$W/oldcurl.out" 2>&1
check "curl 7.61 exits with an error" test $? -eq 2
check "curl 7.61 is named in the message" grep -q "curl 7.63 or newer is needed, yours is '7.61.1'" "$W/oldcurl.out"
check "curl 7.61 leaves no results file" test ! -e "$W/oldcurl.tsv"
printf '#!/bin/sh\necho "curl 7.63.0 (x86_64-pc-linux-gnu) libcurl/7.63.0 OpenSSL/1.1.1"\n' > "$W/oldcurl/curl"
check "curl 7.63 is accepted" bash -c 'PATH="$2:$PATH" FREEZE_SOURCE_ONLY=1; source "$1"; need_curl' _ "$FC" "$W/oldcurl"
rm -rf "$W/oldcurl"

echo "-- workers run in the bash that runs the script, not in another bash from PATH"
mkdir -p "$W/fakebash"
printf '#!/bin/sh\nexit 9\n' > "$W/fakebash/bash"
chmod +x "$W/fakebash/bash"
PATH="$W/fakebash:$PATH" FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_COUNTRY=RU "$BASH" "$FC" scan --no-route-check --no-ask --no-retry --out "$W/fb.tsv" > "$W/fb.out" 2>&1
check "a broken bash earlier in PATH does not break the workers" bash -c '[ "$(awk -F"\t" "NR > 2 && \$8 == \"ok\"" "$1" | wc -l)" -eq 2 ]' _ "$W/fb.tsv"
rm -rf "$W/fakebash"

echo "-- a URL with a literal address is never a DNS failure"
FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"
  curlx() { printf "000|0.000000|0.000000|0.000000|0.000000|1.000000||0\n" >&2; return 7; }; export -f curlx
  for u in http://127.0.0.1:1/x "http://[::1]:1/x" http://no-such-host.invalid/x; do
    probe "$(printf "AS1\to\tb\tc\t%s" "$u")" | cut -f8
  done' _ "$FC" 2>/dev/null | tr '\n' ' ' > "$W/lit.out"
check "zero timings: literal IPv4 and IPv6 are tcp, a name is dns" test "$(cat "$W/lit.out")" = "tcp tcp dns "

echo "-- the file is saved before the question about the connection"
FREEZE_SOURCE_ONLY=1 FREEZE_TARGETS="$W/t-ok.tsv" FREEZE_COUNTRY=RU bash -c 'source "$1"
  ask_link() { if [ -s "$OUT" ] && grep -q " link=- " "$OUT"; then echo SAVED_BEFORE_ASK; fi; LINK=mobile; }
  cmd_scan --no-route-check --no-retry --out "$2"' _ "$FC" "$W/ask.tsv" > "$W/ask.out" 2>&1
check "results exist when the question is asked" grep -q '^SAVED_BEFORE_ASK$' "$W/ask.out"
check "the answer is written into the saved file" grep -q ' link=mobile ' "$W/ask.tsv"
check "the answer is in the comment line" grep -q '^freeze-check v2 | .* | мобильный | ' "$W/ask.out"

echo "-- no re-checks when nothing downloaded at all"
for i in $(seq 1 20); do printf 'NONE\t0\tAS%s\to\tb\tc\thttp://x/%s\tdns\t000\t6\t0\t0\t0\t0\t10\t-\t0\n' "$i" "$i"; done > "$W/down.tsv"
CALLED_F="$W/called" FREEZE_SOURCE_ONLY=1 bash -c 'source "$1"; RETRY=2; RETRY_PAUSE=0; export RETRY_PAUSE CALLED_F
  probe() { echo x >> "$CALLED_F"; }; export -f probe; retry_failed "$2" 2>/dev/null; echo "RETRY_H=$RETRY_H"' _ "$FC" "$W/down.tsv" > "$W/down.out"
check "a dead connection skips the re-checks" bash -c 'grep -q "^RETRY_H=skipped$" "$1" && [ ! -e "$2" ]' _ "$W/down.out" "$W/called"
check "every point keeps tries 1/1" bash -c '[ "$(cut -f18 "$1" | sort -u)" = "1/1" ]' _ "$W/down.tsv"

echo "-- summary of v2 files: dead test files, runs from abroad, unfiltered connections"
mkv2() { # file country route
  {
    printf '# freeze-check scan country=%s label=- date=2026-11-28T10:00:00Z v=2 mode=quick net=AS12389 PJSC Rostelecom link=home route=%s proxy_env=no tls=openssl os=linux jobs=16 retry=2 expected=2 missing=0 missing_retries=0\n' "$2" "$3"
    printf 'verdict\tbytes\tasn\towner\tbrand\tcountry\turl\tstage\thttp\trc\tt_dns\tt_tcp\tt_tls\tt_first\tt_total\tipv\tredirects\ttries\n'
    printf 'PASS\t262144\tAS36352\tHostPapa\tDediRock\tUSA\thttps://93db94417c096eff21a35c468ef96a30.ip.looking.house/100.mb\tok\t206\t0\t5\t40\t90\t150\t900\t4\t0\t0/1\n'
    printf 'PASS\t162\tAS36352\tHostPapa\tHostNamaste\tCanada\thttps://0e92e527e857700d89cdf9d64e21a4ec.ip.looking.house/100.mb\thttp\t301\t0\t5\t40\t90\t150\t160\t4\t0\t3/3\n'
  } > "$1"
  bash "$FC" summary "$1" > "$1.out" 2>&1
}
mkv2 "$W/dead-direct.tsv" RU direct
check "a dead test file does not make its network MIXED" bash -c '! grep -q "^MIXED networks" "$1" && grep -q "^Networks where everything downloaded: 1$" "$1"' _ "$W/dead-direct.tsv.out"
check "the dead test file is reported" grep -q '^Left out of the network lists above: 1 test file' "$W/dead-direct.tsv.out"
check "direct and nothing failed: looks unfiltered" grep -q 'saw a Russian address: this connection looks unfiltered' "$W/dead-direct.tsv.out"
mkv2 "$W/dead-off.tsv" RU off
check "no bypass check and nothing failed: either unfiltered or a foreign exit" grep -q '^Almost nothing failed: either this connection is not filtered, or' "$W/dead-off.tsv.out"
mkv2 "$W/dead-unknown.tsv" "?" direct
check "an unknown country is called unknown, not abroad" bash -c 'grep -q "^NOTE: the script could not tell which country" "$1" && ! grep -q "not from Russia" "$1" && grep -q "обход: нет$" "$1"' _ "$W/dead-unknown.tsv.out"
mkv2 "$W/dead-abroad.tsv" CH split
check "a run from abroad is called that, not a bypass" bash -c 'grep -q "^NOTE: this run was made from CH, not from Russia" "$1" && ! grep -q "WARNING: part of your traffic" "$1" && grep -q "обход: замер не из России$" "$1"' _ "$W/dead-abroad.tsv.out"

echo "-- small things"
FREEZE_COUNTRY=RU bash "$FC" url --tries x --no-ask --no-route-check --out "$W/tries.tsv" "$B/small" > "$W/tries.out" 2>&1
check "--tries must be a number" test $? -eq 2
bash "$FC" summary "$W/ct.tsv" > "$W/ctsum.out" 2>&1
check "summary refuses a check-targets file" bash -c '[ "$2" -eq 2 ] && grep -q "check-targets file" "$1"' _ "$W/ctsum.out" "$?"

echo "-- PowerShell version: same verdicts and stages as the bash version (Windows only)"
if command -v powershell.exe >/dev/null 2>&1 && command -v cygpath >/dev/null 2>&1; then
  check "freeze-check.ps1 starts with a UTF-8 BOM (PowerShell 5.1 needs it for Cyrillic)" \
    bash -c '[ "$(head -c 3 freeze-check.ps1 | od -An -tx1 | tr -d " \n")" = efbbbf ]'
  check "freeze-check.ps1 has LF line ends" bash -c '! grep -q "$(printf "\r")" freeze-check.ps1'
  WW=$(cygpath -w "$W")
  PSRUN="powershell.exe -NoProfile -ExecutionPolicy Bypass -File freeze-check.ps1"
  grep -v '/flaky	' "$W/targets.tsv" > "$W/t-ps.tsv"
  FREEZE_TARGETS="$W/t-ps.tsv" FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" \
    bash "$FC" scan --no-retry --no-route-check --no-ask --out "$W/sh-ps.tsv" > /dev/null 2>&1
  FREEZE_TARGETS="$WW\\t-ps.tsv" FREEZE_COUNTRY=RU FREEZE_NET="AS64496 Test Net PJSC" \
    $PSRUN scan --no-retry --no-route-check --no-ask --out "$WW\\ps.tsv" > "$W/ps.out" 2>&1
  check "ps1: the scan ends without an error" test $? -eq 0
  check "ps1: the same column names as the bash version" bash -c '[ "$(sed -n 2p "$1")" = "$(sed -n 2p "$2")" ]' _ "$W/ps.tsv" "$W/sh-ps.tsv"
  check "ps1: header is v2 and names the implementation" grep -Eq '^# freeze-check scan country=RU label=- date=[0-9TZ:-]+ v=2 mode=full net=AS64496 Test Net PJSC link=- route=off .* expected=[0-9]+ missing=0 missing_retries=0 curl=[0-9.]+ impl=ps$' "$W/ps.tsv"
  # the two use different curl builds: a newer curl reports a stalled TLS as tls, an older one as tcp_or_tls
  awk -F'\t' 'FNR == 1 { fi++ } FNR < 3 { next }
    { st = ($8 == "tcp_or_tls") ? "tls" : $8 }
    fi == 1 { v[$7] = $1; s[$7] = st; n++; next }
    { m++; if (v[$7] != $1 || s[$7] != st) { print $7, "ps:", v[$7], s[$7], "sh:", $1, st; d++ } }
    END { if (n != m) { print "rows differ:", n, m; d++ } exit d > 0 }' "$W/ps.tsv" "$W/sh-ps.tsv" > "$W/psdiff.txt"
  check "ps1: verdict and stage match the bash version on every bench target" test ! -s "$W/psdiff.txt"
  cat "$W/psdiff.txt"
  check "ps1: the comment line" grep -q '^freeze-check v2 | .* | AS64496 Test Net | тип не указан | full [0-9]* | скачалось 5 | 15 сетей: не открылись 1 из 1 | обход: не проверялся$' "$W/ps.out"
  check "ps1: the bash summary reads its file" bash -c 'FREEZE_TARGETS="$2" bash "$1" summary "$3" | grep -q "^freeze-check v2 |"' _ "$FC" "$W/t-ps.tsv" "$W/ps.tsv"
  for e in whoami-ru whoami-foreign whoami-junk; do
    FREEZE_TARGETS="$WW\\t-ok.tsv" FREEZE_IPINFO="$B/ipinfo" FREEZE_TRACE="$B/trace" FREEZE_IPECHO="$B/$e" \
      $PSRUN scan --no-ask --no-retry --label "week route=split" --out "$WW\\ps-$e.tsv" > "$W/ps-$e.out" 2>&1
  done
  check "ps1: route direct, split and unknown" bash -c 'grep -q " route=direct " "$1/ps-whoami-ru.tsv" && grep -q " route=split " "$1/ps-whoami-foreign.tsv" && grep -q " route=unknown " "$1/ps-whoami-junk.tsv"' _ "$W"
  check "ps1: the label loses its =" grep -q ' label=week route:split date=' "$W/ps-whoami-ru.tsv"
  check "ps1: the address seen by the echo service is never saved or printed" \
    bash -c '! cat "$1"/ps-whoami-*.tsv "$1"/ps-whoami-*.out | grep -Eq "198\.51\.100\.7|203\.0\.113\.9"' _ "$W"
  FREEZE_TARGETS="$WW\\t-ok.tsv" FREEZE_COUNTRY=RU $PSRUN scan --no-ask --no-route-check --out "$WW\\is-a-folder" > "$W/ps-dir.out" 2>&1
  check "ps1: a folder as --out exits with an error" test $? -eq 2
  FREEZE_TARGETS="$WW\\t-ok.tsv" FREEZE_COUNTRY=FI $PSRUN scan --no-ask --no-route-check --out "$WW\\ps-fi.tsv" > "$W/ps-fi.out" 2>&1
  check "ps1: stops when the connection is not Russian" bash -c '[ "$2" -eq 2 ] && [ ! -e "$1/ps-fi.tsv" ]' _ "$W" "$?"
else
  echo "skip  PowerShell is not here"
fi

echo "-- no request carries an address"
curl --noproxy '*' -s "$B/_requests" > "$W/reqlog.txt"
check "the route check reached the bench" grep -q 'GET /whoami-ru' "$W/reqlog.txt"
check "no request carries an address the bench handed out" \
  bash -c '! grep -Eq "198\.51\.100\.7|203\.0\.113\.9|2001:db8::1" "$1"' _ "$W/reqlog.txt"
check "the address lookup at ipinfo is never called" \
  bash -c '! grep -Eq "GET /ipinfo/[^ ]+/country" "$1"' _ "$W/reqlog.txt"
check "no output or result file holds such an address" \
  bash -c '! cat "$1"/r-*.tsv "$1"/r-*.out 2>/dev/null | grep -Eq "198\.51\.100\.7|203\.0\.113\.9|2001:db8::1"' _ "$W"

echo "-- real targets.tsv"
check "435 targets" bash -c '[ "$(grep -v "^#" targets.tsv | tail -n +2 | grep -c .)" -eq 435 ]'
check "abroad column last" bash -c 'grep -v "^#" targets.tsv | head -1 | grep -q "	abroad$"'
check "HostNamaste Canada marked DEAD-301" bash -c 'grep 0e92e527e857700d89cdf9d64e21a4ec targets.tsv | grep -q "	DEAD-301:2026-11-27$"'
if [ -n "$V1" ]; then
  check "the 435 URLs and first seven columns are those of v1" \
    bash -c 'cmp -s <(grep -v "^#" "$1" | cut -f1-7) <(grep -v "^#" targets.tsv | cut -f1-7)' _ "$W/v1-targets.tsv"
fi

echo
if [ "$FAILED" = 0 ]; then echo "ALL OK"; else echo "SOME CHECKS FAILED"; fi
exit "$FAILED"
