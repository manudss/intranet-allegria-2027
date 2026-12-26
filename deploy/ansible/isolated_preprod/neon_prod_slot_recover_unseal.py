#!/usr/bin/env python3
"""Read one host-attested, short-lived owner envelope and stream it only to role bootstrap."""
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
KEY=ROOT/'.transport-private.pem'
LABEL=b'alegria-new-prod-neon-role-bootstrap-v1'
API_LABEL=b'alegria-new-prod-neon-role-api-v1'
OAEP=['-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+LABEL.hex()]

def require(test):
    if not test: raise ValueError('Invalid private production credential transport')

def private(path, mode, kind):
    st=path.lstat()
    require(kind(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==mode)

def main():
    require((len(sys.argv)==2 or (len(sys.argv)==3 and sys.argv[2]=='--project-api')) and os.geteuid()==0)
    api=(len(sys.argv)==3)
    expected=sys.argv[1]
    private(ROOT,0o700,stat.S_ISDIR)
    private(KEY,0o600,stat.S_ISREG)
    pub=subprocess.run(['/usr/bin/openssl','pkey','-in',str(KEY),'-pubout','-outform','DER'],capture_output=True,check=True,timeout=10).stdout
    require(hashlib.sha256(pub).hexdigest()==expected)
    encoded=sys.stdin.buffer.read(520).strip()
    require(re.fullmatch(rb'[A-Za-z0-9+/]{512}', encoded))
    packet=base64.b64decode(encoded,validate=True)
    options=OAEP[:-1]+['rsa_oaep_label:'+API_LABEL.hex()] if api else OAEP
    data=subprocess.run(['/usr/bin/openssl','pkeyutl','-decrypt','-inkey',str(KEY),*options],input=packet,capture_output=True,check=True,timeout=10).stdout
    expiry, nonce, password=data.split(b'\t')
    now=int(time.time())
    require(re.fullmatch(rb'[0-9]{10}',expiry) and now<=int(expiry)<=now+900 and re.fullmatch(rb'[a-f0-9]{32}',nonce))
    require(re.fullmatch(rb'napi_[A-Za-z0-9_-]{64}' if api else rb'[A-Za-z0-9_-]{8,128}',password))
    sys.stdout.buffer.write(password)

if __name__=='__main__':
    try: main()
    except Exception as e: raise SystemExit('Private production envelope refused: '+type(e).__name__) from None
