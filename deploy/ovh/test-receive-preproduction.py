#!/usr/bin/env python3
import hashlib
from importlib.machinery import SourceFileLoader
import io
import json
from pathlib import Path

rx = SourceFileLoader('alegria_receiver', str(Path(__file__).with_name('receive-preproduction.py'))).load_module()
encode = lambda value:json.dumps(value,sort_keys=True,separators=(',',':')).encode()
hash_bytes = lambda value:'sha256:' + hashlib.sha256(value).hexdigest()
package = 'ghcr.io/fictional/example-preproduction'
release = {'schema':'alegria-ovh-release-v1','environment':'preproduction','mode':'stage','repository':'fictional/example',
           'ref':'refs/heads/main','source_sha':'a'*40,'source_tree':'b'*40,'workflow_sha':'c'*40,'run_id':1,'run_attempt':1,
           'images':{},'sizing':{'compressed_bytes':2100,'expanded_file_bytes_4k':8192}}
outputs = {}
for index, role in enumerate(('runtime','migration')):
    config = encode({'os':'linux','architecture':'amd64','config':{'Labels':{'org.opencontainers.image.revision':release['source_sha'],'test.role':role}},
                     'rootfs':{'type':'layers','diff_ids':['sha256:'+'d'*64]}})
    manifest = encode({'schemaVersion':2,'mediaType':'application/vnd.oci.image.manifest.v1+json',
                       'config':{'mediaType':'application/vnd.oci.image.config.v1+json','digest':hash_bytes(config),'size':len(config)},
                       'layers':[{'mediaType':'application/vnd.oci.image.layer.v1.tar+gzip','digest':'sha256:'+'e'*64,'size':1024+index}]})
    release['images'][role] = {'manifest_digest':hash_bytes(manifest),'config_digest':hash_bytes(config),'platform':'linux/amd64',
                               'ref':f'{package}@{hash_bytes(manifest)}'}
    outputs[f'{role}.manifest.json']=manifest
    outputs[f'{role}.config.json']=config

p = {'schema':'alegria-ovh-host-policy-v1','environment':'preproduction','repository':'fictional/example','ref':'refs/heads/main',
     'package':package,'data_root':'/srv/fictional','required_device':1,'reserve_bytes':2000,'peak_bytes':12000,
     'proof_digest':'sha256:'+'f'*64, **{role+'_manifest':release['images'][role]['manifest_digest'] for role in release['images']}}
review = {'schema':'alegria-ovh-reviewed-source-v1', **{key:release[key] for key in ('repository','ref','source_sha','source_tree','workflow_sha','run_id','run_attempt','images')}}

def receive(row=release, identity=review, space=(1,14000), files=outputs):
    if isinstance(row,dict): row=encode(row)+b'\n'
    return rx.receive(io.BytesIO(row),p,identity,files.__getitem__,lambda _:space)

def rejects(message, action):
    try: action()
    except ValueError as e: assert message in str(e), repr(e)
    else: raise AssertionError(message)

x=receive(); assert x['registry_compressed_layer_bytes_no_reuse']==2049 and x['writes'] is x['stage_completed'] is x['activation_completed'] is False
rejects('after receipt',lambda:receive(encode(release)+b'\nextra'))
rejects('bounded JSON',lambda:receive(encode(release)))
rejects('bounded JSON',lambda:receive(b'x'*17000+b'\n'))
rejects('duplicate JSON',lambda:receive(b'{"schema":"a","schema":"b"}\n'))
rejects('diverges',lambda:receive(identity={**review,'run_attempt':2}))
rejects('diverges',lambda:receive({**release,'source_tree':'f'*40}))
rejects('non-preprod',lambda:receive({**release,'environment':'production'}))
rejects('unsupported operation',lambda:receive({**release,'mode':'activate'}))
rejects('wrong data filesystem',lambda:receive(space=(2,999999)))
rejects('reserve',lambda:receive(space=(1,13999)))
rejects('digest mismatch',lambda:receive(files={**outputs,'migration.config.json':outputs['migration.config.json'][0:-1]+b'x'}))
rejects('manifest totals',lambda:receive({**release,'sizing':{**release['sizing'],'compressed_bytes':1}}))
print('OK: framed receipt, independent source review, manifest/config bytes and storage guarded; no stage or activation represented.')
