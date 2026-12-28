#!/usr/bin/env python3
"""Prepare l'installation Mailman d'un hote declare : validation, Compose, chemins des secrets.

Ne lit aucun secret depuis le depot, n'ecrit rien et ne parle a personne : la sortie ne
contient que des chemins et une description Compose. Les valeurs sensibles restent dans les
variables passees par l'operateur, ecrites sur l'hote par la tache Ansible avec `no_log`.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from render_profiles import render_profile

ROOT = '/opt/alegria-managed/mailman'
PROJECT = 'alegria-target-mailman'
IMAGES = {'core': 'docker.io/maxking/mailman-core',
          'database': 'docker.io/library/postgres'}
PORT_MIN, PORT_MAX = 19100, 19199
KEY = re.compile(r'[A-Z][A-Z0-9_]{1,60}')
# Une valeur tient sur une ligne sans espace : le format `env_file` de Compose ne cite pas
# les valeurs, donc une espace ou un diese changerait le fichier lu par le conteneur.
VALUE = re.compile(r'[!-~]{1,400}')
DATABASE_URL = re.compile(r'postgresql://([^:@]+):([^:@]+)@([^:/@]+):(\d+)/([A-Za-z0-9_]+)')
CORE_KEYS = frozenset({'DATABASE_URL', 'DATABASE_TYPE', 'DATABASE_CLASS', 'MAILMAN_REST_USER',
                       'MAILMAN_REST_PASSWORD', 'MAILMAN_REST_PORT', 'MM_HOSTNAME'})
DATABASE_KEYS = frozenset({'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD'})
POSTGRES_CLASS = 'mailman.database.postgresql.PostgreSQLDatabase'
# Valeurs fixes de l'installation : elles vivent ici, pas dans un secret. Seuls les deux
# mots de passe sont fournis par l'operateur.
REST_USER = 'mailman-rest'
DATABASE_NAME = 'mailmandb'
DATABASE_USER = 'mailman'
DATABASE_HOST = 'database'
DATABASE_PORT = '5432'


def environment(postgres_password, rest_password):
    """Compose les deux fichiers d'environnement a partir des deux seuls secrets."""
    return {
        'core': {
            'DATABASE_URL': f'postgresql://{DATABASE_USER}:{postgres_password}'
                            f'@{DATABASE_HOST}:{DATABASE_PORT}/{DATABASE_NAME}',
            'DATABASE_TYPE': 'postgres',
            'DATABASE_CLASS': POSTGRES_CLASS,
            'MAILMAN_REST_USER': REST_USER,
            'MAILMAN_REST_PASSWORD': rest_password,
            'MAILMAN_REST_PORT': '8001',
            'MM_HOSTNAME': '0.0.0.0',
        },
        'database': {
            'POSTGRES_DB': DATABASE_NAME,
            'POSTGRES_USER': DATABASE_USER,
            'POSTGRES_PASSWORD': postgres_password,
        },
    }


def require(valid, reason):
    if not valid:
        raise ValueError(reason)


def checked_env(service, values, allowed):
    require(isinstance(values, dict) and values, 'missing environment for ' + service)
    require(set(values) <= allowed, 'unexpected variable in ' + service)
    require(allowed <= set(values), 'missing variable in ' + service)
    for key, value in values.items():
        require(KEY.fullmatch(key) is not None, 'invalid variable name in ' + service)
        require(isinstance(value, str) and VALUE.fullmatch(value) is not None,
                'value must be one printable line without spaces: ' + service + '/' + key)
    return values


def plan(spec):
    require(isinstance(spec, dict), 'unexpected input')
    require(set(spec) <= {'root', 'port', 'images', 'env', 'api_container'}, 'unexpected fields')
    require(spec.get('root', ROOT) == ROOT, 'root must be ' + ROOT)

    port = spec.get('port')
    require(type(port) is int and PORT_MIN <= port <= PORT_MAX, 'port must be a free loopback port')

    images = spec.get('images')
    require(isinstance(images, dict) and set(images) == set(IMAGES), 'one pinned image per role')
    for role, repository in IMAGES.items():
        require(isinstance(images[role], str)
                and re.fullmatch(re.escape(repository) + r'@sha256:[0-9a-f]{64}', images[role]) is not None,
                'digest required for ' + role)

    env = spec.get('env')
    require(isinstance(env, dict) and set(env) == set(IMAGES), 'environment per service')
    core = checked_env('core', env['core'], CORE_KEYS)
    database = checked_env('database', env['database'], DATABASE_KEYS)

    require(core['DATABASE_TYPE'] == 'postgres', 'DATABASE_TYPE must be postgres')
    require(core['DATABASE_CLASS'] == POSTGRES_CLASS, 'DATABASE_CLASS must be the PostgreSQL class')
    require(core['MAILMAN_REST_USER'] == REST_USER, 'MAILMAN_REST_USER must stay ' + REST_USER)
    require(core['MAILMAN_REST_PORT'] == '8001', 'MAILMAN_REST_PORT must stay 8001')
    require(core['MM_HOSTNAME'] == '0.0.0.0', 'MM_HOSTNAME must bind the container interfaces')

    url = DATABASE_URL.fullmatch(core['DATABASE_URL'])
    require(url is not None, 'DATABASE_URL must be postgresql://user:password@database:5432/name')
    user, password, host, database_port, name = url.groups()
    require(host == DATABASE_HOST and database_port == DATABASE_PORT,
            'DATABASE_URL must reach the compose database service')
    require(user == database['POSTGRES_USER'], 'DATABASE_URL user must match POSTGRES_USER')
    require(name == database['POSTGRES_DB'], 'DATABASE_URL name must match POSTGRES_DB')
    require(password == database['POSTGRES_PASSWORD'], 'DATABASE_URL password must match POSTGRES_PASSWORD')

    api_container = spec.get('api_container') or None
    if api_container is not None:
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,62}', api_container) is not None,
                'invalid container name to attach')

    compose = render_profile('mailman', images, port, ROOT)
    return {'project': PROJECT,
            'root': ROOT,
            'compose': compose,
            'env_files': [{'service': service, 'path': f'{ROOT}/{service}.env'}
                          for service in ('core', 'database')],
            'network': f'{PROJECT}_mailman',
            # Le noyau versionne son API sous /3.1/ ; la racine repond 404.
            # Le noyau ne publie aucun port : cette adresse ne vit que dans le reseau interne.
            'rest_health': 'http://core:8001/3.1/system/versions',
            'api_container': api_container}


def main():
    try:
        print(json.dumps(plan(json.load(sys.stdin)), sort_keys=True))
    except (ValueError, TypeError) as error:
        sys.exit(f'mailman install refused: {error}')


if __name__ == '__main__':
    main()
