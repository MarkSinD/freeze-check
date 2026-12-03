# freeze-check: which hosting networks work from Russia

**Read the full write-up: [REPORT.md](REPORT.md)** — 435 test points, 211 networks, the packet-level mechanics.

[Русский](README.ru.md)

Since 2025 Russian TSPU equipment "freezes" TCP connections to part of the foreign hosting
market. The connection opens, a few packets pass (about 8 on mobile, about 25 on wired home
internet), then nothing arrives and no reset is sent. Websites "load forever, then fail", TCP VPNs
(Reality, XHTTP, OpenVPN TCP) do not connect, while UDP (WireGuard, AmneziaWG) keeps working.

This tool shows in a few minutes which networks freeze **from your connection**, and tests your
own server.

## Live grid in the browser

Needs Node.js 22 or newer.

```
git clone https://github.com/MarkSinD/freeze-check
cd freeze-check
npm start
```

In PowerShell use `npm.cmd start` instead of `npm start`. If GitHub does not open over git,
download the release archive, unpack it and run `npm start` in the folder.

A page opens on your computer. Pick the connection type and press "Начать": every point is a
square that gets its colour as soon as it is checked. The result is saved to a file in the
`freeze-check/results` folder in your home folder and is not sent anywhere. The measurement is the
same script described below; the app only starts it and shows the result.

- About 430 points in about 200 networks: public test files of hosting providers, verified from
  the EU.
- Needs only `bash` and `curl` 7.63 or newer: Linux, macOS, Git Bash on Windows. With an older curl
  the script stops and says so: its verdicts would be wrong.
- **On Windows, Git Bash is optional.** There is a version for plain PowerShell, `freeze-check.ps1`:
  the same scan, the same results file. See "Windows without Git Bash".
- **The result stays with you and holds no IP address.** Nothing is uploaded: the script prints
  text and saves a file, and you decide whether to share it.
- Besides the test files the script asks ipinfo.io (country and network name of your connection;
  for `owner`, about the address you give), `cloudflare.com/cdn-cgi/trace` if ipinfo is silent, and
  ident.me for the bypass check (see "Was there a bypass"), and dns.google when `owner`
  is given a host name. These services see your address like any website you open. The script itself
  never writes or prints your address. `url` saves the URLs you give exactly as given: if one is the
  address of your own device, it ends up in the file.
- The file and the one-line result hold the name of your connection's network as ipinfo.io knows it
  (for example `AS12389 Rostelecom`). For an office connection that may be the company's name: look
  at the line before you publish it.

## Download

```bash
mkdir freeze-check && cd freeze-check
curl -fsSLO https://raw.githubusercontent.com/MarkSinD/freeze-check/main/freeze-check.sh
curl -fsSLO https://raw.githubusercontent.com/MarkSinD/freeze-check/main/targets.tsv
```

Or download the ZIP on GitHub (Code → Download ZIP). The script is short: read it before running it.

## Windows without Git Bash

Open PowerShell or Command Prompt (Start → type `powershell`) and paste one line. It creates a
`freeze-check` folder in your home folder, downloads the script and the target list there and runs
a quick scan:

```powershell
powershell -ExecutionPolicy Bypass -Command "mkdir -Force ~\freeze-check | Out-Null; cd ~\freeze-check; curl.exe -fsSLO 'https://raw.githubusercontent.com/MarkSinD/freeze-check/main/{freeze-check.ps1,targets.tsv}'; .\freeze-check.ps1 scan --quick --wait"
```

- Nothing to install: it uses the `curl.exe` that ships with Windows 10 (1803 and newer) and
  Windows 11. `-ExecutionPolicy Bypass` applies to this one run and changes nothing in the system.
- The options are those of `freeze-check.sh`: `--quick`, `--wait`, `--any-country`, `--out`,
  `--no-retry`, `--no-route-check`, `--no-ask`, `--label`. Without `--quick` all 435 points are checked.
- The result is in `freeze-check\results` in your home folder. Same file format and summary; the
  header also says `impl=ps`.
- This version has only `scan`. `url`, `cdn`, `owner`, `serve`, `summary` and `check-targets` are in
  `freeze-check.sh`.
- To run again from that folder:
  `powershell -ExecutionPolicy Bypass -File freeze-check.ps1 scan --quick`

## From a computer

The VPN must be off, otherwise you measure the VPN server's network, not yours. Easiest: start with
`--wait` and turn the VPN off afterwards; the script waits for a Russian address and starts itself.

```bash
bash freeze-check.sh scan --quick --wait
```

`--quick` checks one point per network (205 files); without it all 435 points. Every point that
did not download is re-checked twice more, 4 at a time, so the time depends on the failures: on
home internet a quick scan takes a few minutes and a full one about 10, while on mobile, with
hundreds of failures, the re-checks can add tens of minutes. `--no-retry` turns them off. Results go
to `results/` next to the script, and the script tells you when the VPN can go back on. Stopping a
scan (Ctrl+C) before the file is written saves nothing, and the script says so. If some
measurements gave no result at all, the file is saved, but the script ends with `INCOMPLETE` and an
error code; the same count goes into the file's header, and `summary` repeats the warning when the
file is opened again. Repeat such a run before sharing it. If nothing at all downloaded in the main
pass (no connection, or DNS does not work), the re-checks are skipped and the script says to check
the connection. If the results file cannot be written (a
folder, a file open in another program), the script ends with an error and prints no `Results:`.

Country, network (operator) and mode are recorded automatically. At the end the script asks one
question: is this a home, mobile (or phone hotspot) or office connection. Answering is optional:
Enter skips it, `--no-ask` turns it off. The question is asked only when the script runs in a
terminal. The file is already saved by then, so Ctrl+C at the question does not lose the result.

Ordinary sites on Cloudflare and other CDNs (each URL 3 times):

```bash
bash freeze-check.sh cdn --wait
```

Start of the output on our home connection (November 2026, version 1 of the script; version 2
also says in the first line how many points answered with an error and how many downloaded only on
a re-check):

```text
437 points: 378 downloaded, 0 slow but alive, 52 frozen, 7 got nothing.

BLOCKED networks (17) - every point there failed:
  AS16276   OVH SAS                            12/12  BlueVPS, IPhoster, KarasHost, OVH, SadeemRDP, ThomasHost
  AS63023   GTHost                             11/11  Qyrax
  AS36352   HostPapa                             7/7  DediRock, HostNamaste, RackNerd, SadeemRDP, Server Wala, SolaDrive
  AS14061   DigitalOcean, LLC                    3/3  LOOKING HOUSE
  AS9009    M247 Europe SRL                      3/3  1Gbits, Hosteroid, servinga Cloud
  AS24940   Hetzner Online GmbH                  2/2  Hetzner, Packetra
  ...
```

- `FROZEN`: the connection opened and stopped after a few KB. This is the freeze.
- `NONE`: nothing arrived. On mobile this is usually the same freeze: the limit is below one TLS
  handshake.
- `SLOW`: data flows, slowly. Not a freeze.
- `FLAKY`: failed at first, downloaded on a retry. The summary does not count it as a failure: most
  often it is a random glitch, not the freeze.
- At the end it lists points where your result differs from our November 2026 measurement, then:
  where the failed points stopped; which of the article's 15 networks did not download at all;
  how many networks failed here although they download from abroad; and a one-line result.

The end of the output looks like this:

```text
The 15 networks from the article: did not download at all here: OVH, GTHost, HostPapa, ... (15 of 15)
Not downloaded here, but downloading from abroad (our control, Finland, 2026-11-25): 17 network(s)

Line for a comment (no IP inside) / строка для комментария:
freeze-check v2 | 2026-12-01 | AS12389 Rostelecom | дом | quick 205 | скачалось 182 | 15 сетей: не открылись 15 | обход: нет
```

If only 0 or 1 network fails here while downloading from abroad, the script says so separately.
When the bypass check saw a Russian exit (`route=direct`), it says the connection looks unfiltered.
When the bypass check gave no answer or was off, it says both explanations are possible: no filter,
or a run through a foreign exit (VPN, proxy, corporate network). A run that was not made from Russia
is called that in the first line of the summary.

Points that fail both here and from abroad (dead test servers) are kept out of the BLOCKED and MIXED
network lists; the summary gives their number on a separate line.

**Share your result.** Two ways, both without IP addresses:

- **A comment, no GitHub needed.** Copy the last line of the output (`freeze-check v2 | ...`) into a
  comment under the article. It holds the date, network, connection type, mode, how much downloaded,
  the 15-network result and whether there was a bypass. Add your region if you like.
- **The GitHub form.** Open the [form](https://github.com/MarkSinD/freeze-check/issues/new?template=freeze-check-result.yml)
  and paste the output or attach the file from `results/`. Mode, network and date are already in
  the output; no need to type them.

This turns one person's measurement into a shared table.

## Was there a bypass

If the router, the system or an app sends part of the traffic around the filter (VPN, proxy), a scan
shows "almost everything open" although the ISP filter is in place. The script checks this itself
and writes `route=` into the results header:

- The script asks ident.me which country it sees you in and reads only the two-letter country
  code from the answer. ident.me sits in Hetzner, one of the frozen networks; its answer is short and
  passes the freeze. If the code is not RU, traffic to that network does not go through your ISP's
  filter.
- The script never reads, stores, prints or forwards the address in that answer. Like any website,
  ident.me sees the address you come from. Countries are compared, not addresses: mobile operators
  may change the exit address.
- `route=direct`: the service in Hetzner saw a Russian exit; traffic to that network goes direct.
- `route=split`: it saw a foreign exit, so traffic to that network goes around the filter. The
  summary then starts with a warning: such a run does not show the ISP filter.
- `route=unknown`: no answer (on mobile the freeze sometimes hits before even this short answer).
- `route=off`: turned off with `--no-route-check`.

Limits: the check only tells which exit one network, Hetzner, saw. It does not show how a bypass
is set up or where the rest of the traffic goes: if other networks go around the filter while
Hetzner goes direct, it says `direct`. If the `cc` field of the ident.me answer does not hold two
capital Latin letters, the result is `unknown`. ident.me sees your address like any website; if you
do not want that, run with `--no-route-check`.

If the check says `split` on a Russian connection, the script warns before the scan starts: better
stop it, turn the bypass off and start again.

Proxies from the environment (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`) are not used: all requests
go direct. If such a variable is set, the script says so in one line and records `proxy_env=yes`.
`--use-proxy` allows curl to use the proxy settings from the environment (`proxy_env=used`);
`NO_PROXY` exceptions still apply. Such a run may measure the proxy, not your ISP.

## What is in the results file

The first line is the header:

```text
# freeze-check scan country=RU label=- date=2026-12-01T18:00:00Z v=2 mode=quick net=AS12389 PJSC Rostelecom link=home route=direct proxy_env=no tls=openssl os=linux jobs=16 retry=2 expected=205 missing=0 missing_retries=0 curl=8.5.0
```

`country`, `label` and `date` keep their places; the new fields follow `date`: format version `v`,
`mode` (`quick` or `full`), `net` (number and name from ipinfo.io, no address), connection type
`link` (`home`, `mobile`, `office` or `-`), `route` (above), `proxy_env`, curl's TLS library `tls`,
`os`, parallel downloads `jobs`, re-check count `retry`, and how complete the run was: `expected`
(points planned), `missing` (points without a result) and `missing_retries` (re-checks without a
result). Last comes `curl`, the curl version: what the stages `tls` and `tcp_or_tls` can tell
depends on it (see the table below). `net` holds spaces: a field ends where
the next ` key=` starts. An `=` in `label` becomes `:`, so a note cannot pass for another field.

Then the table. The first seven columns are those of version 1: `verdict bytes asn owner brand
country url`. New columns follow:

| Column | Meaning |
|---|---|
| `stage` | where it stopped, see below |
| `http` | the server's status code, `000` = no answer |
| `rc` | curl's exit code |
| `t_dns`, `t_tcp`, `t_tls`, `t_first`, `t_total` | milliseconds since the request started: address found, connection open, TLS done, first byte, end. 0 = the step did not happen or took under 0.5 ms |
| `ipv` | 4 or 6, `-` = curl did not report the server address (this happens even with an open connection, e.g. on a TLS error). The address itself is not kept |
| `redirects` | redirects curl followed (the scan follows none, so 0; a redirect shows as `stage=http`) |
| `tries` | failed attempts of all attempts: `0/1` downloaded at once, `3/3` never, `1/3` one failure of three (`FLAKY`) |

| `stage` | Meaning |
|---|---|
| `dns` | no address, or no DNS answer |
| `tcp` | address found, the connection did not open |
| `tcp_or_tls` | an https request timed out before TLS finished, and it is unknown whether TCP opened: curl 8 reports `t_tcp` = 0 in both cases. The script opens one more short TCP connection to the same port: if it opens now, the stage is `tcp_or_tls`, otherwise `tcp`. In a frozen network the TCP handshake passes, so there it is almost surely a stalled TLS, but the script cannot prove it. The second connection's times are not put in the row |
| `tls` | the connection opened and TLS failed with an error (curl code 35 or 56) or, on an old curl, did not finish. A server that does not speak TLS looks the same |
| `noreply` | request sent, no answer at all |
| `http` | the server answered with an error or a redirect instead of the file: 403 and 451 usually mean the service itself is closed to Russia, 404 or 301 a dead test file. Not the freeze; the summary lists these on a separate line |
| `empty` | the server answered 200 with a complete, empty file. Not the freeze: a broken test file |
| `body` | headers came, the file stopped: the classic freeze; `bytes` says where |
| `ok` | downloaded (`PASS` or `SLOW`) |

`verdict` is computed exactly as in version 1, so earlier analyses do not change. The one new value
is `FLAKY`: failed at first, downloaded on a re-check; the other columns describe the first, failed
attempt. Re-checks: every point that did not reach `ok` is tried twice more, 4 at a time, with a
2-second pause; `--no-retry` turns this off. A re-check that gave no result at all does not count as
a success: `tries` only counts attempts that gave a result.

The version 2 summary counts a point as downloaded only by `stage` (`ok` or `FLAKY`). So a 403 or a
redirect, whose `verdict` is still `PASS` as in version 1, shows in the summary and in the comment
line as "answered with an error", not as downloaded. Version 1 files have no `stage` column; their
summary is computed the old way.

When curl on Windows uses Schannel, the script adds `--ssl-no-revoke`: Schannel's certificate
revocation check often fails and would otherwise look like a block.

Print the summary of a saved result again, version 1 files included. For `url` and `cdn` results it
is the summary by URL, the same version 1 printed for them; version 2 files add stages and error
answers:

```bash
bash freeze-check.sh summary results/scan-20261201-1800.tsv
```

## All options

| Option | What it does |
|---|---|
| `--quick` | one point per network |
| `--wait` | wait for a Russian address (turn the VPN off after starting) |
| `--any-country` | run even if the connection does not exit in Russia |
| `--no-retry` | do not re-check failed points |
| `--no-route-check` | skip the bypass check (no requests to ident.me) |
| `--no-ask` | do not ask for the connection type |
| `--use-proxy` | allow the proxy settings from the environment (`NO_PROXY` applies) |
| `--out FILE` | where to save the results |
| `--tries N` | attempts per URL for `url` and `cdn` (default 3) |
| `--label TEXT` | free-form note in the header |
| `--link KIND` | connection type without the question: `home`, `mobile` or `office` |
| `--stream` | also print a service line for every checked point (used by the app; see docs/app/stream-protocol.md) |

## Before a wave of measurements: check-targets

Hosting test files sometimes disappear or start redirecting to a page. Such a point would look
"open" or "blocked" for the wrong reason. Run this **from abroad**; it checks every address in
`targets.tsv` and shows the status code and size:

```bash
bash freeze-check.sh check-targets
```

It downloads 8 files at a time (`JOBS=4 bash freeze-check.sh check-targets` for fewer): through a
VPN, 16 parallel downloads of all 435 files can overload the tunnel and show false DNS and TLS
failures. A target that fails, repeat before marking it.

Statuses: `OK` = all 256 KB arrived; `SHORT` = a complete answer under 256 KB, so not the test
file (they are all bigger); `PARTIAL` = no attempt brought the whole
file, but one brought more than 64 KB; `REDIRECT`; `DEAD-code` = a server error; `EMPTY` = an empty
file; `FAIL-stage` = did not download, with the same stage as in a scan; `FLAKY` = the whole file
came only on a re-check. Unlike a scan, a re-check counts here only with the whole file.

Dead targets are not removed from the list, so old and new runs stay comparable; they are marked
in the `abroad` column instead.

## Test your own server

Who owns the server's network, and what we measured there:

```bash
bash freeze-check.sh owner your.server.example
```

Measure the server itself. **On the server** (needs `python3`; open the port in the firewall):

```bash
bash freeze-check.sh serve 8080
```

It prints the test file's path with `YOUR_SERVER` in place of the address: the script does not look
up or print the machine's own address. Put in the server's address or domain. **On a computer in
Russia, VPN off:**

```bash
bash freeze-check.sh url --wait http://YOUR_SERVER:8080/<token>/freeze-test.bin
```

Or open that address in a phone browser. Check it from abroad too: downloads abroad and stops in
Russia means the freeze. Ctrl+C stops the server and deletes the file. Avoid port 80: some Russian
ISPs intercept it.

## If your server is frozen

1. **Check who owns the network** (`owner`). The network owner decides, not the hosting brand. A
   cheap host sitting in the OVH, M247 or HostPapa network is frozen like the network itself. The
   whole company is frozen: Hetzner's US and Singapore networks have their own AS numbers and are
   frozen like the European ones.
2. **Confirm by measurement** (`serve` + `url`): stops from Russia, downloads from abroad. Compare
   mobile and home internet.
3. **Right now: bring up UDP.** WireGuard or AmneziaWG on the same server usually keeps working; the
   freeze hits TCP. A stopgap, not a fix.
4. **Don't waste time** on a new IP from the same provider, another port, or another protocol over
   TCP. The new address is in the same frozen network; the port does not matter.
5. **Move to a network that passes.** Choose by measurement (`scan`, then `owner` for the
   candidate), not by price or reviews. Hourly billing lets you test a server for cents before
   moving.
6. **Keep a spare in another network.** A second server with a different network owner: the list
   changes, and a network that works today can be frozen tomorrow.
7. **Re-check** every week or two: `scan --quick` takes a few minutes.

Short connections also pass, because the packet counter is per connection. But ~8 packets on
mobile is too small to build a reliable link on.

## How it was measured

Raw anonymized runs from November 2026: [`data/2026-11`](data/2026-11).

- Each point: one connection, 256 KB must arrive. Targets and our results are in
  [`targets.tsv`](targets.tsv): columns `home_ru` (wired home ISP) and `mobile_ru` (Beeline LTE),
  2026-11-05/06.
- Control: the same list downloads from the EU; points that failed there are excluded.
- The `abroad` column of `targets.tsv`: the same list from Finland, 2026-11-25. `NONE` = failed
  there too (four points), `DEAD-301:<date>` = the file is gone and the server redirects (the
  HostNamaste file in Canada, found 2026-11-27). Such points are left out of the comparison with
  abroad and of the 15-network result.
- The mechanics (packets, not bytes; per-connection counter; no RST) come from packet captures on a
  server in a frozen network.
- Limits: a provider's test files may sit in another subnet than its VPS. A network with a single
  failed point may just have a dead test server. Other operators and regions may differ.

## Tests

`bash tests/run.sh` checks the script offline against a local bench, `tests/fake-freeze.py`, which
imitates every stage (a closed port, a silent TLS port, a stalled body, an error page and so on),
and checks that version 1 result files still give the same summary.
