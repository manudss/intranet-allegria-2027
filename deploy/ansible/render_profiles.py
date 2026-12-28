#!/usr/bin/env python3
"""Render separate candidate Compose files without calling Docker or reading secrets."""
import argparse
import json
import os
import re
import stat
from pathlib import Path

PROFILES = {
    'nextcloud': {'web': 'docker.io/library/nextcloud', 'postgres': 'docker.io/library/postgres',
                  'cache': 'docker.io/library/redis'},
    'visio': {name: 'ghcr.io/jitsi/' + name for name in ('web', 'prosody', 'jicofo', 'jvb')},
    'mail-capture': {'capture': 'docker.io/axllent/mailpit'},
    # Mailman 3 : noyau REST et base dediee. Pas de MTA dans ce lot : le noyau expose LMTP
    # sur le reseau interne, et la passerelle SMTP sera un profil separe.
    'mailman': {'core': 'docker.io/maxking/mailman-core',
                'database': 'docker.io/library/postgres'},
}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def absolute(path):
    return isinstance(path, str) and re.fullmatch(r'/[a-z0-9_./-]{8,180}', path) and '..' not in path.split('/')


def bind(source, target):
    return {'type': 'bind', 'source': source, 'target': target, 'read_only': True,
            'bind': {'create_host_path': False}}


def base(image):
    return {'image': image, 'pull_policy': 'never', 'restart': 'unless-stopped',
            'security_opt': ['no-new-privileges:true'], 'platform': 'linux/amd64',
            'logging': {'driver': 'local', 'options': {'max-size': '8m', 'max-file': '2'}}}


def secret(files, role, root):
    if role not in files:
        raise ValueError('input missing: ' + role)
    files[role] = {'file': f'{root}/{role}'}
    return role


def nextcloud(images, port, root):
    files = dict.fromkeys(('pg-password', 'redis-password', 'redis-config'))
    web = {**base(images['web']), 'ports': [f'127.0.0.1:{port}:80'], 'depends_on': ['postgres', 'cache'],
           'environment': {'POSTGRES_HOST': 'postgres', 'POSTGRES_DB': 'nextcloud', 'POSTGRES_USER': 'nextcloud',
                           'POSTGRES_PASSWORD_FILE': '/run/secrets/pg-password', 'REDIS_HOST': 'cache',
                           'REDIS_HOST_PASSWORD_FILE': '/run/secrets/redis-password'},
           'secrets': [secret(files, name, root) for name in ('pg-password', 'redis-password')],
           'volumes': ['cloud-data:/var/www/html']}
    pg = {**base(images['postgres']), 'secrets': [secret(files, 'pg-password', root)],
          'environment': {'POSTGRES_DB': 'nextcloud', 'POSTGRES_USER': 'nextcloud',
                          'POSTGRES_PASSWORD_FILE': '/run/secrets/pg-password'},
          'volumes': ['cloud-sql:/var/lib/postgresql/data'],
          'healthcheck': {'test': ['CMD', 'pg_isready', '-U', 'nextcloud', '-d', 'nextcloud'], 'interval': '5s',
                          'timeout': '3s', 'retries': 12}}
    cache = {**base(images['cache']), 'secrets': [secret(files, 'redis-config', root)],
             'command': ['redis-server', '/run/secrets/redis-config'], 'read_only': True,
             'tmpfs': ['/data:size=64m']}
    return {'services': {'web': web, 'postgres': pg, 'cache': cache}, 'secrets': files,
            'volumes': {'cloud-data': {}, 'cloud-sql': {}}}


def visio(images, port, root):
    services = {name: {**base(image), 'env_file': [{'path': f'{root}/{name}.env', 'format': 'raw'}],
                       'volumes': [f'{name}-config:/config']}
                for name, image in images.items()}
    # This renders the four processes and their ownership only. No UDP is published,
    # and no external TURN/STUN/certificate or room policy is inferred from the old pilot.
    services['web']['ports'] = [f'127.0.0.1:{port}:80']
    services['jicofo']['depends_on'] = ['prosody']
    services['jvb']['depends_on'] = ['prosody']
    services['prosody']['volumes'].append('prosody-state:/var/lib/prosody')
    services['web']['volumes'].append('transcripts:/usr/share/jitsi-meet/transcripts')
    return {'services': services, 'volumes': {name: {} for name in (*[f'{k}-config' for k in images],
                                                                  'prosody-state', 'transcripts')}}


def mail_capture(images, port, root):
    capture = {**base(images['capture']), 'ports': [f'127.0.0.1:{port}:8025'],
               'environment': {'MP_UI_AUTH_FILE': '/run/secrets/ui-auth', 'MP_SMTP_AUTH_FILE': '/run/secrets/smtp-auth',
                               'MP_SMTP_REQUIRE_TLS': 'true', 'MP_SMTP_TLS_CERT': '/run/secrets/smtp-cert',
                               'MP_SMTP_TLS_KEY': '/run/secrets/smtp-key', 'MP_DATABASE': '/data/mailpit.db'},
               'volumes': ['capture-data:/data'],
               'secrets': ['ui-auth', 'smtp-auth', 'smtp-key', 'smtp-cert'],
               'networks': ['capture', 'read-ui']}
    # No port 25/465 and no relay route. The private SMTP ingress and a tested
    # deny-egress policy remain separate acceptance checks before opening capture.
    return {'services': {'capture': capture}, 'volumes': {'capture-data': {}},
            'networks': {'capture': {'internal': True}, 'read-ui': {}},
            'secrets': {name: {'file': f'{root}/{name}'} for name in capture['secrets']}}


def mailman(images, port, root):
    # Aucun port publie, pas meme en boucle locale : le REST n'est joignable que dans le
    # reseau interne, par le nom `core`. L'operateur passe par `docker compose exec`
    # (voir mailman-verify.yml). Le port du plan reste reserve, il n'ouvre rien.
    core = {**base(images['core']),
            'env_file': [{'path': f'{root}/core.env', 'format': 'raw'}],
            'depends_on': ['database'],
            'volumes': ['core-var:/opt/mailman/var'],
            'networks': ['mailman']}
    database = {**base(images['database']),
                'env_file': [{'path': f'{root}/database.env', 'format': 'raw'}],
                'volumes': ['mailman-db:/var/lib/postgresql/data'],
                'networks': ['mailman'],
                'healthcheck': {'test': ['CMD-SHELL', 'pg_isready -U mailman'], 'interval': '5s',
                                'timeout': '3s', 'retries': 12}}
    # Nothing is published on the host: LMTP stays on the internal network, no SMTP port
    # is opened, and the network has no route out.
    return {'services': {'core': core, 'database': database},
            'volumes': {'core-var': {}, 'mailman-db': {}},
            'networks': {'mailman': {'internal': True}}}


def render_profile(name, references, port, root):
    """Rend un seul profil revu, avec ses propres bornes de port et de racine."""
    require(name in PROFILES, 'unknown profile')
    require(type(port) is int and 19100 <= port <= 19199, 'invalid local port')
    require(root == f'/opt/alegria-managed/{name}', 'profile root must be ' + f'/opt/alegria-managed/{name}')
    repositories = PROFILES[name]
    require(isinstance(references, dict) and set(references) == set(repositories), 'unreviewed image role set')
    for role, repository in repositories.items():
        require(isinstance(references[role], str) and re.fullmatch(re.escape(repository) + r'@sha256:[0-9a-f]{64}', references[role]),
                'expected reviewed digest for ' + name + '/' + role)
    func = {'nextcloud': nextcloud, 'visio': visio, 'mail-capture': mail_capture,
            'mailman': mailman}[name]
    return {'name': f'alegria-target-{name}', **func(references, port, root)}


def render(inventory):
    require(isinstance(inventory, dict) and set(inventory) == {'classification', 'profiles'}, 'unexpected inventory')
    require(inventory['classification'] == 'review-only', 'live profile rendering disabled')
    profiles = inventory['profiles']
    require(isinstance(profiles, dict) and set(profiles) == set(PROFILES), 'unreviewed profile set')
    out, ports = {}, set()
    for name, repositories in PROFILES.items():
        cfg = profiles[name]
        require(isinstance(cfg, dict) and set(cfg) == {'references', 'local_port', 'private_root'}, 'unexpected profile fields')
        refs, port, root = cfg['references'], cfg['local_port'], cfg['private_root']
        require(type(port) is int and 19110 <= port <= 19139 and port not in ports, 'invalid or overlapping local port')
        ports.add(port)
        require(absolute(root) and root == f'/etc/alegria-managed/{name}', 'profile secrets must be separate from existing services')
        require(isinstance(refs, dict) and set(refs) == set(repositories), 'unreviewed image role set')
        for role, repository in repositories.items():
            require(isinstance(refs[role], str) and re.fullmatch(re.escape(repository) + r'@sha256:[0-9a-f]{64}', refs[role]),
                    'expected reviewed digest for ' + name + '/' + role)
        func = {'nextcloud': nextcloud, 'visio': visio, 'mail-capture': mail_capture,
                'mailman': mailman}[name]
        out[name] = {'name': f'alegria-target-{name}', **func(refs, port, root)}
    return out


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('--inventory', type=Path, required=True)
    cli.add_argument('--out', type=Path, required=True)
    settings = cli.parse_args()
    try:
        require(not settings.out.exists(), 'output must be a new private directory')
        with settings.inventory.open('rb') as f:
            raw = f.read(32769)
        require(len(raw) <= 32768, 'inventory too large')
        data = render(json.loads(raw))
        settings.out.mkdir(mode=0o700)
        for name, compose in data.items():
            with open(settings.out / (name + '.compose.json'), 'x', opener=lambda p, flags: os.open(p, flags, 0o600)) as out:
                json.dump(compose, out, sort_keys=True, indent=2)
                out.write('\n')
    except (TypeError, ValueError, OSError) as error:
        cli.exit(1, f'profile render refused: {error}\n')


if __name__ == '__main__':
    main()
