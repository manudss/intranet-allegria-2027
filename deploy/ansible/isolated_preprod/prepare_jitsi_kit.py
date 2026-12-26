#!/usr/bin/env python3
import base64, hashlib, io, os, sys, zipfile
from pathlib import Path

EXPECTED='04f5a0ac70a24859c9789fcb16be376045f0e48aea3606983147eb3bbed0695e'
FILES=('pilot.py','pilot.compose.yml','vendor/docker-compose.yml','vendor/LICENSE','vendor/SHA256SUMS')

try:
    raw=base64.b64decode(os.environ.pop('OVH_ANNEX_JITSI_KIT_B64'),validate=True)
    if hashlib.sha256(raw).hexdigest()!=EXPECTED:
        raise ValueError('unexpected private Jitsi archive')
    root=Path(sys.argv[1]); root.mkdir(mode=0o700); (root/'vendor').mkdir()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in FILES:
            (root/name).write_bytes(archive.read('alegria-visio-pilote/'+name))
    print('Original private Jitsi kit verified; expected driver and pinned vendor Compose materialized.',flush=True)
except Exception:
    sys.exit('Refusing Jitsi: private bundle unavailable or integrity check failed.')
