#!/usr/bin/env python3
"""Copy the live Caddy certificate/key atomically, on this host only."""
from contextlib import contextmanager
import fcntl
import hashlib
import os
from pathlib import Path
import pwd
import re
import ssl
import stat
import subprocess
import tempfile

NAME='mailpit.alegria2027.fr'
ROOT=Path('/var/lib/alegria-mailpit/tls')
GID=10485
CERTS='/etc/ssl/certs/ca-certificates.crt'


def run(*argv, data=None, sec=15):
    return subprocess.run(argv,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=sec).stdout


def payload(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError('certificate source not a regular file')
        data=stream.read(64*1024+1)
    if not 1<=len(data)<=64*1024:
        raise ValueError('unexpected certificate source size')
    return data


def active_cert():
    with __import__('socket').create_connection(('127.0.0.1',443),timeout=8) as conn:
        with ssl.create_default_context().wrap_socket(conn,server_hostname=NAME) as tls:
            return tls.getpeercert(binary_form=True)


def pair(storage,live_der):
    candidates=[]
    for directory in storage.glob(f'*/{NAME}'):
        if directory.resolve()!=directory or not directory.is_dir():
            continue
        crt=payload(directory/(NAME+'.crt'))
        leaf=re.match(rb'-----BEGIN CERTIFICATE-----\s+[\sA-Za-z0-9/+=]+?-----END CERTIFICATE-----\s*',crt)
        if leaf is None or ssl.PEM_cert_to_DER_cert(leaf.group().decode('ascii').strip()) != live_der:
            continue
        chain=crt[leaf.end():]
        if not chain:
            raise ValueError('missing intermediates')
        key=payload(directory/(NAME+'.key'))
        candidates.append((crt,leaf.group(),chain,key))
    if len(candidates)!=1:
        raise ValueError('could not identify exactly one on-host copy of active public certificate')
    return candidates[0]


def checked_install(root,crtx,leaf,chain,key):
    openssl='/usr/bin/openssl'
    with tempfile.TemporaryDirectory(prefix='validate-',dir=root) as tmp_name:
        tmp=Path(tmp_name)
        (tmp/'leaf.pem').write_bytes(leaf)
        (tmp/'chain.pem').write_bytes(chain)
        run(openssl,'verify','-CAfile',CERTS,'-untrusted',str(tmp/'chain.pem'),'-purpose','sslserver','-verify_hostname',NAME,str(tmp/'leaf.pem'))
        run(openssl,'x509','-checkend','604800','-noout',data=leaf)
        if run(openssl,'x509','-noout','-pubkey',data=leaf) != run(openssl,'pkey','-pubout',data=key):
            raise ValueError('certificate and private key do not match')
        digest='cert-'+hashlib.sha256(crtx).hexdigest()
        current=root/'current'
        target=root/digest
        if current.is_symlink() and os.readlink(current)==digest:
            if payload(target/'leaf-chain.pem')!=crtx or payload(target/'private.pem')!=key:
                raise ValueError('active protected copy differs from its content receipt')
            return False
        if current.exists() and not current.is_symlink():
            raise ValueError('current certificate entry is not an atomic link')
        if target.exists():
            if target.resolve()!=target or payload(target/'leaf-chain.pem')!=crtx or payload(target/'private.pem')!=key:
                raise ValueError('certificate target already exists with divergent content; reconcile')
        else:
            staged=tmp/'staged'
            staged.mkdir()
            os.chown(staged,0,GID); staged.chmod(0o750)
            for name,data in (('leaf-chain.pem',crtx),('private.pem',key)):
                p=staged/name
                with p.open('xb') as io:
                    os.fchown(io.fileno(),0,GID); os.fchmod(io.fileno(),0o640)
                    io.write(data); io.flush(); os.fsync(io.fileno())
            os.rename(staged,target)
        link=tmp/'new-current'; link.symlink_to(digest)
        os.replace(link,current)
        fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try: os.fsync(fd)
        finally: os.close(fd)
        return True


def main():
    if os.geteuid()!=0 or len(__import__('sys').argv)!=1:
        raise ValueError('unexpected certificate sync context')
    os.umask(0o077)
    s=ROOT.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid!=0 or s.st_gid!=GID or stat.S_IMODE(s.st_mode)!=0o750:
        raise ValueError('unexpected persistent certificate directory')
    with (ROOT/'rotate.lock').open('ab') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        user=run('/usr/bin/systemctl','show','--property=User','--value','caddy.service').strip()
        if user!=b'caddy':
            raise ValueError('not the reviewed distro service identity')
        storage=Path(pwd.getpwnam('caddy').pw_dir)/'.local/share/caddy/certificates'
        changed=checked_install(ROOT,*pair(storage,active_cert()))
        print('Mailpit certificate atomically updated' if changed else 'Mailpit certificate unchanged')


if __name__=='__main__':
    try:
        main()
    except Exception as exc:
        raise SystemExit(f'Mailpit cert sync refused ({type(exc).__name__}); no key left this host.') from None
