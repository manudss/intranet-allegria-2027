#!/usr/bin/python3 -I
"""Standalone fixed-target command for a separately bootstrapped Mailman-only identity."""
from contextlib import contextmanager
from pathlib import Path
import fcntl
import json
import os
import re
import shutil
import stat
import subprocess
import sys

ROOT = Path('/opt/alegria-mailman-managed')
PROJECT = 'alegria-mailman-fixture'
VOLUME = PROJECT + '_state'
SERVICE = 'core'
PURPOSE = 'mailman-ovh-fictional'
CORE_VERSION = '3.3.10'
PROTOCOL = 'mailman-fixture-v1'
SHA = re.compile(r'[a-f0-9]{40}')
IMAGE = re.compile(r'(?:ghcr\.io/manudss/alegria-mailman@)?sha256:[a-f0-9]{64}')
MIN_MEM_KB = 768 * 1024  # resource floor, actual off-host proof still required
MIN_DISK = 2 * (1024 ** 3)
DOCKER = '/usr/bin/docker'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/root', 'LANG': 'C.UTF-8'}


def require(valid, reason):
    if not valid:
        raise ValueError(reason)


def request(raw):
    require(0 < len(raw) <= 1024, 'Missing or oversized request')
    data = json.loads(raw)
    require(isinstance(data, dict), 'Expected one JSON object')
    require(data.get('protocol') == PROTOCOL, 'Unexpected request protocol')
    action = data.get('action')
    if action in ('preflight', 'status', 'test'):
        require(set(data) == {'protocol', 'action'}, 'Preflight/status/test do not accept a source or recipient')
    else:
        require(action in ('plan', 'apply') and set(data) == {'protocol', 'action', 'image', 'revision'}, 'Unknown operation')
        require(isinstance(data['image'], str) and IMAGE.fullmatch(data['image']), 'Expected a fixed Mailman digest or local image ID')
        require(isinstance(data['revision'], str) and SHA.fullmatch(data['revision']), 'Expected exact built revision')
    return data


def render(image):
    require(isinstance(image, str) and IMAGE.fullmatch(image), 'Refusing mutable image')
    return {'services': {SERVICE: {
        'image': image, 'pull_policy': 'never', 'platform': 'linux/amd64',
        'user': '12021:12021', 'network_mode': 'none', 'hostname': PROJECT,
        'cap_drop': ['ALL'], 'security_opt': ['no-new-privileges:true'], 'read_only': True,
        'tmpfs': ['/tmp:rw,nosuid,size=64m,mode=1777'], 'init': True,
        'mem_limit': '512m', 'memswap_limit': '512m', 'pids_limit': 128, 'cpus': 0.5,
        'restart': 'unless-stopped', 'stop_grace_period': '45s',
        'volumes': ['state:/var/lib/alegria-mailman'],
        'logging': {'driver': 'local', 'options': {'max-size': '5m', 'max-file': '2'}},
    }}, 'volumes': {'state': {'name': VOLUME}}}


def docker(*args, check=True, timeout=25):
    return subprocess.run([DOCKER, *args], env=ENV, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, check=check, timeout=timeout)


def validate_image(image, revision=None):
    (info,) = json.loads(docker('image', 'inspect', image).stdout)
    conf = info['Config']
    labs = conf.get('Labels') or {}
    require(info['Os'] == 'linux' and info['Architecture'] == 'amd64' and conf['User'] == '12021:12021', 'Wrong image architecture or user')
    require(labs.get('org.alegria.purpose') == PURPOSE and labs.get('org.alegria.mailman.version') == CORE_VERSION, 'Unexpected image and SQLite compatibility contract')
    require(isinstance(labs.get('org.opencontainers.image.revision'), str) and SHA.fullmatch(labs['org.opencontainers.image.revision']), 'No exact image revision')
    if revision:
        require(labs['org.opencontainers.image.revision'] == revision, 'Image is not the approved revision')
    if '@' in image:
        require(image in info['RepoDigests'], 'Registry digest mismatch')
    else:
        require(info['Id'] == image, 'Local image ID mismatch')
    require(bool(conf.get('Healthcheck')) and not conf.get('Volumes') and not conf.get('ExposedPorts'), 'Unexpected image mount, port or health contract')
    return info['Id']


def preflight():
    docker('compose', 'version')
    api = docker('version', '--format', '{{.Server.APIVersion}}').stdout.strip()
    require(os.uname().machine == 'x86_64' and re.fullmatch(r'1\.[0-9]+', api) and int(api.split('.')[1]) >= 48,
            'Linux amd64 and Docker API 1.48 or newer are required')
    mount = docker('info', '--format', '{{.DockerRootDir}}').stdout.strip()
    require(Path(mount).is_absolute() and Path(mount).is_dir(), 'Docker data directory unavailable')
    require(shutil.disk_usage(mount).free >= MIN_DISK, 'Less than 2 GiB free after image import')
    mem = re.search(r'^MemAvailable:\s+(\d+)\s+kB$', Path('/proc/meminfo').read_text(), re.M)
    require(mem and int(mem[1]) >= MIN_MEM_KB, 'Less than 768 MiB available; no changes made')


def compose(file, *args, **settings):
    return docker('compose', '--project-directory', str(ROOT), '--project-name', PROJECT,
                  '--file', str(file), *args, **settings)


def private_file(path):
    info = path.lstat()
    return stat.S_ISREG(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o077


def create_private(path):
    # Explicit mode also protects hosts with a directory default ACL that overrides umask.
    return os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), 'w')


def installed():
    file = ROOT / 'active.json'
    if not (file.exists() or file.is_symlink()):
        return None
    require(private_file(file), 'Existing project config is not root-owned and private')
    data = json.loads(file.read_text())
    image = data['services'][SERVICE]['image']
    require(data == render(image), 'Existing project config differs from its fixed contract')
    return image


def prove_confinement(file):
    image = json.loads(file.read_text())['services'][SERVICE]['image']
    expected_id = validate_image(image)
    container = compose(file, 'ps', '-q', SERVICE).stdout.strip()
    require(re.fullmatch(r'[a-f0-9]{64}', container), 'No unique Mailman container')
    (info,) = json.loads(docker('inspect', container).stdout)
    conf = info['HostConfig']
    require(info['Config']['Labels']['com.docker.compose.project'] == PROJECT and
            info['Config']['Labels']['com.docker.compose.service'] == SERVICE and
            info['Image'] == expected_id and info['Config']['User'] == '12021:12021' and
            conf['NetworkMode'] == 'none' and not conf['PortBindings'] and
            (conf['Binds'] or []) in ([], [f'{VOLUME}:/var/lib/alegria-mailman:rw']) and
            conf['CapDrop'] == ['ALL'] and 'no-new-privileges:true' in conf['SecurityOpt'] and
            conf['Memory'] == 512 * 1024 ** 2 and conf['MemorySwap'] == 512 * 1024 ** 2 and
            conf['NanoCpus'] == 500_000_000 and conf['PidsLimit'] == 128 and
            not conf['Privileged'] and conf['ReadonlyRootfs'], 'Container escaped the fixed isolation contract')
    (mount,) = [m for m in info['Mounts'] if m['Type'] != 'tmpfs']
    require(mount['Type'] == 'volume' and mount['Name'] == VOLUME and mount['RW'] is True and
            mount['Destination'] == '/var/lib/alegria-mailman', 'Unexpected container volume')
    (storage,) = json.loads(docker('volume', 'inspect', VOLUME).stdout)
    require(storage['Driver'] == 'local' and not storage['Options'], 'Mailman state is not a normal local volume')
    require(info['State']['Health']['Status'] == 'healthy', 'Mailman did not report healthy')


def up(file):
    compose(file, 'up', '--detach', '--pull', 'never', '--wait', '--wait-timeout', '100', timeout=145)
    prove_confinement(file)


def ownership(previous):
    containers = docker('ps', '-a', '-q', '--filter', f'label=com.docker.compose.project={PROJECT}').stdout.splitlines()
    require(len(containers) <= (1 if previous else 0), 'Unowned or unexpected Mailman containers; stop before changing anything')
    volume_names = docker('volume', 'ls', '--format', '{{.Name}}').stdout.splitlines()
    if VOLUME in volume_names:
        (volume,) = json.loads(docker('volume', 'inspect', VOLUME).stdout)
        labs = volume.get('Labels') or {}
        require(previous and labs.get('com.docker.compose.project') == PROJECT and
                labs.get('com.docker.compose.volume') == 'state', 'Unowned or interrupted Mailman volume; never adopt/reset it automatically')


def apply(image, revision):
    preflight()
    validate_image(image, revision)
    active = ROOT / 'active.json'
    next_file = ROOT / 'next.json'
    pending = ROOT / 'pending'
    require(not next_file.exists() and not pending.exists(), 'Previous change is unresolved; do not replay')
    previous = installed()
    ownership(previous)
    if previous:
        validate_image(previous)
    if previous == image:
        prove_confinement(active)
        return 'already-healthy'
    with create_private(pending) as f:
        f.write('reviewed install pending\n')
        f.flush()
        os.fsync(f.fileno())
    with create_private(next_file) as f:
        json.dump(render(image), f)
        f.flush()
        os.fsync(f.fileno())
    try:
        up(next_file)
    except (subprocess.SubprocessError, ValueError, KeyError, OSError):
        if previous:
            up(active)  # same Core/schema version; not a database rollback
        else:
            # Never remove any volumes, images, unrelated services or networks.
            compose(next_file, 'down', '--timeout', '45', timeout=70)
        next_file.unlink()
        pending.unlink()
        raise ValueError('Candidate unhealthy; previous runtime restored or new runtime stopped; data retained') from None
    require(private_file(next_file), 'Candidate config is not root-owned and private')
    next_file.replace(active)
    pending.unlink()
    return 'healthy'


@contextmanager
def lock_root():
    st = ROOT.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o077, 'The out-of-band bootstrap must create the fixed private root directory')
    with (ROOT / 'mutation.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def verified_import(image, revision):
    file = ROOT / 'verified-import.json'
    require(private_file(file), 'Protected install requires independent signed image admission')
    proof = json.loads(file.read_text())
    require(proof['protocol'] == 'alegria-mailman-release-v1' and proof['image_id'] == image and
            proof['revision'] == revision, 'Import does not authorize this exact image or revision')


def main(mode='fixture'):
    os.umask(0o077)
    require(os.geteuid() == 0, 'The independently verified, fixed-command root wrapper is required')
    settings = request(sys.stdin.buffer.read(1025))
    action = settings['action']
    if mode == 'test-only':
        require(action in ('status', 'test'), 'This identity can only test the existing synthetic fixture')
    if mode == 'deployment':
        require(action in ('preflight', 'plan', 'apply'), 'Use the separate test-only identity for testing')
    with lock_root():
        if mode == 'deployment' and action in ('plan', 'apply'):
            verified_import(settings['image'], settings['revision'])
        if action in ('preflight', 'plan'):
            require(not (ROOT / 'pending').exists() and not (ROOT / 'next.json').exists(), 'Previous change unresolved')
            preflight()
            ownership(installed())
            if action == 'plan':
                validate_image(settings['image'], settings['revision'])
            status = 'plan-ok' if action == 'plan' else 'preflight-ok'
        elif action == 'apply':
            status = apply(settings['image'], settings['revision'])
        else:
            file = ROOT / 'active.json'
            require(installed() and not (ROOT / 'pending').exists(), 'Exact known installation required')
            prove_confinement(file)
            if action == 'test':
                compose(file, 'exec', '-T', SERVICE, 'python', '/opt/alegria-mailman/probe.py', 'synthetic', timeout=60)
            status = 'synthetic-delivery-local' if action == 'test' else 'healthy'
    print(json.dumps({'protocol': PROTOCOL, 'component': PROJECT, 'status': status}))


if __name__ == '__main__':
    try:
        require(sys.argv[1:] in (['--deployment'], ['--test-only']), 'Launch via the fixed wrapper only')
        main(sys.argv[1][2:])
    except (ValueError, KeyError, OSError, subprocess.SubprocessError):
        # The endpoint reports a closed failure without echoing host paths, secrets or provider data.
        print("Mailman refused or failed. Check the private operator preflight or rollback receipt.", file=sys.stderr)
        raise SystemExit(1)
