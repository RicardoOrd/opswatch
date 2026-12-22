#!/usr/bin/env python3
"""Servidor mínimo para deploy/test/checks/backup.sh (OW-058).

Hace de Healthchecks.io: contesta 200 a cualquier petición y apunta una línea por petición en el fichero de registro,
"<MÉTODO> <ruta> <cuerpo>" (el cuerpo, sin saltos de línea). Lo que cuelga de /mirror/ lo sirve como un fichero de basura:
sirve para probar que install-tools.sh no instala nada si la suma de lo descargado no coincide con la fijada.

    ping-server.py <registro> <fichero donde escribir el puerto>
"""
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LOG, PORT_FILE = sys.argv[1], sys.argv[2]
LOCK = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def _handle(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length).decode("utf-8", "replace") if length else ""
        line = f"{self.command} {self.path} {' '.join(body.split())}".rstrip()
        with LOCK, open(LOG, "a", encoding="utf-8") as log:
            log.write(line + "\n")
        payload = b"x" * 4096 if self.path.startswith("/mirror/") else b"OK"
        self.send_response(200)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    do_GET = do_POST = do_HEAD = do_PUT = _handle

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
with open(PORT_FILE, "w", encoding="utf-8") as port_file:
    port_file.write(str(server.server_address[1]))
server.serve_forever()
