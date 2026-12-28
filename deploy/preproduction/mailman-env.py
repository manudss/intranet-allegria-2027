#!/usr/bin/env python3
"""Commande forcee de la preprod servie : ecrit ou retire le bloc ALEGRIA_MAILMAN_*.

Cible : /opt/alegria-preproduction/runtime.env, le fichier que lit le conteneur api de la
preprod reellement servie (test-intranet.alegria2027.fr). Ce n'est pas le slot-files de
l'executeur OVH de deploy/ovh, qui n'est pas installe sur l'hote.

Un seul enregistrement JSON sur stdin, jamais d'argument : les arguments sont visibles
dans `ps` et dans les journaux de sudo, pas stdin.

Le mot de passe REST ne vient pas de l'appelant : il est lu sur l'hote, dans
/opt/alegria-managed/mailman/core.env, le fichier que le role d'installation du noyau
ecrit en root 0600. Aucun secret ne traverse GitHub.

Le fichier est reecrit en conservant tout ce qui n'est pas du bloc : les autres lignes
restent identiques et dans le meme ordre. Sauvegarde horodatee, ecriture atomique, relecture
de controle, restauration si la relecture refuse. Le conteneur api doit ensuite etre
redemarre (un deploiement) pour relire le fichier : cette commande ne le fait pas.
"""
from pathlib import Path
import fcntl
import hashlib
import json
import os
import re
import signal
import stat
import sys
import time

PREFIX = 'ALEGRIA_MAILMAN_'
KEYS = ('ALEGRIA_MAILMAN_MODE', 'ALEGRIA_MAILMAN_LIST_DOMAIN', 'ALEGRIA_MAILMAN_STAGE_INSTANCE',
        'ALEGRIA_MAILMAN_CORE_URL', 'ALEGRIA_MAILMAN_CORE_USER', 'ALEGRIA_MAILMAN_CORE_PASSWORD',
        'ALEGRIA_MAILMAN_WRITE_ENABLED', 'ALEGRIA_MAILMAN_SYNC_ENABLED',
        'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS')
PLACEHOLDERS = ('exemple', 'example', 'change', 'motdepasse', 'password', 'remplacer', 'todo', 'xxxx')
ROOT = Path('/opt/alegria-preproduction')
RUNTIME = ROOT / 'runtime.env'
LOCK = ROOT / '.deploy.lock'
MAILMAN_ROOT = Path('/opt/alegria-managed/mailman')
CORE_ENV = MAILMAN_ROOT / 'core.env'
REST_KEY = 'MAILMAN_REST_PASSWORD'
CORE_PASSWORD = 'ALEGRIA_MAILMAN_CORE_PASSWORD'
DATABASE_KEY = 'DATABASE_URL'
LIMIT = 8192
ENV_LIMIT = 16384
ENTRY = re.compile(r'[A-Z][A-Z0-9_]{2,80}')


class Refused(Exception):
    """Refus lisible, rendu tel quel au workflow."""


def need(ok, note):
    if not ok:
        raise Refused(note)


def trusted_dir(path):
    need(path.is_absolute() and path.resolve(strict=True) == path, 'untrusted directory path')
    for parent in (path, *path.parents):
        info = parent.stat()
        need(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
             'untrusted host directory')
    return path


def trusted_file(path, mode_mask=0o077):
    need(path.is_file() and not path.is_symlink(), 'missing host file')
    info = path.stat()
    need(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
         and not info.st_mode & mode_mask, 'untrusted host file')
    return path


def host_rest_password():
    """Mot de passe REST du noyau, lu sur l'hote et jamais recu de l'appelant."""
    path = trusted_file(trusted_dir(MAILMAN_ROOT) / CORE_ENV.name)
    password = ''
    with path.open('r', encoding='utf-8') as stream:
        for line in stream:
            key, sep, value = line.rstrip('\n').partition('=')
            if sep and key == REST_KEY:
                need(not password, 'duplicate mailman REST password on the host')
                password = value
    need(len(password) >= 16, 'mailman REST password is missing or too short on the host')
    return password


def stdin_object(stream):
    row = stream.readline(LIMIT + 1)
    need(1 < len(row) <= LIMIT and row.endswith(b'\n'), 'expected one bounded JSON record')
    need(not stream.read(1), 'unexpected data after the record')
    return json.loads(row, object_pairs_hook=object_pairs)


def object_pairs(pairs):
    out = {}
    for key, value in pairs:
        need(key not in out, 'duplicate key in the record')
        out[key] = value
    return out


def check_mailman(block):
    """Memes valeurs figees que le contrat de l'executeur, pour la preprod de recette."""
    need(block['ALEGRIA_MAILMAN_MODE'] == 'preproduction', 'mailman mode is not preproduction')
    need(block['ALEGRIA_MAILMAN_LIST_DOMAIN'] == 'test.liste.alegria2027.fr',
         'mailman list domain is not the staging domain')
    need(re.fullmatch(r'[a-z0-9]{3,10}', block['ALEGRIA_MAILMAN_STAGE_INSTANCE']),
         'invalid mailman stage instance')
    need(block['ALEGRIA_MAILMAN_CORE_URL'] == 'http://core:8001/3.1/',
         'mailman core is not the shared internal network')
    need(block['ALEGRIA_MAILMAN_CORE_USER'] == 'mailman-rest', 'mailman REST user is not the managed one')
    password = block['ALEGRIA_MAILMAN_CORE_PASSWORD']
    need(len(password) >= 16 and not any(word in password.lower() for word in PLACEHOLDERS),
         'mailman REST password looks like a placeholder')
    need(block['ALEGRIA_MAILMAN_WRITE_ENABLED'] in ('true', 'false')
         and block['ALEGRIA_MAILMAN_SYNC_ENABLED'] in ('true', 'false'), 'invalid mailman enable flag')
    need(not (block['ALEGRIA_MAILMAN_WRITE_ENABLED'] == 'true'
              and block['ALEGRIA_MAILMAN_SYNC_ENABLED'] != 'true'),
         'mailman write requires the synchronization loop')
    interval = block['ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS']
    need(re.fullmatch(r'[0-9]{1,4}', interval) and 15 <= int(interval) <= 3600,
         'invalid mailman synchronization interval')


def request(record):
    need(isinstance(record, dict), 'invalid record')
    action = record.get('action')
    need(action in ('on', 'off'), 'invalid action')
    need(set(record) == ({'action', 'mailman'} if action == 'on' else {'action'}),
         'unexpected fields in the record')
    if action == 'off':
        return 'off', {}
    sent = record['mailman']
    need(isinstance(sent, dict) and set(sent) == set(KEYS) - {CORE_PASSWORD},
         'mailman block must be complete and must not carry the REST password')
    need(all(isinstance(value, str) and value for value in sent.values()),
         'mailman block must carry text values')
    block = {**sent, CORE_PASSWORD: host_rest_password()}
    check_mailman(block)
    return 'on', block


def read_runtime():
    """Rend (lignes conservees, lignes du bloc actuel, valeurs hors bloc)."""
    path = trusted_file(RUNTIME)
    raw = path.read_bytes()
    need(1 <= len(raw) <= ENV_LIMIT and raw.endswith(b'\n') and b'\r' not in raw,
         'invalid runtime.env layout')
    text = raw.decode('ascii')
    kept, block, values = [], {}, {}
    for line in text.splitlines():
        if not line or line.startswith('#'):
            kept.append(line)
            continue
        key, sep, value = line.partition('=')
        need(sep and ENTRY.fullmatch(key) and value and all(33 <= ord(c) <= 126 for c in value),
             'invalid entry in runtime.env')
        if key.startswith(PREFIX):
            need(key not in block, 'duplicate mailman entry in runtime.env')
            block[key] = value
        else:
            need(key not in values, 'duplicate entry in runtime.env')
            values[key] = value
            kept.append(line)
    need(DATABASE_KEY in values, 'runtime.env does not carry the database URL')
    need(not block or set(block) == set(KEYS), 'existing mailman block is incomplete')
    return kept, block, values


def render(kept, block):
    lines = list(kept)
    if block:
        lines += [f'{key}={block[key]}' for key in sorted(block)]
    raw = ('\n'.join(lines) + '\n').encode('ascii')
    need(1 <= len(raw) <= ENV_LIMIT, 'runtime.env would exceed its bound')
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


def apply(action, block):
    trusted_dir(ROOT)
    kept, current, values = read_runtime()
    previous = RUNTIME.read_bytes()
    wanted = block if action == 'on' else {}
    raw = render(kept, wanted)
    digest = hashlib.sha256(raw).hexdigest()
    if raw == previous:
        return {'result': 'mailman-env-unchanged', 'action': action, 'keys': sorted(wanted),
                'sha256': digest, 'restart': 'required' if wanted else 'none'}
    stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    backup = ROOT / f'runtime.env.{stamp}.bak'
    write_atomic(backup, previous)
    write_atomic(RUNTIME, raw)
    try:
        _, written, after = read_runtime()
        need(after.get(DATABASE_KEY) == values[DATABASE_KEY], 'database URL changed while writing')
        need(set(written) == set(wanted) and all(written[key] == wanted[key] for key in wanted),
             'written mailman block does not match the request')
        if wanted:
            check_mailman(written)
    except Exception:
        write_atomic(RUNTIME, previous)
        raise
    return {'result': 'mailman-env-applied', 'action': action, 'keys': sorted(wanted),
            'backup': backup.name, 'sha256': digest, 'restart': 'required' if wanted else 'none'}


def main():
    need(len(sys.argv) == 1, 'forced command does not accept arguments')
    need(os.geteuid() == 0, 'root only')
    need(os.environ.get('SSH_ORIGINAL_COMMAND', '') in ('', 'alegria-preproduction-mailman-env'),
         'unsupported SSH command')
    signal.signal(signal.SIGALRM, lambda *_: (_ for _ in ()).throw(Refused('record input timed out')))
    signal.alarm(12)
    try:
        record = stdin_object(sys.stdin.buffer)
    finally:
        signal.alarm(0)
    action, block = request(record)
    fd = os.open(LOCK, os.O_RDONLY | os.O_NOFOLLOW | os.O_CREAT, 0o600)
    try:
        info = os.fstat(fd)
        need(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1,
             'unsafe deploy lock')
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused('a preproduction deploy is running') from None
        receipt = apply(action, block)
    finally:
        os.close(fd)
    print(json.dumps(receipt, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except Refused as exc:
        raise SystemExit('preproduction mailman env refused: ' + str(exc)) from None
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise SystemExit('preproduction mailman env refused: invalid or unavailable evidence') from None
