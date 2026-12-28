from importlib.machinery import SourceFileLoader
import json
from pathlib import Path
m=SourceFileLoader('alegria_engine',str(Path(__file__).with_name('docker-stage-ops.py'))).load_module()
ref='ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:'+'a'*64
manifest=ref.rsplit('@',1)[-1]
config='sha256:'+'b'*64
source='c'*40
record=[]
def fake(label,args,timeout,env):
    record.append((label,args,timeout,env))
    if label=='pinned image inspection': return f'{manifest} linux/amd64 {source} '+json.dumps([ref])+'\n'
    if 'probe' in label or 'migration' in label: return '{}'
    if label=='read the Mailman network': return m.MAILMAN_NETWORK+'\n'
    if label=='read the Mailman network members': return json.dumps({'id1':{'Name':'un-autre-conteneur'}})
    return ''
engine=m.Engine(Path('/var/lib/fixture'),fake)
engine.pull(ref)
engine.assert_image({'ref':ref,'manifest_digest':manifest,'config_digest':config},source)
engine.database_probe('runtime',ref)
engine.database_probe('before-migration',ref)
other=ref[:-64]+'f'*64
engine.apply_first_migration('alegria-preproduction-next-123456789a',{'source_sha':source,'images':{'runtime':{'ref':other,'manifest_digest':other.split('@')[1]},'migration':{'ref':ref,'manifest_digest':manifest}}})
engine.database_probe('after-migration',ref,'d'*64)
engine.start_candidate_only('alegria-preproduction-next-123456789a',18099,ref,'https://fixture.invalid')
for test in [lambda:engine.pull(ref.split('@',1)[0]+':latest'),lambda:engine.start_candidate_only('alegria-production',18099,ref,'https://fixture.invalid'),
             lambda:engine.database_probe('after-migration',ref)]:
    try: test()
    except m.EngineError: pass
    else: raise AssertionError('unsafe command built')
args={}
for key,argv,_timeout,env in record:
    assert '--host' in argv and 'unix:///var/run/docker.sock' in argv
    assert all(x not in argv for x in ('prune','down','login','build','restart','rm','caddy'))
    args.setdefault(key,[]).append(argv)
assert 'linux/amd64' in args['immutable image pull'][0]
assert '/var/lib/fixture/runtime.env' in args['read-only DB probe'][0]
assert '/var/lib/fixture/migration.env' in args['read-only DB probe'][1]
assert args['first migration'][0][-1]=='/app/scripts/migrate-ovh-auth-durable.cjs'
assert 'alegria-preproduction-next-123456789a-bootstrap-db' in args['first migration'][0]
assert 'OVH_AUTH_SOURCE_COMMIT='+source in args['first migration'][0]
start=[entry for entry in record if entry[0]=='isolated Compose start'][0]
assert start[3]['ALEGRIA_CANDIDATE_ORIGIN']=='https://fixture.invalid'
attach=[entry for entry in record if entry[0]=='attach the candidate to the Mailman network']
assert len(attach)==1 and attach[0][1][-2:]==(m.MAILMAN_NETWORK,'alegria-preproduction-next-123456789a-api-1'), attach
assert '--no-build' in args['isolated Compose start'][0] and 'never' in args['isolated Compose start'][0]
print('OK: fixed no-build argv, restricted jobs, roles and immutable pulls without issuing Docker commands.')
