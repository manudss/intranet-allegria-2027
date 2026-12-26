#!/usr/bin/env python3
import fcntl,json,os,pathlib,re,stat,subprocess,sys,time
ROOT=pathlib.Path('/opt/alegria-managed-neon-preprod')
SOURCE='67aefb5fdc0bb1d0ab15b63771f428ccae000d57'; CI='51951106967'; RUN='51951533626'
REG='ghcr.io/manudss/intranet-allegria-2027-preproduction'; PORT=18087
CADDY_HASH='b163869a6af00cfb5ef14207c47a161da4971c978c5336b62ea14c9da667b44c'
LEDGER='6dc242fe5c549fe0093ea25766d3ef38380028173ee7a6cb219ce37af2370c39'
ENDPOINT='ep-falling-boat-bhax47ko'; BRANCH='br-shy-tooth-bhi2mm60'; DB='allegria_auth_preprod'
D=['/usr/bin/docker','--host','unix:///var/run/docker.sock']; DG=r'sha256:[a-f0-9]{64}'; SH=r'[a-f0-9]{40}'

def need(x):
    if not x:raise RuntimeError('Protected reviewed precondition did not match')

def run(*args,t=18):
    p=subprocess.run(args,timeout=t,capture_output=True,text=True,check=True,
      env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C'});need(len(p.stdout)<=1_000_000);return p.stdout.strip()

def write(path, obj):
    fd=os.open(path,os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:json.dump(obj,f); f.flush();os.fsync(f.fileno())

def protected(p, mode, kind):
    f=p.lstat();need(kind(f.st_mode) and f.st_uid==f.st_gid==0 and stat.S_IMODE(f.st_mode)==mode)

def image(data):
    need(set(data)=={'ref','manifest_digest','config_digest'} and re.fullmatch(DG,data['manifest_digest']) and re.fullmatch(DG,data['config_digest']))
    need(data['manifest_digest']!=data['config_digest'] and data['ref']==REG+'@'+data['manifest_digest'])
    return data['ref']

def job(ref,env,*args,extra=(),probe=False,t=120):
    flags=['--user','node','--pull','never','--read-only','--tmpfs','/tmp:size=64m,nosuid,nodev,noexec','--cap-drop','ALL',
      '--security-opt','no-new-privileges','--memory','1g','--memory-swap','1g','--cpus','1','--pids-limit','96',
      '--log-driver','none','--env-file',str(ROOT/env),'--workdir','/app','--entrypoint','/usr/local/bin/node']
    if probe:flags+=['--mount','type=bind,src='+str(ROOT/'db-readonly.cjs')+',dst=/app/check-database-readonly.cjs,readonly']
    return json.loads(run(*D,'run','--rm',*flags,*extra,ref,*args,t=t))

def main():
    os.umask(0o077);need(os.geteuid()==0 and len(sys.argv)==2)
    protected(ROOT,0o700,stat.S_ISDIR)
    for f in ('runtime.env','migration.env','transport.json'):protected(ROOT/f,0o600,stat.S_ISREG)
    protected(ROOT/'db-readonly.cjs',0o644,stat.S_ISREG)
    with open(ROOT/'.deploy.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        for f in ('bootstrap.intent.json','bootstrap.complete.json','seed.intent.json'):
            need(not (ROOT/f).exists() and not (ROOT/f).is_symlink())
        import hashlib
        need(hashlib.sha256(pathlib.Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()==CADDY_HASH)
        slots=run('/usr/bin/ss','-H','-ltn');need(all(l.split()[3].rsplit(':',1)[-1]!=str(PORT) for l in slots.splitlines()))
        for name in ('alegria-ovh-preprod-isolated-api-1','alegria-production-api-1'):
            need(run(*D,'inspect','--format','{{.State.Status}} {{.State.Health.Status}}',name)=='running healthy')
        mem=re.search(r'^MemAvailable:\s+(\d+)\s+kB',pathlib.Path('/proc/meminfo').read_text(),re.M)
        need(mem and int(mem[1])>=3*1024*1024)
        for path in ('/var/lib/docker','/var/lib/containerd'):
            fs=os.statvfs(path);need(fs.f_frsize*fs.f_bavail>=24*1024**3)
        art=pathlib.Path(sys.argv[1]); need(art.stat().st_size<16384)
        receipt=json.loads(art.read_bytes())
        need(set(receipt)=={'schema','source','tree','run','ci','images'} and receipt['schema']=='alegria-managed-otp-candidate-v1' and
          receipt['source']==SOURCE and re.fullmatch(SH,receipt['tree']) and receipt['run']==RUN and receipt['ci']==CI and set(receipt['images'])=={'runtime','migration'})
        refs={key:image(val) for key,val in receipt['images'].items()};need(len(set(refs.values()))==2)
        for role,ref in refs.items():
            run(*D,'pull','--platform','linux/amd64',ref,t=330)
            f='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.title"}} {{json .RepoDigests}}'
            lid,platform,revision,title,ds=run(*D,'image','inspect','--format',f,ref).split(' ',4)
            need(platform=='linux/amd64' and revision==SOURCE and title=='alegria-ovh-durable-'+role and ref in json.loads(ds) and
                lid in (receipt['images'][role]['manifest_digest'],receipt['images'][role]['config_digest']))
        m=refs['migration']; r=refs['runtime'];check='/app/check-database-readonly.cjs'
        need(job(m,'runtime.env',check,'runtime',probe=True)=={'result':'runtime-db-identity-verified'})
        need(job(m,'migration.env',check,'before-migration',probe=True)=={'result':'dedicated-empty-db-identity-verified'})
        intent={'source':SOURCE,'ledger':LEDGER,'images':refs,'branch':BRANCH,'database':DB,'endpoint':ENDPOINT,'at':int(time.time())}
        write(ROOT/'bootstrap.intent.json',intent)
        ext=('--name','alegria-managed-preprod-bootstrap-once','-e','OVH_AUTH_SOURCE_COMMIT='+SOURCE,
            '-e','OVH_AUTH_BUILD_MANIFEST='+m.split('@')[1],'-e','OVH_AUTH_RUNTIME_MANIFEST='+r.split('@')[1])
        got=job(m,'migration.env','/app/scripts/migrate-ovh-auth-durable.cjs',extra=ext,t=420)
        expect={'source':SOURCE,'count':54,'first':'InitAllegriaIntranet1785060000000','last':'NeonMagicMailAttempt1792120000000',
          'ledgerSha256':LEDGER,'branch':BRANCH,'endpoint':ENDPOINT,'database':DB,'users':0,'userRoleLinks':0,'sql':'committed','connection':'closed','wasEmpty':True}
        need(all(got.get(k)==v for k,v in expect.items()))
        need(job(m,'migration.env',check,'after-migration',LEDGER,probe=True)=={'result':'independent-ledger-verified','count':54,'ledgerSha256':LEDGER})
        write(ROOT/'bootstrap.complete.json',{**intent,'migrations':54,'verified':True})
        print(json.dumps({**expect,'workflowRun':RUN,'seedRun':False,'applicationStarted':False,'edgeChanged':False}))

if __name__=='__main__':
    try:main()
    except (RuntimeError,ValueError,KeyError,subprocess.SubprocessError,OSError):
        raise SystemExit('Exact bootstrap not confirmed. Inspect host intent and SQL ledger; do not rerun.') from None
