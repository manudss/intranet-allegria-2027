#!/usr/bin/env python3
"""On the pinned Ubuntu host, retire only the attested temporary public key."""
import base64, hashlib, os, stat, tempfile
from pathlib import Path

OLD='SHA256:hVTjo+iyT3WTm0VZ4iZiVFSfQUqK6Ir/t0INoANQrrs'
NEW='SHA256:DJ9B4x4/CDOZeZVwdOd3QJzYViA1gceVec0wk3ttPfk'
HOST='SHA256:RiO3XZEaKZx3MY9YvQrVjzVbEx++2xBYcJu8iDt+cBg'


def fingerprint(line):
    toks=line.strip().split()
    if not toks or toks[0].startswith(b'#'): return None,None
    try:
        index=toks.index(b'ssh-ed25519')
        raw=base64.b64decode(toks[index+1],validate=True)
        if len(raw)!=51 or not raw.startswith(b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20'): return None,None
    except (ValueError,IndexError): return None,None
    return 'SHA256:'+base64.b64encode(hashlib.sha256(raw).digest()).decode().rstrip('='),toks[:index]


def target_content(body):
    rows=body.splitlines(keepends=True)
    found=[(i,*fingerprint(line)) for i,line in enumerate(rows)]
    new=[flags for i,h,flags in found if h==NEW]
    old=[i for i,h,flags in found if h==OLD]
    if new!=[[b'restrict']] or len(old)>1: raise ValueError('unexpected known key bindings')
    if not old: return None
    return b''.join(line for i,line in enumerate(rows) if i!=old[0])


def main():
    import pwd
    uid=os.getuid()
    if pwd.getpwuid(uid).pw_name!='ubuntu' or fingerprint(Path('/etc/ssh/ssh_host_ed25519_key.pub').read_bytes())[0]!=HOST:
        raise ValueError('bad host/account')
    d=Path('/home/ubuntu/.ssh'); f=d/'authorized_keys'
    sd=d.lstat()
    if not stat.S_ISDIR(sd.st_mode) or sd.st_uid!=uid or stat.S_IMODE(sd.st_mode)!=0o700: raise ValueError('unsafe parent')
    fd=os.open(f,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as src:
        s=os.fstat(src.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_uid!=uid or s.st_nlink!=1 or stat.S_IMODE(s.st_mode)!=0o600 or s.st_size>65536:
            raise ValueError('unsafe authorized_keys')
        target=target_content(src.read())
    if target is None:
        print('old-key absent; permanent key preserved')
        return
    tmp=None
    try:
        fd,name=tempfile.mkstemp(prefix='.alegria-keys-',dir=d); tmp=Path(name)
        with os.fdopen(fd,'wb') as out:
            out.write(target); out.flush(); os.fsync(out.fileno())
        now=f.lstat()
        if (now.st_dev,now.st_ino,now.st_ctime_ns,now.st_mtime_ns,now.st_size)!=(s.st_dev,s.st_ino,s.st_ctime_ns,s.st_mtime_ns,s.st_size):
            raise ValueError('authorized_keys changed while validating')
        os.replace(tmp,f); tmp=None
        if target_content(f.read_bytes()) is not None: raise ValueError('postcondition failed')
        print('one bootstrap key retired; permanent key preserved')
    finally:
        if tmp: tmp.unlink(missing_ok=True)

if __name__=='__main__':
    try: main()
    except Exception: raise SystemExit('Exact bootstrap key removal refused; inspect pinned host before retry.')
