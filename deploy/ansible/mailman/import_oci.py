#!/usr/bin/python3 -I
"""Load one independently signed, exact amd64 Mailman archive on the dedicated host."""
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import base64
import fcntl
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path('/opt/alegria-mailman-managed')
SIGNERS = ROOT / 'release.allowed_signers'
REPO = 'manudss/intranet-allegria-2027'
WORKFLOW = '.github/workflows/alegria-mailman-vps.yml'
NAMESPACE = 'alegria-mailman-release-v1'
SIGNER = 'alegria-mailman-release'
TAG_NAME = 'alegria-mailman-import'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': '/root', 'LANG': 'C.UTF-8'}
LIMIT = 384 * 1024 ** 2
REMAINING_DISK = 2 * 1024 ** 3


def check(value, message):
    if not value:
        raise ValueError(message)


def header(raw):
    check(raw.endswith(b'\n') and len(raw) <= 2048, 'Invalid receipt length')
    item = json.loads(raw)
    fields = {'protocol', 'repository', 'workflow', 'source_ref', 'revision', 'run_id', 'architecture',
              'image_id', 'archive_sha256', 'bytes'}
    check(type(item) is dict and set(item) == fields and
          raw == (json.dumps(item, sort_keys=True, separators=(',', ':')).encode('ascii') + b'\n'),
          'Invalid receipt schema or repeated key')
    check(item['protocol'] == NAMESPACE and item['repository'] == REPO and item['workflow'] == WORKFLOW and
          item['source_ref'] == 'refs/heads/main' and item['architecture'] == 'linux/amd64', 'Unapproved source')
    for k, pattern in [('revision', r'[0-9a-f]{40}'), ('run_id', r'[1-9][0-9]{0,18}'),
                       ('image_id', r'sha256:[0-9a-f]{64}'), ('archive_sha256', r'[0-9a-f]{64}')]:
        check(type(item[k]) is str and re.fullmatch(pattern, item[k]), 'Invalid immutable identifiers')
    check(type(item['bytes']) is int and 0 < item['bytes'] <= LIMIT, 'Archive exceeds the admission limit')
    return item


def run(*args, **kwargs):
    return subprocess.run(args, env=ENV, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          **kwargs, check=True)


def stream_payload(source, file, receipt):
    digest = sha256()
    left = receipt['bytes']
    while left:
        block = source.read(min(left, 1024 ** 2))
        check(block, 'Truncated archive')
        left -= len(block)
        digest.update(block)
        file.write(block)
    check(not source.read(1) and digest.hexdigest() == receipt['archive_sha256'], 'Extra bytes or digest mismatch')
    file.flush()
    os.fsync(file.fileno())


def member_bytes(archive, name, limit):
    entry = archive.getmember(name)
    check(entry.isfile() and 0 < entry.size <= limit, 'Unexpected Docker archive metadata')
    with archive.extractfile(entry) as file:
        return file.read(limit + 1)


def validate_archive(file, receipt):
    """Read bounded metadata only; do not extract anything as root."""
    tag = f'{TAG_NAME}:{receipt["revision"]}'
    with tarfile.open(file, mode='r:') as archive:
        (image,) = json.loads(member_bytes(archive, 'manifest.json', 65536))
        check(image['RepoTags'] == [tag], 'Archive must carry only its exact staging name')
        image_id = receipt['image_id'].split(':', 1)[1]
        check(image['Config'] in (f'blobs/sha256/{image_id}', f'{image_id}.json'), 'Unexpected image config path')
        raw = member_bytes(archive, image['Config'], 262144)
        check(sha256(raw).hexdigest() == image_id, 'Image config does not match the attested Docker image ID')
        config = json.loads(raw)
        labels = config['config']['Labels']
        check(config['architecture'] == 'amd64' and config['os'] == 'linux' and
              config['config']['User'] == '12021:12021' and
              labels['org.opencontainers.image.revision'] == receipt['revision'] and
              labels['org.alegria.purpose'] == 'mailman-ovh-fictional' and
              labels['org.alegria.mailman.version'] == '3.3.10', 'Wrong image role or revision')
    return tag


@contextmanager
def intake():
    root = ROOT.lstat()
    trusted = SIGNERS.lstat()
    check(stat.S_ISDIR(root.st_mode) and root.st_uid == 0 and not root.st_mode & 0o077 and
          stat.S_ISREG(trusted.st_mode) and trusted.st_uid == 0 and not trusted.st_mode & 0o077,
          'Private root and pinned release signer required')
    with (ROOT / 'mutation.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check(not any((ROOT / p).exists() for p in ('pending', 'next.json')), 'An earlier operation needs review')
        with tempfile.TemporaryDirectory(prefix='.intake-', dir=ROOT) as temp:
            yield Path(temp)


def expire(*_):
    raise TimeoutError('Mailman import timed out')


def main():
    os.umask(0o077)
    check(os.geteuid() == 0, 'Fixed root importer required')
    signal.signal(signal.SIGALRM, expire)
    signal.alarm(240)
    source = sys.stdin.buffer
    raw = source.readline(2049)
    expected = header(raw)
    sig_line = source.readline(8193)
    check(len(sig_line) <= 8192 and sig_line.endswith(b'\n'), 'Missing signature')
    signature = base64.b64decode(sig_line.strip(), validate=True)
    check(len(signature) <= 6144, 'Invalid signature length')
    with intake() as temp:
        pinned_proof = temp / 'proof.sig'
        pinned_proof.write_bytes(signature)
        run('/usr/bin/ssh-keygen', '-Y', 'verify', '-f', str(SIGNERS), '-I', SIGNER,
            '-n', NAMESPACE, '-s', str(pinned_proof), input=raw, timeout=8)
        check(os.uname().machine == 'x86_64', 'Mailman host must be amd64')
        api = run('/usr/bin/docker', 'version', '--format', '{{.Server.APIVersion}}', timeout=8).stdout.decode().strip()
        check(re.fullmatch(r'1\.[0-9]+', api) and int(api.split('.')[1]) >= 48, 'Docker API 1.48 or newer required')
        docker_root = Path(run('/usr/bin/docker', 'info', '--format', '{{.DockerRootDir}}',
                               timeout=8).stdout.decode().strip())
        need = expected['bytes']
        check(docker_root.is_absolute() and docker_root.is_dir() and
              shutil.disk_usage(docker_root).free >= REMAINING_DISK + 3 * need and
              shutil.disk_usage(ROOT).free >= REMAINING_DISK + 3 * need, 'Insufficient import disk')
        path = temp / 'image.tar'
        with path.open('xb') as file:
            stream_payload(source, file, expected)
        tag = validate_archive(path, expected)
        run('/usr/bin/docker', 'image', 'load', '--platform=linux/amd64', '--input', str(path), timeout=150)
        (actual,) = json.loads(run('/usr/bin/docker', 'image', 'inspect', tag, timeout=15).stdout)
        check(actual['Id'] == expected['image_id'] and actual['Architecture'] == 'amd64' and actual['Os'] == 'linux',
              'Post-import identity differs from the signed release')
        check(shutil.disk_usage(docker_root).free >= REMAINING_DISK and
              shutil.disk_usage(ROOT).free >= REMAINING_DISK, 'Deployed disk floor cannot be guaranteed')
        receipt = os.open(temp / 'verified.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(receipt, 'wb') as saved:
            saved.write(raw)
            saved.flush()
            os.fsync(saved.fileno())
        (temp / 'verified.json').replace(ROOT / 'verified-import.json')
    signal.alarm(0)
    print(json.dumps({'protocol': NAMESPACE, 'status': 'imported', 'image_id': actual['Id'],
                      'revision': expected['revision'], 'run_id': expected['run_id']}))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.SubprocessError, tarfile.TarError):
        print('Mailman image import refused; no change was requested to the service.', file=sys.stderr)
        raise SystemExit(1)
