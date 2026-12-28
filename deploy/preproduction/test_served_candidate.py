import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import served_candidate as candidate

DIGEST = 'ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:' + 'a1' * 32
PROJECT = 'alegria-served-candidate-' + 'b2c3d4e5'
REST_FIXTURE = 'recette-0123456789abcdef0123456789abcdef'


class Fixture(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.candidate_dir = self.root / 'candidate'
        self.candidate_dir.mkdir(mode=0o700)
        self.runtime = self.root / 'runtime.env'
        self.runtime.write_text('DATABASE_URL=postgres://exemple/valeur\nNODE_ENV=production\n', encoding='utf-8')
        self.core = self.root / 'core.env'
        self.core.write_text('MAILMAN_REST_USER=rest\nMAILMAN_REST_PASSWORD=' + REST_FIXTURE + '\n', encoding='utf-8')
        self.core.chmod(0o600)
        self.socket = self.root / 'socket'
        self.socket.mkdir()

    def tearDown(self):
        self.directory.cleanup()

    def prepare(self, **overrides):
        arguments = dict(root=self.candidate_dir, project=PROJECT, image=DIGEST, port=18093,
                         runtime_env=self.runtime, mailman_core_env=self.core, socket_dir=self.socket)
        arguments.update(overrides)
        return candidate.prepare(**arguments)


class TestPassword(Fixture):
    def test_mot_de_passe_lu_sur_l_hote(self):
        self.assertEqual(candidate.read_rest_password(self.core), REST_FIXTURE)

    def test_mot_de_passe_trop_court_refuse(self):
        self.core.write_text('MAILMAN_REST_PASSWORD=court\n', encoding='utf-8')
        with self.assertRaises(candidate.Refused):
            candidate.read_rest_password(self.core)

    def test_mot_de_passe_ressemblant_a_un_exemple_refuse(self):
        self.core.write_text('MAILMAN_REST_PASSWORD=' + 'motdepasse-' + 'a' * 20 + '\n', encoding='utf-8')
        with self.assertRaises(candidate.Refused):
            candidate.read_rest_password(self.core)

    def test_mot_de_passe_lisible_par_d_autres_refuse(self):
        self.core.chmod(0o644)
        with self.assertRaises(candidate.Refused):
            candidate.read_rest_password(self.core)

    def test_lien_symbolique_refuse(self):
        link = self.root / 'lien.env'
        link.symlink_to(self.core)
        with self.assertRaises(candidate.Refused):
            candidate.read_rest_password(link)


class TestRendering(Fixture):
    def test_bloc_mailman_complet(self):
        text = candidate.render_mailman_env(REST_FIXTURE)
        lines = dict(line.split('=', 1) for line in text.splitlines())
        self.assertEqual(set(lines), set(candidate.CONTRACT) | {candidate.PASSWORD_VARIABLE})
        self.assertEqual(lines[candidate.PASSWORD_VARIABLE], REST_FIXTURE)
        self.assertEqual(lines['ALEGRIA_MAILMAN_CORE_URL'], 'http://core:8001/3.1/')
        self.assertEqual(lines['ALEGRIA_MAILMAN_WRITE_ENABLED'], 'true')
        self.assertEqual(lines['ALEGRIA_MAILMAN_SYNC_ENABLED'], 'true')

    def test_compose_porte_les_deux_fichiers_et_le_reseau_mailman(self):
        text = candidate.render_compose(candidate.TEMPLATE.read_text(encoding='utf-8'), PROJECT, DIGEST,
                                        18093, '/opt/partage/runtime.env',
                                        '/opt/candidat/mailman.env', '/opt/partage/socket')
        self.assertIsNone(candidate.PLACEHOLDER.search(text))
        self.assertIn('name: ' + PROJECT, text)
        self.assertIn('image: ' + DIGEST, text)
        self.assertIn('path: /opt/partage/runtime.env', text)
        self.assertIn('path: /opt/candidat/mailman.env', text)
        self.assertIn("'127.0.0.1:18093:3000'", text)
        self.assertIn('name: alegria-target-mailman_mailman', text)
        self.assertIn('external: true', text)
        self.assertNotIn(REST_FIXTURE, text)

    def test_entrees_inattendues_refusees(self):
        template = candidate.TEMPLATE.read_text(encoding='utf-8')
        for arguments in ({'image': 'ghcr.io/manudss/intranet-allegria-2027-preproduction:latest'},
                          {'project': 'autre-projet'},
                          {'port': 18092}, {'port': 18100}):
            with self.subTest(arguments=arguments), self.assertRaises(candidate.Refused):
                base = dict(project=PROJECT, image=DIGEST, port=18093, runtime_env='/a', mailman_env='/b',
                            socket_dir='/c')
                base.update(arguments)
                candidate.render_compose(template, **base)

    def test_modele_incomplet_refuse(self):
        template = candidate.TEMPLATE.read_text(encoding='utf-8').replace('__PORT__', '__AUTRE__')
        with self.assertRaises(candidate.Refused):
            candidate.render_compose(template, PROJECT, DIGEST, 18093, '/a', '/b', '/c')


class TestPrepare(Fixture):
    def test_candidat_ecrit_sans_toucher_au_fichier_partage(self):
        before = self.runtime.read_bytes()
        compose, mailman = self.prepare()
        self.assertEqual(self.runtime.read_bytes(), before)
        self.assertEqual(stat.S_IMODE(mailman.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(compose.stat().st_mode), 0o644)
        self.assertIn(REST_FIXTURE, mailman.read_text(encoding='utf-8'))
        self.assertNotIn(REST_FIXTURE, compose.read_text(encoding='utf-8'))

    def test_repertoire_deja_rempli_refuse(self):
        self.prepare()
        with self.assertRaises(candidate.Refused):
            self.prepare()

    def test_repertoire_trop_ouvert_refuse(self):
        self.candidate_dir.chmod(0o755)
        with self.assertRaises(candidate.Refused):
            self.prepare()

    def test_la_sortie_ne_contient_jamais_le_mot_de_passe(self):
        completed = subprocess.run(
            [sys.executable, str(Path(candidate.__file__)), 'render',
             '--root', str(self.candidate_dir), '--project', PROJECT, '--image', DIGEST,
             '--port', '18093', '--runtime-env', str(self.runtime),
             '--mailman-core-env', str(self.core), '--socket-dir', str(self.socket)],
            capture_output=True, text=True)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertNotIn(REST_FIXTURE, completed.stdout + completed.stderr)
        self.assertIn('ALEGRIA_MAILMAN_*', completed.stdout)


if __name__ == '__main__':
    unittest.main()
