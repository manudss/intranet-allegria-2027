#!/usr/bin/env python3
"""Protected host-side locks, env checks and single-attempt receipts for the OVH executor."""
from contextlib import contextmanager, ExitStack
import fcntl
import hashlib
import json
import os
import re
import stat
from urllib.parse import urlsplit


class StateError(RuntimeError):
    pass


def need(ok, note):
    if not ok:
        raise StateError(note)


@contextmanager
def exclusive_locks(paths):
    with ExitStack() as managed:
        for path in sorted(set(paths)):
            fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
            managed.callback(os.close,fd)
            st=os.fstat(fd)
            need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and not st.st_mode&0o022, 'unsafe existing host lock')
            try: fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError: raise StateError('another deploy holds a common lock') from None
        yield


def protected_env(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as stream:
        st=os.fstat(stream.fileno())
        need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and not st.st_mode&0o077 and 1<=st.st_size<=16384,
             'environment file must be root-owned and private')
        raw=stream.read(16385)
    need(1<=len(raw)<=16384 and raw.endswith(b'\n') and b'\r' not in raw,'invalid protected env layout')
    out={}
    for line in raw.decode('ascii').splitlines():
        k,sep,value=line.partition('=')
        need(sep and re.fullmatch(r'[A-Z][A-Z0-9_]{2,80}',k) and k not in out and value and
             all(33<=ord(c)<=126 for c in value), 'invalid protected env entry')
        out[k]=value
    return out


def check_env(runtime,migration,target,*,fresh_demo=False):
    common={'OVH_AUTH_TARGET_BRANCH':'branch','OVH_AUTH_TARGET_ENDPOINT':'endpoint','OVH_AUTH_TARGET_DATABASE':'database',
            'OVH_AUTH_TARGET_ORIGIN':'origin','OVH_AUTH_TARGET_RUNTIME_ROLE':'runtime_role',
            'OVH_AUTH_TARGET_MIGRATION_ROLE':'migration_role','OVH_AUTH_TARGET_CAPTURE_DOMAIN':'capture_domain',
            'NEON_AUTH_APP_ORIGIN':'origin','NEON_AUTH_BASE_URL':'issuer'}
    required={**{key:target[value] for key,value in common.items()},'ALEGRIA_PREPROD_STRICT_DB':'true','NEON_AUTH_DURABLE_CANARY':'true'}
    runtime_extras={'NEON_AUTH_OVH_DEMO_SIGN_IN':'seeded-preprod-v1'} if fresh_demo else {}
    need(set(runtime)==set(required)|{'DATABASE_URL'}|set(runtime_extras) and set(migration)==set(required)|{'DATABASE_URL','DATABASE_URL_DIRECT','NEON_AUTH_SEED_TARGET'},
         'env contains unexpected or missing runtime/migration keys')
    need(all(runtime[k]==migration[k]==v for k,v in required.items()),'env target does not equal independently reviewed host target')
    need(all(runtime[k]==v for k,v in runtime_extras.items()),'unexpected reviewed runtime-only demo sign-in mode')
    need(runtime['DATABASE_URL']==migration['DATABASE_URL'] and migration['NEON_AUTH_SEED_TARGET']=='durable-ovh-preprod',
         'runtime and migration do not match target contract')
    endpoint=target['endpoint']; database=target['database']; issuer=urlsplit(target['issuer']); origin=urlsplit(target['origin'])
    pattern=re.compile(r'\A(?:\.c-[0-9]+)?\.[a-z0-9-]+\.[a-z0-9-]+\.neon\.tech\Z')
    prefix=endpoint+'.neonauth'
    suffix=issuer.hostname[len(prefix):] if issuer.hostname and issuer.hostname.startswith(prefix) else ''
    need(re.fullmatch(r'br-[a-z0-9-]{1,60}',target['branch']) and re.fullmatch(r'ep-[a-z0-9-]{1,60}',endpoint) and bool(pattern.fullmatch(suffix)),
         'invalid reviewed Neon endpoint')
    ids=tuple(target[f] for f in ('database','runtime_role','migration_role'))
    need(all(re.fullmatch(r'[a-z][a-z0-9_]{0,62}',x) for x in ids) and database not in ('neondb','postgres','template0','template1'),
         'not a dedicated logical database')
    need(ids[1]!=ids[2] and not any(x in ('neondb_owner','postgres') or x.startswith(('neon_','pg_')) for x in ids[1:]),
         'database roles are not restricted and distinct')
    need(issuer.scheme=='https' and not any((issuer.username,issuer.password,issuer.query,issuer.fragment,issuer.port)) and issuer.path==f'/{database}/auth',
         'wrong reviewed issuer')
    need(origin.scheme=='https' and origin.netloc==origin.hostname and not any((origin.path,origin.query,origin.fragment)) and origin.hostname,
         'wrong reviewed application origin')
    for value,who,host in ((runtime['DATABASE_URL'],ids[1],endpoint+'-pooler'+suffix),
                           (migration['DATABASE_URL_DIRECT'],ids[2],endpoint+suffix)):
        uri=urlsplit(value)
        need(uri.scheme=='postgresql' and uri.hostname==host and uri.username==who and uri.password and uri.port in (None,5432)
             and uri.path==f'/{database}' and uri.query=='sslmode=verify-full' and not uri.fragment, 'database env did not match exact role, endpoint, DB or TLS')


class OperationJournal:
    """One guarded database target. Every incomplete operation blocks all future writes."""
    def __init__(self,fd,identity):
        self.fd=fd
        self.prefix=hashlib.sha256(json.dumps(identity,ensure_ascii=True).encode('ascii')).hexdigest()+'.'

    def _name(self,mode,source,state):
        need(mode in ('bootstrap','initial-seed','additive','startup') and state in ('intent','committed') and re.fullmatch(r'[a-f0-9]{40}',source), 'invalid journal key')
        component=source if mode in ('additive','startup') else 'once'
        return self.prefix+f'{mode}.{component}.{state}.json'

    def view(self):
        entries={}
        for name in os.listdir(self.fd):
            if not name.startswith(self.prefix): continue
            match=re.fullmatch(r'(bootstrap|initial-seed|additive|startup)\.(once|[a-f0-9]{40})\.(intent|committed)\.json',name[len(self.prefix):])
            need(match is not None,'unrecognized deployment journal artifact')
            state=dict()
            fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=self.fd)
            with os.fdopen(fd,'rb') as stream:
                s=os.fstat(fd)
                need(stat.S_ISREG(s.st_mode) and s.st_nlink==1 and not s.st_mode&0o077 and 0<s.st_size<=16384, 'partial or unsafe journal')
                state=json.loads(stream.read(16385))
            need(isinstance(state,dict),'invalid deployment journal content')
            op,key,status=match.groups()
            entries.setdefault((op,key),{})[status]=state
        for evidence in entries.values():
            need(set(evidence)=={'intent','committed'},'unfinished journal operation; inspect remote state, no replay')
            need(evidence['intent'].get('source_sha')==evidence['committed'].get('source_sha'), 'intent differs from commit')
        return {ix:entry['committed'] for ix,entry in entries.items()}

    def put(self,mode,source,state,value):
        raw=(json.dumps({**value,'source_sha':source},ensure_ascii=True,sort_keys=True)+'\n').encode('ascii')
        need(len(raw)<=16384,'journal record too large')
        path=self._name(mode,source,state)
        fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=self.fd)
        with os.fdopen(fd,'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.fsync(self.fd)
