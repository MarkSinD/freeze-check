#!/usr/bin/env bash
# freeze-check v2 — which hosting networks your connection can actually download from.
#
# Russian TSPU equipment "freezes" TCP connections to some hosting networks: the connection opens,
# a few packets pass (about 8 on mobile, about 25 on wired), then nothing, with no reset.
# This script downloads the first 256 KB of public test files from ~430 hosting points in ~200
# networks and shows which networks freeze. It also tests your own server and CDN sites.
#
# Usage:
#   freeze-check.sh scan [--quick]          one point per network, or all points (see README for time)
#   freeze-check.sh url URL [URL...]        your own URLs, each tried 3 times
#   freeze-check.sh cdn                     ordinary sites on Cloudflare and other CDNs
#   freeze-check.sh owner IP|HOST           who owns the network and what we measured there
#   freeze-check.sh serve [PORT]            run ON YOUR SERVER: serve a 2 MB test file (needs python3)
#   freeze-check.sh summary FILE            print the summary of a saved result again
#   freeze-check.sh check-targets           run FROM ABROAD: is every test file still there?
#
# Options for scan, url, cdn:
#   --wait            start now, turn the VPN off afterwards: waits up to 10 min for a Russian address
#   --any-country     run even if the connection does not exit in Russia
#   --out FILE        results file (default: results/<command>-<date>.tsv next to this script)
#   --tries N         attempts per URL for url and cdn (default 3)
#   --no-retry        scan: do not re-check points that failed (default: 2 more attempts each)
#   --no-route-check  skip the bypass check (asks ident.me / 2ip.io which address they see)
#   --no-ask          do not ask for the connection type at the end
#   --use-proxy       allow the proxy settings from the environment (NO_PROXY still applies)
#   --label TEXT      free-form note saved in the results
#
# Needs: bash, curl. Works in Linux, macOS and Git Bash on Windows.
# Privacy: nothing is uploaded anywhere; the results stay with you and hold no IP address of yours.
# Asked over the network besides the test files: ipinfo.io (your country and network name; for
# `owner`, the address you give), cloudflare.com/cdn-cgi/trace if ipinfo is silent, ident.me and
# 2ip.io for the bypass check, and dns.google when `owner` is given a host name. These services see
# your address like any website. The script never writes or prints it. `url` saves the URLs you
# give exactly as given.

set -u
HERE=$(cd "$(dirname "$0")" && pwd)
TARGETS=${FREEZE_TARGETS:-$HERE/targets.tsv}
VERSION=2
LIMIT=262144      # bytes to fetch per target
SLOW_MIN=65536    # a cut-off download above this is a slow link, not a freeze (freezes stop < 40 KB)
MAXT=${MAXT:-40}  # seconds per target
JOBS_ENV=${JOBS:-}
JOBS=${JOBS:-16}  # parallel downloads (check-targets: 8, it usually runs through a VPN)
RETRY_JOBS=${RETRY_JOBS:-4}    # parallel re-checks of failed points
RETRY_PAUSE=${RETRY_PAUSE:-2}  # seconds before each re-check
# Lookup services; the variables exist so the tests can point them at a local bench.
IPINFO=${FREEZE_IPINFO:-https://ipinfo.io}
TRACE=${FREEZE_TRACE:-https://www.cloudflare.com/cdn-cgi/trace}
IPECHO=${FREEZE_IPECHO:-https://ident.me https://2ip.io}

# The 15 networks that froze in the article (ASN:name, _ = space).
NETS15="16276:OVH 63023:GTHost 36352:HostPapa 14061:DigitalOcean 9009:M247 20473:Vultr 62240:Clouvider"
NETS15="$NETS15 42708:Glesys 20860:iomart 24940:Hetzner 12876:Scaleway 53667:FranTech 62563:GlobalTeleHost"
NETS15="$NETS15 42831:UK_Dedicated 199741:TransitX"

CDN_URLS="https://www.cloudflare.com/
https://developers.cloudflare.com/
https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js
https://speed.cloudflare.com/__down?bytes=5000000
https://unpkg.com/react-dom@18.3.1/umd/react-dom.development.js
https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js
https://storage.googleapis.com/chrome-for-testing-public/157.0.8103.38/linux64/chrome-linux64.zip"

# curl -w: %{stderr} first, so the line still arrives when `head` closes the pipe early.
WFMT='%{stderr}%{http_code}|%{time_namelookup}|%{time_connect}|%{time_appconnect}|%{time_starttransfer}|%{time_total}|%{remote_ip}|%{num_redirects}\n'
SCAN_COLS="verdict bytes asn owner brand country url stage http rc t_dns t_tcp t_tls t_first t_total ipv redirects"
URL_COLS="verdict bytes try url stage http rc t_dns t_tcp t_tls t_first t_total ipv redirects"

# Header fields; filled by prepare() and the commands.
C="" NET=unknown LINK=- ROUTE=off MODE=- RETRY_H=- DATE="" TLS=unknown OS=other PROXY_ENV=no
USE_PROXY=0 FC_PROXY=0 FC_NOREVOKE=0 MISSING=0

die() { echo "freeze-check: $*" >&2; exit 2; }
cols() { echo "$*" | tr ' ' '\t'; }

# Temporary files live in one folder per run, removed on exit, Ctrl+C included.
start_work() {
  FC_WORK=$(mktemp -d 2>/dev/null) || die "cannot create a temporary folder"
  export FC_WORK
  trap 'rm -rf "$FC_WORK"' EXIT
  trap 'echo >&2; echo "Interrupted: nothing was saved." >&2; exit 130' INT TERM
}
tmpf() { if [ -n "${FC_WORK:-}" ]; then mktemp "$FC_WORK/t.XXXXXX"; else mktemp; fi; }

# Every request goes through here: no proxy from the environment unless --use-proxy, and no
# certificate revocation check with Schannel (Windows), where it fails and looks like a block.
curlx() {
  local o=()
  [ "${FC_PROXY:-0}" = 1 ] || o+=(--noproxy '*')
  [ "${FC_NOREVOKE:-0}" = 1 ] && o+=(--ssl-no-revoke)
  curl ${o[@]+"${o[@]}"} "$@"
}

# One target line in -> one result line out:
#   verdict bytes asn owner brand country url stage http rc t_dns t_tcp t_tls t_first t_total ipv redirects
# verdict, as in v1: PASS = 256 KB arrived, or the whole (smaller) file did. SLOW: cut off by time
# above 64 KB. FROZEN: stopped after 1 B..64 KB. NONE: nothing arrived.
# stage, where it stopped (checked in this order):
#   dns      no address (t_dns and t_tcp both 0)     tcp      address found, connection did not open
#   tls      connection opened, TLS did not finish  noreply  request sent, no answer at all
#   http     the server answered, but not 200/206   empty    the server sent a complete, empty file
#   body     headers came, the body stopped (the freeze)   ok   PASS or SLOW
# Times are milliseconds since the start of the request (0 = did not happen, or under 0.5 ms).
# ipv is 4, 6 or - (unknown); the server address is not kept.
probe() {
  local asn owner brand country url rcf wf got rc w hs r
  IFS=$'\t' read -r asn owner brand country url _ <<<"$1"
  rcf=$(tmpf); wf=$(tmpf)
  got=$( { curlx -sk -r 0-$((LIMIT - 1)) --connect-timeout 8 --speed-time 6 --speed-limit 1 -m "$MAXT" \
           -w "$WFMT" "$url" 2>"$wf"; echo $? > "$rcf"; } | head -c "$LIMIT" | wc -c | tr -d ' ')
  rc=$(cat "$rcf" 2>/dev/null); w=$(tail -n 1 "$wf" 2>/dev/null); rm -f "$rcf" "$wf"
  case $url in [Hh][Tt][Tt][Pp][Ss]://*) hs=1 ;; *) hs=0 ;; esac
  r=$(printf '%s\n' "$w" | LC_ALL=C awk -F'|' -v got="${got:-0}" -v rc="${rc:-1}" -v hs="$hs" \
        -v lim="$LIMIT" -v slow="$SLOW_MIN" '
    function ms(x) { return int(x * 1000 + 0.5) }
    { http = $1; d = $2 + 0; c = $3 + 0; a = $4 + 0; f = $5 + 0; t = $6 + 0; ip = $7; red = $8 }
    END {
      got += 0
      if (http !~ /^[0-9][0-9][0-9]$/) http = "000"
      if (red !~ /^[0-9]+$/) red = 0
      if (got >= lim || (rc == 0 && got > 0)) v = "PASS"
      else if (got >= slow) v = "SLOW"
      else if (got > 0) v = "FROZEN"
      else v = "NONE"
      if (d == 0 && c == 0) st = "dns"          # raw seconds: a numeric address still gets ~0.04 ms
      else if (c == 0) st = "tcp"
      else if (hs && a == 0) st = "tls"
      else if (http == "000" && got == 0) st = "noreply"
      else if (http != "000" && http != "200" && http != "206") st = "http"
      else if (rc == 0 && got == 0) st = "empty"
      else if (v == "PASS" || v == "SLOW") st = "ok"
      else st = "body"
      ipv = (ip ~ /:/) ? 6 : (ip ~ /[0-9]/ ? 4 : "-")
      printf "%s\t%s\t%s\t%s\t%d\t%d\t%d\t%d\t%d\t%s\t%s\n", v, st, http, rc, ms(d), ms(c), ms(a), ms(f), ms(t), ipv, red
    }')
  local v st http rc2 tdns ttcp ttls tfirst ttotal ipv red
  IFS=$'\t' read -r v st http rc2 tdns ttcp ttls tfirst ttotal ipv red <<<"$r"
  # curl 8 reports t_tcp = 0 also when TCP opened but TLS did not finish. Unless curl said the
  # connection itself failed (rc 7), check with one more, plain TCP connection to the same host and
  # port; if it opens, this attempt most likely stopped in TLS. Its times are not mixed in.
  if [ "$st" = tcp ] && [ "$hs" = 1 ] && [ "$rc2" != 7 ] && [ "$(tcp_ms "$url")" -gt 0 ]; then st=tls; fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$v" "${got:-0}" \
    "$asn" "$owner" "$brand" "$country" "$url" "$st" "$http" "$rc2" "$tdns" "$ttcp" "$ttls" "$tfirst" "$ttotal" "$ipv" "$red"
}

# Milliseconds to open a TCP connection to the host and port of an https URL; 0 if it does not open.
# Sends a plain HTTP request to the TLS port only to make curl connect; the answer is ignored.
tcp_ms() {
  local hp=${1#*://}; hp=${hp%%/*}; hp=${hp##*@}
  printf '%s' "$hp" | grep -Eq ':[0-9]+$' || hp="$hp:443"
  curlx -s -o /dev/null -m 3 --connect-timeout 3 -w '%{time_connect}' "http://$hp/" </dev/null 2>/dev/null |
    LC_ALL=C awk '{ x = int($1 * 1000 + 0.5); if (x == 0 && $1 + 0 > 0) x = 1; print x + 0; exit }
                  END { if (NR == 0) print 0 }'
}
export -f probe curlx tcp_ms tmpf
export LIMIT SLOW_MIN MAXT WFMT RETRY_PAUSE

# Country of this connection: ipinfo.io, or Cloudflare's trace if ipinfo does not answer.
# FREEZE_COUNTRY=XX skips the lookups (tests).
country() {
  [ -n "${FREEZE_COUNTRY:-}" ] && { echo "$FREEZE_COUNTRY"; return; }
  local c; c=$(curlx -s -m 8 "$IPINFO/country" 2>/dev/null | tr -d '\r\n ')
  if ! echo "$c" | grep -Eqx '[A-Z]{2}'; then
    c=$(curlx -s -m 8 "$TRACE" 2>/dev/null | tr -d '\r' | sed -n 's/^loc=//p')
    echo "$c" | grep -Eqx '[A-Z]{2}' || c=""
  fi
  echo "$c"
}

# Name of this connection's network, e.g. "AS12389 PJSC Rostelecom" (ipinfo.io/org sends no address).
network() {
  [ -n "${FREEZE_COUNTRY:-}" ] && [ -z "${FREEZE_IPINFO:-}" ] && { echo "${FREEZE_NET:-unknown}"; return; }
  local o; o=$(curlx -s -m 8 "$IPINFO/org" 2>/dev/null | tr -d '\r\t=' | head -n 1 | cut -c1-80)
  if echo "$o" | grep -Eq '^AS[0-9]+'; then echo "$o"; else echo unknown; fi
}

# A full IPv4 or IPv6 address (read from stdin, so the value never shows in a process list).
is_ip() {
  LC_ALL=C awk '
    /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ {
      split($0, p, "."); for (i = 1; i <= 4; i++) if (length(p[i]) > 3 || p[i] + 0 > 255) exit 1
      exit 0 }
    /^[0-9a-fA-F:.]+$/ {
      if (length($0) > 45 || index($0, ":") == 0 || gsub(/:/, ":") < 2 || gsub(/:::/, ":::") > 0) exit 1
      n = split($0, g, ":"); for (i = 1; i <= n; i++) if (length(g[i]) > 4 && g[i] !~ /\./) exit 1
      exit 0 }
    { exit 1 }'
}

# Bypass check. The freeze lets the first few KB through, and "what is my IP" answers are ~20 bytes,
# so ident.me and 2ip.io (both in Hetzner, one of the frozen networks) answer even from a filtered
# connection. If the address they see is not Russian, traffic to that network goes around the filter
# (router, system proxy, split tunnel). We compare countries, not addresses (mobile NAT changes them).
# The address lives only in a local variable, goes to ipinfo through stdin (not the command line)
# and is erased right away.
route_check() {
  local ip="" s c=""
  for s in $IPECHO; do
    ip=$(curlx -s -m 8 "$s" 2>/dev/null | tr -d '\r\n ' | cut -c1-64)
    printf '%s\n' "$ip" | is_ip && break
    ip=""
  done
  [ -n "$ip" ] && c=$(printf 'url = "%s/%s/country"\n' "$IPINFO" "$ip" | curlx -s -m 8 -K - 2>/dev/null | tr -d '\r\n ')
  ip=""; unset ip
  if ! echo "$c" | grep -Eqx '[A-Z]{2}'; then echo unknown
  elif [ "$c" = RU ]; then echo direct
  else echo split; fi
}

targets() { grep -v '^#' "$TARGETS" | tail -n +2 | tr -d '\r'; }

# Shared options.
parse_opts() {
  WAIT=0 ANY=0 LABEL="" OUT="" TRIES=3 QUICK=0 ARGS=() RETRY=2 ROUTE_CHECK=1 ASK=1 USE_PROXY=0
  while [ $# -gt 0 ]; do
    case $1 in
      --wait) WAIT=1 ;;
      --any-country) ANY=1 ;;
      --quick) QUICK=1 ;;
      --label) LABEL=${2:-}; shift ;;
      --out) OUT=${2:-}; shift ;;
      --tries) TRIES=${2:-3}; shift ;;
      --no-retry) RETRY=0 ;;
      --no-route-check) ROUTE_CHECK=0 ;;
      --no-ask) ASK=0 ;;
      --use-proxy) USE_PROXY=1 ;;
      --*) die "unknown option $1" ;;
      *) ARGS+=("$1") ;;
    esac
    shift
  done
}

# curl and system facts for the header. Sets TLS OS PROXY_ENV FC_PROXY FC_NOREVOKE.
net_setup() {
  local v; v=$(curl -V 2>/dev/null | head -n 1 | sed 's/([^)]*)//g')  # (Backend) = built in, not in use
  case $v in
    *Schannel*) TLS=schannel ;; *SecureTransport*) TLS=securetransport ;; *LibreSSL*) TLS=libressl ;;
    *OpenSSL*|*BoringSSL*|*quictls*|*AWS-LC*) TLS=openssl ;; *GnuTLS*) TLS=gnutls ;;
    *mbedTLS*) TLS=mbedtls ;; *wolfSSL*) TLS=wolfssl ;; *rustls*) TLS=rustls ;; *) TLS=unknown ;;
  esac
  case ${CURL_SSL_BACKEND:-} in [Ss][Cc][Hh][Aa][Nn][Nn][Ee][Ll]) TLS=schannel ;; esac
  if [ "$TLS" = schannel ]; then FC_NOREVOKE=1; else FC_NOREVOKE=0; fi
  case $(uname -s 2>/dev/null) in
    Linux*) OS=linux ;; Darwin*) OS=macos ;; MINGW*|MSYS*|CYGWIN*) OS=windows ;; *) OS=other ;;
  esac
  if env | grep -iEq '^(https?|all)_proxy=.'; then PROXY_ENV=yes; else PROXY_ENV=no; fi
  FC_PROXY=$USE_PROXY
  [ "$USE_PROXY" = 1 ] && [ "$PROXY_ENV" = yes ] && PROXY_ENV=used
  export FC_PROXY FC_NOREVOKE
}

# Make sure we measure from Russia. Sets C (country code).
need_russia() {
  C=$(country)
  if [ "$C" != "RU" ] && [ "$WAIT" = 1 ]; then
    echo "Connection exits in '${C:-unknown}'. Turn the VPN off now; waiting up to 10 minutes..."
    local i
    for i in $(seq 1 120); do
      sleep 5; C=$(country)
      [ "$C" = "RU" ] && { echo "Russian address seen, starting."; break; }
    done
  fi
  if [ "$C" != "RU" ] && [ "$ANY" = 0 ]; then
    echo "Your connection exits in '${C:-unknown}', not in Russia."
    echo "Turn the VPN off and run again, or add --wait and turn it off after starting. To run anyway: --any-country"
    exit 2
  fi
}

# Everything a measurement needs before it starts. Sets C NET ROUTE DATE and the net_setup facts.
prepare() {
  net_setup
  case $PROXY_ENV in
    yes) echo "A proxy is set in your environment (HTTPS_PROXY/HTTP_PROXY/ALL_PROXY). Ignoring it: connecting directly." ;;
    used) echo "Proxy settings from your environment are allowed (--use-proxy; NO_PROXY still applies): this may measure the proxy, not your ISP." ;;
  esac
  need_russia
  NET=$(network)
  if [ "$ROUTE_CHECK" = 1 ]; then
    ROUTE=$(route_check)
  else ROUTE=off; fi
  DATE=$(date -u +%FT%TZ)
  echo "Country: ${C:-unknown}. Network: $NET. Bypass check: $ROUTE."
}

# The label is free text; "=" would let it pass for another header field, so it becomes ":".
header() {
  local lab; lab=$(printf '%s' "${LABEL:--}" | tr '=\t\r\n' ':   ')
  echo "# freeze-check $1 country=${C:-?} label=${lab:--} date=$DATE v=$VERSION mode=$MODE net=$NET link=$LINK route=$ROUTE proxy_env=$PROXY_ENV tls=$TLS os=$OS jobs=$JOBS retry=$RETRY_H"
}

# One question at the end, only when a person is at the terminal. Sets LINK.
ask_link() {
  LINK=-
  { [ "$ASK" = 1 ] && [ -t 0 ]; } || return 0
  printf '\nWhat connection was this? 1 home, 2 mobile or phone hotspot, 3 office, Enter to skip\n' >&2
  printf 'Какое это подключение? 1 домашний, 2 мобильный или раздача, 3 офис, Enter - пропустить: ' >&2
  local a=""
  read -r -t 300 a || a=""
  case $a in 1) LINK=home ;; 2) LINK=mobile ;; 3) LINK=office ;; esac
}

# Results file: default name, and a check before measuring that it can be written at all.
default_out() {
  if [ -z "$OUT" ]; then
    mkdir -p "$HERE/results" || die "cannot create $HERE/results"
    OUT="$HERE/results/$1-$(date -u +%Y%m%d-%H%M).tsv"
  fi
  local d; d=$(dirname "$OUT")
  [ -d "$d" ] || die "folder '$d' does not exist (--out)"
  [ -w "$d" ] || die "cannot write to '$d' (--out)"
}

# Save stdin to $OUT through a temporary file next to it, so a failed write never looks like a result.
write_out() {
  local tmp="$OUT.part$$"
  if cat > "$tmp" && mv -f "$tmp" "$OUT"; then return 0; fi
  rm -f "$tmp"; die "could not write $OUT"
}

# Re-check every point of a probe file that did not download, RETRY more times, RETRY_JOBS at a time.
# Appends the tries column: failed attempts / attempts that gave a result. A point becomes FLAKY only
# if one of its re-checks really downloaded; its other columns stay those of the first attempt.
# Re-checks that gave no result at all are added to MISSING.
retry_failed() {
  local f=$1 r fail n i extra=0
  r=$(tmpf)
  fail=$(awk -F'\t' '$8 != "ok"' "$f" | cut -f3-7)
  n=$(printf '%s\n' "$fail" | grep -c .)
  if [ "$RETRY" -gt 0 ] && [ "$n" -gt 0 ]; then
    echo "Re-checking $n point(s) that did not download: $RETRY more time(s), $RETRY_JOBS at a time..."
    for i in $(seq 1 "$RETRY"); do
      printf '%s\n' "$fail" | grep . | tr '\n' '\0' |
        xargs -0 -P "$RETRY_JOBS" -n 1 bash -c 'sleep "$RETRY_PAUSE"; probe "$1"' _ >> "$r"
    done
    extra=$RETRY
  fi
  FC_RF=$r FC_MISS="$f.miss" awk -F'\t' -v OFS='\t' -v extra="$extra" '
    FILENAME == ENVIRON["FC_RF"] { if (NF < 8) next; seen[$7]++; if ($8 == "ok") ok[$7]++; else bad[$7]++; next }
    {
      if ($8 == "ok") { print $0, "0/1"; next }
      if (seen[$7] < extra) miss += extra - seen[$7]
      if (ok[$7] > 0) $1 = "FLAKY"
      print $0, (1 + bad[$7]) "/" (1 + seen[$7])
    }
    END { print miss + 0 > ENVIRON["FC_MISS"] }' "$r" "$f" > "$f.t" && mv "$f.t" "$f" ||
    die "could not merge the re-checks"
  n=$(cat "$f.miss" 2>/dev/null); rm -f "$r" "$f.miss"
  if [ "${n:-0}" -gt 0 ]; then
    MISSING=$((MISSING + n))
    echo "WARNING: $n re-check(s) gave no result; those points are counted as not re-checked." >&2
  fi
}

# Run the probes of one list, JOBS at a time. Counts points that gave no result into MISSING.
probe_list() {
  local list=$1 out=$2 n got
  n=$(printf '%s\n' "$list" | grep -c .)
  printf '%s\n' "$list" | grep . | tr '\n' '\0' | xargs -0 -P "$JOBS" -n 1 bash -c 'probe "$1"' _ > "$out"
  got=$(awk -F'\t' 'NF >= 17' "$out" | wc -l | tr -d ' ')
  if [ "$got" -lt "$n" ]; then
    MISSING=$((MISSING + n - got))
    echo "WARNING: $((n - got)) of $n point(s) gave no result." >&2
  fi
}

finish() {
  if [ "$MISSING" -gt 0 ]; then
    echo
    echo "INCOMPLETE: $MISSING measurement(s) gave no result. Repeat the run before sharing it." >&2
    exit 1
  fi
}

cmd_scan() {
  parse_opts "$@"
  [ -f "$TARGETS" ] || die "no target list at $TARGETS"
  default_out "scan"
  start_work
  prepare
  local list n raw
  list=$(targets)
  MODE=full
  if [ "$QUICK" = 1 ]; then list=$(printf '%s\n' "$list" | awk -F'\t' '!seen[$1]++'); MODE=quick; fi
  if [ "$RETRY" -gt 0 ]; then RETRY_H=$RETRY; else RETRY_H=off; fi
  n=$(printf '%s\n' "$list" | grep -c .)
  echo "Checking $n points, $JOBS at a time, up to ${MAXT}s each..."
  raw=$(tmpf)
  probe_list "$list" "$raw"
  retry_failed "$raw"
  ask_link
  { header scan; cols "$SCAN_COLS tries"; cat "$raw"; } | write_out
  summary "$OUT"
  echo
  echo "Results: $OUT (they stay on your computer; no IP address of yours inside)."
  echo "You can turn the VPN back on."
  finish
}

# Summary of a saved file: scan files by network, url/cdn files by URL.
summary() {
  if grep -v '^#' "$1" | head -n 1 | grep -q "^verdict	bytes	try	url"; then url_summary "$1"
  else scan_summary "$1"; fi
}

# Per-network verdict: BLOCKED if every point failed, OK if none did, MIXED otherwise.
# For v1 files (no stage column) the part up to the three explanation lines is the v1 summary,
# unchanged. For v2 files a point counts as downloaded only if it really did (stage ok or FLAKY):
# an error page or an empty answer is not the file.
scan_summary() {
  FC_REF=$TARGETS awk -F'\t' -v nets="$NETS15" '
    function hv(k,   s) {      # header field after date= (free text before it cannot fake one)
      s = hdr; if (!match(s, / date=/)) return ""
      s = substr(s, RSTART)
      if (!match(s, " " k "=")) return ""
      s = substr(s, RSTART + RLENGTH)
      if (match(s, / [a-z_]+=/)) s = substr(s, 1, RSTART - 1)
      return s
    }
    BEGIN {
      ref = ENVIRON["FC_REF"]     # not -v: awk would eat the backslashes of a Windows path
      while ((getline l < ref) > 0) {
        if (l ~ /^#|^asn\t/) continue
        sub(/\r$/, "", l); split(l, f, "\t"); home[f[5]] = f[6]
        if (f[8] != "") { abroad[f[5]] = f[8]; hasab = 1 }
      }
      n15 = split(nets, nl, " ")
      for (i = 1; i <= n15; i++) { split(nl[i], p, ":"); a15[i] = "AS" p[1]; gsub(/_/, " ", p[2]); nm15[i] = p[2] }
      known["PASS"] = known["SLOW"] = known["FROZEN"] = known["NONE"] = known["FLAKY"] = 1
    }
    FNR == 1 && /^# freeze-check / { hdr = $0 }
    /^#/ { next }
    /^verdict\t/ { for (i = 1; i <= NF; i++) col[$i] = i; v2 = ("stage" in col); next }
    {
      st = v2 ? $(col["stage"]) : ""
      good = v2 ? (st == "ok" || $1 == "FLAKY") : ($1 == "PASS" || $1 == "SLOW")
      bad = v2 ? !good : ($1 == "FROZEN" || $1 == "NONE")
      total[$3]++; if (bad) nbad[$3]++
      name[$3] = $4
      if (!index(brands[$3], $5)) brands[$3] = brands[$3] (brands[$3] ? ", " : "") $5
      points++
      if (!v2) cnt[$1]++
      else if ($1 == "FLAKY") cnt["FLAKY"]++
      else if (st == "http" || st == "empty") cnt["ERR"]++
      else cnt[$1]++
      if (!($1 in known)) unk[$1]++
      h = home[$7]
      if (h != "" && h != "-") {
        hb = (h == "FROZEN" || h == "NONE")
        if (hb != bad) diff[++nd] = sprintf("  %-6s here, %-6s in our test: %s (%s, %s)", $1, h, $5, $6, $4)
      }
      if (good) okpts++
      if (v2 && !good) {
        stg[st]++
        if (st == "http") { c = $(col["http"]); if (!(c in hc)) hcl[++nhc] = c; hc[c]++ }
      }
      if (!hasab || abroad[$7] == "PASS") { ut[$3]++; if (good) ug[$3]++ }
    }
    END {
      if (hv("route") == "split") {
        print "\nWARNING: part of your traffic seems to go around the filter (route=split): a server in Hetzner"
        print "saw a non-Russian address. Such a run does not show your ISP filter. Check the router, system"
        print "proxy and VPN apps, then repeat. / Похоже, часть трафика идёт в обход: такой замер не показывает фильтр провайдера."
      }
      printf "\n%d points: %d downloaded, %d slow but alive, %d frozen, %d got nothing", points, cnt["PASS"], cnt["SLOW"], cnt["FROZEN"], cnt["NONE"]
      if (v2) printf ", %d answered with an error or an empty file", cnt["ERR"]
      print "."
      if (cnt["FLAKY"])
        printf "%d flaky: failed at first, downloaded on a retry (FLAKY, not counted as failed).\n", cnt["FLAKY"]
      for (a in total) {
        line = sprintf("  %-9s %-34s %5s  %s", a, substr(name[a], 1, 34), nbad[a] "/" total[a], brands[a])
        if (nbad[a] == total[a]) { frozen[++nfz] = line; fk[nfz] = total[a] }
        else if (nbad[a] > 0) mixed[++nmx] = line
        else ok++
      }
      for (i = 2; i <= nfz; i++)   # most points first
        for (j = i; j > 1 && fk[j] > fk[j - 1]; j--) {
          t = frozen[j]; frozen[j] = frozen[j - 1]; frozen[j - 1] = t
          t = fk[j]; fk[j] = fk[j - 1]; fk[j - 1] = t
        }
      printf "\nBLOCKED networks (%d) - every point there failed:\n", nfz
      for (i = 1; i <= nfz; i++) print frozen[i]
      if (nmx) {
        printf "\nMIXED networks (%d) - some points failed; repeat before trusting:\n", nmx
        for (i = 1; i <= nmx; i++) print mixed[i]
      }
      printf "\nNetworks where everything downloaded: %d\n", ok
      if (nd) {
        printf "\nDifferent from our November 2026 home result (%d points):\n", nd
        for (i = 1; i <= nd && i <= 25; i++) print diff[i]
        if (nd > 25) printf "  ... and %d more\n", nd - 25
      }
      print "\nA network with one failed point may just have a dead test server: repeat, or check it from abroad."
      print "FROZEN = connection opened, then stopped after a few KB: the TSPU freeze."
      print "NONE   = nothing arrived: on mobile this is usually the same freeze (it hits before TLS ends)."

      # ---- additions after the v1 summary ----
      s = ""; for (k in unk) s = s (s ? ", " : "") unk[k] " " k
      if (s != "") printf "Not counted above: %s (older research format; ZERO = nothing arrived).\n", s
      if (v2) {
        s = ""
        split("dns tcp tls noreply http empty body", so, " ")
        for (i = 1; i <= 7; i++) if (stg[so[i]]) s = s (s ? ", " : "") so[i] " " stg[so[i]]
        if (s != "") printf "Where the failed points stopped (column stage): %s.\n", s
        if (stg["http"]) {
          for (i = 2; i <= nhc; i++) for (j = i; j > 1 && hcl[j] + 0 < hcl[j - 1] + 0; j--) { t = hcl[j]; hcl[j] = hcl[j - 1]; hcl[j - 1] = t }
          s = ""; for (i = 1; i <= nhc; i++) s = s (s ? ", " : "") "HTTP " hcl[i] " x" hc[hcl[i]]
          printf "Answered with an error instead of the file: %d point(s) (%s). Not the freeze: 403/451 usually\n", stg["http"], s
          print "mean the service itself is closed to Russia, 404 or a redirect means a dead test file (column verdict keeps the v1 value)."
        }
        if (stg["empty"]) printf "Answered with an empty file: %d point(s). Not the freeze: the test file is broken.\n", stg["empty"]
      }
      np = 0; nb = 0; names = ""
      for (i = 1; i <= n15; i++) {
        a = a15[i]; if (!(a in ut)) continue
        np++; if (!ug[a]) { nb++; names = names (names ? ", " : "") nm15[i] }
      }
      if (np) printf "\nThe %d networks from the article: did not download at all here: %s (%d of %d)\n", n15, (nb ? names : "none"), nb, np
      if (hasab) {
        nab = 0; for (a in ut) if (!ug[a]) nab++
        printf "Not downloaded here, but downloading from abroad (our control, Finland, 2026-11-25): %d networks\n", nab
        if (nab <= 1) print "That looks like a run through a foreign exit (VPN, proxy, corporate network), not a Russian filter."
      }
      if (hv("v") == "2") {
        net = hv("net")
        if (net == "" || net == "unknown") net = "сеть ?"
        else {
          n2 = " " net " "; gsub(/"/, "", n2)
          while (match(n2, / (PJSC|OJSC|CJSC|JSC|PAO|OAO|ZAO|AO|LLC|OOO|Ltd\.?|LTD|Limited|Inc\.?|GmbH)[ ,]/))
            n2 = substr(n2, 1, RSTART) substr(n2, RSTART + RLENGTH)
          gsub(/^ +| +$/, "", n2); gsub(/  +/, " ", n2); net = n2
        }
        lk = hv("link"); lk = (lk == "home") ? "дом" : (lk == "mobile") ? "мобильный" : (lk == "office") ? "офис" : "тип не указан"
        rt = hv("route"); rt = (rt == "direct") ? "нет" : (rt == "split") ? "да" : (rt == "off") ? "не проверялся" : "не ясно"
        n15s = (np == n15) ? nb : nb " из " np
        print "\nLine for a comment (no IP inside) / строка для комментария:"
        printf "freeze-check v2 | %s | %s | %s | %s %d | скачалось %d | %d сетей: не открылись %s | обход: %s\n",
               substr(hv("date"), 1, 10), net, lk, hv("mode"), points, okpts, n15, n15s, rt
      }
    }' "$1"
}

# Summary of a url/cdn file, one line per URL. v2 files count a URL as downloaded only by stage.
url_summary() {
  awk -F'\t' '
    /^#/ { next }
    /^verdict\t/ { v2 = ($5 == "stage"); next }
    {
      u = $4; n[u]++; if (!(u in order)) { order[u] = ++k; urls[k] = u }
      if (v2) {
        if ($5 == "ok") p[u]++
        else if ($5 == "http" || $5 == "empty") e[u]++
        else if ($1 == "FROZEN") f[u]++
        else z[u]++
        if ($5 != "ok") { x = ($5 == "http") ? "http " $6 : $5; if (!index(" " st[u] ",", " " x ",")) st[u] = st[u] (st[u] ? ", " : "") x }
      } else {
        if ($1 == "PASS" || $1 == "SLOW") p[u]++; else if ($1 == "FROZEN") f[u]++; else if ($1 == "NONE") z[u]++
      }
      if ($1 == "FROZEN" && (!(u in fb) || $2 > fb[u])) fb[u] = $2
    }
    END {
      for (i = 1; i <= k; i++) {
        u = urls[i]
        if (p[u] == n[u]) s = "OK      "
        else if (e[u] == n[u]) s = "HTTP ERR"
        else if (f[u] + z[u] == n[u]) s = (f[u] ? "FROZEN  " : "NOTHING ")
        else s = "UNSTABLE"
        line = sprintf("%s %d/%d ok", s, p[u], n[u])
        if (f[u]) line = line sprintf(", frozen at <= %d B", fb[u])
        if (z[u]) line = line sprintf(", %d empty", z[u])
        if (st[u] != "") line = line " [" st[u] "]"
        printf "  %-40s %s\n", line, u
        if (s == "OK      ") ok++; else bad++
      }
      printf "\n%d OK, %d with problems.\n", ok, bad
      print "OK = downloaded. FROZEN = stopped after a few KB: the TSPU freeze."
      print "NOTHING = no data: the freeze (common on mobile) or the site is down; check the URL from abroad."
      if (v2) {
        print "HTTP ERR = the server answered with an error or a redirect instead of the file: not the freeze."
        print "[...] = where failed attempts stopped: dns, tcp, tls, noreply, http + code, empty, body (the freeze)."
      }
    }' "$1"
}

# Try each URL TRIES times (sequentially, so attempts do not disturb each other), save and explain.
check_urls() {
  local kind=$1; shift
  default_out "$kind"
  start_work
  prepare
  MODE=$kind RETRY_H=-
  local u t r raw
  raw=$(tmpf)
  echo "Checking $# URL(s), $TRIES attempt(s) each..."
  for u in "$@"; do
    for t in $(seq 1 "$TRIES"); do
      r=$(probe "$(printf '%s\t%s\t%s\t%s\t%s' - - - - "$u")")
      printf '%s\t%s\t%s\t%s\t%s\n' "$(echo "$r" | cut -f1)" "$(echo "$r" | cut -f2)" "$t" "$u" \
        "$(echo "$r" | cut -f8-)" >> "$raw"
    done
  done
  ask_link
  { header "$kind"; cols "$URL_COLS"; cat "$raw"; } | write_out
  echo
  url_summary "$OUT"
  echo
  echo "Results: $OUT (they stay on your computer; no IP address of yours inside, the URLs are saved as given)."
  echo "You can turn the VPN back on."
}

cmd_url() {
  parse_opts "$@"
  [ ${#ARGS[@]} -ge 1 ] || die "usage: freeze-check.sh url URL [URL...]"
  check_urls "url" "${ARGS[@]}"
}

cmd_cdn() {
  parse_opts "$@"
  local list=()
  while IFS= read -r u; do list+=("$u"); done <<<"$CDN_URLS"
  check_urls "cdn" "${list[@]}"
}

# Run from abroad before each wave of measurements: is every test file still a file? A host that
# now answers with a redirect, an error page or a short file would look "open" or "blocked" for the
# wrong reason.
cmd_check_targets() {
  parse_opts "$@"
  [ -f "$TARGETS" ] || die "no target list at $TARGETS"
  default_out "check-targets"
  start_work
  net_setup
  C=$(country) DATE=$(date -u +%FT%TZ) MODE=check JOBS=${JOBS_ENV:-8}
  if [ "$RETRY" -gt 0 ]; then RETRY_H=$RETRY; else RETRY_H=off; fi
  [ "$C" = RU ] && echo "Note: this connection exits in Russia. Run check-targets from abroad: here frozen networks look dead."
  local list n raw
  list=$(targets)
  n=$(printf '%s\n' "$list" | grep -c .)
  echo "Checking that all $n test files are still there, from ${C:-unknown}, $JOBS at a time..."
  raw=$(tmpf)
  probe_list "$list" "$raw"
  retry_failed "$raw"
  {
    echo "# freeze-check check-targets country=${C:-?} date=$DATE v=$VERSION proxy_env=$PROXY_ENV tls=$TLS os=$OS jobs=$JOBS retry=$RETRY_H"
    cols "status http bytes stage tries asn owner brand country url listed"
    FC_REF=$TARGETS awk -F'\t' -v OFS='\t' '
      BEGIN { ref = ENVIRON["FC_REF"]; while ((getline l < ref) > 0) { if (l ~ /^#|^asn\t/) continue; sub(/\r$/, "", l); split(l, f, "\t"); ab[f[5]] = (f[8] == "" ? "-" : f[8]) } }
      {
        if ($1 == "FLAKY") s = "FLAKY"
        else if ($8 == "ok") s = ($1 == "PASS") ? "OK" : "PARTIAL"
        else if ($9 ~ /^3/) s = "REDIRECT"
        else if ($8 == "http") s = "DEAD-" $9
        else if ($8 == "empty") s = "EMPTY"
        else s = "FAIL-" $8
        print s, $9, $2, $8, $NF, $3, $4, $5, $6, $7, ($7 in ab ? ab[$7] : "-")
      }' "$raw" | sort -t "$(printf '\t')" -k1,1 -k6,6
  } | write_out
  echo
  awk -F'\t' -v day="${DATE%%T*}" '
    /^#|^status\t/ { next }
    { n++; c[$1]++
      okn = ($1 == "OK" || $1 == "FLAKY")
      if (!okn) bad[++nb] = sprintf("  %-12s %4s %7s B  %s, %s, %s  %s", $1, $2, $3, $8, $9, $6, $10)
      if (okn && $11 != "PASS" && $11 != "-") back[++nk] = sprintf("  %s now %s: %s", $11, $1, $10)
      if (!okn && $11 == "PASS") gone[++ng] = sprintf("  %s: %s (%s)", $1, $10, $8)
    }
    END {
      printf "%d test files: %d OK, %d flaky, %d with problems.\n", n, c["OK"], c["FLAKY"], n - c["OK"] - c["FLAKY"]
      if (nb) { print "\nProblems (status, http code, bytes, brand, country, network, url):"; for (i = 1; i <= nb; i++) print bad[i] }
      if (ng) {
        print "\nListed as PASS from abroad in targets.tsv, now failing. Repeat; if it stays, mark it in the abroad"
        printf "column, e.g. DEAD-301:%s for a redirect; keep the URL so old and new runs stay comparable:\n", day
        for (i = 1; i <= ng; i++) print gone[i]
      }
      if (nk) { print "\nMarked as failing in targets.tsv, but downloading now:"; for (i = 1; i <= nk; i++) print back[i] }
      if (!nb) print "All test files are in place."
      print "\nOK = the whole 256 KB (or the whole smaller file) arrived. PARTIAL = more than 64 KB, then it stopped."
    }' "$OUT"
  echo
  echo "Results: $OUT"
  finish
}

cmd_owner() {
  [ $# -ge 1 ] || die "usage: freeze-check.sh owner IP|HOST"
  net_setup
  local ip=$1
  if ! echo "$ip" | grep -Eq '^[0-9.]+$|:'; then
    ip=$(curlx -s -m 8 "https://dns.google/resolve?name=$1&type=A" | grep -Eo '"data": *"[0-9.]+"' | head -1 | grep -Eo '[0-9.]+')
    [ -n "$ip" ] || die "cannot resolve $1"
  fi
  local org; org=$(curlx -s -m 8 "$IPINFO/$ip/org")
  [ -n "$org" ] || die "ipinfo.io did not answer"
  echo "Network owner: $org"
  local asn=${org%% *}
  local line; line=$(targets | awk -F'\t' -v a="$asn" '$1 == a { n++; if ($6 == "FROZEN" || $6 == "NONE") h++; if ($7 == "FROZEN" || $7 == "NONE") m++ }
    END { if (n) printf "%d\t%d\t%d", n, h + 0, m + 0 }')
  if [ -z "$line" ]; then
    echo "Not in our list. Measure it: run 'freeze-check.sh serve' on the server and 'freeze-check.sh url ...' from Russia."
    return
  fi
  IFS=$'\t' read -r n h m <<<"$line"
  echo "Our November 2026 test, $n points in this network: frozen $h/$n on home wired, $m/$n on mobile."
  if [ "$h" -eq "$n" ]; then echo "This network was FROZEN. A server here will likely not work over TCP from Russia."
  elif [ "$h" -eq 0 ] && [ "$m" -eq 0 ]; then echo "This network was reachable. Still measure your own server: lists change."
  else echo "Mixed results: measure your own server."; fi
}

# The test file's address is printed with a placeholder for the host: the script does not look up
# or print the address of the machine it runs on.
cmd_serve() {
  local port=${1:-8080}
  command -v python3 >/dev/null || die "python3 is needed for serve"
  net_setup
  [ "$port" = "80" ] && echo "Warning: some Russian ISPs intercept port 80; use another port."
  local tok; SERVE_DIR=$(mktemp -d); tok=$(head -c 12 /dev/urandom | od -An -tx1 | tr -d ' \n')
  mkdir -p "$SERVE_DIR/$tok"
  head -c 2097152 /dev/urandom > "$SERVE_DIR/$tok/freeze-test.bin"
  python3 -m http.server "$port" --bind 0.0.0.0 --directory "$SERVE_DIR" >/dev/null 2>&1 &
  SERVE_PID=$!
  trap 'kill $SERVE_PID 2>/dev/null; rm -rf "$SERVE_DIR"; echo; echo "Stopped, test file deleted."' EXIT
  trap 'exit 0' INT TERM
  local i
  for i in $(seq 1 20); do
    curlx -s -o /dev/null -m 2 "http://127.0.0.1:$port/$tok/freeze-test.bin" && break
    kill -0 $SERVE_PID 2>/dev/null || die "could not start a server on port $port (busy?)"
    sleep 0.5
  done
  echo "Serving a 2 MB test file. Open TCP port $port in the firewall if needed. Ctrl+C stops and deletes it."
  echo
  echo "From Russia, with VPN off (put this server's address or domain instead of YOUR_SERVER):"
  echo "  freeze-check.sh url http://YOUR_SERVER:$port/$tok/freeze-test.bin"
  echo "or open that address in the phone browser and watch the download."
  echo "Check it from abroad too: if it downloads abroad and stops in Russia, it is the freeze."
  wait $SERVE_PID
}

# FREEZE_SOURCE_ONLY=1 loads the functions without running a command (tests).
[ -n "${FREEZE_SOURCE_ONLY:-}" ] && return 0 2>/dev/null
case ${1:-} in
  scan) shift; cmd_scan "$@" ;;
  url) shift; cmd_url "$@" ;;
  cdn) shift; cmd_cdn "$@" ;;
  owner) shift; cmd_owner "$@" ;;
  serve) shift; cmd_serve "$@" ;;
  summary) shift; [ -f "${1:-}" ] || die "usage: freeze-check.sh summary FILE"; summary "$1" ;;
  check-targets) shift; cmd_check_targets "$@" ;;
  ""|-h|--help|help) awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0" ;;
  *) die "unknown command $1 (try --help)" ;;
esac
