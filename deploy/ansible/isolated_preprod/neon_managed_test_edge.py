#!/usr/bin/env python3
"""Move the three existing test upstreams only; restore the exact prior file on failed proof."""
from contextlib import contextmanager
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import ssl
import stat
import subprocess
import sys
import tempfile

from neon_managed_bootstrap import CADDY_HASH, PORT, ROOT, write
from auth_edge_plan import HOSTS, LEGACY, OLD, NEW

CFG=Path('/etc/caddy/Caddyfile')
LOCK=Path('/run/alegria-edge-update.lock')
SOURCE='f1c6eea47853a43f847894715e83a71f70d83dca'
CAP=b'\treverse_proxy @neon_preprod_capture 127.0.0.1:18088\n'
CAP_PATH='/_alegria-neon-preprod-verification'
BASES={'test-intranet.alegria2027.fr':'/','test-site.alegria2027.fr':'/site/','test-m.alegria2027.fr':'/m/'}


def need(ok,stage):
    if not ok: raise RuntimeError(stage)


def digest(raw):return hashlib.sha256(raw).hexdigest()


def change(before):
    need(len(before)<=65536 and digest(before)==CADDY_HASH,'unexpected_current_caddy_digest')
    need(before.count(OLD)==3 and before.count(NEW)==0 and before.count(CAP)==1,'unexpected_vhost_shape')
    for host in HOSTS:
        start=host+b' {\n';need(before.count(start)==1,'duplicate_test_vhost')
        block=before.split(start,1)[1].split(b'\n}\n',1)[0]+b'\n'
        need(block.count(OLD)==1 and (CAP in block)==(host==HOSTS[0]),'unrelated_vhost_would_change')
    after=before.replace(OLD,NEW)
    need(after.count(NEW)==3 and after.replace(NEW,OLD)==before,'narrow_reversible_delta')
    return after


def checked(p,mode):
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as f:
        st=os.fstat(f.fileno());need(stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and stat.S_IMODE(st.st_mode)==mode and st.st_nlink==1,'protected_file')
        raw=f.read(65537);need(0<len(raw)<=65536,'file_size');return raw


def cli(*args):
    return subprocess.run(args,check=True,capture_output=True,text=True,timeout=35).stdout.strip()


def sync_dir(p):
    fd=os.open(p,os.O_DIRECTORY|os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)


@contextmanager
def staged(data):
    fd,name=tempfile.mkstemp(prefix='.alegria-exact-preprod-',suffix='.caddy',dir=CFG.parent);p=Path(name)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchmod(f.fileno(),0o644);f.write(data);f.flush();os.fsync(f.fileno())
        yield p
    finally:p.unlink(missing_ok=True)


def load(p):
    os.replace(p,CFG);sync_dir(CFG.parent)
    cli('/usr/bin/systemctl','reload','caddy.service')
    need(cli('/usr/bin/systemctl','is-active','caddy.service')=='active','edge_not_active')


class LocalTLS(http.client.HTTPSConnection):
    def connect(self):
        self.sock=self._context.wrap_socket(self._create_connection(('127.0.0.1',443),self.timeout),server_hostname=self.host)


def req(host,path,port=None):
    opts={'timeout':5}
    conn=http.client.HTTPConnection('127.0.0.1',port,**opts) if port else LocalTLS(host,443,context=ssl.create_default_context(),**opts)
    try:
        mut=path==CAP_PATH
        conn.request('POST' if mut else 'GET',path,'{}' if mut else None,{'Host':host,'X-Forwarded-Proto':'https',
            'Accept-Encoding':'identity',**({'Content-Type':'application/json'} if mut else {})})
        with conn.getresponse() as r:return r.status,{k.lower():v for k,v in r.getheaders()},r.read(300000)
    finally:conn.close()


def probe(after):
    for host,base in BASES.items():
        need(req(host,'/health',LEGACY)[0]==200,'old_slot_unhealthy')
        if after:need(req(host,'/health',PORT)[0]==200,'new_slot_unhealthy')
        status,headers,body=req(host,'/')
        need(status==200 and ('<base href="'+base+'"').encode() in body and headers.get('x-robots-tag')=='noindex, nofollow','wrong_public_interface')
        need(req(host,'/health')[0]==200 and req(host,'/api/docs')[0]==404,'edge_health_or_docs')
        status,_,body=req(host,'/api/public/program/2027-07-01');obj=json.loads(body)
        need(status==200 and obj.get('date')=='2027-07-01' and isinstance(obj.get('sequences'),list),'programme_not_available')
        status,_,body=req(host,'/api/auth/test-account')
        if after:need(status==200 and b'/api/auth/test-account/verify' in body and b'@test.alegria2027.fr' in body,'wrong_candidate_via_edge')
        else:need(status==404,'wrong_legacy_via_edge')
    need(req(HOSTS[0].decode(),CAP_PATH)[0]==401,'signed_mail_route_missing')


def main(mode):
    need(os.geteuid()==0 and mode in ('promote','return') and ROOT.resolve()==ROOT,'unreviewed_execution_context')
    lock=os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        st=os.fstat(lock);need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and not st.st_mode&0o022,'edge_lock')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        candidate=checked(ROOT/'candidate.complete.json',0o600);c=json.loads(candidate)
        smoke=checked(ROOT/'smoke.complete.json',0o600);s=json.loads(smoke)
        need(c.get('source_sha')==SOURCE and c.get('port')==PORT and c.get('stage_completed') is True and
             c.get('signupSqlOpen') is True and c.get('edgeChanged') is False and s=={
              'schema':'alegria-edge-better-auth-proof-v1','source_sha':SOURCE,'port':PORT,
              'origins':['https://test-intranet.alegria2027.fr','https://test-m.alegria2027.fr','https://test-site.alegria2027.fr'],
              'verified_email_accounts':True,'separate_host_cookies':True,'issuer_bound':True,'local_candidate_receipt_sha256':digest(candidate)},'missing_exact_authenticated_proof')
        current=checked(CFG,0o644);backup=ROOT/'edge.before.caddy';receipt=ROOT/'edge.complete.json'
        if mode=='promote':
            need(not os.path.lexists(backup) and not os.path.lexists(receipt),'edge_attempt_exists')
            before=current;after=change(before)
            probe(False)
            with os.fdopen(os.open(backup,os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
                f.write(before);f.flush();os.fsync(f.fileno())
            sync_dir(ROOT)
        else:
            before=checked(backup,0o600);after=change(before);r=json.loads(checked(receipt,0o600))
            need(r.get('afterSha256')==digest(current)==digest(after) and r.get('source')==SOURCE,'do_not_overwrite_newer_edge')
        target=after if mode=='promote' else before
        with staged(target) as new, staged(current) as previous:
            cli('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(new),'--adapter','caddyfile')
            need(checked(CFG,0o644)==current,'concurrent_update')
            try:
                load(new);probe(mode=='promote');need(checked(CFG,0o644)==target,'edge_readback')
                if mode=='promote':write(receipt,{'source':SOURCE,'beforeSha256':digest(before),'afterSha256':digest(after),'rollbackBackup':str(backup),'smokeReceiptSha256':digest(smoke)})
            except BaseException:
                load(previous);probe(mode!='promote');raise
        print(json.dumps({'mode':mode,'exactTestHosts':3,'captureRoutePreserved':True,'otherCaddyBytesUnchanged':True,'newEdgeSha256':digest(target),'dbUnchanged':True}))
    finally:os.close(lock)


if __name__=='__main__':
    try:
        need(len(sys.argv)==2,'mode_required');main(sys.argv[1])
    except RuntimeError as e:
        reason=str(e);reason=reason if reason.isascii() and reason.replace('_','').isalnum() else 'private_gate'
        raise SystemExit('Edge stopped at '+reason+'; verify active config before retry.') from None
    except (OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError,http.client.HTTPException):
        raise SystemExit('Edge not confirmed; verify exact active config and preserved backup before retry.') from None
