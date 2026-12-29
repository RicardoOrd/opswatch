#!/usr/bin/env python3
"""Servidor de las pruebas: responde con las cabeceras que recibe, una por línea. Lo usa checks/proxy.sh como «aplicación» detrás de
un Caddy aparte, para ver qué le llega (por ejemplo, el X-Forwarded-For). Uso: echo-headers.py <puerto>"""
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = "".join(f"{name}: {value}\n" for name, value in self.headers.items()).encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


HTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
