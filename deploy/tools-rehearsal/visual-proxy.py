#!/usr/bin/env python3
"""Local, read-only visual preview proxy for an already-isolated rehearsal origin."""
import argparse
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ssl

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--host', required=True)
p.add_argument('--frontend', type=int, required=True)
p.add_argument('--backend', type=int, required=True)
p.add_argument('--cert', required=True)
p.add_argument('--key', required=True)
a = p.parse_args()
assert a.host.endswith('.suite-rehearsal.invalid')
assert all(1024 < n < 65536 for n in (a.frontend, a.backend))


class Preview(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'

    def do_GET(self):
        conn = http.client.HTTPConnection('127.0.0.1', a.backend, timeout=10)
        try:
            conn.request('GET', self.path, headers={'Host': a.host, 'X-Forwarded-Proto': 'https'})
            res = conn.getresponse()
            body = res.read(16 * 1024 * 1024)
            self.send_response(res.status)
            for key, val in res.getheaders():
                if key.lower() not in {'content-length', 'connection', 'transfer-encoding'}:
                    self.send_header(key, val)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (OSError, http.client.HTTPException):
            self.send_error(502)
        finally:
            conn.close()

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(('127.0.0.1', a.frontend), Preview)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(a.cert, a.key)
server.socket = ctx.wrap_socket(server.socket, server_side=True)
server.serve_forever()
