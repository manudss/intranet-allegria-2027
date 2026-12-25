#!/usr/bin/env python3
"""Validate a release envelope before preparing a target. No deploy, writes, network or secret reads."""
import json
import os
from pathlib import Path
import re
import stat
import sys

COMMIT = re.compile(r'[a-f0-9]{40}\Z')
DIGEST = re.compile(r'sha256:[a-f0-9]{64}\Z')


def need(ok, message):
    if not ok:
        raise ValueError(message)


def object_pairs(pairs):
    result = {}
    for key, value in pairs:
        need(key not in result, 'duplicate JSON field')
        result[key] = value
    return result


def read_input(path, trusted=False):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        need(stat.S_ISREG(st.st_mode) and 0 < st.st_size <= 16_384, 'not a small regular envelope file')
        if trusted:
            need(st.st_uid == 0 and not (st.st_mode & 0o022) and st.st_nlink == 1,
                 'host policy is not root-owned and write-restricted')
        raw = stream.read(16_385)
        need(len(raw) <= 16_384, 'envelope file too large')
        return json.loads(raw, object_pairs_hook=object_pairs)


def fields(obj, names, kind):
    need(isinstance(obj, dict) and obj.keys() == set(names.split()), 'unexpected ' + kind + ' fields')


def whole(x, low, high):
    return type(x) is int and low <= x <= high


def validate(release, policy, space):
    fields(release, 'schema mode environment repository ref source_sha source_tree workflow_sha run_id run_attempt images sizing', 'release')
    fields(policy, 'schema environment repository ref package data_root required_device reserve_bytes peak_bytes proof_digest runtime_manifest migration_manifest', 'host policy')
    need(release['schema'] == 'alegria-ovh-release-v1' and policy['schema'] == 'alegria-ovh-host-policy-v1', 'unsupported envelope schema')
    need(release['mode'] == 'stage', 'unsupported operation')
    # The current candidate and migration are preprod-only and must not be useful as a prod driver.
    need(release['environment'] == policy['environment'] == 'preproduction', 'non-preprod refused')
    need(release['repository'] == policy['repository'] and release['ref'] == policy['ref'] == 'refs/heads/main',
         'unexpected source identity or branch')
    need(re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', policy['repository']), 'invalid source repository')
    base = 'ghcr.io/' + policy['repository'].lower() + '-preproduction'
    need(policy['package'] == base, 'unexpected registry package')
    for name in ('source_sha', 'source_tree', 'workflow_sha'):
        need(isinstance(release[name], str) and COMMIT.fullmatch(release[name]), 'invalid source identity')
    need(whole(release['run_id'], 1, 10**16) and whole(release['run_attempt'], 1, 1000), 'invalid GitHub execution identity')
    fields(release['images'], 'runtime migration', 'image pair')
    manifests, configs = [], []
    for role in ('runtime', 'migration'):
        item = release['images'][role]
        fields(item, 'ref manifest_digest config_digest platform', role)
        need(item['platform'] == 'linux/amd64', 'unexpected platform')
        need(all(isinstance(item[key], str) and DIGEST.fullmatch(item[key]) for key in ('manifest_digest', 'config_digest')), 'invalid image digest')
        need(item['ref'] == f'{base}@{item["manifest_digest"]}', 'image reference not the expected pinned package')
        need(item['manifest_digest'] == policy[role + '_manifest'], 'image pair differs from the reviewed capacity proof')
        manifests.append(item['manifest_digest'])
        configs.append(item['config_digest'])
    need(len(set(manifests)) == 2 and len(set(configs)) == 2, 'runtime and migration are not distinct images')
    fields(release['sizing'], 'compressed_bytes expanded_file_bytes_4k', 'sizing')
    need(isinstance(policy['proof_digest'], str) and DIGEST.fullmatch(policy['proof_digest']), 'capacity proof missing')
    for key in ('reserve_bytes', 'peak_bytes'):
        need(whole(policy[key], 1, 1 << 50), 'measured capacity budget missing')
    for key in ('compressed_bytes', 'expanded_file_bytes_4k'):
        need(whole(release['sizing'][key], 1, 1 << 50), 'invalid sizing figure')
    need(sum(release['sizing'].values()) <= policy['peak_bytes'], 'claimed bytes exceed the independently reviewed peak budget')
    path = policy['data_root']
    need(isinstance(path, str) and Path(path).is_absolute() and path not in ('/', '/tmp', '/var/tmp'), 'invalid Docker storage path')
    dev, available = space(path)
    need(whole(policy['required_device'], 1, 1 << 63) and dev == policy['required_device'], 'wrong data filesystem')
    need(available >= policy['peak_bytes'] + policy['reserve_bytes'], 'post-operation reserve is not available')
    return {'result': 'plan-only', 'environment': 'preproduction', 'repository': release['repository'],
            'source_sha': release['source_sha'], 'source_tree': release['source_tree'], 'workflow_sha': release['workflow_sha'],
            'run_id': release['run_id'], 'run_attempt': release['run_attempt'], 'images': release['images'],
            'available_bytes': available, 'minimum_before_write_bytes': policy['peak_bytes'] + policy['reserve_bytes'],
            'capacity_proof_digest': policy['proof_digest']}


def space(path):
    p = Path(path)
    need(p.resolve(strict=True) == p, 'storage path is noncanonical or symlinked')
    s = p.stat()
    need(stat.S_ISDIR(s.st_mode), 'storage path not a directory')
    f = os.statvfs(p)
    return s.st_dev, f.f_bavail * f.f_frsize


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: plan-release.py RELEASE.json ROOT_OWNED_HOST_POLICY.json')
    try:
        print(json.dumps(validate(read_input(sys.argv[1]), read_input(sys.argv[2], trusted=True), space), sort_keys=True))
    except (ValueError, KeyError, TypeError, OSError) as exc:
        text = str(exc) if type(exc) is ValueError else 'invalid or unreadable input'
        if isinstance(exc, json.JSONDecodeError):
            text = 'invalid JSON envelope'
        raise SystemExit('preproduction plan refused: ' + text) from None
