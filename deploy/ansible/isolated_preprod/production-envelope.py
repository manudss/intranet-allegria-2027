#!/usr/bin/env python3
"""Wrap a vault credential for the one-time key attested by the host stage, without printing it."""
import argparse
import base64
import hashlib
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile
import time

LABEL=b'alegria-prod-recovery-v1:alegria_prod_app'
OAEPOPTS=['-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+LABEL.hex()]

def read_protected(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        st=os.fstat(stream.fileno()); assert stat.S_ISREG(st.st_mode) and stat.S_IMODE(st.st_mode)==0o600 and st.st_uid==os.getuid()
        value=stream.read(160).rstrip(b'\r\n')
    assert re.fullmatch(rb'[A-Za-z0-9_!@#$%^&+?=.-]{12,128}',value)
    return value

def main():
    p=argparse.ArgumentParser(); p.add_argument('pub_der',type=Path); p.add_argument('fingerprint'); p.add_argument('secret',type=Path); p.add_argument('output',type=Path)
    a=p.parse_args(); os.umask(0o077)
    assert a.pub_der.is_file() and not a.pub_der.is_symlink()
    public=a.pub_der.read_bytes(); assert len(public)<=600 and hashlib.sha256(public).hexdigest()==a.fingerprint
    expiry=str(int(time.time())+900).encode()
    plain=expiry+b'\t'+secrets.token_hex(16).encode()+b'\t'+read_protected(a.secret)
    sealed=subprocess.run(['/usr/bin/openssl','pkeyutl','-encrypt','-pubin','-keyform','DER','-inkey',str(a.pub_der),*OAEPOPTS],input=plain,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=10).stdout
    assert len(sealed)==384
    with a.output.open('xb') as out:
        out.write(base64.b64encode(sealed)); out.flush(); os.fsync(out.fileno())
    print('Bound one-time encrypted handoff staged without exporting plaintext.')

if __name__=='__main__':
    try: main()
    except Exception as err: raise SystemExit('Production envelope refused: '+type(err).__name__) from None
