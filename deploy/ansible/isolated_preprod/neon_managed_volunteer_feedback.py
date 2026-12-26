"""Publish only the pinned volunteer form correction; no seed, migration, or broker start."""
import fcntl,hashlib,json,os,re,stat,subprocess,sys
from pathlib import Path
sys.path.insert(0,'/opt/alegria-managed-neon-preprod')
from neon_managed_bootstrap import D,ROOT,run,write
from neon_managed_test_edge import BASES,CAP,CAP_PATH,CFG,LOCK,checked,cli,digest,load,need,req,staged,sync_dir

HOST='test-intranet.alegria2027.fr'
BEFORE_SHA='1bc267688a72e014b3cd713e5ec273ce40e6f45c31f5df98de553d5d2567aa1b'
SOURCE='df0fa4a918b2d261cf0fba7d51455b13516a5513'
MANIFEST='sha256:8bd8b5ceebf96956e4cd365af39744ae427d83a0f67e6a805c5d88c8e54ec60b'
CONFIG='sha256:82b2b7adc4efa47a89b331b3c723eef484a3b8a0d13040400215a90adb11d00a'
REF='ghcr.io/manudss/intranet-allegria-2027-preproduction@'+MANIFEST
OLD_REF='ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:7f3c983c22bf58b55ffdf583f922742ed95fe052cdc906e7cc6eea65ccc2ff9b'
OLD_PORT=18089; PORT=18092
OLD_LINE=b'\treverse_proxy 127.0.0.1:18089\n'; NEW_LINE=b'\treverse_proxy 127.0.0.1:18092\n'
OLD='alegria-managed-volunteer-v1-api-1'; BROKER='alegria-managed-volunteer-v1-volunteer-broker-1'
SERVICE='alegria-managed-volunteer-feedback-api-1'
W=ROOT/'volunteer-feedback-v1'; SOCK=ROOT/'volunteer-v1/socket'
phase='checked entrypoint'

def protect(path,kind,owner,mode,reason='protected_path'):
    s=path.lstat();need(kind(s.st_mode) and s.st_uid==s.st_gid==owner and stat.S_IMODE(s.st_mode)==mode,reason)

def put(path,data):
    with os.fdopen(os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600),'wb') as f:
        f.write(data);f.flush();os.fsync(f.fileno())

def change(before):
    need(digest(before)==BEFORE_SHA and before.count(OLD_LINE)==3 and before.count(NEW_LINE)==0 and before.count(CAP)==1,'exact_before')
    tag=HOST.encode()+b' {\n';need(before.count(tag)==1,'intranet_vhost_once')
    prefix,tail=before.split(tag,1)
    block,rest=tail.split(b'\n}\n',1)
    block+=b'\n'
    need(block.count(OLD_LINE)==1 and CAP in block,'exact_intranet_block')
    after=prefix+tag+block.replace(OLD_LINE,NEW_LINE)+b'}\n'+rest
    need(after.count(OLD_LINE)==2 and after.count(NEW_LINE)==1 and after.replace(NEW_LINE,OLD_LINE)==before,'one_reversible_line')
    return after

def healthy(name):
    return run(*D,'inspect','--format','{{.State.Status}} {{.State.Health.Status}}',name)=='running healthy'

def site(host,port=None):
    uri='/utilisateurs' if host==HOST else ('/' if port is None else BASES[host])
    status,headers,body=req(host,uri,port)
    need(status==200 and ('<base href="'+BASES[host]+'">').encode() in body,'frontend_route')
    need(req(host,'/health',port)[0]==200,'app_health')
    if port is None:
        need(headers.get('x-robots-tag')=='noindex, nofollow' and req(host,'/api/docs')[0]==404,'unchanged_edge_guards')
    status,_,body_api=req(host,'/api/auth/test-account',port)
    need(status==200 and b'@test.alegria2027.fr' in body_api,'test_auth_route')
    if host==HOST:
        need(req(HOST,'/api/users/me',port)[0]==401,'authenticated_admin_api_preserved')
    return digest(body)

def edge(hashes):
    need({host:site(host) for host in BASES}==hashes,'public_matches_expected_slot')
    need(req(HOST,CAP_PATH)[0]==401,'capture_route_preserved')
    need(healthy(OLD) and healthy(BROKER) and healthy('alegria-production-api-1'),'retained_services_healthy')

def switch(cur,target,was,want):
    with staged(target) as new,staged(cur) as previous:
        cli('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(new),'--adapter','caddyfile')
        need(checked(CFG,0o644)==cur,'concurrent_edge_update')
        try:
            load(new);edge(want);need(checked(CFG,0o644)==target,'exact_written_config')
        except BaseException:
            load(previous);edge(was)
            raise

def deploy(mode):
    global phase
    os.umask(0o077);need(os.geteuid()==0 and mode in ('promote','return'),'reviewed_mode')
    protect(ROOT,stat.S_ISDIR,0,0o700)
    for p in (ROOT/'.deploy.lock',LOCK):
        st=p.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and st.st_nlink==1 and not st.st_mode&0o022,'root_owned_lock')
    with (ROOT/'.deploy.lock').open('r+') as d, os.fdopen(os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as lock:
        for f in (d,lock):fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        phase='exact edge and retained service verification'
        curr=checked(CFG,0o644)
        before=curr if mode=='promote' else checked(W/'edge-before-18089.caddy',0o600)
        phase='current edge fingerprint and one-line delta'
        after=change(before)
        phase='previous slot HTTP checks'
        previous={host:site(host,OLD_PORT) for host in BASES}
        phase='retained API image identifier'
        need(run(*D,'inspect','--format','{{.Config.Image}}',OLD)==OLD_REF,'original_runtime_exact')
        if mode=='return':
            need(curr==after,'active_config_not_this_candidate')
            mark=json.loads(checked(W/'release-intent.json',0o600))
            need(mark['ref']==REF and mark['previous']==BEFORE_SHA and mark['after']==digest(after),'exact_rollback_intent')
            with staged(before) as backup:
                cli('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(backup),'--adapter','caddyfile')
                need(checked(CFG,0o644)==curr,'concurrent_edge_update')
                load(backup);edge(previous);need(checked(CFG,0o644)==before,'exact_restored_config')
            print(json.dumps({'mode':mode,'activePort':OLD_PORT,'edgeSha':digest(before),'noMigration':True,'noSeed':True}));return
        phase='public HTTP checks and retained service health'
        edge(previous)
        phase='private candidate slot preflight'
        need(not os.path.lexists(W),'no_duplicate_stage')
        protect(ROOT/'runtime.env',stat.S_ISREG,0,0o600,'protected_runtime_env')
        # The proved broker setup calls mkdir(0750) under umask 0077.
        protect(SOCK,stat.S_ISDIR,1000,0o700,'protected_existing_socket_directory')
        protect(SOCK/'provision.sock',stat.S_ISSOCK,1000,0o660,'protected_existing_socket')
        need(not any(s.split()[3].rsplit(':',1)[-1]==str(PORT) for s in run('/usr/bin/ss','-H','-ltn').splitlines()),'unused_candidate_port')
        need(not run(*D,'ps','-aq','--filter','label=com.docker.compose.project=alegria-managed-volunteer-feedback'),'unused_candidate_project')
        mem=re.search(r'^MemAvailable:\s+(\d+)\s+kB',Path('/proc/meminfo').read_text(),re.M)
        need(mem and int(mem[1])>=2*1024*1024,'available_memory')
        for p in ('/var/lib/docker','/var/lib/containerd'):
            fs=os.statvfs(p);need(fs.f_frsize*fs.f_bavail>=6*1024**3,'available_disk')
        phase='pull exact already-tested image'
        run(*D,'pull','--platform','linux/amd64',REF,t=330)
        fmt='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{json .RepoDigests}}'
        actual,platform,source,repos=run(*D,'image','inspect','--format',fmt,REF).split(' ',3)
        # The existing OVH runtime uses the containerd image store. Docker can report
        # the manifest rather than the configuration as its local image ID.
        need(actual in (CONFIG,MANIFEST),'exact_runtime_local_digest')
        need(platform=='linux/amd64','exact_runtime_platform')
        need(source==SOURCE,'exact_runtime_revision_label')
        need(REF in json.loads(repos),'exact_runtime_repository_digest')
        phase='start loopback application only with the retained broker'
        W.mkdir(mode=0o700)
        put(W/'edge-before-18089.caddy',before)
        put(W/'compose.yml',COMPOSE)
        write(W/'release-intent.json',{'ref':REF,'source':SOURCE,'previous':BEFORE_SHA,'after':digest(after),'port':PORT,'noMigration':True,'noSeed':True})
        sync_dir(W)
        env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C','ALEGRIA_RUNTIME_IMAGE':REF,
             'ALEGRIA_RUNTIME_ENV_FILE':str(ROOT/'runtime.env'),'ALEGRIA_SLOT_PORT':str(PORT),'ALEGRIA_VOLUNTEER_SOCKET_DIR':str(SOCK)}
        command=[*D,'compose','--project-name','alegria-managed-volunteer-feedback','--env-file','/dev/null','--file',str(W/'compose.yml')]
        def compose(*args,t=20):subprocess.run([*command,*args],env=env,capture_output=True,check=True,timeout=t)
        compose('config','--quiet')
        compose('up','-d','--no-build','--pull','never','--wait','--wait-timeout','120',t=145)
        running,requested=run(*D,'inspect','--format','{{.Image}} {{.Config.Image}}',SERVICE).split()
        need(healthy(SERVICE) and running in (CONFIG,MANIFEST) and requested==REF,'exact_running_candidate')
        phase='same host front and auth read-only probe'
        candidate={**previous,HOST:site(HOST,PORT)}
        need(candidate[HOST]!=previous[HOST],'new_front_is_distinct')
        phase='switch intranet only with automatic return on probe failure'
        switch(before,after,previous,candidate)
        print(json.dumps({'mode':mode,'source':SOURCE,'runtime':REF,'config':CONFIG,'activePort':PORT,'retainedPort':OLD_PORT,
          'onlyPreprodIntranet':True,'edgeSha':digest(after),'priorEdgeSha':digest(before),'intranetHtmlSha':candidate[HOST],
          'unchangedPublicSiteAndMobile':True,'productionUntouched':True,'noMigration':True,'noSeed':True,'keptOriginalBroker':True}))

COMPOSE=b'# Root-owned manifest only; host validates the slot and hands each service its own secret file.\nservices:\n  api:\n    image: ${ALEGRIA_RUNTIME_IMAGE:?immutable runtime image required}\n    pull_policy: never\n    restart: unless-stopped\n    init: true\n    user: \'1000:1000\'\n    read_only: true\n    tmpfs: [\'/tmp:size=64m,nosuid,nodev,noexec\']\n    cap_drop: [ALL]\n    security_opt: [no-new-privileges:true]\n    mem_limit: 1g\n    memswap_limit: 1g\n    pids_limit: 128\n    logging:\n      driver: local\n      options: {max-size: 8m, max-file: \'2\'}\n    environment:\n      NODE_ENV: production\n      PORT: \'3000\'\n      CORS_ORIGIN: https://test-intranet.alegria2027.fr\n      ALEGRIA_PREPROD_STRICT_DB: \'true\'\n      NEON_AUTH_DURABLE_CANARY: \'true\'\n      NEON_AUTH_OVH_DEMO_SIGN_IN: seeded-preprod-v1\n      NEON_AUTH_OVH_TEST_SIGNUP: capture-domain-with-seed-v1\n      OVH_MANAGED_VOLUNTEER_PROVISION: v1\n      PREPROD_DISABLE_EXTERNAL_MAP_SERVICES: \'true\'\n      FAMILY_HEALTH_DEMO_OPEN: \'\'\n      FAMILY_MAIL_PROVIDER: disabled\n    env_file:\n      - path: ${ALEGRIA_RUNTIME_ENV_FILE:?runtime secrets file required}\n        format: raw\n    volumes:\n      - type: bind\n        source: ${ALEGRIA_VOLUNTEER_SOCKET_DIR:?private release directory required}\n        target: /run/alegria-volunteer\n        read_only: true\n        bind: {create_host_path: false}\n    ports:\n      - \'127.0.0.1:${ALEGRIA_SLOT_PORT:?verified local port required}:3000\'\n    healthcheck:\n      test: [\'CMD\',\'node\',\'-e\',"fetch(\'http://127.0.0.1:3000/health\').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]\n      interval: 5s\n      timeout: 3s\n      retries: 18\n      start_period: 15s\n'

if __name__=='__main__':
    try:
        need(len(sys.argv)==2,'mode_required');deploy(sys.argv[1])
    except BaseException as exc:
        reason=str(exc) if isinstance(exc,RuntimeError) and re.fullmatch(r'[a-z_]+',str(exc)) else type(exc).__name__
        raise SystemExit('Volunteer feedback operation stopped at '+phase+' ('+reason+'); verify the active route before retrying.') from None
