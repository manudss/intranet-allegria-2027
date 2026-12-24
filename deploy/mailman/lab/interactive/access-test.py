import base64
from datetime import datetime, timedelta, timezone
import hashlib
import secrets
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


if __name__ == '__main__':
    unittest.main()
