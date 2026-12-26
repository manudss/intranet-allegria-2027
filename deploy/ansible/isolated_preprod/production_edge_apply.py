#!/usr/bin/env python3
"""Atomic addition or withdrawal of only the historical production edge, no database action."""
import fcntl
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

BEFORE={'test-intranet.alegria2027.fr','test-site.alegria2027.fr','test-m.alegria2027.fr','cloud.alegria2027.fr','visio.alegria2027.fr','mailpit.alegria2027.fr'}
PROD={'intranet.alegria2027.fr','site.alegria2027.fr','m.alegria2027.fr'}
CFG=Path('/etc/caddy/Caddyfile')
PRIVATE=Path('/opt/alegria-production/.recovered-private')


def require(ok):
    if not ok: raise ValueError('unexpected current edge or production receipt')


def command(*args):
    return subprocess.run(args,check=True,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=25).stdout


def hosts(path):
    data=json.loads(command('/usr/bin/caddy','adapt','--config',str(path),'--adapter','caddyfile','--validate'))
    found=[h for s in data['apps']['http']['servers'].values() for r in s.get('routes',[]) for m in r.get('match',[]) for h in m.get('host',[])]
    require(len(found)==len(set(found)))
    return set(found)


def temp(payload):
    fd,path=tempfile.mkstemp(prefix='.alegria-production-edge-',dir=CFG.parent)
    with os.fdopen(fd,'wb') as out:
        os.fchmod(out.fileno(),0o644)
        out.write(payload);out.flush();os.fsync(out.fileno())
    return Path(path)


def locked_state():
    lock=os.open('/run/alegria-edge-update.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    st=os.fstat(lock)
    require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022)
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    return lock


def main(mode,frag):
    require(os.geteuid()==0 and mode in ('publish','withdraw') and command('/usr/bin/systemctl','is-active','caddy.service').strip()=='active')
    require(frag.resolve()==frag and frag.is_file() and frag.stat().st_uid==0)
    data=frag.read_bytes(); require(len(data)<2500 and data.count(b'reverse_proxy 127.0.0.1:18086')==3)
    suffix=b'\n'+data
    if mode=='publish':
        st=PRIVATE.lstat(); require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o600)
        receipt=PRIVATE.read_text()
        require('source=8452323f9ea1fa32fce78f4faed6f74d28d06cf6\n' in receipt and 'config=sha256:a6b9a8a085e9a1304a9ce4028bbddc2734236deb755a84ef65d22cbce6438a2a\n' in receipt and receipt.endswith('loopback=127.0.0.1:18086\n'))
        check=json.loads(command('/usr/bin/curl','--fail','--silent','--show-error','--max-time','8','http://127.0.0.1:18086/health'))
        require(check.get('database')=='up' and check.get('environment')=='production')
        wanted=BEFORE|PROD
    else:
        wanted=BEFORE
    lock=locked_state()
    try:
        st=CFG.lstat(); require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o644)
        current=CFG.read_bytes(); found=hosts(CFG)
        if (mode=='publish' and found==wanted and current.endswith(suffix)) or (mode=='withdraw' and found==wanted and not current.endswith(suffix)):
            print('Exact edge already in the requested state; no reload.');return
        if mode=='publish':
            require(found==BEFORE and not current.endswith(suffix)); candidate=current+suffix
        else:
            require(found==BEFORE|PROD and current.endswith(suffix)); candidate=current[:-len(suffix)]
        next_file=temp(candidate)
        try:
            require(hosts(next_file)==wanted and current==CFG.read_bytes())
            os.replace(next_file,CFG)
            try:
                command('/usr/bin/systemctl','reload','caddy.service')
                require(command('/usr/bin/systemctl','is-active','caddy.service').strip()=='active')
            except Exception:
                os.replace(temp(current),CFG)
                command('/usr/bin/systemctl','reload','caddy.service')
                raise
        finally:
            next_file.unlink(missing_ok=True)
    finally:
        os.close(lock)
    print('Only the exact three historical production host blocks changed; other bytes preserved.')

if __name__=='__main__':
    try: main(sys.argv[1],Path(sys.argv[2]))
    except Exception as e: raise SystemExit('Scoped production edge operation refused: '+type(e).__name__) from None
