"""Read only a bounded request-time window. Emit no form data or identities."""
import collections,datetime,hashlib,json,os,pathlib,re,subprocess
UTC=datetime.timezone.utc; start=datetime.datetime(2026,12,26,15,37,tzinfo=UTC); end=datetime.datetime(2026,12,26,15,45,tzinfo=UTC)
D=['/usr/bin/docker','--host','unix:///var/run/docker.sock']; hosts={'test-intranet.alegria2027.fr','test-m.alegria2027.fr','test-site.alegria2027.fr'}
paths={'/api/users/admin/volunteers':'volunteer','/api/auth/login':'login','/api/users/me':'identity','/api/auth/logout':'logout'}
assert os.getuid()==0
cfg=pathlib.Path('/etc/caddy/Caddyfile').read_bytes(); scopes={}; acc=collections.Counter(); err=collections.Counter(); names={};
def read(cmd):
 p=subprocess.run(cmd,capture_output=True,timeout=18);return p.returncode,p.stdout[-4194304:]+b'\n'+p.stderr[-4194304:]
def scan(raw,channel):
 for l in raw.splitlines():
  try:o=json.loads(l)
  except Exception:continue
  if not isinstance(o,dict):continue
  if 'MESSAGE' in o:
   try:o=json.loads(o['MESSAGE'])
   except Exception:continue
  if not isinstance(o,dict) or type(o.get('ts')) not in (int,float) or not (start.timestamp()<=o['ts']<end.timestamp()):continue
  req=o.get('request',{});
  if not isinstance(req,dict) or str(req.get('host','')).split(':')[0] not in hosts:continue
  uri=str(req.get('uri','')).partition('?')[0]; key=paths.get(uri)
  if not key:continue
  status=o.get('status'); meth=req.get('method')
  if type(status) is int and meth in ('GET','POST','OPTIONS') and 100<=status<=599:
   minute=datetime.datetime.fromtimestamp(o['ts'],UTC).strftime('%H:%M');acc[channel,minute,key,meth,status]+=1
for h in sorted(hosts):
 token=h.encode()+b' {\n';block=cfg.split(token,1)[1].split(b'\n}\n',1)[0] if cfg.count(token)==1 else b''
 scopes[h]={'candidate':b'127.0.0.1:18089' in block,'accessLogConfigured':bool(re.search(rb'(?m)^\s*log(?:\s|$)',block))}
_,raw=read(['/usr/bin/journalctl','-u','caddy.service','--since','2026-12-26 15:37:00 UTC','--until','2026-12-26 15:45:00 UTC','-n','1400','-o','json','--no-pager']);scan(raw,'caddy-journal')
logs=pathlib.Path('/var/log/caddy');seen=0
if logs.is_dir():
 for f in list(logs.iterdir())[:25]:
  if f.is_symlink() or not f.is_file() or not re.fullmatch(r'[A-Za-z0-9_.-]{1,80}\.log(?:\.1)?',f.name):continue
  try:
   with f.open('rb') as stream:stream.seek(max(0,f.stat().st_size-4194304));scan(stream.read(4194304),'caddy-file');seen+=1
  except OSError:pass
for name in ('alegria-managed-volunteer-v1-api-1','alegria-managed-volunteer-v1-volunteer-broker-1','alegria-managed-neon-preprod-candidate-api-1'):
 rc,raw=read([*D,'logs','--timestamps','--since','2026-12-26T15:37:00Z','--until','2026-12-26T15:45:00Z','--tail','1400',name]); names[name]={'available':rc==0,'lines':len(raw.strip().splitlines()) if rc==0 else 0}
 if rc==0:
  for l in raw.splitlines():
   if b'2026-12-26T15:' not in l[:28]:continue
   for k,p in {'authFailures':rb'\b(UnauthorizedException|ForbiddenException|invalid token)\b','businessConflict':rb'\b(ConflictException|DUPLICATE|23505)\b','validationFailure':rb'\b(BadRequestException|VALIDATION_ERROR)\b','serviceFailure':rb'\b(ExceptionsHandler|ServiceUnavailableException|ECONNREFUSED|ECONNRESET)\b','providerFailure':rb'\b(NEON_AUTH_DOWN|PROVIDER_REJECTED|PROVIDER_UNAVAILABLE)\b','volunteerApi':rb'/api/users/admin/volunteers\b'}.items():
    if re.search(p,l,re.I):err[name,k]+=1
print(json.dumps({'utc':'15:37–15:45','edgeMatchesVolunteer':hashlib.sha256(cfg).hexdigest()=='1bc267688a72e014b3cd713e5ec273ce40e6f45c31f5df98de553d5d2567aa1b','vhosts':scopes,'caddyFilesRead':seen,'requests':[{'source':a,'utcMinute':t,'kind':k,'method':m,'status':s,'count':n} for (a,t,k,m,s),n in sorted(acc.items())],'containers':names,'appSignals':[{'container':k,'category':cat,'count':n} for (k,cat),n in sorted(err.items())]},ensure_ascii=True))
