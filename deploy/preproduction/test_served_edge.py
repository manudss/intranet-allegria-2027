import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import served_edge as edge

FIXTURE = (Path(__file__).resolve().parent / 'Caddyfile.preprod.served').read_text(encoding='utf-8')


class TestRewrite(unittest.TestCase):
    def test_disposition_reconnue(self):
        self.assertEqual(edge.current_port(FIXTURE), 18092)

    def test_bascule_deplace_les_deux_amonts_et_laisse_le_capteur(self):
        result = edge.rewrite(FIXTURE, 18093)
        self.assertEqual(edge.current_port(result), 18093)
        self.assertEqual(result.count('127.0.0.1:18088'), 1)
        self.assertIn('reverse_proxy @neon_preprod_capture 127.0.0.1:18088', result)
        self.assertEqual(result.count('127.0.0.1:18092'), 0)
        self.assertEqual(result.count('127.0.0.1:18089'), 0)
        self.assertEqual(result.count('127.0.0.1:18093'), 3)
        for garde in ('127.0.0.1:18083', '127.0.0.1:18082', '127.0.0.1:18085',
                      'import /etc/caddy/alegria-production-neon.caddy',
                      'test-site.alegria2027.fr {', 'rewrite @app /m{uri}'):
            self.assertIn(garde, result)
        self.assertEqual(len(result.splitlines()), len(FIXTURE.splitlines()))

    def test_port_hors_plage_refuse(self):
        for port in (18088, 18092, 18089, 18080, 18100):
            with self.subTest(port=port), self.assertRaises(edge.EdgeError):
                edge.rewrite(FIXTURE, port)

    def test_source_inattendue_refusee(self):
        with self.assertRaises(edge.EdgeError):
            edge.rewrite(FIXTURE.replace('127.0.0.1:18089', '127.0.0.1:18090', 1), 18093)
        with self.assertRaises(edge.EdgeError):
            edge.rewrite(FIXTURE.replace('127.0.0.1:18088', '127.0.0.1:18099', 1), 18093)

    def test_bascule_depuis_un_fichier_deja_bascule_refusee(self):
        once = edge.rewrite(FIXTURE, 18093)
        with self.assertRaises(edge.EdgeError):
            edge.rewrite(once, 18094)


class TestFiles(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.root = Path(self.directory.name)
        self.file = self.root / 'Caddyfile'
        self.file.write_text(FIXTURE, encoding='utf-8')
        self.backups = self.root / 'backups'
        self.caddy = self.root / 'bin' / 'caddy'
        self.caddy.parent.mkdir()
        self.caddy.write_text('#!/bin/sh\nexit 0\n', encoding='utf-8')
        self.caddy.chmod(self.caddy.stat().st_mode | stat.S_IEXEC)

    def tearDown(self):
        self.directory.cleanup()

    def run_edge(self, *arguments):
        environment = dict(os.environ, PATH=str(self.caddy.parent) + os.pathsep + os.environ['PATH'])
        return subprocess.run([sys.executable, str(Path(edge.__file__)), *arguments],
                              capture_output=True, text=True, env=environment)

    def test_switch_puis_rollback_rend_le_fichier_initial(self):
        completed = self.run_edge('switch', '--file', str(self.file), '--port', '18093',
                                  '--backup', str(self.backups))
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(edge.current_port(self.file.read_text(encoding='utf-8')), 18093)
        self.assertTrue((self.backups / 'edge-before-18093.caddy').exists())
        completed = self.run_edge('rollback', '--file', str(self.file), '--backup', str(self.backups))
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertEqual(self.file.read_text(encoding='utf-8'), FIXTURE)

    def test_switch_refuse_une_seconde_sauvegarde(self):
        self.assertEqual(self.run_edge('switch', '--file', str(self.file), '--port', '18093',
                                       '--backup', str(self.backups)).returncode, 0)
        self.file.write_text(FIXTURE, encoding='utf-8')
        completed = self.run_edge('switch', '--file', str(self.file), '--port', '18093',
                                  '--backup', str(self.backups))
        self.assertEqual(completed.returncode, 2)
        self.assertIn('sauvegarde existe deja', completed.stderr)

    def test_un_fichier_refuse_par_caddy_ne_remplace_jamais_l_existant(self):
        self.caddy.write_text('#!/bin/sh\necho "amont invalide" >&2\nexit 1\n', encoding='utf-8')
        completed = self.run_edge('switch', '--file', str(self.file), '--port', '18093',
                                  '--backup', str(self.backups))
        self.assertEqual(completed.returncode, 2)
        self.assertIn('caddy refuse', completed.stderr)
        self.assertEqual(self.file.read_text(encoding='utf-8'), FIXTURE)
        self.assertEqual([p.name for p in self.root.iterdir() if p.name.startswith('.served-edge-')], [])

    def test_rollback_sans_sauvegarde_refuse(self):
        completed = self.run_edge('rollback', '--file', str(self.file), '--backup', str(self.backups))
        self.assertEqual(completed.returncode, 2)
        self.assertIn('aucune sauvegarde', completed.stderr)


if __name__ == '__main__':
    unittest.main()
