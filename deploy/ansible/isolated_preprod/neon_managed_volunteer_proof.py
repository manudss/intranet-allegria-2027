"""Resume a proved migrated candidate. No migration, seed, or routing code."""
import base64,fcntl,hashlib,json,os,re,runpy,stat,subprocess,sys,time
sys.path.insert(0,'/opt/alegria-managed-neon-preprod')
from neon_managed_bootstrap import D,ROOT,image,job,need,protected,run,write
W=ROOT/'volunteer-v1'
STAGE=runpy.run_path(str(W/'stage.py'),run_name='volunteer_stage_import_only')
phase='verify exact stage journal'

def run_proof():
    global phase
    os.umask(0o077);need(os.geteuid()==0 and len(sys.argv)==3)
    protected(W,0o700,stat.S_ISDIR)
    for n in ('stage.py','intent.json','broker.env','receipt.json','proof-compose.yml','proof-secret.b64','proof-transfer.pem'):
        protected(W/n,0o600,stat.S_ISREG)
    protected(W/'ledger.cjs',0o644,stat.S_ISREG)
    with os.fdopen(os.open(ROOT/'.deploy.lock',os.O_RDWR|os.O_NOFOLLOW),'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(STAGE['edge']() and all(not os.path.lexists(W/n) for n in ('complete.json','proof-intent.json','transfer.pem','secret.b64','socket/provision.sock')))
        need(not any(x.split()[3].endswith(':18089') for x in run('/usr/bin/ss','-H','-ltn').splitlines()))
        need(not run(*D,'ps','-aq','--filter','label=com.docker.compose.project=alegria-managed-volunteer-v1'))
        intent=json.loads((W/'intent.json').read_bytes()); receipt=json.loads((W/'receipt.json').read_bytes())
        ledger='c46016735ab2e28476f2135910a7a66cc09c0cba88aaa37c7f24ab1173981947'
        need(intent['source']==STAGE['SOURCE']==receipt['source'] and intent['port']==18089 and intent['edgeBefore']==STAGE['CADDY'] and
             intent['ledgerBefore']==STAGE['BASE_LEDGER'] and intent['ledgerAfter']==ledger and receipt['ci']==STAGE['CI'] and receipt['run']=='51964407574')
        rt=image(receipt['images']['runtime']); mg=image(receipt['images']['migration']); need(rt!=mg)
        mount=('--mount','type=bind,src='+str(W/'ledger.cjs')+',dst=/app/volunteer-ledger.cjs,readonly')
        phase='recheck SQL ledger without changes'; prior=job(mg,'migration.env','/app/volunteer-ledger.cjs',STAGE['BASE_LEDGER'],'after',extra=mount,probe=True,t=30)
        need(prior['ledger']==ledger and prior['seeded']==140 and not prior['pending'])
        phase='validate fixed compose without secrets in output'
        directory=W/'socket'; directory.mkdir(mode=0o750,exist_ok=True); need(stat.S_ISDIR(directory.lstat().st_mode) and not any(directory.iterdir())); os.chown(directory,1000,1000)
        compose=W/'proof-compose.yml'; need(hashlib.sha256(compose.read_bytes()).hexdigest()==sys.argv[2])
        env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C','ALEGRIA_RUNTIME_IMAGE':rt,
             'ALEGRIA_RUNTIME_ENV_FILE':str(ROOT/'runtime.env'),'ALEGRIA_SLOT_PORT':'18089','ALEGRIA_VOLUNTEER_SOCKET_DIR':str(directory),
             'ALEGRIA_VOLUNTEER_ENV_FILE':str(W/'broker.env')}
        argv=[*D,'compose','--project-name','alegria-managed-volunteer-v1','--env-file','/dev/null','--file',str(compose)]
        subprocess.run([*argv,'config','--quiet'],env=env,capture_output=True,check=True,timeout=20)
        phase='consume smoke credentials only'; k=W/'proof-transfer.pem'; ct=W/'proof-secret.b64'; encrypted=base64.b64decode(ct.read_bytes().strip(),validate=True)
        def ossl(*a,x=None):return subprocess.run(['/usr/bin/openssl',*a],input=x,capture_output=True,check=True,timeout=10).stdout
        need(len(encrypted)==384 and hashlib.sha256(ossl('pkey','-in',str(k),'-pubout','-outform','DER')).hexdigest()==sys.argv[1])
        clear=ossl('pkeyutl','-decrypt','-inkey',str(k),'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256',
                   '-pkeyopt','rsa_oaep_label:'+b'alegria-managed-volunteer-proof-v1'.hex(),x=encrypted)
        v,ts,demo,mp=clear.decode('ascii').split('\t'); need(v=='v1' and ts.isdecimal() and -60<=int(time.time())-int(ts)<=2400 and re.fullmatch('[A-Za-z0-9]{32,128}',demo) and re.fullmatch('[!-~]{12,128}',mp))
        write(W/'proof-intent.json',{'at':int(time.time()),'source':intent['source'],'ledger':ledger,'noMigrationOnResume':True})
        k.unlink();ct.unlink()
        phase='launch exact loopback candidate'; subprocess.run([*argv,'up','-d','--no-build','--pull','never','--wait','--wait-timeout','120'],env=env,capture_output=True,check=True,timeout=145)
        print('Private candidate healthy on 18089; public edge still pinned.',flush=True)
        phase='prove private volunteer paths and first sign-in';STAGE['private_proof'](demo,mp)
        phase='reconcile edge and record proof';need(STAGE['edge']())
        proof={**intent,'result':'volunteer-private-first-login-verified','migrationsAppliedByPreviousStage':1,'migrationsAppliedByResume':0,'seedRun':False,
               'seededRetained':140,'profileWithoutAccount':True,'profileWithAccount':True,'firstLoginRole':'ANIMATOR','noEmail':True,'edgeChanged':False}
        write(W/'complete.json',proof);print(json.dumps(proof))
try:run_proof()
except Exception:raise SystemExit('Private proof stopped at: '+phase+'. Reconcile before retry. This job has no public route or SQL migration code.') from None
