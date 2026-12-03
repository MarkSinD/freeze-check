#!/usr/bin/env python3
"""Local test bench for freeze-check: one fake target for every stage.

    python3 tests/fake-freeze.py --targets /tmp/fake-targets.tsv

Starts on 127.0.0.1 and writes a targets file for FREEZE_TARGETS. The brand column says what the
script should report, e.g. "expect:body" or "expect:ok+FLAKY". Runs until killed (or --seconds).

  /ok        200, 300 KB, ignores Range: the script cuts it at 256 KB        -> ok
  /range     206, honours Range                                              -> ok
  /small     200, a whole 10 KB file                                         -> ok
  /slow      100 KB, then silence                                            -> ok (SLOW)
  /body      headers and 16 KB of a 300 KB body, then silence: the freeze   -> body (FROZEN)
  /empty     headers of a 300 KB body, then silence                          -> body (NONE)
  /forbidden 403                                                             -> http
  /moved     301 with a 162-byte page, like the dead HostNamaste file       -> http
  /noreply   reads the request, never answers                                -> noreply
  /flaky     first request: no answer; later requests: ok   -> FLAKY (columns of the first try: noreply)
  /zero-complete  200 with a complete, empty body                             -> empty (NONE)
  /cut-large 200 of 200 000 bytes, closes after 100 000                       -> ok (SLOW, curl rc 18)
  /echo-ru, /echo-foreign, /echo-v6, /echo-junk   fake "what is my IP" answers (documentation addresses)
  /whoami-ru, -foreign, -v6, -nocc, -lower, -junk  fake ident.me/json answers: a JSON with ip and cc
  /_requests, /_requests/clear     every request the bench saw (path and headers), and a reset
  /ipinfo/country, /ipinfo/org, /ipinfo/<address>/country   fake ipinfo.io for the route check
  silent TCP port, asked over https: accepts, never answers TLS   -> tcp_or_tls (curl 8 cannot tell)
  garbage TLS port: answers a TLS hello with plain text            -> tls (curl rc 35)
  /error-then-partial  403, then 100 000 of 100 010 bytes          -> check-targets: PARTIAL
  closed port                                                                -> tcp
  nonexistent.invalid                                                        -> dns

Standard library only. Nothing leaves the machine except the DNS query for nonexistent.invalid.
"""
import argparse
import http.server
import socket
import socketserver
import threading
import time

KB = 1024
HANG = 60          # seconds a stalled answer stays open (curl gives up after ~6 s of silence)
hits = {}
reqlog = []        # every request the bench saw, for tests that check what the script sends
lock = threading.Lock()


def blob(n):
    return (b"freeze-check test data " * (n // 23 + 1))[:n]


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def head(self, code, length, extra=()):
        self.send_response(code)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(length))
        self.send_header("Connection", "close")
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()

    def text(self, s):
        b = s.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(b)

    def stall(self):
        try:
            self.wfile.flush()
        except OSError:
            return
        time.sleep(HANG)
        self.close_connection = True

    def do_GET(self):
        p = self.path.split("?")[0]
        if not p.startswith("/_requests"):
            with lock:
                reqlog.append(f"GET {self.path} | " + "; ".join(f"{k}: {v}" for k, v in self.headers.items()))
        with lock:
            hits[p] = hits.get(p, 0) + 1
            n = hits[p]
        try:
            if p == "/ok":
                self.head(200, 300 * KB); self.wfile.write(blob(300 * KB))
            elif p == "/range":
                rng = self.headers.get("Range", "")
                end = 300 * KB - 1
                if rng.startswith("bytes=0-"):
                    end = min(end, int(rng.split("-")[1] or end))
                self.head(206, end + 1, [("Content-Range", f"bytes 0-{end}/{300 * KB}")])
                self.wfile.write(blob(end + 1))
            elif p == "/small":
                self.head(200, 10 * KB); self.wfile.write(blob(10 * KB))
            elif p == "/slow-first":
                time.sleep(4)
                self.head(200, 300 * KB); self.wfile.write(blob(300 * KB))
            elif p == "/slow":
                self.head(200, 300 * KB); self.wfile.write(blob(100 * KB)); self.stall()
            elif p == "/body":
                self.head(200, 300 * KB); self.wfile.write(blob(16 * KB)); self.stall()
            elif p == "/empty":
                self.head(200, 300 * KB); self.stall()
            elif p == "/forbidden":
                body = b"<html><body>403 Forbidden</body></html>\n"
                self.head(403, len(body)); self.wfile.write(body)
            elif p == "/moved":
                body = (b"<html>\r\n<head><title>301 Moved Permanently</title></head>\r\n<body>\r\n"
                        b"<center><h1>301 Moved Permanently</h1></center>\r\n<hr><center>nginx</center>\r\n"
                        b"</body>\r\n</html>\r\n")
                body = body[:162].ljust(162, b" ")
                self.head(301, len(body), [("Location", "http://127.0.0.1/")]); self.wfile.write(body)
            elif p == "/noreply":
                self.stall()
            elif p == "/flaky":
                if n == 1:
                    self.stall()
                else:
                    self.head(200, 300 * KB); self.wfile.write(blob(300 * KB))
            elif p == "/error-then-partial":
                # first a 403, then never the whole file: no attempt proves the file is intact
                if n == 1:
                    self.head(403, 1); self.wfile.write(b"x")
                else:
                    self.head(200, 100_010); self.wfile.write(blob(100_000)); self.close_connection = True
            elif p == "/zero-complete":
                self.head(200, 0)
            elif p == "/cut-large":
                self.head(200, 200_000); self.wfile.write(blob(100_000)); self.close_connection = True
            elif p == "/_requests":
                with lock:
                    log = "\n".join(reqlog) + "\n"
                self.text(log)
            elif p == "/_requests/clear":
                with lock:
                    reqlog.clear()
                self.text("ok\n")
            elif p.startswith("/whoami-"):
                # fake ident.me/json; documentation-range addresses, never real ones
                body = {
                    "/whoami-ru": '{"ip":"198.51.100.7","aso":"Test Net","asn":64496,"continent":"EU","cc":"RU","country":"Russia","city":"Testgrad"}',
                    "/whoami-foreign": '{"ip":"203.0.113.9","aso":"Test Net","asn":64497,"continent":"EU","cc":"FI","country":"Finland","city":"Testby"}',
                    "/whoami-v6": '{"ip":"2001:db8::1","aso":"Test Net","asn":64497,"continent":"EU","cc":"FI","country":"Finland"}',
                    "/whoami-nocc": '{"ip":"198.51.100.7","country":"Russia"}',
                    "/whoami-lower": '{"ip":"198.51.100.7","cc":"ru"}',
                    "/whoami-junk": "face",
                }.get(p, "")
                self.text(body)
            elif p.startswith("/echo-"):
                # fake "what is my IP" services; documentation-range addresses, never real ones
                body = {"/echo-ru": "198.51.100.7\n", "/echo-foreign": "203.0.113.9\n",
                        "/echo-v6": "2001:db8::1\n", "/echo-junk": "face\n"}.get(p, "")
                self.text(body)
            elif p == "/trace":
                self.text("fl=1\nh=www.cloudflare.com\nloc=RU\n")
            elif p.startswith("/ipinfo/"):
                # fake ipinfo.io: /country, /org and /<address>/country
                rest = p[len("/ipinfo/"):]
                if rest == "country":
                    self.text("RU\n")
                elif rest == "org":
                    self.text("AS64496 Test Net PJSC\n")
                elif rest.endswith("/country"):
                    self.text("RU\n" if rest.split("/")[0] == "198.51.100.7" else "FI\n")
                else:
                    self.head(404, 0)
            else:
                self.head(404, 0)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def silent_tcp():
    """Accepts connections and never sends a byte: TLS cannot finish."""
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen(16)
    held = []

    def loop():
        while True:
            c, _ = s.accept()
            held.append(c)          # keep it open, say nothing
    threading.Thread(target=loop, daemon=True).start()
    return s.getsockname()[1]


def garbage_tls():
    """Accepts connections and answers a TLS hello with plain text: TLS fails with an error."""
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen(16)

    def loop():
        while True:
            c, _ = s.accept()
            try:
                c.recv(4096)
                c.sendall(b"HTTP/1.0 400 Bad Request\r\nContent-Length: 0\r\n\r\n")
            except OSError:
                pass
            c.close()
    threading.Thread(target=loop, daemon=True).start()
    return s.getsockname()[1]


def closed_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--targets", required=True, help="where to write the targets file")
    ap.add_argument("--seconds", type=int, default=0, help="stop after this many seconds (0 = never)")
    ap.add_argument("--scenario-targets", help="also write the 14-point app scenario here")
    ap.add_argument("--info", help="write the bench address and ports here as JSON")
    a = ap.parse_args()

    srv = Server(("127.0.0.1", 0), Handler)
    hp = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    tp, gp, cp = silent_tcp(), garbage_tls(), closed_port()
    base = f"http://127.0.0.1:{hp}"
    rows = [
        ("AS64500", "Test OK", "expect:ok", f"{base}/ok"),
        ("AS64500", "Test OK", "expect:ok", f"{base}/range"),
        ("AS64500", "Test OK", "expect:ok", f"{base}/small"),
        ("AS64501", "Test slow", "expect:ok+SLOW", f"{base}/slow"),
        ("AS24940", "Test frozen (Hetzner ASN)", "expect:body", f"{base}/body"),
        ("AS64502", "Test frozen", "expect:body", f"{base}/empty"),
        ("AS64503", "Test forbidden", "expect:http", f"{base}/forbidden"),
        ("AS64503", "Test forbidden", "expect:http", f"{base}/moved"),
        ("AS64504", "Test silent", "expect:noreply", f"{base}/noreply"),
        ("AS64505", "Test flaky", "expect:noreply+FLAKY", f"{base}/flaky"),
        ("AS64509", "Test empty file", "expect:empty+NONE", f"{base}/zero-complete"),
        ("AS64510", "Test cut file", "expect:ok+SLOW", f"{base}/cut-large"),
        ("AS64506", "Test TLS silent", "expect:tcp_or_tls", f"https://127.0.0.1:{tp}/100.mb"),
        ("AS64511", "Test TLS error", "expect:tls", f"https://127.0.0.1:{gp}/100.mb"),
        ("AS64507", "Test closed", "expect:tcp", f"http://127.0.0.1:{cp}/100.mb"),
        ("AS64508", "Test DNS", "expect:dns", "https://nonexistent.invalid/100.mb"),
    ]
    with open(a.targets, "w", encoding="utf-8", newline="\n") as f:
        f.write("# freeze-check test bench (tests/fake-freeze.py); brand = expected stage\n")
        f.write("asn\towner\tbrand\tcountry\turl\thome_ru\tmobile_ru\n")
        for asn, owner, brand, url in rows:
            f.write(f"{asn}\t{owner}\t{brand}\tLocal\t{url}\t-\t-\n")
    if a.scenario_targets:
        # the 14-point scenario of the app (docs: tasks/freeze-check-app/specs/scenario.md)
        sc = [
            ("AS16276", "OVH SAS", f"{base}/slow-first"),
            ("AS16276", "OVH SAS", f"{base}/ok?p2"),
            ("AS16276", "OVH SAS", f"{base}/body"),
            ("AS24940", "Hetzner Online GmbH", f"https://127.0.0.1:{tp}/100.mb"),
            ("AS24940", "Hetzner Online GmbH", f"{base}/noreply"),
            ("AS64500", "Test Net A", f"{base}/range"),
            ("AS64500", "Test Net A", f"{base}/small"),
            ("AS64500", "Test Net A", f"{base}/flaky"),
            ("AS64501", "Test Net B", f"{base}/moved"),
            ("AS64501", "Test Net B", f"http://127.0.0.1:{cp}/100.mb"),
            ("AS64501", "Test Net B", f"{base}/ok?p11"),
            ("AS64502", "Test Net C", f"{base}/slow"),
            ("AS64502", "Test Net C", f"{base}/zero-complete"),
            ("AS64502", "Test Net C", f"{base}/ok?p14"),
        ]
        with open(a.scenario_targets, "w", encoding="utf-8", newline="\n") as f:
            f.write("# freeze-check app scenario on the test bench (tests/fake-freeze.py)\n")
            f.write("asn\towner\tbrand\tcountry\turl\thome_ru\tmobile_ru\n")
            for asn, owner, url in sc:
                f.write(f"{asn}\t{owner}\tScenario\tLocal\t{url}\t-\t-\n")
    if a.info:
        import json
        import os
        tmp = a.info + ".part"
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"base": base, "targets": os.path.abspath(a.targets),
                       "scenario": os.path.abspath(a.scenario_targets) if a.scenario_targets else "",
                       "silent": tp, "closed": cp}, f)
        os.replace(tmp, a.info)
    print(f"fake-freeze: http 127.0.0.1:{hp}, silent tcp {tp}, garbage tls {gp}, closed {cp}; targets in {a.targets}", flush=True)
    t0 = time.time()
    while not a.seconds or time.time() - t0 < a.seconds:
        time.sleep(1)


if __name__ == "__main__":
    main()
