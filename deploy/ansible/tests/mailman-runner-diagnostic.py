"""Fixture-only exit diagnostics, never installed in the SSH receiver."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

source = Path(__file__).resolve().parents[1] / 'mailman' / 'apply.py'
spec = importlib.util.spec_from_file_location('fixture_controller', source)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
original = mod.up


def up(file):
    try:
        return original(file)
    except Exception as error:
        print(f'Throwaway runtime did not validate: {type(error).__name__}: {error}', file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError):
            print((error.stderr or '')[-1400:], file=sys.stderr)
        ps = mod.compose(file, 'ps', '--all', '-q', mod.SERVICE, check=False).stdout.splitlines()
        for cid in ps:
            if not (len(cid) == 64 and all(c in 'abcdef0123456789' for c in cid)):
                continue
            (data,) = json.loads(mod.docker('inspect', cid).stdout)
            host = data['HostConfig']
            print(json.dumps({k: host[k] for k in ('NetworkMode', 'PortBindings', 'Binds',
                  'SecurityOpt', 'CapDrop', 'Memory', 'MemorySwap', 'NanoCpus', 'PidsLimit',
                  'Privileged', 'ReadonlyRootfs')}), file=sys.stderr)
            state = data['State']
            print({k: state.get(k) for k in ('Status', 'ExitCode', 'Error', 'OOMKilled')}, file=sys.stderr)
            mount = [{k: m.get(k) for k in ('Type', 'Name', 'Destination')} for m in data['Mounts']]
            print(mount, file=sys.stderr)
            logs = mod.docker('logs', '--tail', '12', cid, check=False)
            for line in (logs.stdout + logs.stderr).splitlines():
                if any(s in line for s in ('PermissionError:', 'RuntimeError:', 'Traceback',
                                           'Private lab:', 'FileNotFoundError:', 'Operation not permitted')):
                    print(line[:180], file=sys.stderr)
        raise


mod.up = up
try:
    mod.main()
except Exception as error:
    if isinstance(error, subprocess.CalledProcessError):
        for stream in (error.stdout, error.stderr):
            for line in (stream or '').splitlines()[-15:]:
                print(line[:230], file=sys.stderr)
        installed = mod.ROOT / 'active.json'
        if installed.exists():
            memory = mod.compose(installed, 'exec', '-T', mod.SERVICE, 'cat', '/sys/fs/cgroup/memory.events', check=False)
            for line in memory.stdout.splitlines():
                if line.startswith(('oom ', 'oom_kill ', 'max ')):
                    print('Throwaway memory: ' + line[:80], file=sys.stderr)
    for path in (mod.ROOT / 'active.json', mod.ROOT / 'next.json'):
        if path.exists():
            print(f'Throwaway {path.name}: root owner={path.stat().st_uid == 0}, mode={path.stat().st_mode & 0o777:o}', file=sys.stderr)
    raise
