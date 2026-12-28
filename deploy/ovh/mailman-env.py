#!/usr/bin/env python3
"""Commande forcee de preprod : ecrit ou retire le bloc Mailman de runtime.env.

Un seul enregistrement JSON sur stdin, jamais d'argument : les arguments sont visibles
dans `ps` et dans les journaux de sudo, pas stdin.

Le mot de passe REST ne vient plus de l'appelant : il est lu sur l'hote, dans le fichier
d'environnement du noyau Mailman (`<racine managee>/core.env`), ecrit par le role
d'installation avec les droits de root. Aucun secret ne traverse GitHub, et la commande
refuse de s'executer si ce fichier manque ou n'a pas les bons droits.

Le contrat de forme et de valeur est celui du deploiement (`check_mailman`), pas une
copie : un bloc que cette commande accepte est un bloc que le deploiement acceptera.

Ecriture atomique dans `<conf>/slot-files/runtime.env`, root 0600, sauvegarde horodatee
conservee, et relecture par `check_env` juste apres ; si la relecture refuse, le fichier
precedent est restaure et la commande sort en erreur.
"""
from importlib.machinery import SourceFileLoader
import hashlib
import json
import os
from pathlib import Path
import signal
import stat
import sys
import time

sys.dont_write_bytecode = True
ROOT = Path('/etc/alegria-ovh/preproduction')
HERE = Path(__file__).resolve().parent
LOCKS = (Path('/opt/alegria-preproduction/.deploy.lock'), Path('/opt/alegria-production/.deploy.lock'),
         ROOT / 'stage.lock')
LIMIT = 8192
MAILMAN_ROOT = Path('/opt/alegria-managed/mailman')
CORE_ENV_NAME = 'core.env'
REST_KEY = 'MAILMAN_REST_PASSWORD'
CORE_PASSWORD = 'ALEGRIA_MAILMAN_CORE_PASSWORD'

plan = SourceFileLoader('alegria_plan', str(HERE / 'plan-release.py')).load_module()
state = SourceFileLoader('alegria_executor_state', str(HERE / 'executor-state.py')).load_module()


def stdin_object(stream):
    row = stream.readline(LIMIT + 1)
    plan.need(1 < len(row) <= LIMIT and row.endswith(b'\n'), 'expected one bounded JSON record terminated by newline')
    plan.need(not stream.read(1), 'unexpected data after the record')
    return json.loads(row, object_pairs_hook=plan.object_pairs)


def trusted_dir(path):
    plan.need(path.is_absolute() and path.resolve(strict=True) == path, 'untrusted directory path')
    for parent in (path, *path.parents):
        info = parent.stat()
        plan.need(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                  'untrusted host evidence directory')
    return path


def trusted_file(path):
    """Fichier d'evidence root : regulier, sans lien, sans droit de groupe ni autre."""
    plan.need(path.is_file() and not path.is_symlink(), 'missing host evidence file')
    info = path.stat()
    plan.need(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o077,
              'untrusted host evidence file')
    return path


def host_rest_password():
    """Mot de passe REST du noyau, lu sur l'hote et jamais recu de l'appelant."""
    path = trusted_file(trusted_dir(MAILMAN_ROOT) / CORE_ENV_NAME)
    password = ''
    with path.open('r', encoding='utf-8') as stream:
        for line in stream:
            key, sep, value = line.rstrip('\n').partition('=')
            if sep and key == REST_KEY:
                plan.need(not password, 'duplicate mailman REST password on the host')
                password = value
    plan.need(len(password) >= 16, 'mailman REST password is missing or too short on the host')
    return password


def request(record):
    """Valide l'enregistrement et rend (action, bloc) ; tout le reste est refuse."""
    plan.need(isinstance(record, dict), 'invalid record')
    action = record.get('action')
    plan.need(action in ('on', 'off'), 'invalid action')
    plan.need(set(record) == ({'action', 'mailman'} if action == 'on' else {'action'}),
              'unexpected fields in the record')
    if action == 'off':
        return 'off', {}
    mailman = record['mailman']
    plan.need(isinstance(mailman, dict) and set(mailman) == set(state.MAILMAN_KEYS) - {CORE_PASSWORD},
              'mailman block must be complete and must not carry the REST password')
    plan.need(all(isinstance(value, str) and value for value in mailman.values()),
              'mailman block must carry text values')
    mailman = {**mailman, CORE_PASSWORD: host_rest_password()}
    state.check_mailman(mailman)
    return 'on', mailman


def render(values):
    raw = ''.join(f'{key}={values[key]}\n' for key in sorted(values)).encode('ascii')
    plan.need(1 <= len(raw) <= 16384, 'environment file would exceed its bound')
    return raw


def write_atomic(path, raw):
    temp = path.with_name(path.name + '.new')
    if temp.exists() or temp.is_symlink():
        os.unlink(temp)
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        os.write(fd, raw)
        os.fsync(fd)
    finally:
        os.close(fd)
    os.chmod(temp, 0o600)
    os.chown(temp, 0, 0)
    os.replace(temp, path)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def apply(action, mailman, conf, files, target):
    """Ecrit (ou retire) le bloc et rend le recu. Leve si la relecture refuse."""
    runtime_path = files / 'runtime.env'
    current = state.protected_env(runtime_path)
    migration = state.protected_env(files / 'migration.env')
    state.check_env(current, migration, target)
    previous = runtime_path.read_bytes()
    updated = {key: value for key, value in current.items() if not key.startswith(state.MAILMAN_PREFIX)}
    updated.update(mailman)
    raw = render(updated)
    digest = hashlib.sha256(raw).hexdigest()
    if raw == previous:
        return {'result': 'mailman-env-unchanged', 'action': action, 'keys': sorted(mailman), 'sha256': digest}
    stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    backup = files / f'runtime.env.{stamp}.bak'
    write_atomic(backup, previous)
    write_atomic(runtime_path, raw)
    try:
        state.check_env(state.protected_env(runtime_path), migration, target)
    except Exception:
        write_atomic(runtime_path, previous)
        raise
    return {'result': 'mailman-env-applied', 'action': action, 'keys': sorted(mailman),
            'backup': backup.name, 'sha256': digest}


def main():
    plan.need(len(sys.argv) == 1, 'forced command does not accept arguments')
    plan.need(os.geteuid() == 0, 'root only')
    plan.need(os.environ.get('SSH_ORIGINAL_COMMAND', '') in ('', 'alegria-preproduction-mailman-env'),
              'unsupported SSH command')
    conf = trusted_dir(ROOT)
    files = trusted_dir(conf / 'slot-files')
    signal.signal(signal.SIGALRM, lambda *_: (_ for _ in ()).throw(ValueError('record input timed out')))
    signal.alarm(12)
    try:
        action, mailman = request(stdin_object(sys.stdin.buffer))
    finally:
        signal.alarm(0)
    target = plan.read_input(conf / 'phase.json', trusted=True)['target']
    for lock in LOCKS:
        trusted_dir(lock.parent)
    with state.exclusive_locks(LOCKS):
        receipt = apply(action, mailman, conf, files, target)
    print(json.dumps(receipt, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, AttributeError, state.StateError) as exc:
        raise SystemExit('preproduction mailman env refused: '
                         + (str(exc) if isinstance(exc, (ValueError, state.StateError))
                            else 'invalid or unavailable evidence')) from None
