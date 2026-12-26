#!/usr/bin/env python3
"""Read one host-attested, short-lived first-admin test envelope."""
from pathlib import Path
import base64
import hashlib
import os
import re
import stat
import subprocess
import sys
import time

ROOT=Path('/opt/alegria-production-neon')
KEY=ROOT/'.first-admin-private.pem'
LABEL=b'alegria-new-prod-first-admin-test-v1'
OAEP=['-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+LABEL.hex()]

def require(test):
    if not test: raise ValueError('Invalid private production credential transport')

def private(path, mode, kind):
    st=path.lstat()
    require(kind(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==mode)

def main():
    require(len(sys.argv) in (2,3) and os.geteuid()==0)
    if len(sys.argv)==3:
        require(sys.argv[2]=="readonly")
        global KEY
        KEY=ROOT/".first-admin-smoke-private.pem"
    expected=sys.argv[1]
    private(ROOT,0o700,stat.S_ISDIR)
    private(KEY,0o600,stat.S_ISREG)
    pub=subprocess.run(['/usr/bin/openssl','pkey','-in',str(KEY),'-pubout','-outform','DER'],capture_output=True,check=True,timeout=10).stdout
    require(hashlib.sha256(pub).hexdigest()==expected)
    encoded=sys.stdin.buffer.read(520).strip()
    require(re.fullmatch(rb'[A-Za-z0-9+/]{512}', encoded))
    packet=base64.b64decode(encoded,validate=True)
    data=subprocess.run(['/usr/bin/openssl','pkeyutl','-decrypt','-inkey',str(KEY),*OAEP],input=packet,capture_output=True,check=True,timeout=10).stdout
    expiry, nonce, address, password=data.split(b'\t')
    now=int(time.time())
    require(re.fullmatch(rb'[0-9]{10}',expiry) and now<=int(expiry)<=now+900 and re.fullmatch(rb'[a-f0-9]{32}',nonce))
    require(re.fullmatch(rb'[\x21-\x7e]{8,128}',password))
    require(re.fullmatch(rb'[^\s@]{1,63}@[^\s@]{1,62}[.][^\s@]{2,20}',address) and len(address)<=100 and address==address.lower())
    sys.stdout.buffer.write(address+b'\n'+password)

if __name__=='__main__':
    try: main()
    except Exception as e: raise SystemExit('Private production envelope refused: '+type(e).__name__) from None
