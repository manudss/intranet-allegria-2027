#!/usr/bin/python3
"""Replace only the restricted broker launcher on a live host, after proving the state it replaces.

Two stages, chosen by MODE:
  verify  - read-only: prints the launcher digest and the live release state, writes nothing.
  install - asserts every receipt value against the host, then replaces the launcher only.
Caddy is never reloaded, no route is touched, and the release state file must be unchanged.
"""
import base64, hashlib, json, os, runpy, stat
from pathlib import Path

MODE = '@@MODE@@'
EXPECTED_OLD = '@@OLD_SHA256@@'
EXPECTED_ACTIVE = '@@ACTIVE@@'
EXPECTED_PREVIOUS = '@@PREVIOUS@@'
REPLACEMENT = base64.b64decode('@@PAYLOAD@@', validate=True)
assert hashlib.sha256(REPLACEMENT).hexdigest() == '@@SHA256@@'
assert MODE in ('verify', 'install')
assert os.geteuid() == 0
launcher = Path('/usr/local/sbin/alegria-production-release')
root = Path('/opt/alegria-production-neon/release-cycle')
main = Path('/etc/caddy/Caddyfile')
fragment = main.parent / 'alegria-production-neon.caddy'


def guarded(path, mode):
    record = path.lstat()
    assert stat.S_ISREG(record.st_mode) and record.st_uid == record.st_gid == 0
    assert stat.S_IMODE(record.st_mode) == mode
    assert record.st_size < 262144
    return path.read_bytes()


def report(original, state):
    active = state['active']
    previous = state['previous']
    print('ALEGRIA_BROKER_LIVE_STATE launcher=' + hashlib.sha256(original).hexdigest()
          + ' active_slot=' + str(active)
          + ' active_sha=' + (state['slots'][active]['sha'] if active else 'none')
          + ' previous_sha=' + (state['slots'][previous]['sha'] if previous else 'none')
          + ' private=' + str(state['private'])
          + ' validated=' + str(state['validated'])
          + ' slots=' + ','.join(sorted(state['slots'])))


original = guarded(launcher, 0o755)
state_raw = guarded(root / 'state.json', 0o600)
state = json.loads(state_raw)
report(original, state)
if MODE == 'verify':
    print('ALEGRIA_BROKER_LIVE_VERIFY: read-only, nothing written.')
    raise SystemExit(0)

assert EXPECTED_OLD != 'unknown', 'install needs the launcher digest observed by a verify run'
assert hashlib.sha256(original).hexdigest() == EXPECTED_OLD, 'launcher digest differs from the reviewed one'
active, previous = state['active'], state['previous']
assert active in ('a', 'b') and state['slots'][active]['sha'] == EXPECTED_ACTIVE
assert (previous is None and EXPECTED_PREVIOUS == 'none') or (
    previous in ('a', 'b') and state['slots'][previous]['sha'] == EXPECTED_PREVIOUS)
raw_main = guarded(main, 0o644)
fragment_bytes = guarded(fragment, 0o644)
assert ('import ' + str(fragment)).encode() in raw_main.splitlines()
compile(REPLACEMENT, 'broker.py', 'exec')

old = runpy.run_path(str(launcher))
host = old['Host']()
with host.lock(root / '.cycle.lock'), host.lock(root.parent / '.transport-lock'):
    assert guarded(launcher, 0o755) == original
    assert guarded(root / 'state.json', 0o600) == state_raw
    assert guarded(main, 0o644) == raw_main
    assert guarded(fragment, 0o644) == fragment_bytes
    old['atomic'](launcher, REPLACEMENT, 0o755)
    assert guarded(launcher, 0o755) == REPLACEMENT
    assert guarded(main, 0o644) == raw_main and guarded(fragment, 0o644) == fragment_bytes
    assert guarded(root / 'state.json', 0o600) == state_raw
print('ALEGRIA_BROKER_LIVE_INSTALLED: launcher replaced only; Caddy untouched; release state unchanged; active_sha='
      + state['slots'][active]['sha'] + '.')
