#!/usr/bin/env python3
"""Onda: finto Onda per la prova dell'immagine dei mini PC: registra le richieste e risponde 503 (Onda non pronto)."""
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

port, log = int(sys.argv[1]), sys.argv[2]


class H(BaseHTTPRequestHandler):
    def _any(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n)[:400] if n else b""
        with open(log, "a") as f:
            f.write(f"{self.command} {self.path} {body.decode(errors='replace')}\n")
        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"error": "finto Onda"}')

    do_GET = do_POST = do_PUT = _any

    def log_message(self, *a):
        pass


ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
