#!/usr/bin/python3
import hashlib,json,os,re,stat,subprocess
from pathlib import Path
assert os.geteuid()==0
root=Path('/opt/alegria-production-neon'); cycle=root/'release-cycle'; caddy=Path('/etc/caddy/Caddyfile'); fragment=caddy.parent/'alegria-production-neon.caddy'; launch=Path('/usr/local/sbin/alegria-production-release')
def call(*cmd,limit=12):
    try:
        p=subprocess.run(cmd,capture_output=True,check=False,timeout=limit,text=True)
        return p.returncode,p.stdout
    except (OSError,subprocess.TimeoutExpired): return 98,''
def meta(path):
    try:
        s=path.lstat()
        return [s.st_uid,s.st_gid,format(stat.S_IMODE(s.st_mode),'o'), 'file' if stat.S_ISREG(s.st_mode) else 'directory' if stat.S_ISDIR(s.st_mode) else 'other']
    except OSError: return None
def read(path):
    m=meta(path)
    return path.read_text() if m and m[0]==0 and m[-1]=='file' and path.stat().st_size<1000000 else ''
def parse(res):
    try: return json.loads(res[1]) if not res[0] else {}
    except (ValueError,TypeError): return {}
def hosts(obj):
    out=[]
    for s in obj.get('apps',{}).get('http',{}).get('servers',{}).values():
        for r in s.get('routes',[]):
            for match in r.get('match',[]): out.extend(x for x in match.get('host',[]) if re.fullmatch(r'(?:test-)?(?:cloud|mailpit|visio|intranet|site|m)\.alegria2027\.fr',x))
    return sorted(out)
caddy_text=read(caddy)
adapt=call('/usr/bin/caddy','adapt','--config',str(caddy),'--adapter','caddyfile')
parsed=parse(adapt)
admin=parse(call('/usr/bin/curl','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:2019/config/'))
state=read(cycle/'state.json'); edge=read(fragment)
ports={str(p):[l.split()[3] for l in call('/usr/bin/ss','-Hltn',f'sport = :{p}')[1].splitlines()] for p in (18081,18086,18090,18091)}
health=parse(call('/usr/bin/curl','--noproxy','*','-fsS','--max-time','8','http://127.0.0.1:18090/health'))
container=call('/usr/bin/docker','ps','--filter','label=com.docker.compose.project=alegria-production-neon','--filter','label=com.docker.compose.service=api','--format','{{.Names}}')[1].splitlines()
fpr=call('/usr/bin/ssh-keygen','-lf','/var/lib/alegria-release/.ssh/authorized_keys')[1]
try:s=json.loads(state); active=s.get('active'); active=active if active in ('a','b',None) else 'unexpected'; state_ready=True
except ValueError: active=None; state_ready=False
source={}
for label,path in {'base':caddy,'fragment':fragment,'cycle':cycle,'launcher':launch,'account_home':Path('/var/lib/alegria-release'),'authorized_key':Path('/var/lib/alegria-release/.ssh/authorized_keys'),'sudo_rule':Path('/etc/sudoers.d/alegria-neon-release-cycle'),'state':cycle/'state.json','compose_a':cycle/'compose-a.json','edge_journal':cycle/'edge-in-progress.json','prepare_journal':cycle/'prepare-in-progress.json','edge_lock':Path('/run/alegria-edge-update.lock'),'transport_lock':root/'.transport-lock'}.items():source[label]=meta(path)
print('ALEGRIA_BROKER_READONLY '+json.dumps(dict(bindings=ports,health_ok=health.get('status')=='ok' and health.get('database')=='up',prod_environment=health.get('environment')=='production',base_hash=hashlib.sha256(caddy_text.encode()).hexdigest() if caddy_text else None,adapt=adapt[0],adapt_hosts=hosts(parsed),live_config_available=bool(admin),live_hosts=hosts(admin),broker_import_lines=caddy_text.splitlines().count(f'import {fragment}'),dark_fragment_exact=edge=='# Alegria production Neon: no public routes\n',account_exists=call('/usr/bin/getent','passwd','alegria-release')[0]==0,expected_key_fingerprint='SHA256:tS2qKr4rGGo15u5WKkIw5fDO9t7TDxGPy2kh1J4pEfI' in fpr,files=source,slot_a_compose_api_count=len(container),systemd_caddy_active=call('/usr/bin/systemctl','is-active','--quiet','caddy.service')[0]==0,state_ready=state_ready,active=active),sort_keys=True))
