import copy
import unittest

from prod_shape_fixture import ACTUAL_PRODUCTION_BIND, EXPECTED_ENV, FIXTURE_BIND, PROJECT, render
from test_clean_host_composition import RESERVED, fixture, port_plan


API = 'alegria-vps-candidate:' + 'a' * 40
DB = 'postgres@sha256:' + 'b' * 64


def production_source():
    return {'name': 'alegria-production', 'services': {'api': {
        'image': '${PROD_RUNTIME_IMAGE:?digest required}', 'restart': 'unless-stopped',
        'env_file': [{'path': 'runtime.env', 'format': 'raw'}],
        'environment': dict(EXPECTED_ENV), 'ports': [ACTUAL_PRODUCTION_BIND],
        'security_opt': ['no-new-privileges:true'], 'cap_drop': ['ALL'], 'user': 'node', 'mem_limit': '1g',
        'healthcheck': {'test': ['CMD', 'node', '-e', 'process.exit(0)']}}}}


class ProductionShape(unittest.TestCase):
    def test_composes_without_preprod_or_mailman_overlap(self):
        source = production_source()
        snapshot = copy.deepcopy(source)
        plan = render(source, API, DB)
        self.assertEqual(source, snapshot)
        all_ports, volumes = port_plan([*fixture(), (PROJECT, plan)], RESERVED)
        self.assertEqual(all_ports[19104], PROJECT+'/api')
        self.assertIn(PROJECT+'_db-state', volumes)
        self.assertEqual(plan['networks'], {'sandbox': {'internal': True}})
        self.assertEqual(set(plan['services']), {'api', 'db'})
        api = plan['services']['api']
        self.assertEqual(api['ports'], [FIXTURE_BIND])
        self.assertNotIn('env_file', api)
        self.assertEqual(api['environment']['CORS_ORIGIN'], 'https://prod.alegria.invalid')
        self.assertIn('@db:5432/fixture', api['environment']['DATABASE_URL'])
        self.assertEqual(api['environment']['FAMILY_MAIL_PROVIDER'], 'disabled')
        self.assertNotIn('ports', plan['services']['db'])

    def test_refuse_live_credentials_ports_or_image(self):
        for changes in ({'environment': {**EXPECTED_ENV, 'DATABASE_URL': 'unexpected'}},
                        {'env_file': [{'path': '/unexpected'}]}, {'ports': ['0.0.0.0:18086:3000']},
                        {'network_mode': 'host'}, {'volumes': ['/tmp:/app']}):
            source = production_source()
            source['services']['api'].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                render(source, API, DB)
        for refs in (('ghcr.io/example/production:latest', DB), (API, 'postgres:latest')):
            with self.subTest(refs=refs), self.assertRaises(ValueError):
                render(production_source(), *refs)
