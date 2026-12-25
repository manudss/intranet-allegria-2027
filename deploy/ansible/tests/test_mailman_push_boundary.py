"""Keep Mailman-only pushes away from the two legacy data/preview workflows."""

import fnmatch
import unittest
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[3]
MAILMAN = '.github/workflows/alegria-mailman-vps.yml'
WORKFLOWS = ('neon-db.yml', 'pr-previews.yml')


class PreviewTriggers(unittest.TestCase):
    def test_mailman_push_cannot_trigger_legacy_mutations_by_itself(self):
        for name in WORKFLOWS:
            with self.subTest(workflow=name):
                source = yaml.safe_load((REPO / '.github' / 'workflows' / name).read_text())
                events = source.get(True, source.get('on'))
                push = events['push']
                self.assertEqual(push['branches'], ['main'])
                ignored = push['paths-ignore']
                self.assertIn(MAILMAN, ignored)
                self.assertEqual(ignored.count(MAILMAN), 1)
                def triggers(paths):
                    return any(not any(fnmatch.fnmatchcase(p, pattern) for pattern in ignored) for p in paths)
                self.assertFalse(triggers([MAILMAN]))
                self.assertFalse(triggers([MAILMAN, 'deploy/ansible/bootstrap-mailman-host.yml']))
                self.assertTrue(triggers([MAILMAN, 'api/src/index.ts']))
                self.assertTrue(triggers(['shared/src/index.ts']))
                for event, filters in events.items():
                    if event != 'push':
                        self.assertNotIn(MAILMAN, repr(filters))
