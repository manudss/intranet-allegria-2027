#!/usr/bin/env python3
"""Candidate-only managed volunteer verification. Does not have a public route write path."""
import base64
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
from urllib.parse import urlencode

from neon_managed_bootstrap import BRANCH, DB, D, ENDPOINT, ROOT, image, job, need, protected, run, write
from neon_managed_candidate_smoke import json_body, mail, req, session

PORT=18089
CADDY='88725b7664e2dac0e936b42f3d11e944619f4ffc1dd10af032ee53ba47d7aeba'
SOURCE='4af75c2f4582036494de6a3094e4d345c4f6d732'
CI='51964353751'
BASE_LEDGER='0d03998b7bbc04457dfa87f7f7ef7ac3846a12251a5cdd54575d3f0fdc1f197e'
MIGRATION={'name':'OvhManagedVolunteerAccounts1792130000000','timestamp':'1792130000000'}
HOSTS={'test-intranet.alegria2027.fr':'/','test-m.alegria2027.fr':'/m/','test-site.alegria2027.fr':'/site/'}
WORK=ROOT/'volunteer-v1'
AUTH='service-benevoles-2612@test.alegria2027.fr'
DB_ROLE='alegria_auth_preprod_volunteer'
VOLUNTEER='volontaire.recette.2612-7mr2@test.alegria2027.fr'
ROLELESS='validation.complete.2612-r92u@test.alegria2027.fr'
ADMIN='admin@test.alegria2027.fr'


def sha(raw):return hashlib.sha256(raw).hexdigest()
def edge():return sha(Path('/etc/caddy/Caddyfile').read_bytes())==CADDY

def call(host,path,body=None,cookie=None):
    headers={'Host':host,'Accept-Encoding':'identity','X-Forwarded-Proto':'https','Cache-Control':'no-store'}
    if cookie:headers['Cookie']=cookie
    if body is not None:headers.update({'Origin':'https://'+host,'Content-Type':'application/json'})
    return req(http.client.HTTPConnection('127.0.0.1',PORT,timeout=32),'POST' if body is not None else 'GET',path,
      headers,json.dumps(body).encode() if body is not None else None)


def decrypt(fingerprint, encoded):
    key=WORK/'transfer.pem';protected(key,0o600,stat.S_ISREG)
    encoded=encoded.strip();need(len(encoded)==512)
    cipher=base64.b64decode(encoded,validate=True);need(len(cipher)==384)
    def ossl(*parts,body=None):return subprocess.run(['/usr/bin/openssl',*parts],input=body,capture_output=True,check=True,timeout=12).stdout
    pub=ossl('pkey','-in',str(key),'-pubout','-outform','DER');need(sha(pub)==fingerprint)
    clear=ossl('pkeyutl','-decrypt','-inkey',str(key),'-pkeyopt','rsa_padding_mode:oaep',
       '-pkeyopt','rsa_oaep_md:sha256','-pkeyopt','rsa_mgf1_md:sha256',
       '-pkeyopt','rsa_oaep_label:'+b'alegria-managed-volunteer-stage-v1'.hex(),body=cipher)
    ver,ts,op,db,demo,mail_secret=clear.decode('ascii').split('\t')
    need(ver=='v1' and ts.isdecimal() and -60<=int(time.time())-int(ts)<=2400 and
         all(re.fullmatch(r'[a-zA-Z0-9]{32,128}',x) for x in (op,db,demo)) and re.fullmatch(r'[!-~]{12,128}',mail_secret))
    return key,op,db,demo,mail_secret


def assert_login(host,email,password,roles,exact=True):
    res=call(host,'/api/auth/login',{'email':email,'password':password});need(res[0] in (200,201)); ck=session(res)
    got=call(host,'/api/users/me',cookie=ck);need(got[0]==200)
    me=json_body(got);need(me['email']==email and (set(me['roles'])==roles if exact else roles<=set(me['roles'])) and type(me['id']) is int)
    return ck,me['id']


def private_proof(demo,mp):
    for host,base in HOSTS.items():
        need(call(host,'/health')[0]==200)
        page=call(host,base);need(page[0]==200 and ('<base href="'+base+'"').encode() in page[2]);
        ck,_=assert_login(host,ADMIN,demo,{'ADMIN'},exact=False)
        need(call(host,'/api/auth/logout',{},ck)[0] in (200,201,204))
    host=next(iter(HOSTS));route='/api/users/admin/volunteers'
    need(call(host,'/api/auth/test-account')[0]==200)
    ck,_=assert_login(host,ROLELESS,demo,set())
    payload={'firstName':'Bénévole','lastName':'Fictif recette','email':VOLUNTEER,'phone':None,'createAccount':True}
    try: need(call(host,route,payload,ck)[0]==403)
    finally:need(call(host,'/api/auth/logout',{},ck)[0] in (200,201,204))
    search=lambda: mail('/api/v1/search?'+urlencode({'query':'to:'+VOLUNTEER}),mp)['messages']
    need(search()==[])
    ck,_=assert_login(host,ADMIN,demo,{'ADMIN'},exact=False)
    try:
        no_account=call(host,route,{**payload,'lastName':'Fiche fictive seule','email':'','createAccount':False},ck)
        need(no_account[0]==201); data=json_body(no_account)
        need(type(data['volunteerId']) is int and data['userId'] is None and data['provisionalPassword'] is None)
        with_account=call(host,route,payload,ck);need(with_account[0]==201)
        result=json_body(with_account);need(type(result['volunteerId']) is int and type(result['userId']) is int and
          type(result['provisionalPassword']) is str and len(result['provisionalPassword'])>=24)
        need(call(host,route,payload,ck)[0]==409)
    finally:need(call(host,'/api/auth/logout',{},ck)[0] in (200,201,204))
    candidate_ck,actual=assert_login(host,VOLUNTEER,result['provisionalPassword'],{'ANIMATOR'})
    try:
        need(actual==result['userId'])
        need(call(host,route,payload,candidate_ck)[0]==403)
        need(call(host,'/api/users/admin/people',cookie=candidate_ck)[0]==403)
    finally:need(call(host,'/api/auth/logout',{},candidate_ck)[0] in (200,201,204))
    need(call(host,'/api/users/me',cookie=candidate_ck)[0]==401)
    need(search()==[] and edge())


def main():
    os.umask(0o077);need(os.geteuid()==0 and len(sys.argv)==4)
    protected(WORK,0o700,stat.S_ISDIR)
    for name in ('runtime.env','migration.env','edge.complete.json','candidate.complete.json'):protected(ROOT/name,0o600,stat.S_ISREG)
    for name in ('secret.b64','receipt.json','compose.yml','ledger.cjs'):protected(WORK/name,0o600,stat.S_ISREG)
    with os.fdopen(os.open(ROOT/'.deploy.lock',os.O_RDWR|os.O_NOFOLLOW),'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(edge() and all(not os.path.lexists(WORK/p) for p in ('intent.json','complete.json','broker.env','socket')))
        need(not any(l.split()[3].rsplit(':',1)[-1]==str(PORT) for l in run('/usr/bin/ss','-H','-ltn').splitlines()))
        receipt=json.loads((WORK/'receipt.json').read_bytes());need(receipt['schema']=='alegria-managed-otp-candidate-v1' and
          receipt['source']==SOURCE and receipt['ci']==CI and receipt['run']==sys.argv[1] and set(receipt['images'])=={'runtime','migration'})
        r=image(receipt['images']['runtime']);m=image(receipt['images']['migration']);need(r!=m)
        for component,ref in (('runtime',r),('migration',m)):
            run(*D,'pull','--platform','linux/amd64',ref,t=385)
            fmt='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.title"}} {{json .RepoDigests}}'
            i,plat,rev,title,ds=run(*D,'image','inspect','--format',fmt,ref).split(' ',4)
            need(plat=='linux/amd64' and rev==SOURCE and title=='alegria-ovh-durable-'+component and ref in json.loads(ds) and
                i in (receipt['images'][component]['config_digest'],receipt['images'][component]['manifest_digest']))
        ls=('--mount','type=bind,src='+str(WORK/'ledger.cjs')+',dst=/app/volunteer-ledger.cjs,readonly')
        # The helper runs as node, so copy it into the root directory with only immutable public source data.
        os.chmod(WORK/'ledger.cjs',0o644)
        before=job(m,'migration.env','/app/volunteer-ledger.cjs',BASE_LEDGER,'before',extra=ls,probe=True,t=30)
        need(before['ledger']==BASE_LEDGER and before['seeded']==140 and before['pending']==[MIGRATION] and before['target']=='dedicated-verified')
        key,op,db,demo,mp=decrypt(sys.argv[2],(WORK/'secret.b64').read_bytes());need(sys.argv[3]==sha((WORK/'compose.yml').read_bytes()))
        intent={'source':SOURCE,'port':PORT,'ledgerBefore':BASE_LEDGER,'ledgerAfter':before['after'],'edgeBefore':CADDY,'at':int(time.time())}
        write(WORK/'intent.json',intent);key.unlink();(WORK/'secret.b64').unlink()
        with os.fdopen(os.open(WORK/'broker.env',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'w') as f:
            f.write('OVH_VOLUNTEER_PROVIDER_USER='+AUTH+'\nOVH_VOLUNTEER_PROVIDER_SECRET='+op+'\n')
            f.write('OVH_VOLUNTEER_DATABASE_URL=postgresql://'+DB_ROLE+':'+db+'@'+ENDPOINT+'-pooler.c-10.eu-central-1.aws.neon.tech/'+DB+'?sslmode=verify-full\n')
            f.flush();os.fsync(f.fileno())
        plan={'source':SOURCE,'ledgerBefore':BASE_LEDGER,'ledgerAfter':before['after'],'migrations':[MIGRATION]}
        pinned=('--name','alegria-managed-volunteer-additive-v1','-e','OVH_AUTH_SOURCE_COMMIT='+SOURCE,
          '-e','OVH_AUTH_BUILD_MANIFEST='+m.split('@')[1],'-e','OVH_AUTH_RUNTIME_MANIFEST='+r.split('@')[1],
          '-e','OVH_AUTH_ADDITIVE_PROFILE=managed-auth-v1','-e','OVH_AUTH_REVIEWED_ADDITIVE_PLAN='+json.dumps(plan,separators=(',',':')))
        committed=job(m,'migration.env','/app/scripts/ovh-persistent-step.cjs','additive',extra=pinned,t=75)
        need(committed=={'mode':'additive','source':SOURCE,'ledgerBefore':BASE_LEDGER,'ledgerAfter':before['after'],'migrationsApplied':1,
            'seedRun':False,'migrationManifest':m.split('@')[1],'runtimeManifest':r.split('@')[1],
            'application':'alegria','environment':'preproduction','sql':'committed'})
        after=job(m,'migration.env','/app/volunteer-ledger.cjs',BASE_LEDGER,'after',extra=ls,probe=True,t=30)
        need(after['ledger']==before['after'] and after['seeded']==140 and after['roster']==before['roster'] and after['pending']==[] and edge())
        directory=WORK/'socket';directory.mkdir(mode=0o750);os.chown(directory,1000,1000)
        env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C','ALEGRIA_RUNTIME_IMAGE':r,
            'ALEGRIA_RUNTIME_ENV_FILE':str(ROOT/'runtime.env'),'ALEGRIA_SLOT_PORT':str(PORT),
            'ALEGRIA_VOLUNTEER_SOCKET_DIR':str(directory),'ALEGRIA_VOLUNTEER_ENV_FILE':str(WORK/'broker.env')}
        subprocess.run([*D,'compose','--project-name','alegria-managed-volunteer-v1','--env-file','/dev/null','--file',str(WORK/'compose.yml'),
            'up','-d','--no-build','--pull','never','--wait','--wait-timeout','120'],env=env,capture_output=True,check=True,timeout=145)
        private_proof(demo,mp)
        proof={**intent,'result':'volunteer-private-first-login-verified','migrationsApplied':1,'seedRun':False,'seededRetained':140,
          'profileWithoutAccount':True,'profileWithAccount':True,'firstLoginRole':'ANIMATOR','noEmail':True,'edgeChanged':False}
        write(WORK/'complete.json',proof);print(json.dumps(proof))


if __name__=='__main__':
    try:main()
    except (RuntimeError,ValueError,KeyError,TypeError,http.client.HTTPException,subprocess.SubprocessError,OSError):
        raise SystemExit('Private volunteer candidate not confirmed. Reconcile the installed ledger, broker and one-use journal before any retry. The public edge was not changed.') from None
