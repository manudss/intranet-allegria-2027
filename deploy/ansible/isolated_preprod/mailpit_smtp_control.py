#!/usr/bin/env python3
"""Start the predetermined scoped Mailpit Compose mode, with bounded fail-close."""
import fcntl
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile

ROOT=Path('/opt/alegria-mailpit')
STATE=Path('/var/lib/alegria-mailpit')
BASE={'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/root'}
DOCKER=('/usr/bin/docker','--host','unix:///var/run/docker.sock','compose','--project-directory',str(ROOT),
        '--project-name','alegria-mailpit','--env-file','/dev/null','-f',str(ROOT/'compose.yml'))
MODES={'local':('127.0.0.1','1465','1026')}
STATUS=STATE/'smtp-mode'


def require(ok):
    if not ok:
        raise ValueError('exact scoped Mailpit prerequisite not satisfied')


def command(*argv,env=BASE,timeout=30):
    return subprocess.run(argv,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=timeout).stdout.decode()


def plan(mode):
    if mode=='ui':
        return DOCKER,BASE
    require(mode in MODES)
    return DOCKER+('-f',str(ROOT/'smtp.yml')), BASE


def compose(mode,*op):
    args,env=plan(mode)
    return command(*args,*op,env=env,timeout=100)


def current():
    if not STATUS.exists() and not STATUS.is_symlink():
        return 'ui'
    st=STATUS.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o600)
    value=STATUS.read_text().strip()
    require(value in MODES)
    return value


def persist(mode):
    fd,name=tempfile.mkstemp(prefix='.smtp-mode.',dir=STATE)
    tmp=Path(name)
    try:
        with os.fdopen(fd,'w') as out:
            out.write(mode+'\n'); out.flush(); os.fsync(out.fileno())
        os.replace(tmp,STATUS)
        fd=os.open(STATE,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try: os.fsync(fd)
        finally: os.close(fd)
    finally:
        tmp.unlink(missing_ok=True)


def ports():
    look='( sport = :25 or sport = :465 or sport = :1026 or sport = :1465 or sport = :18085 )'
    rows=command('/usr/bin/ss','-H','-ltn',look).splitlines()
    return sorted(row.split()[3] for row in rows)


def expected(mode):
    base=['127.0.0.1:18085']
    if mode in MODES:
        ip,tls,mx=MODES[mode]
        base.extend((ip+':'+tls,ip+':'+mx))
    return sorted(base)


def up(mode):
    compose(mode,'config','--quiet')
    compose(mode,'up','--detach','--no-build','--pull','never',*(['capture'] if mode=='ui' else ['capture','mx']))


def main(op):
    os.umask(0o077)
    require(os.geteuid()==0 and op=='local')
    require(ROOT.resolve()==ROOT and STATE.resolve()==STATE and ROOT.stat().st_uid==0 and STATE.stat().st_uid==0)
    lock_path=STATE/'smtp-stage.lock'
    fd=os.open(lock_path,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        st=os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o077)
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        prior=current()
        require(ports()==expected(prior))
        require(prior in ('ui','local'))
        command('/usr/bin/python3','-I',str(ROOT/'sync-tls.py'))
        try:
            up(op)
            require(ports()==expected(op))
            command('/usr/bin/python3','-I',str(ROOT/'smtp-probe.py'),op,timeout=125)
        except Exception:
            if prior=='ui':
                compose('local','stop','mx','capture')
            up(prior)
            require(ports()==expected(prior))
            raise
        persist(op)
        print('Scoped Mailpit SMTP listeners and TLS verified in '+op+' mode.')
    finally:
        os.close(fd)


if __name__=='__main__':
    try:
        main(sys.argv[1])
    except Exception as error:
        raise SystemExit(f'Mailpit mode change refused or rolled back ({type(error).__name__}); reconcile listener state before retry.') from None
