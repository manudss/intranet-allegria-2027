#!/usr/bin/env python3
"""Materialize the reviewed private kit on the protected runner; no source or secret leaves that job."""
import base64
import hashlib
import io
import os
from pathlib import Path
import sys
import urllib.request
import zipfile

SAFE = {'cloud.py','compose.yml','bootstrap.compose.yml','php-pilot.ini','apache-pilot.conf','alegria-cloud-cron.service','alegria-cloud-cron.timer'}
ZIP_SHA = 'bd16be6ff8546952ac289a87063c2a88abfabe3a638bdd9a3dfd3187e4044f79'
COLLECTIVES_SHA = 'fb3c3e12fe6279a6f3c28adc6676119c7c6bf6ed5560a51b881654212f82df4a'


def main(dest):
    dest.mkdir(mode=0o700)
    raw = base64.b64decode(os.environ.pop('OVH_ANNEX_CLOUD_KIT_B64'),validate=True)
    if hashlib.sha256(raw).hexdigest() != ZIP_SHA:
        raise ValueError('unexpected private cloud bundle digest')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        if len(archive.namelist()) != len(SAFE) or set(archive.namelist()) != SAFE:
            raise ValueError('unexpected kit contents')
        for name in SAFE:
            (dest/name).write_bytes(archive.read(name))
    vendor = dest/'vendor'
    vendor.mkdir()
    archive = vendor/'collectives-4.9.0.tar.gz'
    with urllib.request.urlopen('https://github.com/nextcloud/collectives/releases/download/v4.9.0/collectives-4.9.0.tar.gz',timeout=25) as response:
        payload = response.read(11*1024*1024)
    if hashlib.sha256(payload).hexdigest() != COLLECTIVES_SHA:
        raise ValueError('unexpected official Collectives archive digest')
    archive.write_bytes(payload)
    print('Exact private Nextcloud code bundle and exact official Collectives 4.9.0 archive verified.',flush=True)


if __name__ == '__main__':
    try:
        main(Path(sys.argv[1]))
    except Exception:
        sys.exit('Refusing Nextcloud kit staging: missing bundle, unrecognized contents, or failed integrity/availability check.')
