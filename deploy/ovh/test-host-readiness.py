#!/usr/bin/env python3
from importlib.machinery import SourceFileLoader
import json
from pathlib import Path
m=SourceFileLoader('host_readiness',str(Path(__file__).with_name('host-readiness.py'))).load_module()
policy={'data_root':'/example/engine','containerd_data_root':'/example/containerd','required_device':1,'min_before_bytes':300}

def read(*args,occupied=False,existing=False):
    if 'info' in args: return json.dumps({'OSType':'linux','Architecture':'x86_64','Driver':'overlayfs',
        'DriverStatus':[['driver-type','io.containerd.snapshotter.v1']],'DockerRootDir':'/example/engine'})
    if 'inspect' in args: return 'a'*64+' healthy\n'
    if args[0]=='/usr/bin/ss': return 'LISTEN 0 100 [::]:18099 [::]:*\n' if occupied else ''
    if 'ps' in args and existing: return 'container-id\n'
    return ''

def audit(**changes):
    return m.audit(policy,'alegria-preproduction-next-123456789a',18099,**{'get':read,'filesystem':lambda p:(1,301),**changes})

def reject(expected,**changes):
    try: audit(**changes)
    except m.NotReady as exc: assert expected in str(exc)
    else: raise AssertionError(expected)

assert audit()['result']=='host-readiness-only'
reject('port occupied',get=lambda *x:read(*x,occupied=True))
reject('already exists',get=lambda *x:read(*x,existing=True))
reject('common filesystem',filesystem=lambda p:(1 if p.endswith('engine') else 2,9999))
reject('capacity',filesystem=lambda p:(1,299))
print('OK: host-readiness checks using fixtures; no Docker or target changes.')


def fresh_read(*args):
    if args[0]=='/usr/bin/ss': return 'LISTEN 0 100 127.0.0.1:18081 0.0.0.0:*\n'
    if args[0]=='/usr/bin/cat': return 'MemAvailable:       4321000 kB\n'
    if 'inspect' in args: assert args[-1]=='alegria-ovh-preprod-isolated-api-1'
    return read(*args)

assert list(audit(reference=m.FRESH_PROFILE,get=fresh_read)['old_container_ids'])==['alegria-ovh-preprod-isolated-api-1']
reject('exact loopback',reference=m.FRESH_PROFILE,get=read)
reject('memory reserve',reference=m.FRESH_PROFILE,get=lambda *a: 'MemAvailable:       1200000 kB\n' if a[0]=='/usr/bin/cat' else fresh_read(*a))
print('OK: fresh host protects exact current loopback and reserves RAM alongside annexes; no prod container required or touched.')
