#!/usr/bin/env python3
from importlib.machinery import SourceFileLoader
from pathlib import Path
import hashlib

ROOT=Path(__file__).resolve().parent
m=SourceFileLoader('auth_edge_plan',str(ROOT/'auth_edge_plan.py')).load_module()
base=(ROOT/'test-edge.caddy').read_bytes()
extra=b'\ncloud.alegria2027.fr {\n\treverse_proxy 127.0.0.1:18083\n}\n\nvisio.alegria2027.fr {\n\treverse_proxy 127.0.0.1:18082\n}\n'
sha=lambda d:hashlib.sha256(d).hexdigest()
before=base+extra
switched=m.make_route(before,base,sha(before),'promote')
assert switched[:-len(extra)].count(m.NEW)==3 and switched.endswith(extra)
assert b'rewrite @app /site{uri}' in switched and b'rewrite @app /m{uri}' in switched
assert m.make_route(switched,base,sha(switched),'return')==before
for args in ((switched,base,sha(switched),'promote'),(before,base,sha(before),'return'),(before,base,'0'*64,'promote'),
             (before.replace(b'rewrite @app /m',b'rewrite @app /m2'),base,sha(before.replace(b'rewrite @app /m',b'rewrite @app /m2')),'promote')):
    try:
        m.make_route(*args)
    except ValueError:
        pass
    else:
        raise AssertionError('invalid route accepted')
print('OK: exactly three test upstreams moved; original Host handling, rewrites and unrelated routes preserved; byte-identical route return and refusal fixtures.')
