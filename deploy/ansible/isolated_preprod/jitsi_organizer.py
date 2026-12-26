#!/usr/bin/env python3
"""Provision the historical local organizer once via Prosody's interactive password prompt."""
import errno, os, pty, re, select, signal, stat, sys, time
from pathlib import Path

ROOT=Path('/var/lib/alegria-visio-pilot/data/storage/prosody/data')
PASSWORD=Path('/run/alegria-visio/organizer-secret')
CMD=['/usr/bin/python3','/opt/alegria-visio/pilot.py','--state','/var/lib/alegria-visio-pilot','organizer','emmanuel']


def identities():
    found=list(ROOT.glob('*/accounts/emmanuel.dat'))
    if len(found)>1 or any(not p.is_file() or p.is_symlink() or p.parent.parent.name.lower() not in ('meet%2ejitsi','meet.jitsi') for p in found):
        raise ValueError('unexpected local organizer binding')
    return found


def add():
    if identities():
        print('Organizer already present; no secret read and no reset.')
        return
    if sys.argv[1:] == ['--require-existing']:
        raise ValueError('verified organizer disappeared; refuse to recreate it')
    if sys.argv[1:]:
        raise ValueError('unrecognized organizer action')
    st=PASSWORD.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_uid!=0 or stat.S_IMODE(st.st_mode)!=0o600:
        raise ValueError('unprotected organizer source')
    credential=PASSWORD.read_bytes().rstrip(b'\r\n')
    if not 12<=len(credential)<=128 or not credential.isascii() or any(c<32 or c==127 for c in credential):
        raise ValueError('unexpected organizer secret format')
    child,fd=pty.fork()
    if child==0:
        os.execv(CMD[0],CMD)
    sent=0; data=b''; until=time.monotonic()+45
    try:
        while time.monotonic()<until:
            if not select.select([fd],[],[],0.5)[0]:
                continue
            try:
                block=os.read(fd,4096)
            except OSError as exc:
                if exc.errno!=errno.EIO:
                    raise
                break
            if not block:
                break
            data=(data+block)[-16384:]
            if re.search(rb'(?:enter|retype|repeat|confirm|new)[^\r\n]*password[^\r\n:]*:\s*$',data,re.I):
                if sent>=2:
                    raise ValueError('unexpected extra prompt')
                os.write(fd,credential+b'\n')
                data=b''; sent+=1
        else:
            raise TimeoutError()
        _,exit_code=os.waitpid(child,0)
        child=0
        if exit_code!=0 or sent!=2 or len(identities())!=1:
            raise ValueError('organizer creation not verified')
    finally:
        os.close(fd)
        if child:
            os.kill(child,signal.SIGKILL)
            os.waitpid(child,0)
    print('New organizer created and verified against the expected local Prosody account store.')


try:
    add()
except Exception:
    sys.exit('Organizer verification failed; do not reset or repeat until the local account state is reconciled.')
