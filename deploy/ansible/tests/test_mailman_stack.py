import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

source = Path(__file__).resolve().parents[1] / 'mailman' / 'apply.py'
spec = importlib.util.spec_from_file_location('mailman_stack', source)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
IMAGE = 'sha256:' + 'a' * 64
PREVIOUS = 'sha256:' + 'b' * 64
REV = 'c' * 40


class MailmanStack(unittest.TestCase):
    def test_only_exact_target_and_no_caller_addresses_or_paths(self):
        valid = {'protocol': 'mailman-fixture-v1', 'action': 'plan', 'image': IMAGE, 'revision': REV}
        self.assertEqual(mod.request(json.dumps(valid))['image'], IMAGE)
        for item in ({}, {'protocol': 'mailman-fixture-v1', 'action': 'test', 'email': 'x@example.com'},
                     dict(valid, image='ghcr.io/manudss/alegria-mailman:tag'), dict(valid, root='/tmp'),
                     dict(valid, image='ghcr.io/unrelated/image@' + IMAGE), dict(valid, protocol='other')):
            with self.subTest(item=item), self.assertRaises(ValueError):
                mod.request(json.dumps(item))

    def test_render_has_no_listener_outside_the_private_runtime(self):
        compose = mod.render(IMAGE)
        core = compose['services']['core']
        self.assertEqual(core['network_mode'], 'none')
        self.assertEqual(core['volumes'], ['state:/var/lib/alegria-mailman'])
        self.assertEqual(compose['volumes']['state']['name'], 'alegria-mailman-fixture_state')
        self.assertEqual(core['cap_drop'], ['ALL'])
        self.assertEqual(core['pull_policy'], 'never')
        self.assertEqual(core['user'], '12021:12021')
        self.assertTrue(core['read_only'])
        self.assertTrue({'ports', 'env_file', 'build', 'privileged', 'secrets', 'command'}.isdisjoint(core))

    def test_failed_candidate_replays_only_previous_runtime(self):
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            previous = root / 'active.json'
            previous.write_text(json.dumps(mod.render(PREVIOUS)))
            with (patch.object(mod, 'ROOT', root), patch.object(mod, 'installed', return_value=PREVIOUS),
                  patch.object(mod, 'preflight'), patch.object(mod, 'ownership'), patch.object(mod, 'validate_image'),
                  patch.object(mod, 'up', side_effect=[subprocess.CalledProcessError(1, 'fixture'), None]) as up,
                  patch.object(mod, 'compose') as compose):
                with self.assertRaisesRegex(ValueError, 'data retained'):
                    mod.apply(IMAGE, REV)
                self.assertEqual([x.args for x in up.call_args_list], [(root / 'next.json',), (previous,)])
                compose.assert_not_called()
                self.assertFalse((root / 'pending').exists())
                self.assertEqual(json.loads(previous.read_text()), mod.render(PREVIOUS))

    def test_failed_rollback_leaves_intent_for_review(self):
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            with (patch.object(mod, 'ROOT', root), patch.object(mod, 'installed', return_value=PREVIOUS),
                  patch.object(mod, 'preflight'), patch.object(mod, 'ownership'), patch.object(mod, 'validate_image'),
                  patch.object(mod, 'up', side_effect=subprocess.CalledProcessError(1, 'fixture'))):
                with self.assertRaises(subprocess.CalledProcessError):
                    mod.apply(IMAGE, REV)
                self.assertTrue((root / 'pending').is_file())
                self.assertTrue((root / 'next.json').is_file())
                with self.assertRaisesRegex(ValueError, 'unresolved'):
                    mod.apply(IMAGE, REV)


if __name__ == '__main__':
    unittest.main()
