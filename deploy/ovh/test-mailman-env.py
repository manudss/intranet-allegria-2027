#!/usr/bin/env python3
"""Tests de la commande forcee mailman-env : contrat, ecriture, sauvegarde, restauration.

Le fichier d'environnement de production appartient a root : ces tests remplacent
`protected_env` et `check_env` par des doubles, et neutralisent le `chown` (impossible
hors root), pour verifier la logique sans privilege.
"""
from importlib.machinery import SourceFileLoader
from pathlib import Path
import io
import json
import os
import tempfile

m = SourceFileLoader('alegria_mailman_env', str(Path(__file__).with_name('mailman-env.py'))).load_module()

BLOCK = {
    'ALEGRIA_MAILMAN_MODE': 'preproduction',
    'ALEGRIA_MAILMAN_LIST_DOMAIN': 'test.liste.alegria2027.fr',
    'ALEGRIA_MAILMAN_STAGE_INSTANCE': 'recette',
    'ALEGRIA_MAILMAN_CORE_URL': 'http://core:8001/3.1/',
    'ALEGRIA_MAILMAN_CORE_USER': 'mailman-rest',
    'ALEGRIA_MAILMAN_CORE_PASSWORD': 'Xk7-rouge-42-canard-9182',
    'ALEGRIA_MAILMAN_WRITE_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS': '60',
}
BASE = {'ALEGRIA_PREPROD_STRICT_DB': 'true', 'NEON_AUTH_DURABLE_CANARY': 'true', 'DATABASE_URL': 'postgresql://x'}
TARGET = {'project': 'fictional'}


def parse(path):
    values = {}
    for line in path.read_text().splitlines():
        key, _, value = line.partition('=')
        values[key] = value
    return values


def refused(call, label):
    try:
        call()
    except (ValueError, KeyError, TypeError, m.state.StateError):
        return
    raise AssertionError('accepte a tort : ' + label)


def main():
    # 1. Le contrat : bloc complet accepte, tout le reste refuse.
    action, block = m.request({'action': 'on', 'mailman': dict(BLOCK)})
    assert action == 'on' and block == BLOCK
    assert m.request({'action': 'off'}) == ('off', {})
    refused(lambda: m.request({'action': 'on', 'mailman': {**BLOCK, 'EN_PLUS': 'x'}}), 'cle en trop')
    refused(lambda: m.request({'action': 'on', 'mailman': {k: v for k, v in BLOCK.items() if k != 'ALEGRIA_MAILMAN_CORE_URL'}}), 'bloc incomplet')
    refused(lambda: m.request({'action': 'on', 'mailman': {**BLOCK, 'ALEGRIA_MAILMAN_CORE_PASSWORD': 'motdepasse-de-recette'}}), 'mot de passe d exemple')
    refused(lambda: m.request({'action': 'on', 'mailman': {**BLOCK, 'ALEGRIA_MAILMAN_LIST_DOMAIN': 'alegria2027.fr'}}), 'mauvais domaine')
    refused(lambda: m.request({'action': 'on', 'mailman': {**BLOCK, 'ALEGRIA_MAILMAN_WRITE_ENABLED': 'true', 'ALEGRIA_MAILMAN_SYNC_ENABLED': 'false'}}), 'ecriture sans boucle')
    refused(lambda: m.request({'action': 'on', 'mailman': {**BLOCK, 'ALEGRIA_MAILMAN_STAGE_INSTANCE': 3}}), 'valeur non textuelle')
    refused(lambda: m.request({'action': 'off', 'mailman': dict(BLOCK)}), 'bloc avec off')
    refused(lambda: m.request({'action': 'peut-etre'}), 'action inconnue')
    refused(lambda: m.request(['action']), 'enregistrement non objet')

    # 2. Le rendu : trie, une ligne par cle, fin de ligne finale.
    raw = m.render({**BASE, **BLOCK})
    assert raw.endswith(b'\n') and b'\r' not in raw
    assert raw.decode('ascii').splitlines() == [f'{k}={v}' for k, v in sorted({**BASE, **BLOCK}.items())]

    # 3. L'ecriture : ajout, retrait, inchange, sauvegarde, restauration.
    m.os.chown = lambda *args, **kwargs: None
    work = Path(tempfile.mkdtemp())
    files = work / 'slot-files'
    files.mkdir()
    (files / 'runtime.env').write_bytes(m.render(BASE))
    (files / 'migration.env').write_bytes(m.render(BASE))
    m.state.protected_env = lambda path: parse(path)

    def fake_check_env(runtime, migration, target):
        block = {key: value for key, value in runtime.items() if key.startswith(m.state.MAILMAN_PREFIX)}
        if block:
            m.state.check_mailman(block)
        return True

    m.state.check_env = fake_check_env

    receipt = m.apply('on', BLOCK, work, files, TARGET)
    assert receipt['result'] == 'mailman-env-applied' and receipt['keys'] == sorted(BLOCK)
    written = parse(files / 'runtime.env')
    assert all(written[key] == value for key, value in BLOCK.items())
    assert written['DATABASE_URL'] == BASE['DATABASE_URL']
    backups = sorted(files.glob('runtime.env.*.bak'))
    assert len(backups) == 1 and parse(backups[0]) == BASE, 'sauvegarde absente ou fausse'

    again = m.apply('on', BLOCK, work, files, TARGET)
    assert again['result'] == 'mailman-env-unchanged' and len(list(files.glob('runtime.env.*.bak'))) == 1

    off = m.apply('off', {}, work, files, TARGET)
    assert off['result'] == 'mailman-env-applied'
    assert parse(files / 'runtime.env') == BASE, 'le bloc n a pas ete retire'

    # 4. Relecture refusee : le fichier precedent revient.
    m.apply('on', BLOCK, work, files, TARGET)
    before = (files / 'runtime.env').read_bytes()
    original = m.state.check_env
    calls = {'n': 0}

    def refusing(runtime, migration, target):
        calls['n'] += 1
        if calls['n'] > 1:
            raise m.state.StateError('refus apres ecriture')
        return original(runtime, migration, target)

    m.state.check_env = refusing
    refused(lambda: m.apply('off', {}, work, files, TARGET), 'relecture refusee')
    assert (files / 'runtime.env').read_bytes() == before, 'restauration absente'
    m.state.check_env = original

    # 5. L'entree : un seul enregistrement borne, sans donnee apres.
    record = json.dumps({'action': 'off'}).encode() + b'\n'
    assert m.stdin_object(io.BytesIO(record)) == {'action': 'off'}
    refused(lambda: m.stdin_object(io.BytesIO(record + b'x')), 'donnee apres l enregistrement')
    refused(lambda: m.stdin_object(io.BytesIO(b'{"action":"off","action":"on"}\n')), 'cle dupliquee')
    refused(lambda: m.stdin_object(io.BytesIO(b'{' + b'x' * m.LIMIT + b'}\n')), 'enregistrement trop grand')

    print('OK: contrat mailman-env, ecriture atomique, sauvegarde, restauration et entree bornee.')


if __name__ == '__main__':
    main()
