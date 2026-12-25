"""Static cross-profile review. No Docker, provider calls or fresh-host result."""
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import re
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[2]


def module(name, path):
    spec = spec_from_file_location(name, path)
    result = module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


profiles = module('profiles', ROOT / 'ansible/render_profiles.py')
mailman = module('mailman', ROOT / 'ansible/mailman/apply.py')
IMAGE = 'sha256:' + 'a' * 64
RESERVED = {19101: 'preprod rollback slot', 19102: 'uncommissioned private recipe slot'}


def port_plan(projects, reserved):
    """Count host binds, not container ports or three routes to the same listener."""
    ports = dict(reserved)
    projects_seen, volumes_seen = set(), set()
    for name, project in projects:
        if (not re.fullmatch(r'alegria-[a-z0-9-]+', name) or name in projects_seen or
                project.get('name', name) != name):
            raise ValueError('Duplicate or unreviewed Compose project')
        projects_seen.add(name)
        for v, volume in (project.get('volumes') or {}).items():
            volume = volume or {}
            if volume.get('external') or volume.get('driver_opts'):
                raise ValueError('External volume is outside the fixture')
            key = volume.get('name', f'{name}_{v}')
            if key in volumes_seen:
                raise ValueError('Two projects claim the same volume')
            volumes_seen.add(key)
        for service, cfg in project['services'].items():
            if {'build', 'container_name'} & cfg.keys() or cfg.get('network_mode') == 'host':
                raise ValueError('Unexpected runtime or host build')
            for binding in cfg.get('ports', []):
                match = re.fullmatch(r'127\.0\.0\.1:([1-9][0-9]{3,4}):([1-9][0-9]{0,4})', binding)
                if not match or not all(int(x) <= 65535 for x in match.groups()):
                    raise ValueError('Unexpected listener outside loopback form')
                port = int(match[1])
                if port in ports:
                    raise ValueError(f'Port already reserved by {ports[port]}')
                ports[port] = f'{name}/{service}'
    return ports, volumes_seen


def fixture():
    # All ports, image digests, hostnames and identities here are synthetic.
    preprod = yaml.safe_load((ROOT / 'ovh/compose.preproduction.yml').read_text())
    cfg = preprod['services']['api']
    expected = '127.0.0.1:${ALEGRIA_SLOT_PORT:?validated local port required}:3000'
    if cfg.get('ports') != [expected]:
        raise ValueError('Preprod listener changed: review the exact bind')
    cfg['ports'] = ['127.0.0.1:19100:3000']
    inventory = {'classification': 'review-only', 'profiles': {
        role: {'references': {name: f'{image}@{IMAGE}' for name, image in images.items()},
               'local_port': 19110 + i, 'private_root': f'/etc/alegria-managed/{role}'}
        for i, (role, images) in enumerate(profiles.PROFILES.items())}}
    plans = profiles.render(inventory)
    return [('alegria-preprod-review', preprod), *[(p['name'], p) for p in plans.values()],
            (mailman.PROJECT, mailman.render(IMAGE))]


class FreshCompositionReview(unittest.TestCase):
    def test_actual_candidates_keep_separate_ports_and_storage(self):
        projects = fixture()
        ports, volumes = port_plan(projects, RESERVED)
        self.assertEqual(set(ports), {19100, 19101, 19102, 19110, 19111, 19112})
        by_name = dict(projects)
        core = by_name[mailman.PROJECT]['services']['core']
        self.assertEqual(core['network_mode'], 'none')
        self.assertNotIn('ports', core)
        self.assertNotIn('networks', core)
        self.assertEqual(core['volumes'], ['state:/var/lib/alegria-mailman'])
        self.assertIn(mailman.VOLUME, volumes)
        self.assertIn('alegria-target-mail-capture_capture-data', volumes)
        self.assertIn('alegria-target-nextcloud_cloud-sql', volumes)
        self.assertEqual(by_name['alegria-preprod-review']['services']['api']['environment']['FAMILY_MAIL_PROVIDER'], 'disabled')

    def test_refuse_collision_with_existing_profiles_or_reserved_slot(self):
        for port in (19100, 19101, 19102, 19111):
            projects = fixture()
            dict(projects)['alegria-target-nextcloud']['services']['web']['ports'] = [f'127.0.0.1:{port}:80']
            with self.subTest(port=port), self.assertRaisesRegex(ValueError, 'Port already reserved'):
                port_plan(projects, RESERVED)

    def test_refuse_shared_or_external_volume(self):
        for value, reason in [({'name': mailman.VOLUME}, 'same volume'), ({'external': True}, 'External volume')]:
            projects = fixture()
            dict(projects)['alegria-target-nextcloud']['volumes']['cloud-data'] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, reason):
                port_plan(projects, {})

    def test_refuse_public_listener_or_host_network(self):
        for value in [{'ports': ['0.0.0.0:2525:1025']}, {'network_mode': 'host'}]:
            projects = fixture()
            dict(projects)['alegria-target-mail-capture']['services']['capture'].update(value)
            with self.subTest(value=value), self.assertRaises(ValueError):
                port_plan(projects, {})
