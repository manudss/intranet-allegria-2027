#!/usr/bin/env python3
"""Append one authorized adjunct host to the live Caddyfile; never replace other routing."""
import fcntl
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile

TEST = {'test-intranet.alegria2027.fr','test-site.alegria2027.fr','test-m.alegria2027.fr'}
EXTRA = {
    'cloud': ('cloud.alegria2027.fr','\tredir /.well-known/carddav /remote.php/dav/ 301\n\tredir /.well-known/caldav /remote.php/dav/ 301\n\treverse_proxy 127.0.0.1:18083\n'),
    'visio': ('visio.alegria2027.fr','\treverse_proxy 127.0.0.1:18082\n'),
    'mailpit': ('mailpit.alegria2027.fr','\t@send path /api/v1/send /api/v1/send/*\n\trespond @send 404\n\t@unsafe not method GET HEAD\n\trespond @unsafe 405\n\theader Cache-Control "no-store"\n\theader Referrer-Policy "no-referrer"\n\theader X-Robots-Tag "noindex, nofollow"\n\treverse_proxy 127.0.0.1:18085\n'),
}
ORDER = ['cloud','visio','mailpit']
CFG = Path('/etc/caddy/Caddyfile')


def cmd(*args):
    return subprocess.run(args,check=True,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=25).stdout


def matches(file):
    data=json.loads(cmd('/usr/bin/caddy','adapt','--config',str(file),'--adapter','caddyfile','--validate'))
    matches=[h for s in data['apps']['http']['servers'].values() for r in s.get('routes',[]) for m in r.get('match',[]) for h in m.get('host',[])]
    if len(set(matches))!=len(matches):
        raise ValueError('duplicate host in edge configuration')
    return set(matches)


def write_temp(payload):
    fd,path=tempfile.mkstemp(prefix='.alegria-edge-',dir=CFG.parent)
    with os.fdopen(fd,'wb') as out:
        os.fchmod(out.fileno(),0o644)
        out.write(payload)
        out.flush()
        os.fsync(out.fileno())
    return Path(path)


def main(phase):
    if os.geteuid()!=0 or phase not in ORDER or cmd('systemctl','is-active','caddy.service').strip()!='active':
        raise ValueError('unexpected context')
    dest, rules = EXTRA[phase]
    before = TEST | {EXTRA[a][0] for a in ORDER[:ORDER.index(phase)]}
    added = ('\n'+dest+' {\n'+rules+'}\n').encode()
    with open('/run/alegria-edge-update.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        st=CFG.lstat()
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o644:
            raise ValueError('unexpected live edge file mode or owner')
        old=CFG.read_bytes()
        found=matches(CFG)
        if found==before|{dest} and old.endswith(added):
            print('Exact edge fragment already present; no reload.')
            return
        if found!=before:
            raise ValueError('existing routes have unexpected owners or order')
        staged=write_temp(old+added)
        try:
            if matches(staged)!=before|{dest} or CFG.read_bytes()!=old:
                raise ValueError('staged host set is not the authorized extension')
            os.replace(staged,CFG)
            try:
                cmd('systemctl','reload','caddy.service')
                if cmd('systemctl','is-active','caddy.service').strip()!='active':
                    raise ValueError('Caddy inactive after reload')
            except Exception:
                restore=write_temp(old)
                os.replace(restore,CFG)
                cmd('systemctl','reload','caddy.service')
                raise
        finally:
            staged.unlink(missing_ok=True)
    print('Only the requested annex host was added; existing routes preserved byte-for-byte.')


if __name__=='__main__':
    try:
        main(sys.argv[1])
    except Exception as exc:
        sys.exit(f'Edge extension refused or restored ({type(exc).__name__}); reconcile the active service before retrying.')
