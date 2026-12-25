#!/usr/bin/env python3
import json
import os
from pathlib import Path
import re
import stat
import sys

try:
    p=Path(sys.argv[1])
    env=os.environ
    assert stat.S_ISREG(p.lstat().st_mode) and 0<p.stat().st_size<=16_384
    raw=p.read_bytes()
    assert raw.endswith(b'\n') and raw.count(b'\n')==1 and b'\r' not in raw
    def unique(pairs):
        out=dict(pairs)
        assert len(out)==len(pairs)
        return out
    r=json.loads(raw,object_pairs_hook=unique)
    required=dict(schema='alegria-ovh-release-v1',mode='stage',environment='preproduction',repository=env['GITHUB_REPOSITORY'],ref='refs/heads/main',
                  source_sha=env['GITHUB_SHA'],source_tree=env['RECEIPT_TREE'],workflow_sha=env['GITHUB_WORKFLOW_SHA'],
                  run_id=int(env['PUBLISHED_RUN_ID']),run_attempt=int(env['RELEASE_RUN_ATTEMPT']))
    assert set(r)==set(required)|{'images','sizing'} and all(r[k]==v and type(r[k]) is type(v) for k,v in required.items())
    assert 1<=r['run_attempt']<=1000 and 1<=r['run_id']<=10**16
    assert r['images'].keys()=={'runtime','migration'} and r['sizing'].keys()=={'compressed_bytes','expanded_file_bytes_4k'}
    assert all(type(n) is int and 0<n<=1<<50 for n in r['sizing'].values())
    for m in r['images'].values():
        assert m.keys()=={'ref','manifest_digest','config_digest','platform'} and m['platform']=='linux/amd64'
        assert all(re.fullmatch(r'sha256:[0-9a-f]{64}',m[x]) for x in ('manifest_digest','config_digest'))
        assert m['ref']=='ghcr.io/'+env['GITHUB_REPOSITORY']+'-preproduction@'+m['manifest_digest']
    assert all(r['images']['runtime'][x]!=r['images']['migration'][x] for x in ('manifest_digest','config_digest'))
except (AssertionError,AttributeError,KeyError,OSError,TypeError,ValueError):
    raise SystemExit('Published release receipt refused.') from None
