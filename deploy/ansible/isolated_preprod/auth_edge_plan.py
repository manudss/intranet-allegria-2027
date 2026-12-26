#!/usr/bin/env python3
"""Offline route planning for the isolated fresh-host preproduction slot."""
import hashlib
import re

LEGACY=18081
CANDIDATE=18087
HOSTS=(b'test-intranet.alegria2027.fr',b'test-site.alegria2027.fr',b'test-m.alegria2027.fr')
OLD=f'\treverse_proxy 127.0.0.1:{LEGACY}\n'.encode('ascii')
NEW=f'\treverse_proxy 127.0.0.1:{CANDIDATE}\n'.encode('ascii')


def make_route(live, baseline, reviewed_before, action):
    if action not in ('promote','return') or not isinstance(reviewed_before,str) or not re.fullmatch('[a-f0-9]{64}',reviewed_before):
        raise ValueError('unrecognized separately reviewed route request')
    if len(live)>65536 or hashlib.sha256(live).hexdigest()!=reviewed_before:
        raise ValueError('active route differs from reviewed version')
    if len(baseline)>8192 or baseline.count(OLD)!=3 or NEW in baseline:
        raise ValueError('baseline is not the three-host legacy template')
    for host in HOSTS:
        # Rewrites contain brace expansions; use block boundaries independent of these tokens.
        start=host+b' {\n'
        if baseline.count(start)!=1:
            raise ValueError('reviewed test route not unique')
        fragment=baseline.split(start,1)[1].split(b'\n}\n',1)[0]+b'\n'
        if fragment.count(OLD)!=1:
            raise ValueError('test route does not have exactly one legacy upstream')
    promoted=baseline.replace(OLD,NEW)
    before,after=(baseline,promoted) if action=='promote' else (promoted,baseline)
    if not live.startswith(before):
        raise ValueError('three test routes diverged from the exact reviewed release; do not change other vhosts')
    tail=live[len(before):]
    if tail and not tail.startswith(b'\n'):
        raise ValueError('unexpected routing suffix boundary')
    return after+tail
