import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from render_profiles import PROFILES, render


def fixture():
    return {'classification': 'review-only', 'profiles': {
        profile: {'references': {name: repo + '@sha256:' + 'a' * 64 for name, repo in images.items()},
                  'local_port': 19110 + i, 'private_root': f'/etc/alegria-managed/{profile}'}
        for i, (profile, images) in enumerate(PROFILES.items())}}


class TestProfiles(unittest.TestCase):
    def test_exact_roles_separate_ports_and_no_host_build(self):
        specs = render(fixture())
        for profile, config in specs.items():
            self.assertEqual(set(config['services']), PROFILES[profile].keys())
            self.assertEqual(config['name'], 'alegria-target-' + profile)
            for entry in config['services'].values():
                self.assertEqual(entry['platform'], 'linux/amd64')
                self.assertEqual(entry['pull_policy'], 'never')
                self.assertNotIn('build', entry)
                for binding in entry.get('ports', []):
                    self.assertTrue(binding.startswith('127.0.0.1:191'))

    def test_data_and_secret_boundaries(self):
        specs = render(fixture())
        cloud = specs['nextcloud']
        self.assertEqual(set(cloud['volumes']), {'cloud-data', 'cloud-sql'})
        self.assertEqual(cloud['services']['postgres']['secrets'], ['pg-password'])
        self.assertNotIn('ports', cloud['services']['postgres'])
        self.assertNotIn('ports', cloud['services']['cache'])
        for name, config in specs.items():
            for secret in config.get('secrets', {}).values():
                self.assertTrue(secret['file'].startswith(f'/etc/alegria-managed/{name}/'))

    def test_no_public_smtp_media_or_special_services(self):
        specs = render(fixture())
        mail = specs['mail-capture']['services']['capture']
        self.assertEqual(set(mail['environment']) & {'MP_SMTP_RELAY_CONFIG', 'MP_SMTP_FORWARD_CONFIG'}, set())
        self.assertEqual(mail['environment']['MP_SMTP_REQUIRE_TLS'], 'true')
        self.assertNotIn('ports', specs['visio']['services']['jvb'])
        self.assertFalse({'production', 'recette', 'old-preproduction', 'mx'} & set(specs))

    def test_mailman_profile_stays_private(self):
        mail = render(fixture())['mailman']
        self.assertEqual(set(mail['services']), {'core', 'database'})
        published = [port for service in mail['services'].values() for port in service.get('ports', [])]
        # Seule l'API REST est joignable, et seulement depuis la boucle locale de l'hote.
        self.assertEqual(published, ['127.0.0.1:19113:8001'])
        # Reseau interne : aucune route sortante, donc aucun relais possible.
        self.assertEqual(mail['networks'], {'mailman': {'internal': True}})
        self.assertTrue(mail['networks']['mailman']['internal'])
        for service in mail['services'].values():
            self.assertNotIn('network_mode', service)
        for name, service in mail['services'].items():
            self.assertEqual(service['env_file'],
                             [{'path': f'/etc/alegria-managed/mailman/{name}.env', 'format': 'raw'}])
            self.assertNotIn('build', service)
        self.assertNotIn('ports', mail['services']['database'])
        # Aucun MTA dans ce lot : le noyau expose LMTP, la passerelle SMTP viendra a part.
        self.assertEqual(set(mail['volumes']), {'core-var', 'mailman-db'})

    def test_reject_wrong_digest_parent_disk_or_internal_port(self):
        for edited in ({'references': {**fixture()['profiles']['nextcloud']['references'],
                                       'postgres': 'docker.io/library/postgres:latest'}},
                       {'local_port': 5432}, {'local_port': 19111}, {'private_root': '/var/lib/alegria-cloud'}):
            request = copy.deepcopy(fixture())
            request['profiles']['nextcloud'].update(edited)
            with self.subTest(edited=edited), self.assertRaises(ValueError):
                render(request)
        request = fixture()
        request['classification'] = 'live'
        with self.assertRaises(ValueError):
            render(request)
