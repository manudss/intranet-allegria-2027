#!/usr/bin/env python3
import base64,fcntl,hashlib,json,os,pathlib,re,stat,subprocess,tempfile,time,sys
ROOT=pathlib.Path('/opt/alegria-managed-neon-preprod')
KEY=ROOT/'transport.pem'
PUB='2449488bb2b5e16d7b0b42f722f35060880cb8bf46f4c4c36eec2f8ff10f2639'
P='snowy-voice-57938263'; B='br-shy-tooth-bhi2mm60'; E='ep-falling-boat-bhax47ko'; D='allegria_auth_preprod'
HOST='.c-10.eu-central-1.aws.neon.tech'; ORIGIN='https://test-intranet.alegria2027.fr'; DOMAIN='test.alegria2027.fr'; R='alegria_auth_preprod_api'; M='alegria_auth_preprod_migrate'
SRC='fc0adafcefd9478ea9643a44ade23564510869bb'; RUN='51951023651'

def need(c):
    if not c: raise ValueError('protected transport input refused')

def canonical(p,mode,kind):
    s=p.lstat();need(kind(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==mode)

def openssl(*args,data=None):
    return subprocess.run(['/usr/bin/openssl',*args],input=data,capture_output=True,timeout=8,check=True).stdout

def digest(b):return hashlib.sha256(b).hexdigest()

def env(vals):return ''.join(f'{k}={v}\n' for k,v in vals.items()).encode('ascii')

def atomic(dst,data):
    fn,tmp=tempfile.mkstemp(prefix='.managed-env-',dir=ROOT)
    try:
        with os.fdopen(fn,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        os.link(tmp,dst,follow_symlinks=False)
    finally:os.unlink(tmp)

def main():
    os.umask(0o077);need(os.geteuid()==0 and len(sys.argv)==3)
    canonical(ROOT,0o700,stat.S_ISDIR);canonical(KEY,0o600,stat.S_ISREG)
    fd=os.open(ROOT/'.transport.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:
        fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        need(all(not (ROOT/n).exists() and not (ROOT/n).is_symlink() for n in ('runtime.env','migration.env','seed.env','transport.json')))
        envelope=base64.b64decode(pathlib.Path(sys.argv[1]).read_bytes().strip(),validate=True)
        proof=json.loads(pathlib.Path(sys.argv[2]).read_bytes())
        need(proof=={'environment':'managed-preprod','database':D,'branch':B,'endpoint':E,'transportSha256':PUB,
            'ciphertextSha256':digest(envelope),'source':SRC,'run':RUN,'catalog':'marker-only','roles':'distinct-no-membership-no-elevated-attributes'})
        need(len(envelope)==384 and digest(openssl('pkey','-in',str(KEY),'-pubout','-outform','DER'))==PUB)
        label='alegria-managed-preprod-roles-v1'.encode().hex()
        version,p,b,e,d,stamp,pm,pr=openssl('pkeyutl','-decrypt','-inkey',str(KEY),'-pkeyopt','rsa_padding_mode:oaep','-pkeyopt','rsa_oaep_md:sha256',
          '-pkeyopt','rsa_mgf1_md:sha256','-pkeyopt','rsa_oaep_label:'+label,data=envelope).decode('ascii').split('\t')
        need((version,p,b,e,d)==('v1',P,B,E,D) and re.fullmatch(r'[0-9]{10}',stamp) and 0<=int(time.time())-int(stamp)<=86300)
        need(pm!=pr and all(re.fullmatch(r'[a-f0-9]{48}',x) for x in (pm,pr)))
        runtime={'DATABASE_URL':f'postgresql://{R}:{pr}@{E}-pooler{HOST}/{D}?sslmode=verify-full','OVH_AUTH_TARGET_BRANCH':B,
            'OVH_AUTH_TARGET_ENDPOINT':E,'OVH_AUTH_TARGET_DATABASE':D,'OVH_AUTH_TARGET_ORIGIN':ORIGIN,
            'OVH_AUTH_TARGET_RUNTIME_ROLE':R,'OVH_AUTH_TARGET_MIGRATION_ROLE':M,'OVH_AUTH_TARGET_CAPTURE_DOMAIN':DOMAIN,
            'NEON_AUTH_BASE_URL':f'https://{E}.neonauth{HOST}/{D}/auth','NEON_AUTH_APP_ORIGIN':ORIGIN,
            'ALEGRIA_PREPROD_STRICT_DB':'true','NEON_AUTH_DURABLE_CANARY':'true','FAMILY_MAIL_PROVIDER':'disabled',
            'PREPROD_DISABLE_EXTERNAL_MAP_SERVICES':'true','NODE_ENV':'production'}
        migration={**runtime,'NEON_AUTH_SEED_TARGET':'durable-ovh-preprod','DATABASE_URL_DIRECT':f'postgresql://{M}:{pm}@{E}{HOST}/{D}?sslmode=verify-full'}
        atomic(ROOT/'runtime.env',env(runtime));atomic(ROOT/'migration.env',env(migration))
        atomic(ROOT/'transport.json',(json.dumps(proof,sort_keys=True)+'\n').encode())
        os.unlink(KEY)
        fs=os.open(ROOT,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(fs)
        finally:os.close(fs)
        print('Dedicated role credentials installed privately. One-use key retired. No SQL or app start.')
    finally:os.close(fd)

if __name__=='__main__':
    try:main()
    except (ValueError,OSError,subprocess.SubprocessError,KeyError):raise SystemExit('Private environment install not confirmed; reconcile, do not retry.') from None
