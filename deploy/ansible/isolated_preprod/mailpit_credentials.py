#!/usr/bin/env python3
"""First-stage credential install; no listener, no credential logging or rotation."""
import argparse
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess


def safe_read(path, mode, gid):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as src:
        st = os.fstat(src.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid != 0 or st.st_gid != gid or stat.S_IMODE(st.st_mode) != mode:
            raise ValueError('unexpected protected file')
        result = src.read(4097)
    if len(result) > 4096:
        raise ValueError('oversized credential or configuration')
    return result


def create(path, spec, mode=0o640, gid=10485):
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    except FileExistsError:
        if safe_read(path, mode, gid) != spec:
            raise ValueError('existing credential differs; refusing implicit rotation') from None
        return False
    with os.fdopen(fd, 'wb') as dst:
        os.fchown(dst.fileno(), 0, gid)
        os.fchmod(dst.fileno(), mode)
        dst.write(spec)
        dst.flush()
        os.fsync(dst.fileno())
    return True


HASH = rb'\$6\$[A-Za-z0-9./]{1,16}\$[A-Za-z0-9./]{86}'


def validate_hash(value):
    if not re.fullmatch(HASH, value):
        raise ValueError('unexpected reviewed htpasswd hash shape')
    return value


def main():
    p=argparse.ArgumentParser()
    p.add_argument('phase', choices=('ui','smtp'))
    p.add_argument('temporary_hash', type=Path)
    args=p.parse_args()
    if os.geteuid() != 0 or args.temporary_hash.parent != Path('/run/alegria-mailpit'):
        raise ValueError('unexpected setup context')
    root=Path('/var/lib/alegria-mailpit/auth')
    st=root.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != 0 or st.st_gid != 10485 or stat.S_IMODE(st.st_mode) != 0o750:
        raise ValueError('unexpected protected state directory')
    hashed=validate_hash(safe_read(args.temporary_hash, 0o600, 0).rstrip(b'\n'))
    if args.phase == 'ui':
        updated=create(root/'web.htpasswd',b'alegria-mail:'+hashed+b'\n')
    else:
        token_file=root/'mx-internal.secret'
        if not token_file.exists():
            create(token_file, (secrets.token_hex(32)+' '+secrets.token_hex(8)).encode(), 0o600, 0)
        record=safe_read(token_file,0o600,0)
        if not re.fullmatch(rb'[a-f0-9]{64} [a-f0-9]{16}',record):
            raise ValueError('invalid local machine credential')
        token, raw_salt=record.split(b' ')
        salt=raw_salt.decode()
        machine=validate_hash(subprocess.run(['/usr/bin/openssl','passwd','-6','-salt',salt,'-stdin'],input=token+b'\n',check=True,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=10).stdout.rstrip(b'\n'))
        a=create(root/'smtp.htpasswd',b'alegria-neon:'+hashed+b'\nmx-internal:'+machine+b'\n')
        handoff=(b'host: mailpit.alegria2027.fr\nport: 1025\ntls: true\nallow-insecure: false\nauth: plain\nusername: mx-internal\npassword: '+token+b'\npreserve-message-ids: true\nforward-smtp-errors: true\n')
        b=create(root/'edge-handoff.yaml',handoff)
        updated=a or b
    print('credential files created' if updated else 'credential files unchanged')


if __name__=='__main__':
    try:
        main()
    except Exception as error:
        raise SystemExit(f'Mailpit credential staging refused ({type(error).__name__}); reconcile without rotation.') from None
