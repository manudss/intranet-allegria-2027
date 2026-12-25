#!/usr/bin/env python3
"""Reconcile a deliberately narrow, isolated HTTP-only Compose catalog."""
import fcntl
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

CI_ROOT = '/opt/alegria-ci-contract'
LIVE_ROOT = '/opt/alegria-managed'
INTERFACES = frozenset(('site', 'intranet', 'mobile'))
NAME = re.compile(r'[a-z][a-z0-9-]{1,30}')
LIVE_IMAGE = re.compile(r'ghcr\.io/manudss/alegria-[a-z0-9-]+@sha256:[0-9a-f]{64}')
CI_IMAGE = re.compile(r'alegria-ci\.invalid/fixture-http:[0-9a-f]{64}')


def require(valid, message):
    if not valid:
        raise ValueError(message)


def validate(catalog, ci):
    require(isinstance(catalog, dict) and 1 <= len(catalog) <= 16, 'invalid catalog size')
    ports = set()
    for name, service in catalog.items():
        require(NAME.fullmatch(name) is not None, 'invalid service name')
        require(isinstance(service, dict) and set(service) == {'image', 'port'}, 'invalid fields')
        image, port = service['image'], service['port']
        require(isinstance(image, str) and (CI_IMAGE if ci else LIVE_IMAGE).fullmatch(image) is not None, 'image must be pinned')
        require(type(port) is int and 19100 <= port <= 19199 and port not in ports, 'invalid or duplicate port')
        ports.add(port)
    require(INTERFACES <= catalog.keys(), 'three interfaces required')
    return catalog


def transition(old, new, operation):
    if operation == 'fresh':
        require(old is None, 'already managed; do not replay fresh install')
    else:
        require(old is not None, 'fresh install required')
        if old == new:
            return False
        if operation == 'service':
            require(len(new.keys() - old.keys()) == 1 and all(new.get(k) == v for k, v in old.items()),
                    'service can add exactly one entry; cannot change any existing entry')
        else:
            require(new.keys() == old.keys() and all(new[k] == old[k] for k in old.keys() - INTERFACES)
                    and all(new[k]['port'] == old[k]['port'] for k in new),
                    'interfaces may only replace images of existing interfaces')
    return True


def compose(catalog):
    return {'services': {name: {
        'image': entry['image'], 'pull_policy': 'never', 'user': '65532:65532', 'read_only': True,
        'cap_drop': ['ALL'], 'security_opt': ['no-new-privileges:true'], 'init': True,
        'restart': 'unless-stopped', 'mem_limit': '128m', 'pids_limit': 32,
        'networks': [f'net-{name}'], 'ports': [f"127.0.0.1:{entry['port']}:8080"],
        'healthcheck': {'test': ['CMD', '/bin/healthcheck'], 'interval': '2s', 'timeout': '2s', 'retries': 10},
        'logging': {'driver': 'local', 'options': {'max-size': '4m', 'max-file': '2'}},
    } for name, entry in catalog.items()},
            'networks': {f'net-{name}': {'driver': 'bridge'} for name in catalog}}


def checked(*argv, capture=False):
    # No process gets any runner credentials, SSH control files or prior cwd.
    return subprocess.run(argv, check=True, text=True, timeout=240, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE if capture else sys.stderr,
                   env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/root', 'DOCKER_HOST': 'unix:///var/run/docker.sock'})


def save(path, value):
    with tempfile.NamedTemporaryFile('w', dir=path.parent, prefix='.write-', delete=False) as stream:
        tmp = Path(stream.name)
        try:
            json.dump(value, stream, sort_keys=True)
            stream.flush()
            os.fsync(stream.fileno())
            tmp.replace(path)
            sync(path.parent)
        finally:
            tmp.unlink(missing_ok=True)


def sync(root):
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def apply(root, operation, catalog):
    require(os.geteuid() == 0 and str(root) in (CI_ROOT, LIVE_ROOT) and root.resolve() == root,
            'dedicated root-owned target required')
    require(root.stat().st_uid == 0 and root.stat().st_mode & 0o077 == 0, 'unsafe target directory')
    ci = str(root) == CI_ROOT
    project = 'alegria-ansible-fixture' if ci else 'alegria-managed-interfaces'
    catalog = validate(catalog, ci)
    state, intent = root / 'catalog.json', root / 'unresolved.json'
    with (root / 'apply.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(not intent.exists(), 'previous run unresolved; inspect state before another operation')
        old = validate(json.loads(state.read_text()), ci) if state.exists() else None
        changed = transition(old, catalog, operation)
        previous = root / 'previous.compose.json'
        candidate = root / 'candidate.compose.json'
        save(candidate, compose(catalog))
        if old:
            save(previous, compose(old))
        if not changed and operation != 'interfaces':
            return False
        for image in sorted({entry['image'] for entry in catalog.values()}):
            if ci:
                identity = checked('docker', 'image', 'inspect', '--format', '{{.Id}}', image, capture=True)
                require(identity.stdout.strip() == 'sha256:' + image.rsplit(':', 1)[1], 'fixture moved')
            else:
                checked('docker', 'pull', '--platform', 'linux/amd64', image)
        command = ('docker', 'compose', '--project-name', project, '--project-directory', str(root))
        checked(*command, '-f', str(candidate), 'config', '--quiet')
        save(intent, {'operation': operation, 'old': old, 'candidate': catalog})
        try:
            args = [] if changed else ['--force-recreate', *sorted(INTERFACES)]
            checked(*command, '-f', str(candidate), 'up', '-d', '--no-build', '--wait', '--wait-timeout', '90', *args)
        except (subprocess.SubprocessError, OSError):
            if old:
                checked(*command, '-f', str(previous), 'up', '-d', '--no-build', '--remove-orphans', '--wait', '--wait-timeout', '90')
            else:
                checked(*command, '-f', str(candidate), 'down', '--remove-orphans')
            intent.unlink()
            sync(root)
            raise RuntimeError('candidate failed; previous state restored') from None
        save(state, catalog)
        intent.unlink()
        sync(root)
        return True


def main():
    try:
        target, operation = sys.argv[1:]
        require(operation in ('fresh', 'service', 'interfaces'), 'unsupported operation')
        data = sys.stdin.buffer.read(16385)
        require(len(data) <= 16384, 'catalog too large')
        changed = apply(Path(target), operation, json.loads(data))
        print(json.dumps({'operation': operation, 'changed': changed}))
    except (ValueError, OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(f'operation refused or failed: {error}')


if __name__ == '__main__':
    main()
