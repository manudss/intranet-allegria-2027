#!/usr/bin/env python3
"""Fixed-command managed preproduction receiver. Installed and armed separately by Ansible."""
import contextlib
import fcntl
import http.client
import json
import os
from pathlib import Path
import re
import signal
import ssl
import stat
import subprocess
import sys
import tempfile

from update_contract import CAPTURE, HOSTS, REPOSITORY, active_state, bounded_message, edge_transition, pairs, require, sha, standby_state, validate_plan, validate_release

ROOT=Path('/opt/alegria-managed-neon-preprod')
OPS=ROOT/'main-release-v1'
CFG=Path('/etc/caddy/Caddyfile')
EDGE_LOCK=Path('/run/alegria-edge-update.lock')
D=('/usr/bin/docker','--host','unix:///var/run/docker.sock')
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C'}
TARGET_PORTS=(18089,18090,18091)
ACTUAL_BASES=dict(zip(HOSTS,('/', '/m/', '/site/'),strict=True))
PREVIEW_LABEL=re.compile(r'alegria-managed-main-(18089|18090|18091)')


def cmd(*a,timeout=25,env=None):
    r=subprocess.run(a,text=True,check=True,timeout=timeout,capture_output=True, env=env or ENV)
    require(len(r.stdout)<1_000_000,'command-result-limit')
    return r.stdout.strip()


def check(path, mode, kind):
    s=path.lstat();require(kind(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==mode,'unexpected-owner-or-mode')
    if kind==stat.S_ISREG:require(s.st_nlink==1,'linked-state-file')
    return s


def root_bytes(path,mode=0o600,maximum=16384):
    check(path,mode,stat.S_ISREG)
    with os.fdopen(os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as f:
        v=f.read(maximum+1);require(0<len(v)<=maximum,'invalid-private-state-size');return v


def obj(p):return json.loads(root_bytes(p),object_pairs_hook=pairs)


def put(p,data,existing=False):
    require(p.parent.is_dir() and p.parent.resolve()==p.parent,'not-protected-state')
    if isinstance(data,dict):data=json.dumps(data,separators=(',',':'),sort_keys=True).encode()+b'\n'
    fd,tmp=tempfile.mkstemp(prefix='.write.',dir=p.parent);tmp=Path(tmp)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if existing:
            root_bytes(p);os.replace(tmp,p)
        else:os.link(tmp,p,follow_symlinks=False)
    finally:tmp.unlink(missing_ok=True)
    sync(p.parent)


def sync(p):
    fd=os.open(p,os.O_DIRECTORY|os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)


@contextlib.contextmanager
def locks():
    with contextlib.ExitStack() as stack:
        for p in (ROOT/'.deploy.lock',EDGE_LOCK):
            fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK);stack.callback(os.close,fd)
            s=os.fstat(fd);require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and not s.st_mode&0o022,'lock-not-owned')
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield


def inspect_release(release):
    available=[]
    for p in (Path('/var/lib/docker'),Path('/var/lib/containerd')):
        require(p.resolve()==p,'unexpected-docker-storage')
        fs=os.statvfs(p);available.append(fs.f_bavail*fs.f_frsize)
    require(min(available)>sum(release['sizing'].values())+10*1024**3,'not-enough-room-with-old-release')
    mem=re.search(r'^MemAvailable:\s+(\d+)\s+kB',Path('/proc/meminfo').read_text(),re.M)
    require(mem and int(mem[1])>=2560000,'not-enough-memory-for-side-by-side-release')
    for component,image in release['images'].items():
        ref=image['ref'];cmd(*D,'pull','--platform','linux/amd64',ref,timeout=360)
        row=json.loads(cmd(*D,'image','inspect','--format','{{json .}}',ref))
        require(row['Id'] in (image['manifest_digest'],image['config_digest']) and ref in row['RepoDigests'] and
          (row['Os'],row['Architecture'])==('linux','amd64') and row['Config']['Labels']['org.opencontainers.image.revision']==release['source_sha'] and
          row['Config']['Labels']['org.opencontainers.image.title']=='alegria-ovh-durable-'+component,'mismatched-local-image')


def migration(release,mode,plan=None):
    r=release['images']['runtime'];m=release['images']['migration']; source=release['source_sha']
    argv=[*D,'run','--rm','--user','node','--workdir','/app','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
      '--memory','1g','--memory-swap','1g','--pids-limit','96','--log-driver','none','--pull','never','--tmpfs','/tmp:size=64m,nosuid,nodev,noexec',
      '--env-file',str(ROOT/'migration.env'),'-e','OVH_AUTH_SOURCE_COMMIT='+source,
      '-e','OVH_AUTH_RUNTIME_MANIFEST='+r['manifest_digest'],'-e','OVH_AUTH_BUILD_MANIFEST='+m['manifest_digest'],
      '-e','OVH_AUTH_ADDITIVE_PROFILE=managed-auth-v1','--entrypoint','/usr/local/bin/node']
    if plan is not None:argv+=['-e','OVH_AUTH_REVIEWED_ADDITIVE_PLAN='+json.dumps(plan,separators=(',',':'))]
    receipt=json.loads(cmd(*argv,m['ref'],'/app/scripts/ovh-persistent-step.cjs',mode,timeout=90),object_pairs_hook=pairs)
    require(all(receipt.get(k)==v for k,v in {'mode':mode,'source':source,'migrationManifest':m['manifest_digest'],
      'runtimeManifest':r['manifest_digest'],'application':'alegria','environment':'preproduction',
      'sql':'no-write' if plan is None else 'committed'}.items()),'bad-migration-receipt')
    if plan is not None:
        require(receipt['ledgerBefore']==plan['ledgerBefore'] and receipt['ledgerAfter']==plan['ledgerAfter'] and
          receipt['migrationsApplied']==len(plan['migrations']) and receipt['seedRun'] is False,'bad-additive-receipt')
    return receipt


class LocalTLS(http.client.HTTPSConnection):
    def connect(self):self.sock=self._context.wrap_socket(self._create_connection(('127.0.0.1',443),self.timeout),server_hostname=self.host)


def request(host,path,port=None,body=None,cookie=None):
    via=http.client.HTTPConnection('127.0.0.1',port,timeout=8) if port else LocalTLS(host,443,timeout=8,context=ssl.create_default_context())
    h={'Host':host,'X-Forwarded-Proto':'https','Accept-Encoding':'identity','Cache-Control':'no-store'}
    if cookie:h['Cookie']=cookie
    if body is not None:h.update({'Origin':'https://'+host,'Content-Type':'application/json'})
    try:
        via.request('GET' if body is None else 'POST',path,headers=h,body=None if body is None else json.dumps(body).encode())
        with via.getresponse() as r:
            raw=r.read(500001);require(len(raw)<=500000,'health-payload-limit');return r.status,r.getheaders(),raw
    finally:via.close()


def checks(port,smoke):
    email,password,expected=smoke['email'],smoke['password'],smoke['roles'];tokens=set()
    require(re.fullmatch(r'[a-z0-9][a-z0-9.-]{0,63}@test\.alegria2027\.fr',email) and email!='admin@test.alegria2027.fr' and
      24<=len(password)<=128 and isinstance(expected,list) and 'ADMIN' not in expected,'invalid-health-account')
    for b in HOSTS:
        host=b.decode()
        normal=request(host,'/' if port is None else ACTUAL_BASES[b],port)
        require(normal[0]==200 and ('<base href="'+ACTUAL_BASES[b]+'"').encode() in normal[2],'wrong-interface-build')
        signup=request(host,'/api/auth/test-account',port)
        require(request(host,'/health',port)[0]==200 and signup[0]==200 and b'/api/auth/test-account/verify' in signup[2], 'wrong-managed-health')
        public=request(host,'/api/public/program/2027-07-01',port)
        require(public[0]==200 and json.loads(public[2]).get('date')=='2027-07-01','wrong-public-program')
        login=request(host,'/api/auth/login',port,{'email':email,'password':password})
        pieces=[v.split(';') for k,v in login[1] if k.lower()=='set-cookie' and v.startswith('__Secure-neon-auth.session_token=')]
        require(login[0] in (200,201) and len(pieces)==1,'smoke-login-not-confirmed')
        token,*attrs=pieces[0];require(token not in tokens and {'secure','httponly','path=/','samesite=strict'} <= {x.strip().lower() for x in attrs} and
          all(not x.strip().lower().startswith('domain=') for x in attrs),'smoke-cookie-scope')
        tokens.add(token)
        try:
            me=request(host,'/api/users/me',port,cookie=token)
            require(me[0]==200 and json.loads(me[2]).get('email')==email and set(json.loads(me[2])['roles'])==set(expected) and
              request(host,'/api/users/admin/people',port,cookie=token)[0]==403,'smoke-rights-changed')
        finally:require(request(host,'/api/auth/logout',port,{},token)[0] in (200,201,204),'smoke-logout-not-confirmed')
    if port is None:
        require(request(HOSTS[0].decode(),'/_alegria-neon-preprod-verification',body={})[0]==401,'signed-capture-edge-inaccessible')


def compose_slot(slot,project,release):
    take=OPS/f'socket-{slot}'
    if not os.path.lexists(take):take.mkdir(mode=0o750);os.chown(take,1000,1000)
    s=take.lstat();require(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==1000 and not s.st_mode&0o022,'unsafe-slot-socket')
    env={**ENV,'ALEGRIA_RUNTIME_IMAGE':release['images']['runtime']['ref'],'ALEGRIA_SLOT_PORT':str(slot),
      'ALEGRIA_RUNTIME_ENV_FILE':str(ROOT/'runtime.env'),'ALEGRIA_VOLUNTEER_SOCKET_DIR':str(take),
      'ALEGRIA_VOLUNTEER_ENV_FILE':str(OPS/'broker.env')}
    argv=(*D,'compose','--project-name',project,'--env-file','/dev/null','--file',str(OPS/'compose.yml'))
    return argv,env


def run_slot(slot,project,argv,env):
    cmd(*argv,'up','-d','--no-build','--pull','never','--wait','--wait-timeout','120',timeout=145,env=env)
    cid=cmd(*D,'ps','--filter','label=com.docker.compose.project='+project,'--filter','label=com.docker.compose.service=api','--quiet')
    require(re.fullmatch(r'[a-f0-9]{12}',cid) and json.loads(cmd(*D,'inspect','--format','{{json .NetworkSettings.Ports}}',cid))==
      {'3000/tcp':[{'HostIp':'127.0.0.1','HostPort':str(slot)}]},'non-private-slot')


def install_edge(data):
    fd,tmp=tempfile.mkstemp(prefix='.alegria-managed-',suffix='.caddy',dir=CFG.parent);tmp=Path(tmp)
    try:
        with os.fdopen(fd,'wb') as f:os.fchmod(f.fileno(),0o644);f.write(data);f.flush();os.fsync(f.fileno())
        cmd('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(tmp),'--adapter','caddyfile')
        os.replace(tmp,CFG);sync(CFG.parent)
        cmd('/usr/bin/systemctl','reload','caddy.service')
        require(cmd('/usr/bin/systemctl','is-active','caddy.service')=='active','edge-reload-failed')
    finally:tmp.unlink(missing_ok=True)


def previous_health(routes,via_edge=False):
    for host,port in routes.items():
        require(request(host.decode(),'/health',None if via_edge else port)[0]==200,'previous-runtime-not-retained')


def main(release):
    os.umask(0o077);require(os.geteuid()==0,'root-managed-executor-required');validate_release(release)
    check(ROOT,0o700,stat.S_ISDIR);check(OPS,0o700,stat.S_ISDIR)
    for paths in (ROOT/'runtime.env',ROOT/'migration.env',OPS/'broker.env',OPS/'compose.yml'): check(paths,0o600,stat.S_ISREG)
    require(obj(OPS/'policy.json')=={'schema':'alegria-main-managed-policy-v1','enabled':True,'repo':REPOSITORY,
      'branch':'refs/heads/main','target':['br-shy-tooth-bhi2mm60','ep-falling-boat-bhax47ko','allegria_auth_preprod']},'host-not-armed')
    with locks():
        require(not os.path.lexists(OPS/'pending.json'),'uncertain-previous-release')
        previous=obj(OPS/'active.json'); edge=root_bytes(CFG,0o644,65536)
        routes=active_state(previous,release,edge)
        standby=obj(OPS/'standby.json') if os.path.lexists(OPS/'standby.json') else None
        unavailable=set(routes.values()) | set(standby_state(standby,previous,routes).values())
        listeners={int(x.split()[3].rsplit(':',1)[-1]) for x in cmd('/usr/bin/ss','-H','-ltn').splitlines()}
        candidates=[x for x in TARGET_PORTS if x not in unavailable and x not in listeners]
        require(candidates,'no-free-local-slot');slot=candidates[0]
        next_edge=edge_transition(edge,routes,slot)
        previous_health(routes)
        project=f'alegria-managed-main-{slot}'
        require(not cmd(*D,'ps','-a','--filter','label=com.docker.compose.project='+project,'--quiet'),'unused-slot-still-has-containers')
        production=cmd(*D,'inspect','--format','{{.Id}} {{.State.Status}}','alegria-production-api-1')
        require(production.endswith(' running'),'legacy-production-not-kept')
        smoke=obj(OPS/'smoke.json');inspect_release(release)
        compose, compose_env=compose_slot(slot,project,release)
        cmd(*compose,'config','--quiet',env=compose_env)
        plan=validate_plan(migration(release,'plan-managed-additive')['additivePlan'],release['source_sha'],previous['ledger'])
        run=OPS/f"release-{release['run_id']}-{release['run_attempt']}";run.mkdir(mode=0o700)
        put(run/'edge.before.caddy',edge);put(OPS/'pending.json',{'release':release,'plan':plan,'run':run.name,'slot':slot})
        result=migration(release,'additive',plan);put(run/'migration.json',result)
        after_plan=migration(release,'plan-managed-additive')['additivePlan']
        require(after_plan['ledgerBefore']==after_plan['ledgerAfter']==plan['ledgerAfter'] and after_plan['migrations']==[],'independent-ledger-mismatch')
        run_slot(slot,project,compose,compose_env);checks(slot,smoke)
        require(root_bytes(CFG,0o644,65536)==edge,'edge-changed-during-stage')
        try:
            install_edge(next_edge);checks(None,smoke)
            previous_health(routes)
            require(root_bytes(CFG,0o644,65536)==next_edge and
              cmd(*D,'inspect','--format','{{.Id}} {{.State.Status}}','alegria-production-api-1')==production,'previous-runtime-not-retained')
        except BaseException:
            install_edge(edge);require(root_bytes(CFG,0o644,65536)==edge,'edge-rollback-unconfirmed')
            previous_health(routes,via_edge=True)
            require(cmd(*D,'inspect','--format','{{.Id}} {{.State.Status}}','alegria-production-api-1')==production,'production-rollback-unconfirmed')
            raise
        current={'source_sha':release['source_sha'],'run_id':release['run_id'],'port':slot,'edgeSha256':sha(next_edge),'ledger':plan['ledgerAfter'],'project':project}
        put(OPS/'active.json',current,existing=True)
        put(OPS/'standby.json',previous,existing=standby is not None)
        receipt={'result':'managed-ovh-main-active-v1','source_sha':current['source_sha'],'run_id':current['run_id'],
          'ledger':current['ledger'],'migrationsApplied':len(plan['migrations']),'seedRun':False,'testHosts':3,
          'oldTargetRetained':True,'productionUnchanged':True}
        put(run/'complete.json',receipt)
        if standby and 'port' in standby and PREVIEW_LABEL.fullmatch(standby['project']) and standby['port'] not in {*routes.values(),slot}:
            for service in ('api','volunteer-broker'):
                matches=cmd(*D,'ps','-a','--filter','label=com.docker.compose.project='+standby['project'],
                   '--filter','label=com.docker.compose.service='+service,'--quiet').splitlines()
                require(len(matches)==1 and re.fullmatch(r'[a-f0-9]{12}',matches[0]),'old-receipted-slot-not-verified')
                cmd(*D,'stop','--time','10',matches[0]);cmd(*D,'rm',matches[0])
        (OPS/'pending.json').unlink();sync(OPS);print(json.dumps(receipt,separators=(',',':')))


def _alarm(_signum,_frame):raise ValueError('incomplete-input')

if __name__=='__main__':
    try:
        require(len(sys.argv)==1 and os.environ.get('SSH_ORIGINAL_COMMAND')=='alegria-managed-update-v1','unsupported-remote-command')
        signal.signal(signal.SIGALRM,_alarm);signal.alarm(12)
        release=bounded_message(sys.stdin.buffer);signal.alarm(0);main(release)
    except (ValueError,KeyError,TypeError,OSError,RuntimeError,subprocess.SubprocessError,http.client.HTTPException):
        raise SystemExit('Managed OVH release not confirmed. Preserve pending/edge/SQL records and reconcile before retry.') from None
