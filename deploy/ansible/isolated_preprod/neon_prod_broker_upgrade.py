#!/usr/bin/python3
import base64, hashlib, json, os, runpy, stat, subprocess, tempfile
from pathlib import Path

EXPECTED_OLD='3c767dcfd63a68cb37a124edccf547e3c4ca1a2c305e16539d410534d7da6f3c'
REPLACEMENT=base64.b64decode('@@PAYLOAD@@', validate=True)
assert hashlib.sha256(REPLACEMENT).hexdigest()=='@@SHA256@@'
assert os.geteuid()==0
launcher=Path('/usr/local/sbin/alegria-production-release')
root=Path('/opt/alegria-production-neon/release-cycle')
main=Path('/etc/caddy/Caddyfile')
fragment=main.parent/'alegria-production-neon.caddy'
old_b='9678202e10c712feee04d245d3ed7239ffbc9619'

def guarded(path, mode):
    s=path.lstat()
    assert stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==mode
    assert s.st_size<262144
    return path.read_bytes()

def adapt(path):
    p=subprocess.run(['/usr/bin/caddy','adapt','--adapter','caddyfile','--config',str(path),'--validate'],
                     capture_output=True,timeout=20,check=False)
    assert p.returncode==0, 'Caddy could not validate the preview'
    return json.loads(p.stdout)

original=guarded(launcher,0o755)
assert hashlib.sha256(original).hexdigest()==EXPECTED_OLD
old=runpy.run_path(str(launcher)); host=old['Host']()
review={ '__name__': 'reviewed_comparator' }
exec(compile(REPLACEMENT,'reviewed_broker.py','exec'),review)
with host.lock(root/'.cycle.lock'), host.lock(root.parent/'.transport-lock'), host.lock(Path('/run/alegria-edge-update.lock')):
    assert guarded(launcher,0o755)==original
    state_raw=guarded(root/'state.json',0o600); state=host.load()
    assert state['active'] is None and state['previous'] is None and state['private']=='b'
    assert state['validated'] is True and state['slots']['b']['sha']==old_b
    host.check_edge(None)
    assert old['edge_bytes'](None)==review['edge_bytes'](None)==guarded(fragment,0o644)
    assert old['edge_bytes']('b')==review['edge_bytes']('b')
    raw=guarded(main,0o644); line=f'import {fragment}'.encode(); assert raw.splitlines().count(line)==1
    with tempfile.TemporaryDirectory(prefix='alegria-caddy-comparator-',dir='/run') as tmp:
        alt=Path(tmp)/'edge.caddy'; alt.write_bytes(review['edge_bytes']('b'))
        preview=Path(tmp)/'Caddyfile'; preview.write_bytes(raw.replace(line,f'import {alt}'.encode()))
        review['check_routing'](adapt(main),adapt(preview),None,'b')
        review['check_routing'](adapt(preview),adapt(main),'b',None)
    assert guarded(root/'state.json',0o600)==state_raw and guarded(main,0o644)==raw
    assert guarded(fragment,0o644)==old['edge_bytes'](None)
    old['atomic'](launcher,REPLACEMENT,0o755)
    assert guarded(launcher,0o755)==REPLACEMENT
    print('ALEGRIA_COMPARATOR_UPDATED: live Caddy preview accepted both ways, launcher only; active_sha=none; validated slot B unchanged; no reload.')
