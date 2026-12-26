#!/usr/bin/env python3
"""Separately activate roleless signup ACL, then start only the private candidate."""
import fcntl
import hashlib
import http.client
import json
import os
import pathlib
import re
import stat
import subprocess
import sys
import time

from neon_managed_bootstrap import BRANCH, CADDY_HASH, DB, D, ENDPOINT, PORT, ROOT, SOURCE as SEED_SOURCE, image, job, need, protected, run, write
from neon_managed_bootstrap_confirm import LEDGER

ORIGIN='https://test-intranet.alegria2027.fr'
HOSTS={'test-intranet.alegria2027.fr':'/','test-m.alegria2027.fr':'/m/','test-site.alegria2027.fr':'/site/'}
NAME='alegria-managed-neon-preprod-candidate'
SOURCE='f1c6eea47853a43f847894715e83a71f70d83dca'
CI='51960050789'
PUBLISH='51960090396'
CAPTURE='6f1a5fd24294866d5c7f89e7501635d0f239b8ae0f49499248c40f8508c9d68d'


def request(host,path):
    client=http.client.HTTPConnection('127.0.0.1',PORT,timeout=6)
    try:
        client.request('GET',path,headers={'Host':host,'X-Forwarded-Proto':'https','Accept-Encoding':'identity'})
        with client.getresponse() as res:
            return res.status,res.read(400000)
    finally:
        client.close()


def live_checks():
    for host,base in HOSTS.items():
        status,raw=request(host,base)
        need(status==200 and ('<base href="'+base+'"').encode() in raw)
        need(request(host,'/health')[0]==200)
        stat_program,program=request(host,'/api/public/program/2027-07-01')
        parsed=json.loads(program)
        need(stat_program==200 and parsed.get('date')=='2027-07-01' and isinstance(parsed.get('sequences'),list))
        need(request(host,'/api/program/days/2027-07-01')[0] in (401,403))
    s,body=request(next(iter(HOSTS)),'/api/auth/test-account')
    need(s==200 and b'/api/auth/test-account/verify' in body)


def main():
    os.umask(0o077)
    need(os.geteuid()==0 and len(sys.argv)==2)
    protected(ROOT,0o700,stat.S_ISDIR)
    for p in ('bootstrap.complete.json','seed.complete.json','runtime.env','migration.env','seed.intent.json'):
        protected(ROOT/p,0o600,stat.S_ISREG)
    for p in ('db-readonly.cjs','managed-state.cjs','candidate-compose.yml'):
        protected(ROOT/p,0o644,stat.S_ISREG)
    with os.fdopen(os.open(ROOT/'.deploy.lock',os.O_RDWR|os.O_NOFOLLOW),'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(all(not os.path.lexists(ROOT/n) for n in ('candidate.intent.json','candidate.complete.json','seed-command.env','seed-transport.pem')))
        need(hashlib.sha256(pathlib.Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()==CADDY_HASH)
        for listener in run('/usr/bin/ss','-H','-ltnp').splitlines():
            need(listener.split()[3].rsplit(':',1)[-1]!=str(PORT))
        for prev in ('alegria-ovh-preprod-isolated-api-1','alegria-production-api-1'):
            need(run(*D,'inspect','--format','{{.State.Status}} {{.State.Health.Status}}',prev)=='running healthy')
        existing=run(*D,'ps','-a','--filter','label=com.docker.compose.project='+NAME,'--quiet')
        need(not existing)
        s=json.loads((ROOT/'seed.complete.json').read_bytes());b=json.loads((ROOT/'bootstrap.complete.json').read_bytes())
        expected={'source':SEED_SOURCE,'ledger':LEDGER,'branch':BRANCH,'database':DB,'endpoint':ENDPOINT}
        need(all(s.get(k)==v and b.get(k)==v for k,v in expected.items()) and s['accounts']==140 and s['subjectLinks']==140 and
            s['rolelessSignupCount']==0 and s['signupSqlOpen'] is False and b['verified'] is True and s['images']==b['images'])
        receipt=json.loads(pathlib.Path(sys.argv[1]).read_bytes())
        need(receipt['schema']=='alegria-managed-otp-candidate-v1' and receipt['source']==SOURCE and receipt['ci']==CI and
            receipt['run']==PUBLISH and set(receipt['images'])=={'migration','runtime'})
        m=image(receipt['images']['migration']);r=image(receipt['images']['runtime']);need(m!=r)
        for component,ref in (('runtime',r),('migration',m)):
            run(*D,'pull','--platform','linux/amd64',ref,t=390)
            fmt='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.title"}} {{json .RepoDigests}}'
            lid,plat,rev,title,ds=run(*D,'image','inspect','--format',fmt,ref).split(' ',4)
            need(plat=='linux/amd64' and rev==SOURCE and title=='alegria-ovh-durable-'+component and ref in json.loads(ds) and
                lid in (receipt['images'][component]['config_digest'],receipt['images'][component]['manifest_digest']))
        cap_file=pathlib.Path('/opt/alegria-neon-managed-preprod-capture/capture.mjs')
        need(hashlib.sha256(cap_file.read_bytes()).hexdigest()==CAPTURE)
        live=run(*D,'exec','alegria-neon-managed-preprod-capture','/usr/local/bin/node','-e',
            'console.log(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/capture.mjs")).digest("hex"))')
        need(live==CAPTURE and re.fullmatch(r'[a-f0-9]{64}',s['providerProof']))
        cap=hashlib.sha256((CAPTURE+s['providerProof']).encode()).hexdigest()
        print('Preflight: exact two domain-policy images, signed callback, and seed evidence read.',flush=True)
        mount=('--mount','type=bind,src='+str(ROOT/'managed-state.cjs')+',dst=/app/managed-state.cjs,readonly')
        pending={'result':'verified-managed-seed','ledger':LEDGER,'accounts':140,'subjectLinks':140,'rolelessSignupCount':0,'signupSqlOpen':False}
        need(job(m,'migration.env','/app/managed-state.cjs','complete',SEED_SOURCE,LEDGER,extra=mount,probe=True)==pending)
        intent={**expected,'source':SOURCE,'seedSource':SEED_SOURCE,'images':{'runtime':r,'migration':m},'providerProof':cap,'rootSeedReceiptSha256':hashlib.sha256((ROOT/'seed.complete.json').read_bytes()).hexdigest(),'port':PORT,'at':int(time.time())}
        write(ROOT/'candidate.intent.json',intent)
        extra=('--name','alegria-managed-preprod-signup-acl-once','-e','OVH_AUTH_SOURCE_COMMIT='+SOURCE,
            '-e','OVH_AUTH_INITIAL_LEDGER_SHA256='+LEDGER,'-e','OVH_AUTH_BUILD_MANIFEST='+m.split('@')[1],
            '-e','OVH_AUTH_RUNTIME_MANIFEST='+r.split('@')[1],'-e','OVH_AUTH_CAPTURE_PROOF_SHA256='+cap,'-e','OVH_AUTH_MANAGED_SEED_SOURCE_COMMIT='+SEED_SOURCE,
            '-e','OVH_AUTH_SIGNUP_POLICY=capture-domain')
        grant=job(m,'migration.env','/app/scripts/ovh-persistent-step.cjs','activate-seeded-test-signup',extra=extra,t=70)
        need(grant=={'mode':'activate-seeded-test-signup','source':SOURCE,'providerProof':cap,'ledger':LEDGER,'roster':140,
            'migrationManifest':m.split('@')[1],'runtimeManifest':r.split('@')[1],'application':'alegria','environment':'preproduction','sql':'committed','signupPolicy':'capture-domain','seedSource':SEED_SOURCE})
        need(job(m,'migration.env','/app/managed-state.cjs','activated',SEED_SOURCE,LEDGER,extra=mount,probe=True)=={**pending,'signupSqlOpen':True})
        print('ACL: existing seed preserved, and narrow whole-domain signup grant verified independently.',flush=True)
        compose=['/usr/bin/docker','--host','unix:///var/run/docker.sock','compose','--project-name',NAME,'--env-file','/dev/null',
            '--file',str(ROOT/'candidate-compose.yml')]
        env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C','ALEGRIA_RUNTIME_IMAGE':r,
            'ALEGRIA_CANDIDATE_ORIGIN':ORIGIN,'ALEGRIA_RUNTIME_ENV_FILE':str(ROOT/'runtime.env'),'ALEGRIA_SLOT_PORT':str(PORT)}
        result=subprocess.run([*compose,'up','-d','--no-build','--pull','never','--wait','--wait-timeout','115'],env=env,capture_output=True,check=True,timeout=135)
        need(not result.returncode)
        cid=run(*D,'ps','--filter','label=com.docker.compose.project='+NAME,'--quiet')
        need(re.fullmatch(r'[a-f0-9]{12,64}',cid))
        bindings=json.loads(run(*D,'inspect','--format','{{json .NetworkSettings.Ports}}',cid))
        need(bindings=={'3000/tcp':[{'HostIp':'127.0.0.1','HostPort':str(PORT)}]})
        live_checks()
        need(hashlib.sha256(pathlib.Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()==CADDY_HASH)
        proof={**intent,'result':'candidate-local-healthy','source_sha':SOURCE,'stage_completed':True,'originCount':3,'signupSqlOpen':True,'edgeChanged':False,
            'authenticatedEndToEndStillRequired':True}
        write(ROOT/'candidate.complete.json',proof)
        print(json.dumps(proof))


if __name__=='__main__':
    try:
        main()
    except (RuntimeError,ValueError,KeyError,TypeError,http.client.HTTPException,subprocess.SubprocessError,OSError):
        raise SystemExit('Private runtime or signup ACL not confirmed. Reconcile protected journal/SQL/container state before restarting. The public edge was not changed.') from None
