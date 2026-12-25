#!/usr/bin/env python3
"""Create an upload layout for an already verified leaf manifest, without rewriting any blobs."""
import json
import re
import shutil
import sys
import tarfile
from pathlib import Path

archive, image, component, dest = sys.argv[1:]
measured=json.loads(Path(image).read_text())
assert component in ('runtime','migration')
verified=next(x['manifest'] for x in measured['images'] if x['component']==component)
assert re.fullmatch(r'sha256:[a-f0-9]{64}',verified)
output=Path(dest)
(output/'blobs'/'sha256').mkdir(parents=True,mode=0o700)
with tarfile.open(archive,'r:') as source:
    for member in source:
        name=member.name.removeprefix('./')
        if member.isfile() and re.fullmatch(r'blobs/sha256/[a-f0-9]{64}',name):
            with source.extractfile(member) as f,(output/name).open('xb') as w:
                shutil.copyfileobj(f,w,1024**2)
manifest=output/'blobs'/'sha256'/verified[7:]
(output/'oci-layout').write_text('{"imageLayoutVersion":"1.0.0"}')
(output/'index.json').write_text(json.dumps({'schemaVersion':2,'manifests':[
    {'mediaType':'application/vnd.oci.image.manifest.v1+json','digest':verified,'size':manifest.stat().st_size,
     'annotations':{'org.opencontainers.image.ref.name':'release'},'platform':{'os':'linux','architecture':'amd64'}}]}))
