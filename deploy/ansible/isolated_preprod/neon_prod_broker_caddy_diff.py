#!/usr/bin/python3
BROKER_SHA256='3c767dcfd63a68cb37a124edccf547e3c4ca1a2c305e16539d410534d7da6f3c'
import copy, hashlib, json, os, re, runpy, stat, subprocess, tempfile
from pathlib import Path
assert os.geteuid()==0
caddy=Path('/etc/caddy/Caddyfile')
fragment=caddy.parent/'alegria-production-neon.caddy'
launcher=Path('/usr/local/sbin/alegria-production-release')
root=Path('/opt/alegria-production-neon/release-cycle')
def guarded(p,mode):
    st=p.lstat();assert stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==mode and st.st_size<262144
    return p.read_bytes()
def call(*args):
    r=subprocess.run(args,check=False,stdin=subprocess.DEVNULL,capture_output=True,timeout=20)
    return r.returncode,r.stdout
assert hashlib.sha256(guarded(launcher,0o755)).hexdigest()==BROKER_SHA256
code=runpy.run_path(str(launcher))
raw=guarded(caddy,0o644)
line=f'import {fragment}'.encode(); assert raw.splitlines().count(line)==1
state=json.loads(guarded(root/'state.json',0o600)); assert state.get('active') is None and state.get('private')=='b' and state.get('validated') is True
assert not (root/'edge-in-progress.json').exists() and not (root/'prepare-in-progress.json').exists()
assert guarded(fragment,0o644)==code['edge_bytes'](None)
with tempfile.TemporaryDirectory(prefix='alegria-caddy-preview-',dir='/run') as tmp:
    alt=Path(tmp)/'production.caddy'; alt.write_bytes(code['edge_bytes']('b'))
    preview=Path(tmp)/'Caddyfile';preview.write_bytes(raw.replace(line,f'import {alt}'.encode()))
    prog=['/usr/bin/caddy','adapt','--adapter','caddyfile','--config']; ac0,b0=call(*prog,str(caddy)); ac1,b1=call(*prog,str(preview)); assert ac0==ac1==0
    before,after=json.loads(b0),json.loads(b1)
    before=code['normalized_routes'](before,None); after=code['normalized_routes'](after,'b')
changes=[]
def scalar(v):
    if isinstance(v,int): return v
    if isinstance(v,str) and re.fullmatch(r'(?:group|srv)\d+|:[0-9]{2,4}|\*|[0-9a-z-]+\.alegria2027\.fr',v): return v
    if v is None: return None
    return type(v).__name__
def diff(a,b,p=()):
    if a==b or len(changes)>=50: return
    if isinstance(a,dict) and isinstance(b,dict):
        for k in sorted(set(a)|set(b)):
            path=p+(k if re.fullmatch(r'[A-Za-z][A-Za-z0-9_.-]{0,80}',k) else '<key>',)
            if k not in a: changes.append([list(path),'added',scalar(b[k])])
            elif k not in b: changes.append([list(path),'removed',scalar(a[k])])
            else: diff(a[k],b[k],path)
    elif isinstance(a,list) and isinstance(b,list):
        if len(a)!=len(b): changes.append([list(p),'length',len(a),len(b)])
        for i,(v0,v1) in enumerate(zip(a,b)): diff(v0,v1,p+(i,))
    else: changes.append([list(p),'changed',scalar(a),scalar(b)])
    return
diff(before,after)
admin_status,admin_raw=call('/usr/bin/curl','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:2019/config/')
assert admin_status==0
hosts=sorted({h for srv in json.loads(admin_raw).get('apps',{}).get('http',{}).get('servers',{}).values() for route in srv.get('routes',[]) for match in route.get('match',[]) for h in match.get('host',[]) if re.fullmatch(r'(?:test-)?(?:cloud|mailpit|visio|intranet|site|m)\.alegria2027\.fr',h)})
print('ALEGRIA_CADDY_READONLY '+json.dumps({'expected_active_none': True,'private_validated_b': True,'journals_absent': True,'live_hosts':hosts,'candidate_diff':changes[:50],'caddy_version':call('/usr/bin/caddy','version')[1].decode().split()[0]},sort_keys=True))
