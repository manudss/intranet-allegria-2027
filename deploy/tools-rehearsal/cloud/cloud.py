#!/usr/bin/env python3
"""Standalone Nextcloud/Collectives installer. DNS, Caddy and host firewall are never changed."""
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tarfile
import time
from urllib.request import Request, build_opener, ProxyHandler, HTTPRedirectHandler

ROOT = Path(__file__).resolve().parent
PROJECT = None  # Set by the isolated launcher before using Docker.
APP = ROOT / 'vendor/collectives-4.9.0.tar.gz'
APP_SHA = 'fb3c3e12fe6279a6f3c28adc6676119c7c6bf6ed5560a51b881654212f82df4a'
IMAGES = {
    'web': 'nextcloud:35.0.4-apache@sha256:5595ae2387a168ecb18f68deb26bd6d18da38e10da689a1b229cc74a231a40cc',
    'postgres': 'postgres:17.12-bookworm@sha256:b05ed042e6779f57c6a9b67eb475035c254a7ac8b6dfb1280491aa5bd83da3b8',
    'cache': 'redis:8.8.6-trixie@sha256:ef1f11f58200523aa62f1838b1e8021d13f3a451dfaafc18623e9ba21008bbf4',
}


def require(value, why):
    if not value:
        raise ValueError(why)


def host(value):
    require(len(value) <= 253 and re.fullmatch(
        r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]', value),
        'Use a lowercase complete DNS hostname such as cloud.example.fr.')
    return value


def port(value):
    n = int(value)
    require(n == 18188, 'The rehearsal must use its fixed loopback port.')
    return str(n)


def private_dir(raw, create=False):
    p = Path(raw).absolute()
    require(re.fullmatch(r'/[A-Za-z0-9._/-]+', str(p)) and p == p.resolve(),
            'Use a dedicated absolute state path with no symlinks or spaces.')
    require(str(p) not in {'/', '/root', '/etc', '/var', '/opt', '/home', '/tmp', '/var/lib', str(Path.home())},
            'Refusing a generic or system state directory.')
    if create:
        p.mkdir(mode=0o700, exist_ok=True)
    st = p.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.geteuid() and not st.st_mode & 0o077,
            'State directory must be private and owned by the operator (0700).')
    return p


def write_new(path, payload, mode):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'wb') as out:
        out.write(payload)
        out.flush()
        os.fsync(out.fileno())
    os.chmod(path, mode)


def assert_regular(path, mode):
    st = path.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid() and stat.S_IMODE(st.st_mode) == mode,
            'Unexpected mode or ownership for a deployment file. No files changed.')


def redis_config(password):
    return ('bind 0.0.0.0\nprotected-mode yes\nport 6379\nrequirepass ' + password +
            '\nsave ""\nappendonly no\nmaxmemory 128mb\nmaxmemory-policy noeviction\n').encode()


def prepare(p, fqdn, web_port):
    fqdn, web_port = host(fqdn), port(web_port)
    if (p / 'cloud.env').exists():
        env = check_state(p)
        require(env['CLOUD_FQDN'] == fqdn and env['CLOUD_WEB_PORT'] == web_port,
                'Existing installation has another hostname or port. Refusing to change it.')
        return 'State already prepared; existing keys preserved.'
    require(not any(p.iterdir()), 'State directory is not empty. First prepare will not overwrite anything.')
    db, redis = (secrets.token_hex(32) for _ in range(2))
    # Container services have different non-root UIDs. Files are readable in their
    # explicit read-only mounts but the 0700 host directory protects them locally.
    write_new(p / 'db-password', (db + '\n').encode(), 0o444)
    write_new(p / 'redis-password', (redis + '\n').encode(), 0o444)
    write_new(p / 'redis.conf', redis_config(redis), 0o444)
    write_new(p / 'cloud.env', f'CLOUD_STATE={p}\nCLOUD_FQDN={fqdn}\nCLOUD_WEB_PORT={web_port}\n'.encode(), 0o600)
    return 'State prepared locally; no containers, DNS or proxy changed.'


def check_state(p):
    assert_regular(p / 'cloud.env', 0o600)
    lines = (p / 'cloud.env').read_text().splitlines()
    env = dict(x.split('=', 1) for x in lines)
    require(len(lines) == 3 and set(env) == {'CLOUD_STATE', 'CLOUD_FQDN', 'CLOUD_WEB_PORT'}
            and env['CLOUD_STATE'] == str(p), 'Unexpected state configuration.')
    host(env['CLOUD_FQDN'])
    port(env['CLOUD_WEB_PORT'])
    for name in ('db-password', 'redis-password', 'redis.conf'):
        assert_regular(p / name, 0o444)
    for name in ('db-password', 'redis-password'):
        require(re.fullmatch('[0-9a-f]{64}\\n', (p / name).read_text()), 'Invalid service secret file.')
    require((p / 'redis.conf').read_bytes() == redis_config((p / 'redis-password').read_text().strip()),
            'Redis configuration differs from the locked settings.')
    return env


def check_bundle():
    for path in (APP, ROOT / 'php-pilot.ini', ROOT / 'apache-pilot.conf'):
        require(path.is_file() and path.stat().st_mode & 0o004,
                f'Non-secret container asset {path.name} must be readable by the web worker (0644).')
    require(hashlib.sha256(APP.read_bytes()).hexdigest() == APP_SHA, 'Collectives package checksum mismatch.')
    with tarfile.open(APP, 'r:gz') as tar:
        for member in tar:
            parts = Path(member.name).parts
            require(parts and parts[0] == 'collectives' and '..' not in parts
                    and (member.isfile() or member.isdir()), 'Unexpected file in the Collectives archive.')


def docker_base():
    return ['docker', '--host', 'unix:///var/run/docker.sock']


def compose(p, cmd, bootstrap_admin=None, compose_bin=None):
    require(PROJECT and re.fullmatch(r'alegria-suite-rehearsal-[a-f0-9]{12}-cloud', PROJECT), 'Unexpected rehearsal project.')
    env = {k: os.environ[k] for k in ('HOME', 'PATH', 'TERM', 'LANG') if k in os.environ}
    command = [compose_bin] if compose_bin else docker_base() + ['compose']
    command += ['--env-file', str(p / 'cloud.env'), '-p', PROJECT, '-f', str(ROOT / 'compose.yml')]
    if bootstrap_admin:
        env['CLOUD_BOOTSTRAP_ADMIN'] = bootstrap_admin
        command += ['-f', str(ROOT / 'bootstrap.compose.yml')]
    return subprocess.run(command + cmd, env=env, text=True, check=True, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout


def plan(p, env, bootstrap_admin=None, compose_bin=None):
    doc = json.loads(compose(p, ['config', '--format', 'json'], bootstrap_admin, compose_bin))
    require(set(doc['services']) == set(IMAGES), 'Unexpected services in deployment.')
    require(doc['networks']['data']['internal'] is True, 'Database network must be internal.')
    for name, svc in doc['services'].items():
        require(svc['image'] == IMAGES[name] and svc.get('cpus') and svc.get('mem_limit') and
                not svc.get('privileged') and not svc.get('network_mode'), f'Unexpected image or limits for {name}.')
        bindings = [(b.get('host_ip'), str(b['published']), b['target'], b['protocol']) for b in svc.get('ports', [])]
        expected = [('127.0.0.1', env['CLOUD_WEB_PORT'], 80, 'tcp')] if name == 'web' else []
        require(bindings == expected, 'Only the Nextcloud web port may be published, on loopback.')
    web = doc['services']['web']['environment']
    require(web.get('OVERWRITEHOST') == env['CLOUD_FQDN'] and web.get('OVERWRITEPROTOCOL') == 'https'
            and web.get('APACHE_DISABLE_REWRITE_IP') == '1', 'Proxy configuration is incorrect.')
    require(('NEXTCLOUD_ADMIN_PASSWORD_FILE' in web) == bool(bootstrap_admin), 'Bootstrap password scope incorrect.')
    return 'Plan verified: pinned images, internal database/cache, one loopback-only origin, and bounded resources.'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def local_status(env):
    req = Request(f'http://127.0.0.1:{env["CLOUD_WEB_PORT"]}/status.php', headers={'Host': env['CLOUD_FQDN']})
    with build_opener(ProxyHandler({}), NoRedirect()).open(req, timeout=4) as response:
        doc = json.loads(response.read(16384))
    require(doc.get('productname') == 'Nextcloud', 'Unexpected application at the local web port.')
    return doc


def installed(env):
    try:
        return local_status(env).get('installed') is True
    except (OSError, ValueError):
        return False


def wait_installed(env):
    for _ in range(90):
        if installed(env):
            return
        time.sleep(2)
    raise ValueError('Nextcloud did not become installed within three minutes. Keep it private and inspect logs locally.')


def bootstrap(p, env, args):
    marker = p / 'installed'
    if marker.exists():
        assert_regular(marker, 0o600)
    secret = p / 'admin-once'
    if not marker.exists() and not installed(env):
        require(args.admin_password_file and args.admin, 'First installation needs an admin name and a protected password file.')
        require(re.fullmatch('[a-z][a-z0-9_.-]{2,39}', args.admin), 'Use a dedicated lowercase admin username.')
        source = Path(args.admin_password_file)
        require(source.is_absolute() and source.resolve() == source, 'Use an absolute, non-symlink admin secret path.')
        assert_regular(source, 0o600)
        value = source.read_bytes().rstrip(b'\r\n')
        require(16 <= len(value) <= 128 and not any(c in value for c in (b'\0', b'\n', b'\r')),
                'The bootstrap password must be 16–128 bytes on one line.')
        if secret.exists():
            assert_regular(secret, 0o600)
            require(secret.read_bytes() == value + b'\n', 'An unfinished bootstrap uses a different secret; no rotation applied.')
        else:
            write_new(secret, value + b'\n', 0o600)
        plan(p, env, args.admin)
        compose(p, ['up', '-d', '--no-build', '--pull', 'missing'], args.admin)
        wait_installed(env)
    if not marker.exists():
        write_new(marker, b'Nextcloud installed; persistent state.\n', 0o600)
    # Reconcile the ordinary service definition to drop the bootstrap mount.
    compose(p, ['up', '-d', '--no-build', '--pull', 'missing'])
    wait_installed(env)
    if secret.exists():
        assert_regular(secret, 0o600)
        secret.unlink()


def occ(p, *args):
    return compose(p, ['exec', '-T', '--user', 'www-data', 'web', 'php', 'occ', *args])


def finalize(p, env):
    # Rootful Docker uses the published-port bridge gateway for host connections.
    info = subprocess.run(docker_base() + ['network', 'inspect', PROJECT + '_default',
                                         '--format', '{{json .IPAM.Config}}'],
                          check=True, capture_output=True, text=True)
    gateway = [ipaddress.ip_address(obj['Gateway']) for obj in json.loads(info.stdout) if obj.get('Gateway')]
    gateway = [str(a) for a in gateway if a.version == 4 and a.is_private and not a.is_loopback]
    require(len(gateway) == 1, 'Could not verify the exact Docker proxy gateway; keep HTTPS unpublished.')
    occ(p, 'config:system:set', 'trusted_proxies', '0', '--value=' + gateway[0])
    occ(p, 'config:system:set', 'default_phone_region', '--value=FR')
    occ(p, 'app:enable', 'circles', 'text')
    apps = json.loads(occ(p, 'app:list', '--output=json'))
    versions = {**apps.get('disabled', {}), **apps.get('enabled', {})}
    if 'collectives' not in versions:
        script = ('set -eu; cd /var/www/html/custom_apps; '
                  'if test -f collectives/appinfo/info.xml; then exit 0; fi; '
                  'test ! -e collectives; d=$(mktemp -d .install-collectives.XXXXXX); '
                  'trap \'rm -rf "$d"\' EXIT; tar -xzf /opt/alegria/collectives.tar.gz -C "$d"; '
                  'test -f "$d/collectives/appinfo/info.xml"; mv -T "$d/collectives" collectives')
        compose(p, ['exec', '-T', '--user', 'www-data', 'web', 'sh', '-c', script])
    else:
        require(versions['collectives'] == '4.9.0', 'Collectives version differs; no automatic replacement performed.')
    occ(p, 'app:enable', 'collectives')
    apps = json.loads(occ(p, 'app:list', '--output=json'))
    require(apps['enabled'].get('collectives') == '4.9.0', 'Collectives 4.9.0 not enabled.')
    occ(p, 'config:app:set', 'core', 'shareapi_allow_links', '--value=no')
    for direction in ('incoming', 'outgoing'):
        for scope in ('share', 'group_share'):
            occ(p, 'config:app:set', 'files_sharing', f'{direction}_server2server_{scope}_enabled', '--value=no')
    occ(p, 'config:app:set', 'files', 'default_quota', '--value=2 GB')
    occ(p, 'config:system:set', 'trashbin_retention_obligation', '--value=7, 30')
    occ(p, 'config:system:set', 'versions_retention_obligation', '--value=7, 30')
    occ(p, 'background:cron')
    status = local_status(env)
    require(status.get('installed') and not status.get('maintenance') and not status.get('needsDbUpgrade'),
            'Nextcloud is not ready; keep it private.')
    print('Local Nextcloud and pinned Collectives configured. No DNS, Caddy or job timer changed.')


def check_engine():
    version = subprocess.run(docker_base() + ['version', '--format', '{{.Server.Version}}'],
                             check=True, capture_output=True, text=True).stdout.strip()
    m = re.match(r'(\d+)\.', version)
    require(m and int(m.group(1)) >= 28, 'Use Docker Engine 28+ before relying on loopback-only publication.')
