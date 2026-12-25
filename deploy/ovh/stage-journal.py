#!/usr/bin/env python3
"""Filesystem primitives for an append-only preproduction bootstrap journal.

Caller must hold the common legacy deployment lock and run from a trusted directory.
This module does not create directories, use Docker, or connect to databases.
"""
import hashlib
import json
import os
import stat


class JournalError(RuntimeError):
    pass


ORDER=('intent','committed','staged')


class Journal:
    def __init__(self, dir_fd, authority):
        """authority is the reviewed Neon project/branch/logical database identity, not the release."""
        if (not isinstance(authority, tuple) or len(authority)!=3 or
                any(not isinstance(part,str) or not (1<=len(part)<=300) for part in authority)):
            raise JournalError('missing durable database target authority')
        self.identity=hashlib.sha256(json.dumps(authority,ensure_ascii=True).encode('ascii')).hexdigest()
        self.dir_fd=dir_fd

    def file(self,state):
        if state not in ORDER:
            raise JournalError('invalid journal state')
        return f'{self.identity}.{state}.json'

    def exists(self,state):
        try:
            attr=os.stat(self.file(state),dir_fd=self.dir_fd,follow_symlinks=False)
        except FileNotFoundError:
            return False
        # Fail closed even if a previous write was interrupted and left a partial/empty file.
        if not stat.S_ISREG(attr.st_mode) or attr.st_nlink!=1 or attr.st_mode & 0o077:
            raise JournalError('unexpected journal entry type or permissions')
        return True

    def state(self):
        flags=tuple(self.exists(name) for name in ORDER)
        state={(False,False,False):'new',(True,False,False):'intent',
               (True,True,False):'committed',(True,True,True):'staged'}
        if flags not in state:
            raise JournalError('journal inconsistent; inspect target, no automatic retry')
        return state[flags]

    def mark(self,state,payload):
        previous={'intent':'new','committed':'intent','staged':'committed'}
        if previous.get(state)!=self.state():
            raise JournalError('journal refuses repeated or unordered state transition')
        data=(json.dumps(payload,ensure_ascii=True,sort_keys=True)+'\n').encode('ascii')
        if len(data)>16384:
            raise JournalError('journal payload too large')
        fd=os.open(self.file(state),os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=self.dir_fd)
        with os.fdopen(fd,'wb',closefd=True) as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.fsync(self.dir_fd)
