import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ovh_plan import inspector, public_result, request_preview, task_disposition

SERVICE = 'vps-fixture.vps.ovh.net'
IMAGE = 'ubuntu-24-04'
BASE = '/vps/' + SERVICE
FIXTURE = {BASE: {'name': SERVICE, 'state': 'running', 'lockStatus': {'locked': False}, 'zone': 'fixture'},
           BASE + '/images/available': [IMAGE],
           BASE + '/images/available/' + IMAGE: {'id': IMAGE, 'name': 'Ubuntu fixture'}}


class TestInspect(unittest.TestCase):
    def test_exact_target_image(self):
        calls = []

        def read(path):
            calls.append(path)
            return FIXTURE[path]

        result = inspector(SERVICE, IMAGE, read)
        self.assertEqual(calls, list(FIXTURE))
        self.assertEqual(result['image']['id'], IMAGE)
        self.assertFalse(result['rebuild_submitted'])
        self.assertFalse(result['new_host_identity_verified'])
        self.assertFalse(result['iam_rebuild_authority_verified'])

    def test_first_run_can_list_exact_target_without_an_image_id(self):
        result = inspector(SERVICE, None, FIXTURE.__getitem__)
        self.assertEqual(result['image_ids'], [IMAGE])
        self.assertIsNone(result['image'])

    def test_public_summary_does_not_print_provider_inventory(self):
        result = public_result(inspector(SERVICE, IMAGE, FIXTURE.__getitem__))
        self.assertTrue(result['reviewed_image_confirmed'])
        self.assertFalse({'service', 'image', 'image_ids', 'zone', 'state'} & result.keys())

    def test_bad_paths_and_wrong_image(self):
        for service, image in ((SERVICE + '/other', IMAGE), (SERVICE, '..'), (SERVICE, 'ubuntu-missing')):
            with self.subTest(service=service, image=image), self.assertRaises(ValueError):
                inspector(service, image, FIXTURE.__getitem__)

    def test_documented_request_preview_has_no_password_or_script(self):
        plan = request_preview(IMAGE, 'ssh-ed25519 ' + 'A'*68)
        self.assertEqual(set(plan), {'imageId', 'publicSshKey'})
        with self.assertRaises(ValueError):
            request_preview(IMAGE, 'ssh-ed25519 ' + 'A'*68 + '\nanything')

    def test_completion_is_not_host_attestation(self):
        task = {'id': 42, 'state': 'doing', 'type': 'reinstallVm'}
        self.assertEqual(task_disposition(task, 42), 'await')
        self.assertEqual(task_disposition({**task, 'state': 'done'}, 42), 'provider-complete-host-unverified')
        for edited in ({'id': 41}, {'state': 'error'}, {'type': 'rebootVm'}):
            with self.subTest(edited=edited), self.assertRaises(ValueError):
                task_disposition({**task, **edited}, 42)
