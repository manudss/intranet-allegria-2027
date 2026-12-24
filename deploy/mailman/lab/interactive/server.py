"""One synthetic replay per private lab process. No public Core, REST or SMTP."""
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import threading

from access import from_env

HOST = '127.0.0.1'
PORT = int(os.environ.get('ALEGRIA_REHEARSAL_UI_PORT', '18080'))
FIXTURES = Path(os.environ['ALEGRIA_REHEARSAL_FIXTURE_DIR']).resolve()
HERE = Path(__file__).resolve().parent
ACCESS = from_env(os.environ, datetime.now(timezone.utc))
if ACCESS:
    PORT = int(os.environ.get('PORT', '10000'))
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
        child_env = {key: os.environ[key] for key in ('PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ',
                     'PYTHONDONTWRITEBYTECODE', 'ALEGRIA_REHEARSAL_SOURCE_LAB',
                     'ALEGRIA_REHEARSAL_PG_BIN', 'ALEGRIA_COMPACT_REHEARSAL', 'MALLOC_ARENA_MAX',
                     'NODE_OPTIONS') if key in os.environ}
        run = subprocess.run([sys.executable, str(FIXTURES/'run-loopback.py')],
                             cwd=FIXTURES, env=child_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, timeout=135, check=False)
        ok = run.returncode == 0 and all(marker in run.stdout for marker, _ in CHECKS)
        if not ok and ACCESS is None and os.environ.get('ALEGRIA_REHEARSAL_CI_DIAGNOSTICS') == '1':
            # Never log generated Core credentials in the public CI output.
            safe_classes = ('AssertionError', 'RuntimeError', 'PermissionError', 'OSError', 'TimeoutExpired', 'TypeError', 'AggregateError', 'CalledProcessError', 'QueryFailedError',
                            'FileNotFoundError', 'Error')
            for line in run.stdout.splitlines():
                if line.startswith(('Fixture checkpoint: ', 'Fixture probe failure: ')):
                    print(line[:140], flush=True)
                elif line.lstrip().startswith(('at run (', 'at async run (')):
                    print(line.split(')', 1)[0] + ')', flush=True)
                elif line.lstrip().startswith('File "'):
                    print(line.split(', in ')[0], flush=True)
                elif any(line.startswith(item + ':') or line.startswith(item + ' [') for item in safe_classes):
                    message = line.split()[0].rstrip(':')
                    status = re.match(r'Error: Unexpected Mailman Core status: ([1-5][0-9]{2})$', line)
                    if status:
                        message += ': Mailman HTTP ' + status.group(1)
                    for hint in ('Read-only file system', 'did not stop', 'did not become ready',
                                 'Address already in use', 'Mailman Core request failed',
                                 'Permission denied', 'No such file or directory'):
                        if hint in line:
                            message += ': ' + hint
                    print(message, flush=True)
            print(f'Fixture child exit status {run.returncode}', flush=True)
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
        if status == 401:
            self.send_header('WWW-Authenticate', 'Basic realm="Alegria recette temporaire", charset="UTF-8"')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def access_ok(self):
        if ACCESS is None:
            return True
        if ACCESS.allowed(self.headers.get('Host'), self.headers.get('X-Forwarded-Proto'),
                          self.headers.get('Authorization'), datetime.now(timezone.utc)):
            return True
        self.send(401, b'{}')
        return False

    def do_GET(self):
        if self.path == '/healthz' and ACCESS:
            available = (self.headers.get('Host') == ACCESS.hostname and
                         datetime.now(timezone.utc) < ACCESS.expires)
            self.send(200 if available else 404, b'{}')
            return
        if not self.access_ok():
            return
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
        if not self.access_ok():
            return
        if self.path != '/api/rehearsal':
            self.send(404, b'{}')
            return
        # No parameters, arbitrary targets or external SMTP. Unprepared public ingress is refused.
        browser_host = ACCESS.hostname if ACCESS else f'{HOST}:{PORT}'
        browser_origin = ('https://' if ACCESS else 'http://') + browser_host
        if (self.headers.get('Host') != browser_host or self.headers.get('Origin') != browser_origin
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
    # This is the only hosted listener. Mailman, PostgreSQL, LMTP and SMTP stay loopback.
    ThreadingHTTPServer(('0.0.0.0' if ACCESS else HOST, PORT), Handler).serve_forever()
