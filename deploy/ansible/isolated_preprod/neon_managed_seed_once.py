#!/usr/bin/env python3
"""One-time seed of the new, isolated managed preproduction database."""
import base64
import fcntl
import hashlib
import json
import os
import pathlib
import re
import stat
import subprocess
import sys
import time

from neon_managed_bootstrap import BRANCH, CADDY_HASH, DB, D, ENDPOINT, ROOT, RUN, SOURCE, job, need, protected, run, write
from neon_managed_bootstrap_confirm import LEDGER, ORIGINAL_LEDGER

PUB='296f36f90d706e3c79857341d2d0a831901c4d64417376a9b0975a42cdb2f13f'
ISSUER='https://ep-falling-boat-bhax47ko.neonauth.c-10.eu-central-1.aws.neon.tech/allegria_auth_preprod/auth'
OPERATOR='recette-op-2612-x71q@test.alegria2027.fr'
PILOT='pilot-seed-2612-m84r@test.alegria2027.fr'
CALLBACK_SHA='fd533ee9a7015bbc070f3695c3a76d91b1dfdb133d2d54617391a1a524f70612'
CALLBACK_DEADLINE=1798296339
KEY=ROOT/'seed-transport.pem'
SEED=ROOT/'seed-command.env'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def openssl(*args, payload=None):
    return subprocess.run(['/usr/bin/openssl',*args],input=payload,capture_output=True,timeout=8,check=True).stdout


def checked_json(path, limit=10000):
    data=path.read_bytes()
    need(0<len(data)<=limit)
    return json.loads(data)


def docker_seed(ref,runtime,capture_proof):
    args=['--name','alegria-managed-preprod-demo-seed-once','--user','node','--pull','never','--read-only',
        '--tmpfs','/tmp:size=64m,nosuid,nodev,noexec','--cap-drop','ALL','--security-opt','no-new-privileges',
        '--memory','1g','--memory-swap','1g','--cpus','1','--pids-limit','96','--log-driver','none',
        '--env-file',str(ROOT/'migration.env'),'--env-file',str(SEED),'--workdir','/app','--entrypoint','/usr/local/bin/node',
        '-e','OVH_AUTH_SOURCE_COMMIT='+SOURCE,'-e','OVH_AUTH_INITIAL_LEDGER_SHA256='+LEDGER,
        '-e','OVH_AUTH_BUILD_MANIFEST='+ref.split('@')[1],'-e','OVH_AUTH_RUNTIME_MANIFEST='+runtime.split('@')[1],
        '-e','OVH_AUTH_CAPTURE_PROOF_SHA256='+capture_proof]
    try:
        return json.loads(run(*D,'run','--rm',*args,ref,'/app/scripts/ovh-persistent-step.cjs','managed-demo-seed',t=1450))
    finally:
        SEED.unlink(missing_ok=True)


def main():
    os.umask(0o077)
    need(os.geteuid()==0 and len(sys.argv)==3)
    protected(ROOT,0o700,stat.S_ISDIR)
    for f in ('runtime.env','migration.env','transport.json','bootstrap.complete.json','bootstrap.intent.json','seed-transport.pem'):
        protected(ROOT/f,0o600,stat.S_ISREG)
    protected(ROOT/'db-readonly.cjs',0o644,stat.S_ISREG)
    protected(ROOT/'managed-state.cjs',0o644,stat.S_ISREG)
    lockfd=os.open(ROOT/'.deploy.lock',os.O_RDWR|os.O_NOFOLLOW)
    with os.fdopen(lockfd,'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(all(not os.path.lexists(ROOT/p) for p in ('seed.intent.json','seed.complete.json','seed-command.env','candidate.intent.json')))
        need(sha(pathlib.Path('/etc/caddy/Caddyfile').read_bytes())==CADDY_HASH)
        need(CALLBACK_DEADLINE-int(time.time())>=420 and
            sha(pathlib.Path('/opt/alegria-neon-managed-preprod-capture/capture.mjs').read_bytes())==CALLBACK_SHA)
        capture_sha=run(*D,'exec','alegria-neon-managed-preprod-capture','/usr/local/bin/node','-e',
            'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/capture.mjs")).digest("hex"))')
        need(capture_sha==CALLBACK_SHA)
        prior=checked_json(ROOT/'bootstrap.intent.json'); receipt=checked_json(ROOT/'bootstrap.complete.json')
        need(prior.get('ledger')==ORIGINAL_LEDGER and receipt=={**prior,'ledger':LEDGER,'migrations':54,'verified':True,
            'recoveredFromIntentLedger':ORIGINAL_LEDGER,'originalIntentSha256':sha((ROOT/'bootstrap.intent.json').read_bytes()),
            'verifiedBy':'independent-source-and-sql-readback'})
        pins={'source':SOURCE,'ledger':LEDGER,'branch':BRANCH,'database':DB,'endpoint':ENDPOINT}
        need(all(receipt.get(k)==v for k,v in pins.items()) and set(receipt['images'])=={'migration','runtime'})
        m=receipt['images']['migration'];r=receipt['images']['runtime']
        need(m!=r and all(re.fullmatch(r'ghcr\.io/manudss/intranet-allegria-2027-preproduction@sha256:[a-f0-9]{64}',ref) for ref in (m,r)))
        check='/app/check-database-readonly.cjs'
        need(job(m,'migration.env',check,'after-migration',LEDGER,probe=True)=={'result':'independent-ledger-verified','count':54,'ledgerSha256':LEDGER})
        mount=('--mount','type=bind,src='+str(ROOT/'managed-state.cjs')+',dst=/app/managed-state.cjs,readonly')
        need(job(m,'migration.env','/app/managed-state.cjs','empty',SOURCE,LEDGER,extra=mount,probe=True)=={'result':'seed-absent-empty','ledger':LEDGER})
        cipher=base64.b64decode(pathlib.Path(sys.argv[1]).read_bytes().strip(),validate=True)
        proof=checked_json(pathlib.Path(sys.argv[2]),2000)
        need(set(proof)=={'version','source','issuer','pilot','verified','role','session_closed','mail_count','pilotSubjectSha256','ciphertextSha256','transportSha256'})
        need(all(proof.get(k)==v for k,v in {'version':'managed-seed-v1','source':SOURCE,'issuer':ISSUER,'pilot':PILOT,'verified':True,
            'role':'user','session_closed':True,'mail_count':0,'ciphertextSha256':sha(cipher),'transportSha256':PUB}.items()))
        need(re.fullmatch(r'[a-f0-9]{64}',proof['pilotSubjectSha256']))
        need(len(cipher)==384 and sha(openssl('pkey','-in',str(KEY),'-pubout','-outform','DER'))==PUB)
        label=b'alegria-managed-preprod-seed-v1'.hex()
        plain=openssl('pkeyutl','-decrypt','-inkey',str(KEY),'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256',
            '-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+label,payload=cipher).decode('ascii')
        ver,stamp,operator,password,demo,seed_version,proof_sha=plain.split('\t')
        need(ver=='v1' and operator==OPERATOR and re.fullmatch(r'[0-9]{10}',stamp) and 0<=int(time.time())-int(stamp)<=1800)
        need(password!=demo and all(re.fullmatch(r'[A-Za-z0-9_+=.@!#%^-]{24,128}',v) for v in (password,demo)) and re.fullmatch(r'[A-Za-z0-9]{24,128}',demo))
        need(re.fullmatch(r'[a-f0-9]{16}',seed_version) and proof_sha==proof['pilotSubjectSha256'])
        intent={**pins,'images':{'migration':m,'runtime':r},'publisherRun':RUN,'pilotSubjectSha256':proof_sha,
            'seedVersion':seed_version,'at':int(time.time())}
        write(ROOT/'seed.intent.json',intent)
        try:
            fd=os.open(SEED,os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600)
            with os.fdopen(fd,'w',encoding='ascii') as env:
                env.write('OVH_AUTH_MANAGED_DEMO_SEED=seeded-preprod-v1\nOVH_AUTH_MANAGED_DEMO_OPERATOR_EMAIL='+operator+
                    '\nOVH_AUTH_MANAGED_DEMO_OPERATOR_PASSWORD='+password+'\nOVH_AUTH_MANAGED_DEMO_PASSWORD='+demo+
                    '\nOVH_AUTH_MANAGED_DEMO_SECRET_VERSION='+seed_version+'\n')
                env.flush(); os.fsync(env.fileno())
            KEY.unlink()
            capsha=sha(json.dumps(proof,sort_keys=True,separators=(',',':')).encode())
            result=docker_seed(m,r,capsha)
        finally:
            SEED.unlink(missing_ok=True)
        expect={'mode':'managed-demo-seed','result':'completed','accounts':140,'source':SOURCE,'sql':'committed',
            'application':'alegria','environment':'preproduction','migrationManifest':m.split('@')[1],'runtimeManifest':r.split('@')[1]}
        need(result==expect)
        state=job(m,'migration.env','/app/managed-state.cjs','complete',SOURCE,LEDGER,extra=mount,probe=True)
        need(state=={'result':'verified-managed-seed','ledger':LEDGER,'accounts':140,'subjectLinks':140,'rolelessSignupCount':0,'signupSqlOpen':False})
        write(ROOT/'seed.complete.json',{**intent,**state,'providerProof':capsha})
        print(json.dumps({**state,'applicationStarted':False,'edgeChanged':False,'providerOperatorRetirementPending':True}))


if __name__=='__main__':
    try:
        main()
    except (RuntimeError,ValueError,KeyError,TypeError,subprocess.SubprocessError,OSError):
        raise SystemExit('Exact seed not confirmed. Inspect the root and PostgreSQL journals before any further mutation; never replay an unconfirmed provider creation.') from None
