#!/usr/bin/env python3
"""Reverse proxy for the LOLER portal preview.

Why this exists
---------------
Next.js refuses to listen on port 5060. `get-reserved-port.ts` in the Next
source carries the WHATWG fetch port-blocking list, and 5060 is on it
("reserved for sip"). `next start -p 5060` exits immediately with:

    Bad port: "5060" is reserved for sip

The sandbox, however, only exposes port 5060. So the app listens on 3100 and
this proxy owns 5060.

What it adds over a plain pass-through
--------------------------------------
Two things the sandbox's preview edge requires, neither of which Next sends:

  1. A full no-cache header set on every response. Without it the edge keeps
     serving the previous build after a rebuild.
  2. Framing headers. Next sends `X-Frame-Options: DENY` (set in
     next.config.mjs as a real security header). That is correct for
     production, but it makes the preview unviewable in the sandbox's iframe,
     so the proxy replaces it. The production value is left alone in
     next.config.mjs; this relaxation lives only in the dev proxy.

It forwards everything else untouched: method, path, query, request headers
and body, response status, response headers and body. Cookies, redirects and
Server Action POSTs all pass through, which is what makes the login flow and
every form on the site work behind it.
"""

import argparse
import http.client
import http.server
import sys

HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
}

NO_CACHE = [
    ("Cache-Control", "no-cache, no-store, must-revalidate"),
    ("Pragma", "no-cache"),
    ("Expires", "0"),
]

# Headers the proxy replaces rather than forwards.
REPLACED = {"x-frame-options", "content-security-policy"}


class ProxyHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    upstream_host = "127.0.0.1"
    upstream_port = 3100

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # -- request path ------------------------------------------------------
    def _proxy(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None

        headers = {}
        for key, value in self.headers.items():
            low = key.lower()
            if low in HOP_BY_HOP or low == "host":
                continue
            if low == "accept-encoding":
                # Ask for identity so Content-Length stays truthful; the
                # sandbox edge compresses towards the browser anyway.
                continue
            headers[key] = value
        headers["Host"] = f"{self.upstream_host}:{self.upstream_port}"
        headers["X-Forwarded-For"] = self.client_address[0]
        headers["X-Forwarded-Proto"] = "http"
        headers["X-Forwarded-Host"] = self.headers.get("Host", "localhost:5060")
        # Next needs to see the port the browser actually used to build any
        # absolute URL it puts in a redirect.
        headers["X-Forwarded-Port"] = "5060"
        if body is not None:
            headers["Content-Length"] = str(len(body))

        conn = http.client.HTTPConnection(
            self.upstream_host, self.upstream_port, timeout=120
        )
        try:
            conn.request(self.command, self.path, body=body, headers=headers)
            resp = conn.getresponse()
            payload = resp.read()
        except Exception as exc:  # upstream down or crashed
            self.send_response(502)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            message = f"upstream error: {exc}\n".encode()
            self.send_header("Content-Length", str(len(message)))
            for key, value in NO_CACHE:
                self.send_header(key, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(message)
            return
        finally:
            conn.close()

        # -- response ------------------------------------------------------
        self.send_response(resp.status, resp.reason)

        set_cookies = resp.headers.get_all("Set-Cookie") or []
        for key, value in resp.getheaders():
            low = key.lower()
            if low in HOP_BY_HOP or low == "content-length":
                continue
            if low in REPLACED:
                continue
            if low == "set-cookie":
                continue  # re-emitted below, preserving multiples
            self.send_header(key, value)

        for cookie in set_cookies:
            self.send_header("Set-Cookie", cookie)

        # Preview-only framing relaxation.
        self.send_header("X-Frame-Options", "ALLOWALL")
        self.send_header("Content-Security-Policy", "frame-ancestors *")
        for key, value in NO_CACHE:
            self.send_header(key, value)

        # 204/304 must not carry a body or Content-Length.
        if resp.status in (204, 304):
            self.end_headers()
            return

        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    # Every method routes through the same pass-through.
    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = _proxy


def main():
    parser = argparse.ArgumentParser(description="LOLER portal preview proxy")
    parser.add_argument("--port", type=int, default=5060)
    parser.add_argument("--bind", default="0.0.0.0")
    parser.add_argument("--upstream-port", type=int, default=3100)
    parser.add_argument("--upstream-host", default="127.0.0.1")
    args = parser.parse_args()

    ProxyHandler.upstream_host = args.upstream_host
    ProxyHandler.upstream_port = args.upstream_port

    http.server.ThreadingHTTPServer.allow_reuse_address = True
    server = http.server.ThreadingHTTPServer((args.bind, args.port), ProxyHandler)
    print(
        f"proxy: :{args.port} -> {args.upstream_host}:{args.upstream_port}",
        flush=True,
    )
    server.serve_forever()


if __name__ == "__main__":
    main()
