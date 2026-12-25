#!/usr/bin/env python3
"""Serialize the release contract; do not trust a deploy ref, a tag or an arbitrary destination."""
import json
import os
import re
import sys
from pathlib import Path

REPO='manudss/intranet-allegria-2027'
REF='refs/heads/main'
ENV='preproduction'
REGISTRY='ghcr.io/'+REPO+'-preproduction'
SHA=r'[0-9a-f]{40}'
DIGEST=r'sha256:[0-9a-f]{64}'

def expect(ok):
    if not ok:
        raise ValueError('unsafe release input')

def make(sizing, env):
    expect(env['GITHUB_REPOSITORY']==REPO and env['GITHUB_REF']==REF and env['RUNNER_ENVIRONMENT']=='github-hosted')
    sha,tree,wf=(env[k] for k in ('RELEASE_SHA','RELEASE_TREE','GITHUB_WORKFLOW_SHA'))
    expect(all(re.fullmatch(SHA,h) for h in (sha,tree,wf)))
    expect(re.fullmatch(r'[1-9][0-9]*',env['GITHUB_RUN_ID']) and re.fullmatch(r'[1-9][0-9]*',env['GITHUB_RUN_ATTEMPT']))
    expect(sizing['format']=='alegria-oci-registry-sizing-v1' and sizing['revision']==sha and sizing['platform']=='linux/amd64')
    totals=sizing['totals']
    limits={'compressed_bytes':'OVH_PREPROD_MAX_COMPRESSED_BYTES','regular_4k_rounded_bytes':'OVH_PREPROD_MAX_ROUNDED_BYTES',
            'tar_bytes':'OVH_PREPROD_MAX_TAR_BYTES','entry_count':'OVH_PREPROD_MAX_ENTRIES'}
    for metric,var in limits.items():
        expect(re.fullmatch(r'[1-9][0-9]*',env[var]) and type(totals[metric]) is int and 0 < totals[metric] <= int(env[var]))
    expect(type(totals['manifest_and_config_bytes']) is int and 0 < totals['manifest_and_config_bytes'] <= 8*1024**2)
    expect([x['component'] for x in sizing['images']]==['runtime','migration'])
    images={}
    for x in sizing['images']:
        d,c=(x[k] for k in ('manifest','config'))
        expect(re.fullmatch(DIGEST,d) and re.fullmatch(DIGEST,c) and d!=c)
        images[x['component']]={'ref':REGISTRY+'@'+d,'manifest_digest':d,'config_digest':c,'platform':'linux/amd64'}
    expect(images['runtime']['manifest_digest']!=images['migration']['manifest_digest'])
    return dict(schema='alegria-ovh-release-v1',mode='stage',environment=ENV,repository=REPO,ref=REF,
                source_sha=sha,source_tree=tree,workflow_sha=wf,run_id=int(env['GITHUB_RUN_ID']),run_attempt=int(env['GITHUB_RUN_ATTEMPT']),
                images=images,sizing={'compressed_bytes':totals['compressed_bytes'],
                                      'expanded_file_bytes_4k':totals['regular_4k_rounded_bytes']})

if __name__=='__main__':
    try:
        r=make(json.loads(Path(sys.argv[1]).read_text()),os.environ)
        text=json.dumps(r,separators=(',',':'),sort_keys=True)
        expect(len(text)<16384)
    except (OSError,AttributeError,TypeError,KeyError,ValueError,IndexError):
        raise SystemExit('Release refused: wrong provenance, image shape or approved host sizing envelope.') from None
    print(text)
