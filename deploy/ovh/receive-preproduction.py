#!/usr/bin/env python3
"""Fixed-command preprod receipt intake. Validation/receipt only; never activates or writes to target."""
from importlib.machinery import SourceFileLoader
import json
import os
from pathlib import Path
import stat
import signal
import sys

sys.dont_write_bytecode = True
ROOT = Path('/etc/alegria-ovh/preproduction')
HERE = Path(__file__).resolve().parent
plan = SourceFileLoader('alegria_plan', str(HERE / 'plan-release.py')).load_module()
registry = SourceFileLoader('alegria_registry', str(HERE / 'check-registry-receipt.py')).load_module()


def stdin_object(stream):
    row = stream.readline(16_385)
    plan.need(1 < len(row) <= 16_384 and row.endswith(b'\n'), 'expected one bounded JSON record terminated by newline')
    plan.need(not stream.read(1), 'unexpected data after receipt')
    return json.loads(row, object_pairs_hook=plan.object_pairs)


def trusted_dir(p):
    # All ancestors including the root of the evidence tree must be protected;
    # no caller-controlled directory may substitute a trusted file.
    plan.need(p.is_absolute() and p.resolve(strict=True) == p, 'untrusted directory path')
    for q in (p, *p.parents):
        state = q.stat()
        plan.need(stat.S_ISDIR(state.st_mode) and state.st_uid == 0 and not state.st_mode & 0o022,
                  'untrusted host evidence directory')
    return p


def check_binding(release, identity):
    expected = ('repository','ref','source_sha','source_tree','workflow_sha','run_id','run_attempt','images')
    plan.fields(identity, 'schema ' + ' '.join(expected), 'reviewed source')
    plan.need(identity['schema'] == 'alegria-ovh-reviewed-source-v1', 'invalid source review schema')
    for field in expected:
        plan.need(release[field] == identity[field], 'receipt diverges from reviewed source or image pair')


def receive(stream, capacity, identity, load_bytes, measure):
    release = stdin_object(stream)
    result = plan.validate(release, capacity, measure)
    check_binding(release, identity)
    sizes = {}
    for role in ('runtime','migration'):
        sizes[role] = registry.verify_role(release, role, load_bytes(f'{role}.manifest.json'), load_bytes(f'{role}.config.json'))
    compressed = sum(item['compressed_layers_bytes_no_reuse'] for item in sizes.values())
    plan.need(release['sizing']['compressed_bytes'] >= compressed, 'manifest totals exceed compressed receipt')
    return {'result':'receiver-validated-only', 'environment':'preproduction', 'repo':result['repository'],
            'source_sha':result['source_sha'], 'workflow_sha':result['workflow_sha'], 'run_id':result['run_id'],
            'run_attempt':result['run_attempt'], 'images':result['images'],
            'registry_compressed_layer_bytes_no_reuse':compressed,
            'available_bytes':result['available_bytes'], 'minimum_before_write_bytes':result['minimum_before_write_bytes'],
            'writes':False, 'stage_completed':False, 'activation_completed':False}


def input_timeout(_signum, _frame):
    raise ValueError('receipt input timed out')


def main():
    plan.need(len(sys.argv) == 1, 'forced receiver does not accept arguments')
    plan.need(os.environ.get('SSH_ORIGINAL_COMMAND', '') in ('', 'alegria-preproduction-stage'), 'unsupported SSH command')
    trusted_dir(HERE)
    root = trusted_dir(ROOT)
    policy = plan.read_input(root / 'capacity.json', trusted=True)
    identity = plan.read_input(root / 'reviewed-source.json', trusted=True)
    inputs = trusted_dir(root / 'registry')
    signal.signal(signal.SIGALRM, input_timeout)
    signal.alarm(12)
    try:
        result = receive(sys.stdin.buffer, policy, identity, lambda n: registry.pair_bytes(inputs,n), plan.space)
    finally:
        signal.alarm(0)
    print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, AttributeError) as exc:
        raise SystemExit('preproduction receiver refused: ' + (str(exc) if type(exc) is ValueError else 'invalid or unavailable evidence')) from None
