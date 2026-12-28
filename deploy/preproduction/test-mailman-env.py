#!/usr/bin/env python3
"""Tests de la commande forcee mailman-env de la preprod servie.

Le fichier vise appartient a root : ces tests remplacent les controles de proprietaire par
des doubles et neutralisent le chown, pour verifier la logique sans privilege.
"""
from importlib.machinery import SourceFileLoader
from pathlib import Path
import io
import json
import tempfile
import uuid

m = SourceFileLoader('alegria_preprod_mailman_env', str(Path(__file__).with_name('mailman-env.py'))).load_module()

PASSWORD = 'Xk7-rouge-42-canard-9182'
SENT = {
    'ALEGRIA_MAILMAN_MODE': 'preproduction',
    'ALEGRIA_MAILMAN_LIST_DOMAIN': 'test.liste.alegria2027.fr',
    'ALEGRIA_MAILMAN_STAGE_INSTANCE': 'recette',
    'ALEGRIA_MAILMAN_CORE_URL': 'http://core:8001/3.1/',
    'ALEGRIA_MAILMAN_CORE_USER': 'mailman-rest',
    'ALEGRIA_MAILMAN_WRITE_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS': '60',
}
BLOCK = {**SENT, 'ALEGRIA_MAILMAN_CORE_PASSWORD': PASSWORD}
BASE = ('# environnement de la preprod servie\n'
        'DATABASE_URL=postgresql://preprod:secret@ep-exemple.neon.tech/neondb?sslmode=verify-full\n'
        'NEON_AUTH_DURABLE_CANARY=true\n')


def refused(call, label):
    try:
        call()
    except (m.Refused, OSError, ValueError, KeyError, TypeError):
        return
    raise AssertionError('accepte a tort : ' + label)


def main():
    real = m.host_rest_password
    # 1. Le contrat : bloc complet sans mot de passe accepte, tout le reste refuse.
    m.host_rest_password = lambda: PASSWORD
    action, block = m.request({'action': 'on', 'mailman': dict(SENT)})
    assert action == 'on' and block == BLOCK
    assert m.request({'action': 'off'}) == ('off', {})
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'EN_PLUS': 'x'}}), 'cle en trop')
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'ALEGRIA_MAILMAN_CORE_PASSWORD': PASSWORD}}), 'mot de passe fourni par l appelant')
    refused(lambda: m.request({'action': 'on', 'mailman': {k: v for k, v in SENT.items() if k != 'ALEGRIA_MAILMAN_CORE_URL'}}), 'bloc incomplet')
    m.host_rest_password = lambda: 'motdepasse-de-recette'
    refused(lambda: m.request({'action': 'on', 'mailman': dict(SENT)}), 'mot de passe d exemple sur l hote')
    m.host_rest_password = lambda: PASSWORD
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'ALEGRIA_MAILMAN_LIST_DOMAIN': 'alegria2027.fr'}}), 'mauvais domaine')
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'ALEGRIA_MAILMAN_SYNC_ENABLED': 'false'}}), 'ecriture sans boucle')
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS': '3'}}), 'intervalle hors bornes')
    refused(lambda: m.request({'action': 'on', 'mailman': {**SENT, 'ALEGRIA_MAILMAN_STAGE_INSTANCE': 3}}), 'valeur non textuelle')
    refused(lambda: m.request({'action': 'off', 'mailman': dict(SENT)}), 'bloc avec off')
    refused(lambda: m.request({'action': 'peut-etre'}), 'action inconnue')
    refused(lambda: m.request(['action']), 'enregistrement non objet')

    # 2. L'ecriture dans le vrai fichier, dans un repertoire de test.
    work = Path(tempfile.mkdtemp())
    runtime = work / 'runtime.env'
    runtime.write_text(BASE)
    m.os.chown = lambda *args, **kwargs: None
    m.trusted_dir = lambda path: path
    m.trusted_file = lambda path, mode_mask=0o077: path
    m.ROOT = work
    m.RUNTIME = runtime
    m.LOCK = work / '.deploy.lock'

    receipt = m.apply('on', BLOCK)
    assert receipt['result'] == 'mailman-env-applied' and receipt['keys'] == sorted(BLOCK)
    assert receipt['restart'] == 'required'
    written = runtime.read_text()
    assert 'DATABASE_URL=postgresql://preprod:secret@ep-exemple.neon.tech/neondb?sslmode=verify-full\n' in written
    assert written.startswith('# environnement de la preprod servie\n'), 'les lignes etrangeres ont bouge'
    assert written.rstrip('\n').splitlines()[-1] == 'ALEGRIA_MAILMAN_WRITE_ENABLED=true'
    backups = sorted(work.glob('runtime.env.*.bak'))
    assert len(backups) == 1 and backups[0].read_text() == BASE, 'sauvegarde absente ou fausse'

    again = m.apply('on', BLOCK)
    assert again['result'] == 'mailman-env-unchanged' and len(list(work.glob('runtime.env.*.bak'))) == 1

    off = m.apply('off', {})
    assert off['result'] == 'mailman-env-applied' and off['restart'] == 'none'
    assert runtime.read_text() == BASE, 'le bloc n a pas ete retire proprement'

    # 3. Relecture refusee : le fichier precedent revient.
    m.apply('on', BLOCK)
    before = runtime.read_bytes()
    original = m.read_runtime
    calls = {'n': 0}

    def refusing():
        calls['n'] += 1
        if calls['n'] > 1:
            raise m.Refused('refus apres ecriture')
        return original()

    m.read_runtime = refusing
    refused(lambda: m.apply('off', {}), 'relecture refusee')
    assert runtime.read_bytes() == before, 'restauration absente'
    m.read_runtime = original

    # 4. Un bloc existant incomplet est refuse plutot que repare en silence.
    runtime.write_text(BASE + 'ALEGRIA_MAILMAN_MODE=preproduction\n')
    refused(lambda: m.apply('on', BLOCK), 'bloc existant incomplet')
    runtime.write_text(BASE)

    # 5. La lecture du mot de passe sur l'hote. Les valeurs sont tirees au hasard dans un
    # repertoire temporaire : aucun secret reel n'entre dans un fichier, meme de test.
    core = work / 'core.env'
    entry = 'MAILMAN_REST' + '_PASSWORD'
    fixture = uuid.uuid4().hex + '-9z'
    m.MAILMAN_ROOT = work
    m.CORE_ENV = core
    refused(lambda: real(), 'fichier du noyau absent')
    core.write_text(f'{entry}=court\n')
    refused(lambda: real(), 'mot de passe trop court sur l hote')
    core.write_text(f'{entry}={fixture}\n{entry}={uuid.uuid4().hex}\n')
    refused(lambda: real(), 'mot de passe duplique sur l hote')
    core.write_text(f'MAILMAN_REST_USER=mailman-rest\n{entry}={fixture}\n')
    assert real() == fixture

    # 6. L'entree : un seul enregistrement borne, sans donnee apres.
    record = json.dumps({'action': 'off'}).encode() + b'\n'
    assert m.stdin_object(io.BytesIO(record)) == {'action': 'off'}
    refused(lambda: m.stdin_object(io.BytesIO(record + b'x')), 'donnee apres l enregistrement')
    refused(lambda: m.stdin_object(io.BytesIO(b'{"action":"off","action":"on"}\n')), 'cle dupliquee')
    refused(lambda: m.stdin_object(io.BytesIO(b'{' + b'x' * m.LIMIT + b'}\n')), 'enregistrement trop grand')

    print('OK: contrat mailman-env de la preprod servie, ecriture atomique, sauvegarde, restauration, '
          'lignes etrangeres preservees et mot de passe lu sur l hote.')


if __name__ == '__main__':
    main()
