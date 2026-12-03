#!/usr/bin/env python3
"""Builds the sample files in tests/fixtures. Every file is synthetic; addresses end in .invalid.

    python -I tests/fixtures/make.py

Running it again writes byte-identical files. MANIFEST.tsv and EXPECTED-codes.tsv say what each
file should give: the parser, the outcome table and the screens are tested against them.
"""
import hashlib
import os

HERE = os.path.dirname(os.path.abspath(__file__))
COLS_V1 = ["verdict", "bytes", "asn", "owner", "brand", "country", "url"]
COLS_V2 = COLS_V1 + ["stage", "http", "rc", "t_dns", "t_tcp", "t_tls", "t_first", "t_total", "ipv",
                     "redirects", "tries"]
NETS15 = ["AS16276", "AS63023", "AS36352", "AS14061", "AS9009", "AS20473", "AS62240", "AS42708",
          "AS20860", "AS24940", "AS12876", "AS53667", "AS62563", "AS42831", "AS199741"]


def header(**kw):
    f = dict(country="RU", label="-", date="2026-12-01T10:00:00Z", v="2", mode="full",
             net="AS64496 Test Net PJSC", link="home", route="direct", proxy_env="no", tls="openssl",
             os="linux", jobs="16", retry="2", expected="20", missing="0", missing_retries="0",
             curl="8.5.0")
    f.update(kw)
    order = ["country", "label", "date", "v", "mode", "net", "link", "route", "proxy_env", "tls", "os",
             "jobs", "retry", "expected", "missing", "missing_retries", "curl", "impl"]
    return "# freeze-check scan " + " ".join(f"{k}={f[k]}" for k in order if k in f)


def write(name, text, bom=False, crlf=False):
    if crlf:
        text = text.replace("\n", "\r\n")
    data = text.encode("utf-8")
    if bom:
        data = b"\xef\xbb\xbf" + data
    with open(os.path.join(HERE, name), "wb") as fh:
        fh.write(data)


def table(head, cols, rows):
    lines = [head, "\t".join(cols)] + ["\t".join(str(x) for x in r) for r in rows]
    return "\n".join(lines) + "\n"


# ---- v2-full.tsv: every line of the outcome table at least once ----
# (n, verdict, bytes, asn, owner, stage, http, rc, times, tries, expected code)
T0 = "20 60 140 220 900"
FULL = [
    (1, "PASS", 262144, "AS64500", "Test Net A", "ok", "206", 0, T0, "0/1", "got_full"),
    (2, "PASS", 262144, "AS64500", "Test Net A", "ok", "200", 0, T0, "0/1", "got_full"),
    (3, "PASS", 10240, "AS64500", "Test Net A", "ok", "200", 0, T0, "0/1", "got_short"),
    (4, "SLOW", 100000, "AS64501", "Test Net B", "ok", "200", 28, T0, "0/1", "partial"),
    (5, "PASS", 162, "AS64501", "Test Net B", "http", "301", 0, T0, "3/3", "http"),
    (6, "PASS", 40, "AS64501", "Test Net B", "http", "403", 0, T0, "3/3", "http"),
    (7, "NONE", 0, "AS64502", "Test Net C", "empty", "200", 0, T0, "3/3", "empty"),
    (8, "FROZEN", 16099, "AS24940", "Hetzner Online GmbH", "body", "206", 28, T0, "3/3", "stopped"),
    (9, "NONE", 0, "AS24940", "Hetzner Online GmbH", "body", "206", 28, T0, "3/3", "no_body"),
    (10, "NONE", 0, "AS16276", "OVH SAS", "noreply", "000", 28, "20 60 410 0 12000", "3/3", "no_reply_tls"),
    (11, "NONE", 0, "AS16276", "OVH SAS", "noreply", "000", 28, "20 60 0 0 12000", "3/3", "no_reply"),
    (12, "NONE", 0, "AS16276", "OVH SAS", "tls", "000", 35, "20 60 0 0 400", "3/3", "no_tls"),
    (13, "NONE", 0, "AS14061", "DigitalOcean, LLC", "tcp_or_tls", "000", 28, "20 0 0 0 8000", "3/3", "no_tcp_or_tls"),
    (14, "NONE", 0, "AS14061", "DigitalOcean, LLC", "tcp", "000", 7, "20 0 0 0 2100", "3/3", "no_tcp"),
    (15, "NONE", 0, "AS14061", "DigitalOcean, LLC", "dns", "000", 6, "0 0 0 0 30", "3/3", "no_dns"),
    (16, "FLAKY", 0, "AS64503", "Test Net D", "noreply", "000", 28, "20 60 410 0 12000", "1/3", "retry_ok"),
    (17, "FLAKY", 16099, "AS64503", "Test Net D", "body", "206", 28, T0, "2/3", "retry_ok"),
    (18, "PASS", 262144, "AS64503", "Test Net D", "ok", "206", 0, "0 120 200 280 900", "0/1", "got_full"),
    (19, "PASS", 262144, "AS64504", "Test Net E", "ok", "206", 0, "20 300 250 400 900", "0/1", "got_full"),
    (20, "NONE", 0, "AS64504", "Test Net E", "weird", "000", 99, T0, "3/3", "unknown"),
]


def full_row(r, url=None, owner=None, brand=None):
    n, verdict, nbytes, asn, own, stage, http, rc, times, tries, _ = r
    scheme = "http" if n == 11 else "https"
    url = url or f"{scheme}://p{n:02d}.invalid/100.mb"
    return [verdict, nbytes, asn, owner or own, brand or f"Brand {n:02d}", "Testland", url, stage, http,
            rc] + times.split() + ["4", "0", tries]


FULL_ROWS = [full_row(r) for r in FULL]
H = header()
files = {}  # name -> (format, rows, result, warnings, counts or None)
G_FULL = dict(G=5, R=2, P=1, S=4, N=4, X=4)


def add(name, text, fmt, rows, result="ok", warnings="-", counts=None, **kw):
    write(name, text, **kw)
    files[name] = (fmt, rows, result, warnings, counts)


add("v2-full.tsv", table(H, COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL)

# ---- v2-mobile.tsv: what a frozen mobile connection looks like ----
mob = []
for i in range(1, 52):
    asn = NETS15[(i - 1) % 15]
    if i <= 2:
        src = FULL[0]
    elif i <= 48:
        src = FULL[9]
    elif i == 49:
        src = FULL[10]
    else:
        src = FULL[12]
    scheme = "http" if i == 49 else "https"
    n, verdict, nbytes, _, _, stage, http, rc, times, tries, _ = src
    mob.append([verdict, nbytes, asn, f"Net {asn}", f"Brand M{i:02d}", "Testland",
                f"{scheme}://m{i:02d}.invalid/100.mb", stage, http, rc] + times.split() + ["4", "0", tries])
add("v2-mobile.tsv", table(header(link="mobile", expected="51"), COLS_V2, mob), "v2", 51,
    counts=dict(G=2, R=0, P=0, S=47, N=2, X=0))

add("v2-ps.tsv", table(header(os="windows", tls="schannel", impl="ps"), COLS_V2, FULL_ROWS), "v2", 20,
    counts=G_FULL)

V1_HEAD = "# freeze-check scan country=RU label=- date=2026-11-10T15:49:43Z"
add("v1.tsv", table(V1_HEAD, COLS_V1, [FULL_ROWS[i][:7] for i in (0, 3, 7, 9)]), "v1", 4,
    counts=dict(G=1, R=0, P=1, S=1, N=1, X=0))

add("v2-missing.tsv", table(header(missing="3"), COLS_V2, FULL_ROWS[:17]), "v2", 17,
    counts=dict(G=3, R=2, P=1, S=4, N=4, X=3))
add("v2-route-split.tsv", table(header(route="split"), COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL)
add("v2-route-unknown.tsv", table(header(route="unknown"), COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL)
add("v2-link-dash.tsv", table(header(link="-"), COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL)
add("v2-country-fi.tsv", table(header(country="FI"), COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL)
add("v2-label-trap.tsv", table(header(label="my home date=2020-01-01T00:00:00Z v=9 net=X"), COLS_V2, FULL_ROWS),
    "v2", 20, counts=G_FULL)
add("v2-crlf-bom.tsv", table(H, COLS_V2, FULL_ROWS), "v2", 20, counts=G_FULL, bom=True, crlf=True)
add("v2-dup-url.tsv", table(H, COLS_V2, FULL_ROWS + [FULL_ROWS[7]]), "v2", 21, result="warning",
    warnings="dup-url", counts=G_FULL)
add("v2-extra-column.tsv", table(H, COLS_V2 + ["note"], [r + ["x"] for r in FULL_ROWS]), "v2", 20,
    result="warning", warnings="extra-column", counts=G_FULL)
add("v2-major99.tsv", table(header(v="99"), COLS_V2, FULL_ROWS), "v2", "-", result="error:unsupported-version")

research = ("# Russia, wired home ISP; start 2026-11-05T22:04:02Z\n"
            + "\t".join(COLS_V1 + ["time"]) + "\n"
            + "PASS\t262144\tAS64500\tTest Net A\tBrand 01\tTestland\thttps://r01.invalid/100.mb\t0.9\n"
            + "FROZEN\t16099\tAS24940\tHetzner Online GmbH\tBrand 02\tTestland\thttps://r02.invalid/100.mb\t25.0\n"
            + "ZERO\t0\tAS16276\tOVH SAS\tBrand 03\tTestland\thttps://r03.invalid/100.mb\t25.0\n")
add("research-time.tsv", research, "other", "-", result="error:research-format")
for cmd in ("cdn", "url"):
    t = (H.replace("# freeze-check scan ", f"# freeze-check {cmd} ") + "\n" + "url\tok\tfail\tnote\n"
         + f"https://c1.invalid/\t3\t0\t-\nhttps://c2.invalid/\t0\t3\t-\n")
    add(f"{cmd}.tsv", t, "other", "-", result="error:not-scan")
add("broken-header.tsv", "# freeze-check scan\n" + table(H, COLS_V2, FULL_ROWS).split("\n", 1)[1], "other", "-",
    result="error:not-freeze-check")
no_url = [c for c in COLS_V2 if c != "url"]
add("broken-columns.tsv", table(H, no_url, [r[:6] + r[7:] for r in FULL_ROWS]), "other", "-",
    result="error:no-columns")
add("not-a-result.txt", "hello\nthis is not a result\nbye\n", "other", "-", result="error:not-freeze-check")
add("empty.tsv", "", "other", "-", result="error:empty")

inj = [list(r) for r in FULL_ROWS]
for i in (0, 7):
    inj[i][3] = "<img src=x onerror=alert(1)>"
    inj[i][4] = "<script>alert(2)</script>"
add("html-injection.tsv", table(H, COLS_V2, inj), "v2", 20, counts=G_FULL)

sec = [list(r) + ["SECRET-MARK-2"] for r in FULL_ROWS]
sec[1][3] = "SECRET-MARK-4"
sec.append(full_row(FULL[0], url="https://SECRET-MARK-3.invalid/100.mb") + ["SECRET-MARK-2"])
add("secret-marks.tsv", table(header(label="SECRET-MARK-1", net="AS64496 SECRET-MARK-5"), COLS_V2 + ["note"], sec),
    "v2", 21, result="warning", warnings="extra-column", counts=dict(G=6, R=2, P=1, S=4, N=4, X=4))

# 435 rows: is the report fast enough for a full scan?
f435 = []
cycle = [FULL[0], FULL[7], FULL[9], FULL[13]]
for i in range(1, 436):
    src = cycle[(i - 1) % 4]
    r = full_row(src, url=f"https://f{i:03d}.invalid/100.mb")
    r[2] = NETS15[(i - 1) % 15] if i % 3 else f"AS{65000 + i % 40}"
    f435.append(r)
c435 = dict(G=0, R=0, P=0, S=0, N=0, X=0)
for i in range(1, 436):
    c435["GSSN"[(i - 1) % 4]] += 1
add("v2-435.tsv", table(header(expected="435"), COLS_V2, f435), "v2", 435, counts=c435)

big = [full_row(FULL[0], url=f"https://b{i:04d}.invalid/100.mb") for i in range(1, 6001)]
add("too-big.tsv", table(header(expected="6000"), COLS_V2, big), "v2", "-", result="error:too-big")

# ---- the 14-point scenario played back (tests/scenario/replay.mjs) ----
SC_OWN = {"AS16276": "OVH SAS", "AS24940": "Hetzner Online GmbH", "AS64500": "Test Net A",
          "AS64501": "Test Net B", "AS64502": "Test Net C"}
# n: asn, verdict, bytes, stage, http, rc, times, ipv, final verdict, final tries, first code, final code
SC = {
    1: ("AS16276", "PASS", 262144, "ok", "206", 0, "20 60 140 4200 4900", "4", "PASS", "0/1", "got_full", "got_full"),
    2: ("AS16276", "PASS", 262144, "ok", "206", 0, "20 60 140 220 900", "4", "PASS", "0/1", "got_full", "got_full"),
    3: ("AS16276", "FROZEN", 16099, "body", "206", 28, "20 60 140 220 13000", "4", "FROZEN", "3/3", "stopped", "stopped"),
    4: ("AS24940", "NONE", 0, "tcp_or_tls", "000", 28, "20 0 0 0 8000", "-", "NONE", "3/3", "no_tcp_or_tls", "no_tcp_or_tls"),
    5: ("AS24940", "NONE", 0, "noreply", "000", 28, "20 60 0 0 12000", "4", "NONE", "3/3", "no_reply", "no_reply"),
    6: ("AS64500", "PASS", 262144, "ok", "206", 0, "20 60 140 220 900", "4", "PASS", "0/1", "got_full", "got_full"),
    7: ("AS64500", "PASS", 10240, "ok", "200", 0, "20 60 140 220 300", "4", "PASS", "0/1", "got_short", "got_short"),
    8: ("AS64500", "NONE", 0, "noreply", "000", 28, "20 60 410 0 12000", "4", "FLAKY", "1/3", "no_reply_tls", "retry_ok"),
    9: ("AS64501", "PASS", 162, "http", "301", 0, "20 60 140 220 230", "4", "PASS", "3/3", "http", "http"),
    10: ("AS64501", "NONE", 0, "tcp", "000", 7, "20 0 0 0 2100", "-", "NONE", "3/3", "no_tcp", "no_tcp"),
    11: ("AS64501", "PASS", 262144, "ok", "206", 0, "20 60 140 220 900", "4", "PASS", "0/1", "got_full", "got_full"),
    12: ("AS64502", "SLOW", 102400, "ok", "206", 28, "20 60 140 220 12000", "4", "SLOW", "0/1", "partial", "partial"),
    13: ("AS64502", "NONE", 0, "empty", "200", 0, "20 60 140 220 230", "4", "NONE", "3/3", "empty", "empty"),
    14: ("AS64502", "PASS", 262144, "ok", "206", 0, "20 60 140 220 900", "4", "PASS", "0/1", "got_full", "got_full"),
}
RETRY_POINTS = [3, 4, 5, 8, 9, 10, 13]


def sc_url(n):
    return f"{'http' if n in (5, 10) else 'https'}://s{n:02d}.invalid/100.mb"


def sc_row17(n, ok=False):
    asn, verdict, nbytes, stage, http, rc, times, ipv = SC[n][:8]
    if ok:
        verdict, nbytes, stage, http, rc, times, ipv = "PASS", 262144, "ok", "206", 0, "20 60 140 220 900", "4"
    return [verdict, nbytes, asn, SC_OWN[asn], "Scenario", "Local", sc_url(n), stage, http, rc] + times.split() + [ipv, "0"]


def sc_row18(n):
    r = sc_row17(n)
    r[0] = SC[n][8]
    return r + [SC[n][9]]


targets = "# freeze-check replay targets\n" + "\t".join(["asn", "owner", "brand", "country", "url", "home_ru", "mobile_ru"]) + "\n"
for n in range(1, 15):
    targets += "\t".join([SC[n][0], SC_OWN[SC[n][0]], "Scenario", "Local", sc_url(n), "-", "-"]) + "\n"
add("replay-targets.tsv", targets, "targets", 14)

SC_HEAD = header(expected="14")


def stream(points, retries=None, end="@fc end complete code=0", extra_warn=None, crash_after=None):
    out = ["@fc start 2",
           "Country: RU. Network: AS64496 Test Net PJSC. Bypass check: direct.",
           "@fc info country=RU route=direct",
           "@fc plan mode=full total=14 retry=2",
           "Checking 14 points, 16 at a time, up to 40s each..."]
    for k, n in enumerate([p for p in points if p != 1]):
        out.append("@fc row " + "\t".join(str(x) for x in sc_row17(n)))
        if k in (4, 9):
            out.append("  checked: some")
    if 1 in points:
        out.append("#sleep 300")
        out.append("@fc row " + "\t".join(str(x) for x in sc_row17(1)))
    out.append("Re-checking 7 point(s) that did not download: 2 more time(s), 4 at a time...")
    out.append("@fc retry-start 7")
    rl = []
    for n in RETRY_POINTS:
        for _ in range(2):
            rl.append("@fc retry " + "\t".join(str(x) for x in sc_row17(n, ok=(n == 8))))
    if crash_after is not None:
        return "\n".join(out + rl[:crash_after] + ["#exit 71"]) + "\n"
    out += rl
    if extra_warn:
        out.append(extra_warn)
    out.append("@fc saved {OUT}")
    out.append("14 points: some downloaded, some not")
    out.append("Results: {OUT}")
    out.append(end)
    return "\n".join(out) + "\n"


ALL14 = list(range(1, 15))
add("stream-full.txt", stream(ALL14), "stream", 14)
add("stream-full.tsv", table(SC_HEAD, COLS_V2, [sc_row18(n) for n in ALL14]), "v2", 14,
    counts=dict(G=6, R=1, P=1, S=2, N=2, X=2))
add("stream-incomplete.txt", stream(ALL14[:13], extra_warn="@fc warn missing-points",
                                    end="@fc end incomplete code=1"), "stream", 13)
add("stream-incomplete.tsv", table(header(expected="14", missing="1"), COLS_V2, [sc_row18(n) for n in ALL14[:13]]),
    "v2", 13, counts=dict(G=5, R=1, P=1, S=2, N=2, X=2))
add("stream-crash.txt", stream(ALL14, crash_after=3), "stream", 14)

# ---- EXPECTED-codes.tsv ----
exp = ["\t".join(["file", "url", "first_code", "final_code"])]
for r in FULL:
    row = full_row(r)
    exp.append("\t".join(["v2-full.tsv", row[6], "", r[10]]))
for i, row in enumerate(mob, 1):
    code = "got_full" if i <= 2 else "no_reply_tls" if i <= 48 else "no_reply" if i == 49 else "no_tcp_or_tls"
    exp.append("\t".join(["v2-mobile.tsv", row[6], "", code]))
for n in ALL14:
    exp.append("\t".join(["stream-full.tsv", sc_url(n), SC[n][10], SC[n][11]]))
write("EXPECTED-codes.tsv", "\n".join(exp) + "\n")

# ---- MANIFEST.tsv (last: it hashes the files above) ----
man = ["\t".join(["file", "sha256", "format", "rows", "result", "warnings", "G", "R", "P", "S", "N", "X"])]
for name in sorted(files):
    fmt, rows, result, warnings, counts = files[name]
    with open(os.path.join(HERE, name), "rb") as fh:
        digest = hashlib.sha256(fh.read()).hexdigest()
    c = [str(counts[k]) for k in "GRPSNX"] if counts else ["-"] * 6
    man.append("\t".join([name, digest, fmt, str(rows), result, warnings] + c))
write("MANIFEST.tsv", "\n".join(man) + "\n")
print(f"fixtures written: {len(files)}")
