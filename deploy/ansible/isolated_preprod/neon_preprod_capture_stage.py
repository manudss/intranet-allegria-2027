#!/usr/bin/env python3
import fcntl, hashlib, json, os, pathlib, stat, subprocess, tempfile, time

CFG=pathlib.Path('/etc/caddy/Caddyfile')
BASE='7796aebde73392ca1d05ada254366d779b7f0d3fb0a35eb7c78ed18656ec9b05'
HOST='test-intranet.alegria2027.fr'
PATH='/_alegria-neon-preprod-verification'
NAME='alegria-neon-managed-preprod-capture'
IMAGE='ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:9eb5c7d2627023b7738e598e0a7881e3200e5a2808edec3418f5ac05c835f821'
SCRIPT=pathlib.Path('/opt/alegria-neon-managed-preprod-capture/capture.mjs')
DOCKER=('/usr/bin/docker','--host','unix:///var/run/docker.sock')

def need(value):
    if not value: raise RuntimeError('protected precondition was not established')

def digest(raw): return hashlib.sha256(raw).hexdigest()

def edge(before):
    start=(HOST+' {\n').encode(); old=b'\treverse_proxy 127.0.0.1:18081\n'
    need(before.count(start)==1 and PATH.encode() not in before and before.count(old)==3)
    prefix,body=before.split(start,1)
    block,suffix=body.split(b'\n}\n',1)
    need(block.count(old.rstrip())==1 and b'18087' not in block)
    matcher=(f'\t@neon_preprod_capture {{\n\t\tmethod POST\n\t\tpath {PATH}\n\t}}\n'
             '\treverse_proxy @neon_preprod_capture 127.0.0.1:18088\n').encode()
    return prefix+start+block.replace(old.rstrip(),matcher+old.rstrip(),1)+b'\n}\n'+suffix

def call(*args, seconds=20, check=True):
    r=subprocess.run(args, check=check, capture_output=True, text=True, timeout=seconds,
                     env={'LANG':'C','PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root'})
    return r.stdout if check else r

def replace(raw, mode, uid, gid):
    fd,name=tempfile.mkstemp(prefix='.alegria-capture-',dir=CFG.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(raw);f.flush();os.fsync(f.fileno());os.fchmod(f.fileno(),mode);os.fchown(f.fileno(),uid,gid)
        call('/usr/bin/caddy','validate','--config',name,'--adapter','caddyfile')
        os.replace(name,CFG)
        directory=os.open(CFG.parent,os.O_RDONLY)
        try: os.fsync(directory)
        finally: os.close(directory)
    finally: pathlib.Path(name).unlink(missing_ok=True)

def probe(public=False):
    common=['/usr/bin/curl','--silent','--max-time','4','--output','/dev/null','--write-out','%{http_code}',
            '--request','POST','--header','Content-Type: application/json','--data','{}']
    url='http://127.0.0.1:18088'+PATH
    if public:
        common+=['--resolve',HOST+':443:127.0.0.1'];url='https://'+HOST+PATH
    return call(*common,url,check=False).stdout=='401'

def main():
    need(os.geteuid()==0 and SCRIPT.is_file() and not SCRIPT.is_symlink() and SCRIPT.stat().st_uid==0)
    with open('/run/alegria-edge-update.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        meta=CFG.lstat(); need(stat.S_ISREG(meta.st_mode) and meta.st_uid==0 and not meta.st_mode&0o022)
        before=CFG.read_bytes(); need(digest(before)==BASE)
        output=edge(before); created=False; changed=False
        need('18088' not in {i.split()[3].rsplit(':',1)[-1] for i in call('/usr/bin/ss','-H','-ltn').splitlines()})
        need(not call(*DOCKER,'ps','--all','--filter','name=^/'+NAME+'$','--quiet').strip())
        options=(stat.S_IMODE(meta.st_mode),meta.st_uid,meta.st_gid)
        try:
            call(*DOCKER,'pull',IMAGE,seconds=170)
            call(*DOCKER,'run','--detach','--restart','unless-stopped','--name',NAME,'--network','host','--label','alegria.scope=managed-preprod-capture-v1',
                 '--read-only','--user','10588:10588','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','128m','--pids-limit','24','--cpus','0.20',
                 '--no-healthcheck','--log-opt','max-size=1m','--log-opt','max-file=1','--mount','type=bind,src='+str(SCRIPT)+',dst=/capture.mjs,readonly',
                 '--entrypoint','/usr/local/bin/node',IMAGE,'/capture.mjs')
            created=True
            for _ in range(15):
                if probe(): break
                time.sleep(.25)
            else: raise RuntimeError('local signed handler not ready')
            bindings=[i.split()[3] for i in call('/usr/bin/ss','-H','-ltn').splitlines() if i.split()[3].rsplit(':',1)[-1]=='18088']
            need(bindings==['127.0.0.1:18088'])
            changed=True;replace(output,*options);call('/usr/bin/systemctl','reload','caddy.service')
            need(probe(public=True) and digest(CFG.read_bytes())==digest(output))
            print(json.dumps({'capture':'signed HTTPS route listening','caddy_before':BASE,'caddy_after':digest(output),
                'upstreams_preserved':True,'mail_sent':False,'tls_probe':'unsigned request declined'}))
        except BaseException:
            if changed:
                replace(before,*options);call('/usr/bin/systemctl','reload','caddy.service')
            if created: call(*DOCKER,'rm','--force',NAME)
            raise

if __name__=='__main__':
    try: main()
    except (ValueError,RuntimeError,OSError,subprocess.SubprocessError):
        raise SystemExit('Capture install refused or rolled back. Reconcile exact edge state before retry.') from None
