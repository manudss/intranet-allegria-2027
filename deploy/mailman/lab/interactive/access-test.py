import base64
from datetime import datetime, timedelta, timezone
import hashlib
from http.client import HTTPConnection
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
import unittest

from access import from_env


class TestAccess(unittest.TestCase):
    def test_hosted_access_fails_closed_and_expires(self):
        now = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)
        hostname = 'alegria-mailman-pr97.onrender.com'
        password = secrets.token_urlsafe(48).encode()
        env = {
            'RENDER': 'true',
            'ALEGRIA_REHEARSAL_HOST': hostname,
            'RENDER_EXTERNAL_HOSTNAME': hostname,
            'ALEGRIA_REHEARSAL_VERIFIER': hashlib.sha256(password).hexdigest(),
            'ALEGRIA_REHEARSAL_EXPIRES_UTC': '2026-12-24T14:00:00Z',
        }
        self.assertIsNone(from_env({}, now))
        with self.assertRaises(ValueError):
            from_env({'RENDER': 'true'}, now)
        with self.assertRaises(ValueError):
            from_env({**env, 'RENDER_EXTERNAL_HOSTNAME': 'lyam.onrender.com'}, now)
        with self.assertRaises(ValueError):
            from_env({**env, 'ALEGRIA_REHEARSAL_EXPIRES_UTC': '2026-12-24T17:00:00Z'}, now)
        access = from_env(env, now)
        header = 'Basic ' + base64.b64encode(b'recette:' + password).decode()
        self.assertTrue(access.allowed(hostname, 'https', header, now))
        self.assertFalse(access.allowed(hostname, 'https', None, now))
        self.assertFalse(access.allowed(hostname, 'https', 'Basic bad', now))
        self.assertFalse(access.allowed(hostname, 'http', header, now))
        self.assertFalse(access.allowed('lyam.onrender.com', 'https', header, now))
        self.assertFalse(access.allowed(hostname, 'https', header, now + timedelta(hours=2)))

    def test_http_denies_every_content_route_until_authorized(self):
        host = 'alegria-mailman-pr97-ci-1.onrender.com'
        password = secrets.token_urlsafe(48).encode()
        proof = 'Basic ' + base64.b64encode(b'recette:' + password).decode()
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        expiry = (datetime.now(timezone.utc) + timedelta(minutes=2)).strftime('%Y-%m-%dT%H:%M:%SZ')
        env = {**os.environ, 'PORT': str(port), 'RENDER': 'true',
               'RENDER_EXTERNAL_HOSTNAME': host, 'ALEGRIA_REHEARSAL_HOST': host,
               'ALEGRIA_REHEARSAL_VERIFIER': hashlib.sha256(password).hexdigest(),
               'ALEGRIA_REHEARSAL_EXPIRES_UTC': expiry,
               'ALEGRIA_REHEARSAL_FIXTURE_DIR': str(Path(__file__).parent)}
        with subprocess.Popen([sys.executable, str(Path(__file__).with_name('server.py'))], env=env) as server:
            def request(method, path, headers):
                conn = HTTPConnection('127.0.0.1', port, timeout=2)
                try:
                    conn.request(method, path, headers=headers)
                    response = conn.getresponse()
                    return response.status, response.read(), response.headers
                finally:
                    conn.close()

            def status(method, path, headers):
                return request(method, path, headers)[0]

            try:
                base = {'Host': host, 'X-Forwarded-Proto': 'https'}
                for _ in range(40):
                    try:
                        self.assertEqual(status('GET', '/healthz', base), 200)
                        break
                    except OSError:
                        time.sleep(.1)
                else:
                    self.fail('Hosted gate did not start')
                for route in ('/', '/app.js', '/style.css', '/api/rehearsal'):
                    code, body, headers = request('GET', route, base)
                    self.assertEqual((code, body), (401, b'{}'))
                    self.assertTrue(headers['WWW-Authenticate'].startswith('Basic '))
                authorized = {**base, 'Authorization': proof}
                run = {'Origin': 'https://' + host, 'X-Alegria-Fixture': 'run'}
                self.assertEqual(status('POST', '/api/rehearsal', {**base, **run}), 401)
                self.assertEqual(status('GET', '/', {**authorized, 'X-Forwarded-Proto': 'http'}), 401)
                self.assertEqual(status('GET', '/', {**authorized, 'Host': 'wrong.invalid'}), 401)
                self.assertEqual(status('GET', '/', authorized), 200)
                self.assertEqual(status('GET', '/3.1/system/versions', authorized), 404)
                self.assertEqual(status('POST', '/api/rehearsal', {**authorized, **run, 'Origin': 'https://wrong.invalid'}), 403)
                self.assertEqual(request('GET', '/api/rehearsal', authorized)[1], b'{"status": "ready", "checks": []}')
            finally:
                server.terminate()


if __name__ == '__main__':
    unittest.main()
