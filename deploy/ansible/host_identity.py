#!/usr/bin/env python3
"""Turn an independently authenticated Ed25519 host key into a strict SSH pin.

This validates content, not its provenance. The caller must already have
verified the enrollment service and obtained the record from that service.
Not wired to live providers or the apply playbook in this review branch.
"""
import argparse
import base64
import binascii
import hashlib
import json
import os
import re
import sys
from pathlib import Path

FINGERPRINT = re.compile(r'SHA256:[A-Za-z0-9+/]{43}')
HOST = re.compile(r'[a-z0-9.-]{1,253}')
NONCE = re.compile(r'[a-f0-9]{64}')


def known_hosts(record, *, host, port, task_id, challenge, fingerprint):
    valid_host = HOST.fullmatch(host) and not host.startswith('.') and not host.endswith('.') and '..' not in host
    if not (valid_host and type(port) is int and 1 <= port <= 65535 and type(task_id) is int and task_id >= 1
            and NONCE.fullmatch(challenge) and FINGERPRINT.fullmatch(fingerprint)):
        raise ValueError('invalid independent enrollment parameters')
    if (set(record) != {'host', 'task_id', 'challenge', 'key'} or record['host'] != host or
            type(record['task_id']) is not int or record['task_id'] != task_id or record['challenge'] != challenge):
        raise ValueError('host enrollment does not match intended server and rebuild')
    key = record['key']
    if not isinstance(key, str) or not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]{68}', key):
        raise ValueError('expected a single Ed25519 host public key')
    try:
        raw = base64.b64decode(key.split(' ')[1], validate=True)
    except binascii.Error as error:
        raise ValueError('invalid Ed25519 key encoding') from error
    if len(raw) != 51 or not raw.startswith(b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20'):
        raise ValueError('invalid OpenSSH public key structure')
    actual = 'SHA256:' + base64.b64encode(hashlib.sha256(raw).digest()).decode().rstrip('=')
    if actual != fingerprint:
        raise ValueError('host key differs from independently confirmed fingerprint')
    return f"{host if port == 22 else f'[{host}]:{port}'} {key}\n"


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('--host', required=True)
    cli.add_argument('--port', type=int, required=True)
    cli.add_argument('--task-id', type=int, required=True)
    cli.add_argument('--challenge', required=True)
    cli.add_argument('--fingerprint', required=True)
    cli.add_argument('--output', type=Path, required=True)
    settings = vars(cli.parse_args())
    output = settings.pop('output')
    try:
        raw = sys.stdin.buffer.read(4097)
        if len(raw) > 4096:
            raise ValueError('enrollment exceeds bounds')
        line = known_hosts(json.loads(raw), **settings)
        fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'w') as keyfile:
            keyfile.write(line)
    except (ValueError, TypeError, OSError):
        sys.exit('host identity not confirmed; no SSH connection')


if __name__ == '__main__':
    main()
