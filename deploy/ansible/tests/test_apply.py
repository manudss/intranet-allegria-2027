import sys
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import apply

OLD = {name: {'image': 'alegria-ci.invalid/fixture-http:' + 'a'*64, 'port': 19100 + i}
       for i, name in enumerate(('site', 'intranet', 'mobile'))}


class TestCatalog(unittest.TestCase):
    def test_fresh(self):
        self.assertIs(apply.validate(OLD, True), OLD)
        self.assertTrue(apply.transition(None, OLD, 'fresh'))
        with self.assertRaisesRegex(ValueError, 'replay'):
            apply.transition(OLD, OLD, 'fresh')

    def test_add_one_service(self):
        new = {**OLD, 'sample': {**OLD['site'], 'port': 19103}}
        self.assertTrue(apply.transition(OLD, new, 'service'))
        self.assertFalse(apply.transition(new, new, 'service'))
        with self.assertRaises(ValueError):
            apply.transition(new, OLD, 'service')

    def test_interface_only(self):
        new = deepcopy(OLD)
        new['site']['image'] = 'alegria-ci.invalid/fixture-http:' + 'b'*64
        self.assertTrue(apply.transition(OLD, new, 'interfaces'))
        new['site']['port'] = 19105
        with self.assertRaises(ValueError):
            apply.transition(OLD, new, 'interfaces')

    def test_invalid_catalogs(self):
        for entry in ({'port': '8080'}, {'port': 22}, {'port': 19101}, {'extra': True},
                      {'image': 'busybox:latest'}, {'image': 'missing.invalid/x@sha256:'+'a'*64}):
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                apply.validate({**OLD, 'site': {**OLD['site'], **entry}}, True)
        with self.assertRaises(ValueError):
            apply.validate(OLD, False)

    def test_only_loopback_and_no_builds(self):
        content = apply.compose(OLD)
        self.assertEqual(set(content['networks']), {'net-site', 'net-intranet', 'net-mobile'})
        for name, service in content['services'].items():
            self.assertEqual(service['networks'], [f'net-{name}'])
            self.assertEqual(service['pull_policy'], 'never')
            self.assertTrue(service['ports'][0].startswith('127.0.0.1:'))
            self.assertTrue(service['read_only'])
            self.assertNotIn('volumes', service)
            self.assertNotIn('build', service)

    def test_state_write_replaces_previous(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory) / 'state.json'
            apply.save(state, {'one': 1})
            apply.save(state, {'two': 2})
            self.assertEqual(state.read_text(), '{"two": 2}')
            self.assertEqual(state.stat().st_mode & 0o777, 0o600)
