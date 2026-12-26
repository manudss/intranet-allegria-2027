#!/usr/bin/env python3
"""Attest fully committed seed without replaying users, SQL, or provider writes."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess

ROOT=Path('/opt/alegria-managed-neon-preprod')
LEDGER='0d03998b7bbc04457dfa87f7f7ef7ac3846a12251a5cdd54575d3f0fdc1f197e'
SOURCE='efec89b5c816a192e1c4ea160fe84b1c84daa1f8'
D=['/usr/bin/docker','--host','unix:///var/run/docker.sock']
ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C'}
PROVIDER_PAIRS='27e8de0216f06b20ba75b77554b34674dc05034dc89891324b620be005dcd129'
PROVIDER_PROOF='25b927c714c5ccc1adc5af18bbefbb3599053c49944e8022ea5d9c47fc5deee8'
PILOT_SUBJECT='5dcdfc29b09d3aeddbb6a604688c7d22609809b8ef1524dd453944c741631443'
CHECK='071585554c27bae34d1b59cc4bed0980d6fd060ca4a98ca58903abee369927a9'
CADDY='b163869a6af00cfb5ef14207c47a161da4971c978c5336b62ea14c9da667b44c'
SQL=r'''
const {Client}=require('pg');const {createHash}=require('node:crypto');
const mode=process.argv[1]; const c=new Client({connectionString:mode==='direct'?process.env.DATABASE_URL_DIRECT:process.env.DATABASE_URL,
  connectionTimeoutMillis:8000,statement_timeout:8000,query_timeout:10000});
let phase='connect';
(async()=>{try {await c.connect();phase='readonly';await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ, READ ONLY');
phase='identity';const {rows:[id]}=await c.query(`SELECT current_database() AS database,session_user AS login,current_user AS active,
  current_setting('neon.branch_id',true) AS branch,current_setting('neon.endpoint_id',true) AS endpoint, current_schema() AS schema`);
const out={database:id.database==='allegria_auth_preprod', branch:id.branch==='br-shy-tooth-bhi2mm60', endpoint:id.endpoint==='ep-falling-boat-bhax47ko',
  endpointIsPool:typeof id.endpoint==='string'&&id.endpoint.endsWith('-pooler'), branchPresent:!!id.branch,endpointPresent:!!id.endpoint,
  tls:c.connection.stream?.encrypted===true&&c.connection.stream?.authorized===true, defaultPublic:id.schema==='public',
  role:id.login===id.active&&id.login===(mode==='direct'?'alegria_auth_preprod_migrate':'alegria_auth_preprod_api')};
if(mode==='direct') {phase='catalog';const {rows:[s]}=await c.query(`SELECT to_regclass('public.migrations') IS NOT NULL AS ledger,
  to_regclass('public.users') IS NOT NULL AS users,to_regclass('public.ovh_managed_demo_seed') IS NOT NULL AS seed,
  to_regclass('public.ovh_neon_auth_durable_target') IS NOT NULL AS marker,
  (SELECT count(*)::int FROM pg_catalog.pg_class b JOIN pg_catalog.pg_namespace n ON n.oid=b.relnamespace WHERE n.nspname='public'
  AND b.relkind IN ('r','p','v','m','f','S') AND b.relname<>'ovh_neon_auth_durable_target') AS relations`);
Object.assign(out,s);if(s.ledger){phase='ledger';const v=(await c.query('SELECT name,"timestamp"::text AS timestamp FROM public.migrations ORDER BY id')).rows;
  out.count=v.length;out.ledgerSha256=createHash('sha256').update(JSON.stringify(v)).digest('hex');}
if(s.users){phase='users';out.userCount=(await c.query('SELECT count(*)::int AS count FROM public.users')).rows[0].count;}
if(s.seed){phase='seed-journal';const j=(await c.query('SELECT status,source FROM public.ovh_managed_demo_seed WHERE singleton')).rows[0];
 const rows=(await c.query('SELECT email,subject FROM public.ovh_managed_demo_pending ORDER BY email')).rows;
 const hash=x=>createHash('sha256').update(x).digest('hex');
 rows.sort((a,b)=>a.email<b.email?-1:a.email>b.email?1:0);
 out.journal={planSource:j?.source,status:j?.status,claims:rows.length,confirmed:rows.filter(x=>x.subject!==null).length,
  unresolved:rows.filter(x=>x.subject===null).map(x=>hash(x.email)),
  confirmedPairDigest:hash(JSON.stringify(rows.filter(x=>x.subject!==null).map(x=>[x.email,x.subject])))};
 const {rows:[proof]}=await c.query(`SELECT (SELECT count(*)::int FROM public.ovh_managed_demo_accounts b JOIN public.users u
   ON u.id=b.user_id AND u.email=b.email AND u.neon_auth_id=b.subject AND u."isActive"
   JOIN public.ovh_managed_demo_pending p ON p.email=b.email AND p.subject=b.subject) AS bound,
   (SELECT count(*)::int FROM public.ovh_test_signup_bindings) AS roleless,
   (SELECT count(*)::int FROM public.users u JOIN public.user_roles ur ON ur.user_id=u.id
      JOIN public.roles r ON r.id=ur.role_id WHERE u.email='admin@test.alegria2027.fr' AND r.code='ADMIN') AS one_admin,
   has_function_privilege('alegria_auth_preprod_api','public.ovh_create_test_signup(text,text)','EXECUTE') AS signup_open,
   has_column_privilege('alegria_auth_preprod_api','public.users','passwordHash','SELECT') AS hashes`);
 out.business=proof;}}
await c.query('ROLLBACK');console.log(JSON.stringify(out));
}catch(e){const code=String(e.code??'');console.log(JSON.stringify({phase,errorCode:/^[A-Z0-9_]{2,50}$/.test(code)?code:'OTHER'}));}finally{await c.end().catch(()=>{});}})();
'''

def invoke(*args,t=35):
    try:
        return subprocess.run(args,text=True,capture_output=True,timeout=t,env=ENV)
    except subprocess.TimeoutExpired:
        return None


def require(ok):
    if not ok: raise ValueError('Diagnostic context mismatch')


def read(p, mode):
    s=p.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==mode and s.st_size<20000)
    return p.read_bytes()


def inspect():
    require(os.geteuid()==0)
    root=ROOT.lstat();require(stat.S_ISDIR(root.st_mode) and root.st_uid==root.st_gid==0 and stat.S_IMODE(root.st_mode)==0o700)
    receipt=json.loads(read(ROOT/'candidate.json',0o600));require(receipt['source']==SOURCE and receipt['run']=='51952442863')
    require(hashlib.sha256(read(ROOT/'db-readonly.cjs',0o644)).hexdigest()==CHECK)
    out={'caddyUnchanged':hashlib.sha256(Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()==CADDY,'rootJournal':{},'images':{},'sql':{}}
    for n in ['bootstrap.intent.json','bootstrap.complete.json','seed.intent.json','seed.complete.json','candidate.intent.json']:
        value=False
        if os.path.lexists(ROOT/n):
            data=json.loads(read(ROOT/n,0o600))
            value={'sourceMatches':data.get('source')==SOURCE,'ledgerMatches':data.get('ledger')==LEDGER,'verified':data.get('verified') is True}
        out['rootJournal'][n]=value
    out['credentialEphemeraAbsent']=not any(os.path.lexists(ROOT/p) for p in ('seed-command.env','seed-transport.pem'))
    for key,val in receipt['images'].items():
        ref=val['ref'];require(re.fullmatch(r'ghcr\.io/manudss/intranet-allegria-2027-preproduction@sha256:[a-f0-9]{64}',ref))
        fmt='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.title"}} {{json .RepoDigests}}'
        p=invoke(*D,'image','inspect','--format',fmt,ref)
        if p is None or p.returncode:
            out['images'][key]=False
        else:
            identity,platform,revision,title,ds=p.stdout.strip().split(' ',4)
            out['images'][key]={'configMatches':identity in (val['manifest_digest'],val['config_digest']),'platformMatches':platform=='linux/amd64',
                'revisionMatches':revision==SOURCE,'titleMatches':title=='alegria-ovh-durable-'+key,'repoDigestMatches':ref in json.loads(ds)}
    c=invoke(*D,'ps','-a','--filter','name=^/alegria-managed-preprod-demo-seed-once$','--format','{{.State}}')
    out['seedContainerMode']=c.stdout.strip() if c and not c.returncode and c.stdout.strip() in ('running','exited','created','') else 'unknown'
    m=out['images'].get('migration')
    if isinstance(m,dict) and all(m.values()) and out['seedContainerMode']!='running':
        for mode,env in [('pooled','runtime.env'),('direct','migration.env')]:
            read(ROOT/env,0o600)
            d=invoke(*D,'run','--rm','--user','node','--pull','never','--read-only','--tmpfs','/tmp:size=32m,nosuid,nodev,noexec',
                '--cap-drop','ALL','--security-opt','no-new-privileges','--memory','384m','--pids-limit','64','--log-driver','none',
                '--env-file',str(ROOT/env),'--workdir','/app','--entrypoint','/usr/local/bin/node',receipt['images']['migration']['ref'],'-e',SQL,mode,t=25)
            out['sql'][mode]=json.loads(d.stdout) if d is not None and d.returncode==0 else {'phase':'container','timedOut':d is None}
    return receipt,out


def main():
    require(os.geteuid()==0)
    fd=os.open(ROOT/'.deploy.lock',os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'r') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        require(not any(os.path.lexists(ROOT/x) for x in ('seed.complete.json','candidate.intent.json','candidate.complete.json')))
        art,out=inspect()
        root_intent=read(ROOT/'seed.intent.json',0o600)
        intent=json.loads(root_intent)
        pins={'source':SOURCE,'ledger':LEDGER,'branch':'br-shy-tooth-bhi2mm60','database':'allegria_auth_preprod','endpoint':'ep-falling-boat-bhax47ko',
            'images':{k:v['ref'] for k,v in art['images'].items()},'publisherRun':'51952442863','pilotSubjectSha256':PILOT_SUBJECT}
        require(all(intent.get(k)==v for k,v in pins.items()))
        require(out['credentialEphemeraAbsent'] and out['caddyUnchanged'] and not out['seedContainerMode'])
        require(set(out['images'])=={'runtime','migration'} and all(isinstance(v,dict) and all(v.values()) for v in out['images'].values()))
        identity={k:True for k in ('database','branch','endpoint','role','tls')}
        require(all(out['sql']['pooled'].get(k)==v for k,v in identity.items()))
        direct=out['sql']['direct']
        require(all(direct.get(k)==v for k,v in {**identity,'seed':True,'count':54,'userCount':140,'ledgerSha256':LEDGER}.items()))
        require(direct['journal']=={'planSource':SOURCE,'status':'complete','claims':140,'confirmed':140,'unresolved':[],
            'confirmedPairDigest':PROVIDER_PAIRS})
        require(direct['business']=={'bound':140,'roleless':0,'one_admin':1,'signup_open':False,'hashes':False})
        state={'result':'verified-managed-seed','ledger':LEDGER,'accounts':140,'subjectLinks':140,'rolelessSignupCount':0,'signupSqlOpen':False}
        recovery={**intent,**state,'providerProof':PROVIDER_PROOF,'providerPairDigest':PROVIDER_PAIRS,
            'verifiedBy':'read-only-managed-roster-and-sql-recovery','seedIntentSha256':hashlib.sha256(root_intent).hexdigest()}
        fd=os.open(ROOT/'seed.complete.json',os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w') as f:
            json.dump(recovery,f);f.flush();os.fsync(f.fileno())
        print(json.dumps({**state,'providerComparison':'exact','demoAdminRolePreserved':True,
            'sqlMutatedByRecovery':False,'providerMutatedByRecovery':False,'edgeChanged':False,'applicationStarted':False}))


if __name__=='__main__':
    try: main()
    except (OSError,ValueError,KeyError,TypeError): raise SystemExit('Seed recovery not confirmed; do not replay provider or database operations.') from None
