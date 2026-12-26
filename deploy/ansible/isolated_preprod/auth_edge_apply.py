#!/usr/bin/env python3
"""Separate, unarmed edge adapter. Never calls Docker, Neon, DNS or the SQL lifecycle."""
from contextlib import contextmanager
import fcntl
from hashlib import sha256
from importlib.machinery import SourceFileLoader
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import stat
import subprocess
import sys
import tempfile

sys.dont_write_bytecode=True
plan=SourceFileLoader('alegria_auth_edge_plan',str(Path(__file__).with_name('auth_edge_plan.py'))).load_module()
CANDIDATE, HOSTS, LEGACY, make_route = plan.CANDIDATE, plan.HOSTS, plan.LEGACY, plan.make_route

CFG=Path('/etc/caddy/Caddyfile')
LOCK=Path('/run/alegria-edge-update.lock')
ROOT=Path('/etc/alegria-ovh/preproduction')
ORIGINS={'https://'+h.decode() for h in HOSTS}


def require(ok):
    if not ok:
        raise ValueError('fresh-host edge proof does not match the reviewed request')


def checked_bytes(path,mode):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as src:
        st=os.fstat(src.fileno())
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and stat.S_IMODE(st.st_mode)==mode and st.st_nlink==1)
        data=src.read(65537)
    require(0<len(data)<=65536)
    return data


def reviewed_policy(read, action, source, route_sha):
    require(action in ('promote','return') and re.fullmatch('[a-f0-9]{40}',source))
    marker=read('edge-authorization.json')
    expected={'schema':'alegria-edge-transition-v1','action':action,'source_sha':source,'before_sha256':route_sha}
    require(marker==expected)
    if action=='promote':
        proof=read('edge-better-auth-proof.json')
        require(set(proof)=={'schema','source_sha','port','origins','verified_email_accounts','separate_host_cookies','issuer_bound','local_candidate_receipt_sha256'})
        require(proof['schema']=='alegria-edge-better-auth-proof-v1' and proof['source_sha']==source and proof['port']==CANDIDATE)
        require(isinstance(proof['origins'],list) and len(proof['origins'])==3 and set(proof['origins'])==ORIGINS)
        require(all(proof[key] is True for key in ('verified_email_accounts','separate_host_cookies','issuer_bound')))
        receipt=checked_bytes(ROOT/'edge-candidate-receipt.json',0o600)
        local=json.loads(receipt)
        require(proof['local_candidate_receipt_sha256']==sha256(receipt).hexdigest() and local.get('result')=='candidate-local-healthy' and local.get('source_sha')==source and local.get('stage_completed') is True)


def cli(*argv):
    return subprocess.run(argv,text=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=30).stdout


def validate(path):
    cli('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(path),'--adapter','caddyfile')


def reload():
    cli('/usr/bin/systemctl','reload','caddy.service')
    require(cli('/usr/bin/systemctl','is-active','caddy.service').strip()=='active')


def health(port):
    for name in HOSTS:
        host=name.decode()
        conn=http.client.HTTPConnection('127.0.0.1',port,timeout=5)
        try:
            conn.request('GET','/health',headers={'Host':host})
            with conn.getresponse() as res:
                require(res.status==200)
        finally:
            conn.close()


def tls_health():
    class LocalTls(http.client.HTTPSConnection):
        def connect(self):
            raw=self._create_connection(('127.0.0.1',443),self.timeout)
            self.sock=self._context.wrap_socket(raw,server_hostname=self.host)
    for name in HOSTS:
        conn=LocalTls(name.decode(),443,timeout=7,context=ssl.create_default_context())
        try:
            conn.request('GET','/health')
            with conn.getresponse() as res:
                require(res.status==200)
        finally:
            conn.close()


@contextmanager
def staged(data):
    fd,name=tempfile.mkstemp(prefix='.alegria-edge-auth-',suffix='.caddy',dir=CFG.parent)
    path=Path(name)
    try:
        with os.fdopen(fd,'wb') as src:
            os.fchmod(src.fileno(),0o644)
            src.write(data); src.flush(); os.fsync(src.fileno())
        yield path
    finally:
        path.unlink(missing_ok=True)


def switch(action,source):
    require(os.geteuid()==0 and not os.environ.get('SSH_ORIGINAL_COMMAND'))
    st=ROOT.lstat()
    require(ROOT.resolve()==ROOT and st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o700)
    baseline=checked_bytes(ROOT/'edge-baseline.caddy',0o600)
    lock=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock)
        require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and not st.st_mode&0o022)
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        base=checked_bytes(CFG,0o644)
        digest=sha256(base).hexdigest()
        read=lambda name:json.loads(checked_bytes(ROOT/name,0o600))
        reviewed_policy(read,action,source,digest)
        target=make_route(base,baseline,digest,action)
        health(LEGACY)
        if action=='promote':
            health(CANDIDATE)
        with staged(target) as new, staged(base) as previous:
            validate(new)
            require(checked_bytes(CFG,0o644)==base)
            os.replace(new,CFG)
            try:
                reload()
                tls_health()
            except Exception:
                os.replace(previous,CFG)
                reload()
                raise
    finally:
        os.close(lock)
    print('Only the three reviewed test upstreams changed; HTTPS health verified. SQL was not contacted.')


if __name__=='__main__':
    try:
        require(len(sys.argv)==3)
        switch(sys.argv[1],sys.argv[2])
    except Exception as error:
        raise SystemExit(f'Edge operation refused or rolled back ({type(error).__name__}); verify the current route before retry.') from None
