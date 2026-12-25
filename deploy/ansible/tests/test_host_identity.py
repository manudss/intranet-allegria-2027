import base64
import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from host_identity import known_hosts

RAW = b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20' + bytes(range(32))
KEY = 'ssh-ed25519 ' + base64.b64encode(RAW).decode()
FPR = 'SHA256:' + base64.b64encode(hashlib.sha256(RAW).digest()).decode().rstrip('=')
SETTINGS = dict(host='127.0.0.1', port=24222, task_id=42, challenge='a'*64, fingerprint=FPR)
RECORD = {'host': SETTINGS['host'], 'task_id': 42, 'challenge': 'a'*64, 'key': KEY}


class TestIdentity(unittest.TestCase):
    def test_pin_content(self):
        self.assertEqual(known_hosts(RECORD, **SETTINGS), '[127.0.0.1]:24222 ' + KEY + '\n')
        self.assertEqual(known_hosts(RECORD, **{**SETTINGS, 'port': 22}), '127.0.0.1 ' + KEY + '\n')

    def test_old_target_or_key_fails_closed(self):
        for changed in ({'task_id': 41}, {'challenge': 'b'*64}, {'host': 'other.invalid'},
                        {'key': KEY + '\n'}, {'key': 'ssh-ed25519 ' + 'A'*68}, {'other': 9}):
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                known_hosts({**RECORD, **changed}, **SETTINGS)
        with self.assertRaises(ValueError):
            known_hosts(RECORD, **{**SETTINGS, 'fingerprint': 'SHA256:' + 'a'*43})
