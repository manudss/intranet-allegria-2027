#!/usr/bin/env python3
"""Install only an authenticated direct production runtime configuration, without starting it."""
import base64
import fcntl
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote_from_bytes

ROOT=Path('/opt/alegria-production')
KEYDIR=ROOT/'.recovery-transport'
KEY=KEYDIR/'private.pem'
LABEL=b'alegria-prod-recovery-v1:alegria_prod_app'
OAEPOPTS=['-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+LABEL.hex()]
HOST='ep-rough-sun-b2ohtou0.c-6.eu-central-1.aws.neon.tech'
BRANCH='br-patient-wave-b2lcg0it'
APP='alegria_prod_app'
BLOCKED='ep-sparkling-water-b2lp27ov.c-6.eu-central-1.aws.neon.tech'
BLOCKED_BRANCH='br-twilight-frog-b2skyqwr'
ORIGINS=('https://intranet.alegria2027.fr','https://site.alegria2027.fr','https://m.alegria2027.fr')
RENDER_BLOCKED='ep-weathered-star-b2z7jx95'

def require(value):
    if not value: raise ValueError('unexpected production restore input')

def protected(path,mode,kind):
    st=path.lstat()
    require(kind(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==mode)

def atomic(path,data):
    require(not path.exists() and not path.is_symlink())
    fd,name=tempfile.mkstemp(prefix='.pending-runtime-',dir=ROOT)
    try:
        with os.fdopen(fd,'wb') as out:
            out.write(data);out.flush();os.fsync(out.fileno())
        os.link(name,path,follow_symlinks=False)
    finally:
        os.unlink(name)

def unseal(key,expected,encoded,now=None):
    require(bool(re.fullmatch(r'[a-f0-9]{64}',expected)))
    pub=subprocess.run(['/usr/bin/openssl','pkey','-in',str(key),'-pubout','-outform','DER'],stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=10).stdout
    require(hashlib.sha256(pub).hexdigest()==expected)
    require(bool(re.fullmatch(rb'[A-Za-z0-9+/]{512}',encoded)))
    decoded=base64.b64decode(encoded,validate=True); require(len(decoded)==384)
    data=subprocess.run(['/usr/bin/openssl','pkeyutl','-decrypt','-inkey',str(key),*OAEPOPTS],input=decoded,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=10).stdout
    expiry,nonce,password=data.split(b'\t')
    now=int(time.time()) if now is None else now
    require(bool(re.fullmatch(rb'[0-9]{10}',expiry)) and now<=int(expiry)<=now+900 and bool(re.fullmatch(rb'[0-9a-f]{32}',nonce)))
    require(bool(re.fullmatch(rb'[A-Za-z0-9_!@#$%^&+?=.-]{12,128}',password)))
    return password

def main():
    os.umask(0o077)
    require(len(sys.argv)==2 and os.geteuid()==0)
    protected(ROOT,0o750,stat.S_ISDIR);protected(KEYDIR,0o700,stat.S_ISDIR);protected(KEY,0o600,stat.S_ISREG)
    lock=os.open(ROOT/'.deploy.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(not any(p.exists() or p.is_symlink() for p in (ROOT/'runtime.env',ROOT/'identity.env',ROOT/'migration.env',ROOT/'.cutover-approved')))
        require(not subprocess.check_output(['/usr/bin/ss','-H','-ltn','sport = :18086'],timeout=5).strip())
        require(RENDER_BLOCKED not in HOST and HOST!=BLOCKED and BRANCH!=BLOCKED_BRANCH)
        password=unseal(KEY,sys.argv[1],sys.stdin.buffer.read(520).strip())
        identity={'PROD_NEON_HOST':HOST,'PROD_NEON_BRANCH_ID':BRANCH,'PROD_DATABASE':'neondb','PROD_RUNTIME_ROLE':APP,'PROD_MIGRATION_ROLE':'alegria_prod_migrate','PROD_BLOCKED_PREPROD_HOST':BLOCKED,'PROD_BLOCKED_PREPROD_BRANCH':BLOCKED_BRANCH}
        url=f'postgresql://{APP}:{quote_from_bytes(password,safe="")}@{HOST}/neondb?sslmode=verify-full'
        env={'DATABASE_URL':url,'CORS_ORIGIN':','.join(ORIGINS),'FAMILY_MAIL_PROVIDER':'disabled','FAMILY_SMTP_HOST':'','FAMILY_RESEND_API_KEY':'','FAMILY_HEALTH_ENCRYPTION_KEY':'','FAMILY_HEALTH_APPROVAL_REFERENCE':'','FAMILY_HEALTH_DEMO_OPEN':'','FAMILY_PREVIEW_HEALTH_ENABLED':'','FAMILY_PREVIEW_MAIL_ENABLED':''}
        def fmt(items):return ''.join(f'{k}={v}\n' for k,v in items.items()).encode('ascii')
        atomic(ROOT/'identity.env',fmt(identity)); atomic(ROOT/'runtime.env',fmt(env))
        os.unlink(KEY)
        fd=os.open(ROOT,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try: os.fsync(fd)
        finally: os.close(fd)
        print('Production identity and runtime material installed; one-time key retired; no service started.')
    finally: os.close(lock)

if __name__=='__main__':
    try: main()
    except Exception as err: raise SystemExit('Production runtime staging refused: '+type(err).__name__) from None
