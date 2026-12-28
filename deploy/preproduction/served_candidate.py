#!/usr/bin/env python3
"""Prepare le repertoire d'un candidat de la preprod servie.

Le candidat est un projet Compose separe, sur un port de boucle locale libre, qui lit :

- le `runtime.env` partage de la preprod servie, en lecture seule, jamais reecrit ;
- un `mailman.env` propre au candidat, qui porte le bloc ALEGRIA_MAILMAN_* et le mot de
  passe REST du noyau, lu sur l'hote dans /opt/alegria-managed/mailman/core.env.

Le fichier partage n'est donc jamais modifie, ni avant ni apres la validation du candidat :
le retour arriere garde son environnement d'origine, et le candidat porte le sien.

Aucune valeur de secret n'est affichee : le rapport ne liste que les noms de variables.

Usage :
  served_candidate.py render --root DIR --project NOM --image DIGEST --port 18093 \
      --runtime-env FICHIER --mailman-core-env FICHIER --socket-dir REPERTOIRE
"""
import argparse
import os
import re
import stat
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
TEMPLATE = HERE / 'served_candidate.compose.yml'

IMAGE = re.compile(r'ghcr\.io/manudss/intranet-allegria-2027-preproduction@sha256:[0-9a-f]{64}')
PROJECT = re.compile(r'alegria-served-candidate-[0-9a-f]{8,40}')
FIRST_PORT = 18093
LAST_PORT = 18099
REST_KEY = 'MAILMAN_REST_PASSWORD'
PASSWORD_VARIABLE = 'ALEGRIA_MAILMAN_CORE_PASSWORD'
PLACEHOLDERS = ('exemple', 'example', 'change', 'motdepasse', 'password', 'remplacer', 'todo', 'xxxx')
CONTRACT = {
    'ALEGRIA_MAILMAN_MODE': 'preproduction',
    'ALEGRIA_MAILMAN_LIST_DOMAIN': 'test.liste.alegria2027.fr',
    'ALEGRIA_MAILMAN_STAGE_INSTANCE': 'recette',
    'ALEGRIA_MAILMAN_CORE_URL': 'http://core:8001/3.1/',
    'ALEGRIA_MAILMAN_CORE_USER': 'mailman-rest',
    'ALEGRIA_MAILMAN_WRITE_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_ENABLED': 'true',
    'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS': '60',
}
PLACEHOLDER = re.compile(r'__[A-Z_]+__')


class Refused(Exception):
    """Refus lisible, rendu tel quel au workflow."""


def need(condition, note):
    if not condition:
        raise Refused(note)


def check_image(image):
    need(IMAGE.fullmatch(image) is not None, 'image non epinglee par digest attendu')
    return image


def check_project(project):
    need(PROJECT.fullmatch(project) is not None, 'nom de projet inattendu')
    return project


def check_port(port):
    need(isinstance(port, int) and FIRST_PORT <= port <= LAST_PORT,
         f'port candidat hors de {FIRST_PORT}-{LAST_PORT}')
    return port


def read_rest_password(path):
    """Mot de passe REST du noyau, lu sur l'hote. Le proprietaire est verifie par l'appelant."""
    path = Path(path)
    need(path.is_file() and not path.is_symlink(), 'core.env absent ou lien symbolique')
    info = path.stat()
    need(stat.S_ISREG(info.st_mode), 'core.env n est pas un fichier regulier')
    need(info.st_nlink == 1, 'core.env a plusieurs liens')
    need(not info.st_mode & 0o077, 'core.env est lisible par un autre compte que root')
    password = ''
    with path.open('r', encoding='utf-8') as stream:
        for line in stream:
            key, sep, value = line.rstrip('\n').partition('=')
            if sep and key == REST_KEY:
                need(not password, 'plusieurs mots de passe REST dans core.env')
                password = value
    need(len(password) >= 16, 'mot de passe REST absent ou trop court sur l hote')
    need(not any(word in password.lower() for word in PLACEHOLDERS),
         'le mot de passe REST ressemble a un exemple')
    return password


def render_mailman_env(password):
    need(len(password) >= 16, 'mot de passe REST trop court')
    block = {**CONTRACT, PASSWORD_VARIABLE: password}
    return ''.join(f'{key}={block[key]}\n' for key in sorted(block))


def render_compose(template, project, image, port, runtime_env, mailman_env, socket_dir):
    check_project(project)
    check_image(image)
    check_port(port)
    values = {
        '__PROJECT__': project,
        '__IMAGE__': image,
        '__PORT__': str(port),
        '__RUNTIME_ENV__': str(runtime_env),
        '__MAILMAN_ENV__': str(mailman_env),
        '__SOCKET_DIR__': str(socket_dir),
    }
    for placeholder, value in values.items():
        need('\n' not in value and value, f'valeur invalide pour {placeholder}')
        template = template.replace(placeholder, value)
    left = PLACEHOLDER.search(template)
    need(left is None, 'modele incomplet : ' + (left.group(0) if left else ''))
    return template


def write_new(path, text, mode):
    """Ecrit un fichier neuf, jamais par-dessus un existant."""
    path = Path(path)
    need(not path.exists() and not path.is_symlink(), path.name + ' existe deja')
    handle, temporary = tempfile.mkstemp(dir=str(path.parent), prefix='.served-candidate-')
    try:
        with os.fdopen(handle, 'w', encoding='utf-8') as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return path


def prepare(root, project, image, port, runtime_env, mailman_core_env, socket_dir, template=None):
    root = Path(root)
    need(root.is_dir() and not root.is_symlink(), 'repertoire du candidat absent')
    need(not root.stat().st_mode & 0o077, 'repertoire du candidat trop ouvert')
    need(Path(runtime_env).is_file(), 'runtime.env partage absent')
    need(Path(socket_dir).is_dir(), 'repertoire de socket du broker absent')
    template_path = Path(template) if template else TEMPLATE
    template_text = template_path.read_text(encoding='utf-8')
    password = read_rest_password(mailman_core_env)
    compose_path = root / 'compose.yml'
    mailman_path = root / 'mailman.env'
    compose = render_compose(template_text, project, image, port, runtime_env, mailman_path, socket_dir)
    mailman = render_mailman_env(password)
    write_new(compose_path, compose, 0o644)
    try:
        write_new(mailman_path, mailman, 0o600)
    except Exception:
        compose_path.unlink(missing_ok=True)
        raise
    return compose_path, mailman_path


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    render = sub.add_parser('render')
    render.add_argument('--root', required=True)
    render.add_argument('--project', required=True)
    render.add_argument('--image', required=True)
    render.add_argument('--port', type=int, required=True)
    render.add_argument('--runtime-env', required=True)
    render.add_argument('--mailman-core-env', required=True)
    render.add_argument('--socket-dir', required=True)
    render.add_argument('--template')
    arguments = parser.parse_args(argv)
    try:
        compose, mailman = prepare(arguments.root, arguments.project, arguments.image,
                                   arguments.port, arguments.runtime_env, arguments.mailman_core_env,
                                   arguments.socket_dir, arguments.template)
    except Refused as error:
        print('refus : ' + str(error), file=sys.stderr)
        return 2
    print('compose ecrit : ' + str(Path(arguments.root) / 'compose.yml'))
    print('environnement Mailman ecrit : ' + str(Path(arguments.root) / 'mailman.env') + ' (0600)')
    print('bloc ALEGRIA_MAILMAN_* complet, mot de passe lu sur l hote, jamais affiche')
    print('runtime.env partage : non modifie')
    return 0


if __name__ == '__main__':
    sys.exit(main())
