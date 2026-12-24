"""One synthetic replay per private lab process. No public Core, REST or SMTP."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import sys
import threading

HOST = '127.0.0.1'
PORT = int(os.environ.get('ALEGRIA_REHEARSAL_UI_PORT', '18080'))
FIXTURES = Path(os.environ['ALEGRIA_REHEARSAL_FIXTURE_DIR']).resolve()
HERE = Path(__file__).resolve().parent
STATE_LOCK = threading.Lock()
STATE = {'status': 'ready', 'checks': []}
CHECKS = (
    ('fournisseur inactif, base sans registre et aucune liste',
     'Désactivé par défaut : pas de registre et pas de liste.'),
    ('blank Core rebuilds from the intranet',
     'La liste est reconstruite après redémarrage sur un Mailman vide.'),
    ('destinataire ajouté observé dans la capture, retiré absent du roster et de la capture',
     'Le destinataire fictif ajouté reçoit le témoin local ; après retrait, il ne le reçoit plus.'),
)


def replay():
    try:
        run = subprocess.run([sys.executable, str(FIXTURES/'run-loopback.py')],
                             cwd=FIXTURES, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, timeout=135, check=False)
        ok = run.returncode == 0 and all(marker in run.stdout for marker, _ in CHECKS)
    except (OSError, subprocess.TimeoutExpired):
        ok = False
    with STATE_LOCK:
        STATE['status'] = 'passed' if ok else 'failed'
        STATE['checks'] = [label for _, label in CHECKS] if ok else []
    # Never send logs, process arguments, passwords or captured content to an HTTP client.
    print('Fixture replay passed.' if ok else 'Fixture replay failed.', flush=True)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def send(self, status, body, content_type='application/json; charset=utf-8'):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/api/rehearsal':
            with STATE_LOCK:
                body = json.dumps(STATE).encode()
            self.send(200, body)
            return
        files = {'/': ('index.html', 'text/html'), '/app.js': ('app.js', 'text/javascript'),
                 '/style.css': ('style.css', 'text/css')}
        if self.path not in files:
            self.send(404, b'{}')
            return
        file, kind = files[self.path]
        self.send(200, (HERE/file).read_bytes(), kind+'; charset=utf-8')

    def do_POST(self):
        if self.path != '/api/rehearsal':
            self.send(404, b'{}')
            return
        # No parameters, arbitrary targets or external SMTP. Unprepared public ingress is refused.
        local_host = f'{HOST}:{PORT}'
        local_origin = 'http://' + local_host
        if (self.headers.get('Host') != local_host or self.headers.get('Origin') != local_origin
                or self.headers.get('Transfer-Encoding') or self.headers.get('Content-Length') != '0'
                or self.headers.get('X-Alegria-Fixture') != 'run'):
            self.send(403, b'{}')
            return
        with STATE_LOCK:
            conflict = STATE['status'] != 'ready'
            if not conflict:
                STATE['status'] = 'running'
        if conflict:
            self.send(409, b'{}')
            return
        threading.Thread(target=replay, daemon=True).start()
        self.send(202, b'{}')


if __name__ == '__main__':
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
