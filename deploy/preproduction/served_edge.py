#!/usr/bin/env python3
"""Bascule des trois amonts de la preprod servie, sous verrou et avec copie de retour.

Le Caddyfile de l'hote sert trois hotes de test :

- test-intranet : le capteur de code (127.0.0.1:18088) pour une seule route POST,
  tout le reste vers l'API d'intranet (127.0.0.1:18092) ;
- test-site et test-m : la meme API (127.0.0.1:18089), avec une reecriture de prefixe.

Une bascule remplace les deux amonts applicatifs (18092 et 18089) par le port du
candidat, et ne touche jamais au capteur. Le fichier est sauvegarde avant, valide
par `caddy validate` sur une copie temporaire, puis remplace et recharge.

Usage :
  served_edge.py plan   --file Caddyfile --port 18093
  served_edge.py switch --file Caddyfile --port 18093 --backup DIR
  served_edge.py rollback --file Caddyfile --backup DIR
"""
import argparse
import os
import shutil
import subprocess
import sys
import tempfile

CAPTURE = 18088
INTRANET = 18092
INTERFACES = 18089
FIRST_CANDIDATE_PORT = 18093
LAST_CANDIDATE_PORT = 18099


class EdgeError(Exception):
    pass


def count_port(text, port):
    return text.count(f'127.0.0.1:{port}')


def check_source(text):
    """Refuse un Caddyfile qui ne ressemble pas a la disposition connue."""
    if count_port(text, CAPTURE) != 1:
        raise EdgeError(f'capteur {CAPTURE} attendu une fois, trouve {count_port(text, CAPTURE)}')
    if count_port(text, INTRANET) != 1:
        raise EdgeError(f'amont intranet {INTRANET} attendu une fois, trouve {count_port(text, INTRANET)}')
    if count_port(text, INTERFACES) != 2:
        raise EdgeError(f'amont site et m {INTERFACES} attendu deux fois, trouve {count_port(text, INTERFACES)}')
    if 'reverse_proxy @neon_preprod_capture 127.0.0.1:%d' % CAPTURE not in text:
        raise EdgeError('route de capture absente ou de forme inattendue')
    return text


def check_port(port):
    if not isinstance(port, int) or not FIRST_CANDIDATE_PORT <= port <= LAST_CANDIDATE_PORT:
        raise EdgeError(f'port candidat hors de {FIRST_CANDIDATE_PORT}-{LAST_CANDIDATE_PORT}')


def rewrite(text, port):
    """Retourne le Caddyfile avec les deux amonts applicatifs pointes sur le candidat."""
    check_source(text)
    check_port(port)
    result = text.replace(f'127.0.0.1:{INTRANET}', f'127.0.0.1:{port}')
    result = result.replace(f'127.0.0.1:{INTERFACES}', f'127.0.0.1:{port}')
    if count_port(result, CAPTURE) != 1:
        raise EdgeError('la bascule aurait modifie le capteur')
    if count_port(result, port) != 3:
        raise EdgeError(f'amonts du candidat attendus trois fois, trouve {count_port(result, port)}')
    if count_port(result, INTRANET) or count_port(result, INTERFACES):
        raise EdgeError('un ancien amont subsiste apres la bascule')
    return result


def current_port(text):
    """Port applicatif actuellement servi, ou None si le fichier n'est pas reconnu."""
    if count_port(text, INTRANET) == 1 and count_port(text, INTERFACES) == 2:
        return INTRANET
    for port in range(FIRST_CANDIDATE_PORT, LAST_CANDIDATE_PORT + 1):
        if count_port(text, port) == 3:
            return port
    return None


def validate(path):
    """Valide un Caddyfile avec le binaire de l'hote, sans toucher au service."""
    binary = shutil.which('caddy')
    if binary is None:
        raise EdgeError('binaire caddy introuvable')
    completed = subprocess.run([binary, 'validate', '--config', path, '--adapter', 'caddyfile'],
                               capture_output=True, text=True)
    if completed.returncode != 0:
        raise EdgeError('caddy refuse le fichier : ' + (completed.stderr or completed.stdout).strip())


def write_validated(path, text):
    """Ecrit a cote, valide, puis remplace. Un fichier refuse ne remplace jamais l'existant."""
    directory = os.path.dirname(os.path.abspath(path))
    handle, temporary = tempfile.mkstemp(dir=directory, prefix='.served-edge-')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as stream:
            stream.write(text)
        os.chmod(temporary, 0o644)
        validate(temporary)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def backup(path, directory, port):
    os.makedirs(directory, exist_ok=True)
    target = os.path.join(directory, f'edge-before-{port}.caddy')
    if os.path.exists(target):
        raise EdgeError(f'une sauvegarde existe deja : {target}')
    shutil.copy2(path, target)
    return target


def latest_backup(directory):
    if not os.path.isdir(directory):
        raise EdgeError(f'aucune sauvegarde dans {directory}')
    names = [n for n in os.listdir(directory) if n.startswith('edge-before-') and n.endswith('.caddy')]
    if not names:
        raise EdgeError(f'aucune sauvegarde dans {directory}')
    names.sort(key=lambda n: os.path.getmtime(os.path.join(directory, n)))
    return os.path.join(directory, names[-1])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    plan = sub.add_parser('plan')
    plan.add_argument('--file', required=True)
    plan.add_argument('--port', type=int, required=True)
    switch = sub.add_parser('switch')
    switch.add_argument('--file', required=True)
    switch.add_argument('--port', type=int, required=True)
    switch.add_argument('--backup', required=True)
    back = sub.add_parser('rollback')
    back.add_argument('--file', required=True)
    back.add_argument('--backup', required=True)
    arguments = parser.parse_args(argv)
    try:
        with open(arguments.file, encoding='utf-8') as stream:
            text = stream.read()
        if arguments.command == 'plan':
            print(f'port actuel : {current_port(text)}')
            rewrite(text, arguments.port)
            print(f'bascule possible vers {arguments.port}')
        elif arguments.command == 'switch':
            target = backup(arguments.file, arguments.backup, arguments.port)
            print(f'sauvegarde : {target}')
            write_validated(arguments.file, rewrite(text, arguments.port))
            print(f'bascule ecrite vers {arguments.port}')
        else:
            source = latest_backup(arguments.backup)
            with open(source, encoding='utf-8') as stream:
                saved = stream.read()
            write_validated(arguments.file, check_source(saved))
            print(f'retour arriere depuis {source}')
    except EdgeError as error:
        print(f'refus : {error}', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main())
