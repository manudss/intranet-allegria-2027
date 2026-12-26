import hashlib,json,os,pathlib,re,subprocess,sys
sys.path.insert(0,'/opt/alegria-managed-neon-preprod')
from neon_managed_bootstrap import D,ROOT,job
root=ROOT/'volunteer-v1'
edge=hashlib.sha256(pathlib.Path('/etc/caddy/Caddyfile').read_bytes()).hexdigest()
assert os.geteuid()==0 and root.is_dir()
assert edge=='88725b7664e2dac0e936b42f3d11e944619f4ffc1dd10af032ee53ba47d7aeba'
def quiet(cmd,timeout=20):
    r=subprocess.run(cmd,timeout=timeout,capture_output=True,text=True,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','HOME':'/root','LANG':'C'});return r.returncode,r.stdout.strip()
proof={'publicEdgeUnchanged':True,'files':{n:os.path.lexists(root/n) for n in ('transfer.pem','secret.b64','intent.json','complete.json','broker.env','socket/provision.sock')}}
proof['manifests']={}
receipt=json.loads((root/'receipt.json').read_text())
for component in ('runtime','migration'):
    d=receipt['images'][component]; ref=d['ref']; assert re.fullmatch(r'ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:[a-f0-9]{64}',ref)
    rc,v=quiet([*D,'image','inspect','--format','{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.title"}} {{json .RepoDigests}}',ref]);
    info={'present':rc==0}
    if rc==0:
        i,plat,rev,title,ds=v.split(' ',4);info.update(platform=plat=='linux/amd64',revision=rev==receipt['source'],title=title=='alegria-ovh-durable-'+component,ref=ref in json.loads(ds),config=i in (d['config_digest'],d['manifest_digest']))
    proof['manifests'][component]=info
rc,v=quiet([*D,'ps','-a','--filter','label=com.docker.compose.project=alegria-managed-volunteer-v1','--format','{{.Names}}|{{.State}}|{{.Status}}'])
proof['containers'] = [{'name':f[0],'state':f[1],'health':next((h for h in ('unhealthy','healthy','starting') if h in f[2]),'none')} for line in v.splitlines() if (f:=line.split('|')) and len(f)==3 and re.fullmatch('alegria-managed-volunteer-v1-(api|volunteer-broker)-1',f[0])]
rc,v=quiet(['/usr/bin/ss','-H','-ltn']);proof['slotsListening']={str(port):any(line.split()[3].endswith(':'+str(port)) for line in v.splitlines()) for port in (18081,18086,18087,18089)}
proof['ledger']={}
if proof['manifests']['migration']['present']:
    ref=receipt['images']['migration']['ref']; vol=('--mount','type=bind,src='+str(root/'ledger.cjs')+',dst=/app/volunteer-ledger.cjs,readonly')
    for phase in ('before','after'):
        try:
            p=job(ref,'migration.env','/app/volunteer-ledger.cjs','0d03998b7bbc04457dfa87f7f7ef7ac3846a12251a5cdd54575d3f0fdc1f197e',phase,extra=vol,probe=True,t=28)
            proof['ledger'][phase]={'digest':p['ledger'],'roster':p['seeded'],'pending':len(p['pending'])}
        except (subprocess.SubprocessError,ValueError,OSError,KeyError,RuntimeError):proof['ledger'][phase]='not-confirmed'
print(json.dumps(proof,separators=(',',':')))
