#!/usr/bin/env python3
from copy import deepcopy
from importlib.machinery import SourceFileLoader
from pathlib import Path
from tempfile import TemporaryDirectory

m = SourceFileLoader('plan_release', str(Path(__file__).with_name('plan-release.py'))).load_module()
digest = lambda x: 'sha256:' + x * 64
pkg = 'ghcr.io/fictional/example-preproduction'
release = {'schema':'alegria-ovh-release-v1', 'mode':'stage', 'environment':'preproduction',
           'repository':'fictional/example', 'ref':'refs/heads/main', 'source_sha':'1'*40, 'source_tree':'2'*40,
           'workflow_sha':'3'*40, 'run_id':91, 'run_attempt':1, 'images':{},
           'sizing':{'compressed_bytes':200, 'expanded_file_bytes_4k':400}}
policy = {'schema':'alegria-ovh-host-policy-v1', 'environment':'preproduction', 'repository':'fictional/example',
          'ref':'refs/heads/main', 'package':pkg, 'data_root':'/srv/fixture-storage', 'required_device':1,
          'reserve_bytes':1000, 'peak_bytes':1000, 'proof_digest':digest('4'),
          'runtime_manifest':digest('a'), 'migration_manifest':digest('b')}
for role, manifest, cfg in [('runtime','a','c'),('migration','b','d')]:
    release['images'][role] = {'ref':f'{pkg}@{digest(manifest)}','manifest_digest':digest(manifest),
                               'config_digest':digest(cfg),'platform':'linux/amd64'}

def check(r=release,p=policy,f=lambda _: (1,2000)):
    return m.validate(r,p,f)

def reject(text, call):
    try:
        call()
    except (ValueError, OSError) as e:
        assert text in str(e), str(e)
    else:
        raise AssertionError(text)

assert check()['result'] == 'plan-only'
assert check()['minimum_before_write_bytes'] == 2000
reject('non-preprod', lambda:check({**release,'environment':'production'}))
reject('source identity', lambda:check({**release,'ref':'refs/heads/prod'}))
reject('unsupported operation', lambda:check({**release,'mode':'promote'}))
reject('post-operation reserve', lambda:check(f=lambda _: (1,1999)))
reject('wrong data filesystem', lambda:check(f=lambda _: (2,9999)))
reject('exceed', lambda:check({**release,'sizing':{**release['sizing'],'compressed_bytes':3000}}))
reject('capacity proof', lambda:check(p={**policy,'runtime_manifest':digest('f')}))
bad = deepcopy(release); bad['images']['runtime']['ref'] = pkg+':latest'
reject('pinned package', lambda:check(bad))
bad = deepcopy(release); bad['images']['migration']['platform'] = 'linux/arm64'
reject('unexpected platform', lambda:check(bad))
bad = deepcopy(release); bad['images']['migration']['config_digest'] = digest('c')
reject('not distinct', lambda:check(bad))
reject('unexpected release fields', lambda:check({**release,'secret':'fictitious'}))
with TemporaryDirectory() as tmp:
    p=Path(tmp)/'duplicate.json'; p.write_text('{"schema":"a","schema":"b"}')
    reject('duplicate JSON', lambda:m.read_input(p))
print('OK: authority envelope, exact source/role refs, separate image metadata, capacity and parser refusal cases.')
