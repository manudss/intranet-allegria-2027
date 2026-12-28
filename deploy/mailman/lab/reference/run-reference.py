"""Campagne fonctionnelle des 19 listes de reference sur un noyau Mailman local.

Demarre un noyau Mailman 3.3.10 en boucle locale (aucun port publie, aucun MX, capture SMTP
locale qui n'accepte que des adresses .example), puis execute le scenario TypeScript qui passe
par le vrai service, la vraie migration et le vrai adaptateur. A la fin, verifie qu'aucun mail
n'a ete emis : une creation de liste ne doit envoyer ni bienvenue ni notification.

Usage : bash prepare.sh <dossier> && python3 run-reference.py <dossier>
"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
LAB = HERE.parent
WORK = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else HERE

spec = importlib.util.spec_from_file_location('corelab', str(LAB / 'verify.py'))
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)


def campaign(temp: Path) -> None:
    web, inbound, smtp = core.ports()
    sink = core.Sink()
    capture = core.Controller(sink, hostname=core.HOST, port=smtp)
    capture.start()
    state = temp / 'core'
    command = [sys.executable, str(LAB / 'service.py'), '--state', str(state)]

    def action(name, *parameters):
        subprocess.run(command + [name, *parameters], check=True, timeout=120)

    try:
        action('install', '--rest', str(web), '--lmtp', str(inbound), '--smtp-capture', str(smtp))
        action('start')
        action('status')
        settings = json.loads((state / 'lab.json').read_text())
        endpoint = f'http://{core.HOST}:{web}/3.1/'
        subprocess.run(
            ['node', str(WORK / 'dist/reference.js'), endpoint, 'rehearsal', settings['password']],
            check=True,
            timeout=900,
            env={**os.environ, 'NO_COLOR': '1'},
        )
        # Un noyau qui n'a rien envoye : pas de bienvenue, pas de notification d'abonnement.
        if sink.messages:
            subjects = sorted({str(msg['Subject']) for _, msg in sink.messages})
            raise AssertionError(f'unexpected mail from list provisioning: {subjects}')
        print('SMTP : aucun mail emis par la creation des 19 listes.', flush=True)
    finally:
        try:
            action('stop')
        finally:
            capture.stop()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='alegria-reference-campaign-') as directory:
        campaign(Path(directory))
    print('OK : les 19 listes de reference sont creees, idempotentes et reconstruisibles.')
