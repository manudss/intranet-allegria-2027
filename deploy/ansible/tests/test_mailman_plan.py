import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import mailman_plan
from mailman_plan import IMAGES, plan

PASSWORD = 'motdepasse-de-recette-0123456789'


def spec():
    return {'port': 19113,
            'images': {role: repository + '@sha256:' + 'b' * 64 for role, repository in IMAGES.items()},
            'env': {'core': {'DATABASE_URL': f'postgresql://mailman:{PASSWORD}@database:5432/mailmandb',
                             'DATABASE_TYPE': 'postgres',
                             'DATABASE_CLASS': mailman_plan.POSTGRES_CLASS,
                             'MAILMAN_REST_USER': mailman_plan.REST_USER,
                             'MAILMAN_REST_PASSWORD': 'motdepasse-rest-0123456789',
                             'MAILMAN_REST_PORT': '8001',
                             'MM_HOSTNAME': '0.0.0.0'},
                    'database': {'POSTGRES_DB': 'mailmandb',
                                 'POSTGRES_USER': 'mailman',
                                 'POSTGRES_PASSWORD': PASSWORD}}}


class TestEnvironment(unittest.TestCase):
    def test_composes_both_files_from_the_two_passwords_only(self):
        env = mailman_plan.environment('motdepasse0123456789', 'rest0123456789')
        self.assertEqual(set(env['core']),
                         {'DATABASE_URL', 'DATABASE_TYPE', 'DATABASE_CLASS',
                          'MAILMAN_REST_USER', 'MAILMAN_REST_PASSWORD',
                          'MAILMAN_REST_PORT', 'MM_HOSTNAME'})
        self.assertEqual(set(env['database']), {'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'})
        self.assertEqual(env['core']['DATABASE_URL'],
                         'postgresql://mailman:motdepasse0123456789@database:5432/mailmandb')
        self.assertEqual(env['core']['MAILMAN_REST_USER'], 'mailman-rest')
        self.assertEqual(env['core']['MAILMAN_REST_PASSWORD'], 'rest0123456789')
        self.assertEqual(env['database']['POSTGRES_PASSWORD'], 'motdepasse0123456789')
        self.assertEqual(env['core']['DATABASE_CLASS'], mailman_plan.POSTGRES_CLASS)
        self.assertEqual(env['core']['MM_HOSTNAME'], '0.0.0.0')
        self.assertEqual(env['core']['MAILMAN_REST_PORT'], '8001')

    def test_composed_environment_is_accepted_and_secrets_never_leave(self):
        composed = mailman_plan.environment(PASSWORD, 'rest0123456789')
        candidate = spec()
        candidate['env'] = composed
        rendered = json.dumps(plan(candidate), sort_keys=True)
        self.assertNotIn(PASSWORD, rendered)
        self.assertNotIn('rest0123456789', rendered)

    def test_empty_or_broken_passwords_are_refused(self):
        for postgres, rest in [('', 'rest0123456789'), ('motdepasse', ''), ('deux mots', 'rest')]:
            candidate = spec()
            candidate['env'] = mailman_plan.environment(postgres, rest)
            with self.assertRaises(ValueError):
                plan(candidate)


class TestMailmanPlan(unittest.TestCase):
    def test_installs_two_private_services(self):
        result = plan(spec())
        compose = result['compose']
        self.assertEqual(set(compose['services']), {'core', 'database'})
        self.assertEqual(result['project'], 'alegria-target-mailman')
        self.assertEqual(result['network'], 'alegria-target-mailman_mailman')
        self.assertEqual(result['rest_health'], 'http://core:8001/3.1/system/versions')
        self.assertEqual(compose['networks'], {'mailman': {'internal': True}})
        self.assertEqual(set(compose['volumes']), {'core-var', 'mailman-db'})
        for service in compose['services'].values():
            self.assertEqual(service['pull_policy'], 'never')
        published = [port for service in compose['services'].values() for port in service.get('ports', [])]
        # Rien n'est publie sur l'hote, pas meme en boucle locale : le REST ne vit que
        # dans le reseau interne, ou l'API applicative l'atteint par le nom du service.
        self.assertEqual(published, [])
        self.assertNotIn('ports', compose['services']['database'])
        self.assertEqual([entry['path'] for entry in result['env_files']],
                         ['/opt/alegria-managed/mailman/core.env',
                          '/opt/alegria-managed/mailman/database.env'])
        self.assertEqual(compose['services']['core']['env_file'],
                         [{'path': '/opt/alegria-managed/mailman/core.env', 'format': 'raw'}])

    def test_output_never_carries_a_secret(self):
        rendered = json.dumps(plan(spec()), sort_keys=True)
        self.assertNotIn(PASSWORD, rendered)
        self.assertNotIn('motdepasse-rest-0123456789', rendered)

    def test_refuses_anything_outside_the_contract(self):
        def broken(change):
            candidate = copy.deepcopy(spec())
            change(candidate)
            with self.assertRaises(ValueError):
                plan(candidate)

        broken(lambda s: s.update(root='/opt/autre'))
        broken(lambda s: s.update(port=80))
        broken(lambda s: s.update(port=19250))
        broken(lambda s: s.update(surprise=1))
        broken(lambda s: s['images'].update(core='docker.io/maxking/mailman-core:latest'))
        broken(lambda s: s['images'].pop('database'))
        broken(lambda s: s['env']['core'].update(DATABASE_URL=f'postgresql://mailman:{PASSWORD}@localhost:5432/mailmandb'))
        broken(lambda s: s['env']['core'].update(DATABASE_URL=f'postgresql://autre:{PASSWORD}@database:5432/mailmandb'))
        broken(lambda s: s['env']['core'].update(DATABASE_URL=f'postgresql://mailman:{PASSWORD}@database:5432/autre'))
        broken(lambda s: s['env']['core'].update(DATABASE_URL=f'postgresql://mailman:autre@database:5432/mailmandb'))
        broken(lambda s: s['env']['core'].update(MM_HOSTNAME='127.0.0.1'))
        broken(lambda s: s['env']['core'].update(DATABASE_TYPE='sqlite'))
        broken(lambda s: s['env']['core'].update(DATABASE_CLASS='mailman.database.sqlite.SQLiteDatabase'))
        broken(lambda s: s['env']['core'].update(MAILMAN_REST_PORT='9000'))
        broken(lambda s: s['env']['core'].pop('MAILMAN_REST_PASSWORD'))
        broken(lambda s: s['env']['core'].update(SMTP_HOST='smtp.example.com'))
        broken(lambda s: s['env']['database'].update(POSTGRES_PASSWORD='deux mots'))
        broken(lambda s: s['env'].pop('database'))
        broken(lambda s: s.update(api_container='  '))

    def test_reports_the_application_container_to_attach(self):
        candidate = spec()
        candidate['api_container'] = 'alegria-api-1'
        self.assertEqual(plan(candidate)['api_container'], 'alegria-api-1')
        self.assertIsNone(plan(spec())['api_container'])


if __name__ == '__main__':
    unittest.main()
