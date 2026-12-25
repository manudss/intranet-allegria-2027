import importlib.util
import json
import os
import stat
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

    def test_compose_named_volume_legacy_bind_metadata_is_not_an_external_mount(self):
        core = {'Image': IMAGE,
                'Config': {'User': '12021:12021', 'Labels': {
                    'com.docker.compose.project': mod.PROJECT, 'com.docker.compose.service': mod.SERVICE}},
                'HostConfig': {'NetworkMode': 'none', 'PortBindings': {},
                               'Binds': [mod.VOLUME + ':/var/lib/alegria-mailman:rw'],
                               'CapDrop': ['ALL'], 'SecurityOpt': ['no-new-privileges:true'],
                               'Memory': 512 << 20, 'MemorySwap': 512 << 20, 'NanoCpus': 500_000_000,
                               'PidsLimit': 128, 'Privileged': False, 'ReadonlyRootfs': True},
                'Mounts': [{'Type': 'volume', 'Name': mod.VOLUME, 'Destination': '/var/lib/alegria-mailman', 'RW': True}],
                'State': {'Health': {'Status': 'healthy'}}}
        def docker(*args):
            data = core if args[0] == 'inspect' else {'Driver': 'local', 'Options': None}
            return subprocess.CompletedProcess([], 0, json.dumps([data]), '')
        with tempfile.TemporaryDirectory() as path:
            manifest = Path(path) / 'active.json'
            manifest.write_text(json.dumps(mod.render(IMAGE)))
            with (patch.object(mod, 'compose', return_value=subprocess.CompletedProcess([], 0, 'c' * 64, '')),
                  patch.object(mod, 'validate_image', return_value=IMAGE), patch.object(mod, 'docker', side_effect=docker)):
                mod.prove_confinement(manifest)
                core['HostConfig']['Binds'] = ['/opt/external:/var/lib/alegria-mailman:rw']
                with self.assertRaisesRegex(ValueError, 'isolation'):
                    mod.prove_confinement(manifest)
                core['HostConfig']['Binds'] = []
                core['Mounts'][0]['Type'] = 'bind'
                with self.assertRaisesRegex(ValueError, 'volume'):
                    mod.prove_confinement(manifest)

    def test_new_manifest_has_private_mode_even_with_permissive_umask(self):
        with tempfile.TemporaryDirectory() as path:
            manifest = Path(path) / 'next.json'
            previous = os.umask(0)
            try:
                with mod.create_private(manifest) as f:
                    f.write('{}')
            finally:
                os.umask(previous)
            self.assertEqual(stat.S_IMODE(manifest.stat().st_mode), 0o600)
            with self.assertRaises(FileExistsError):
                mod.create_private(manifest)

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
