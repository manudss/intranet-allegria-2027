#!/usr/bin/env python3
"""Check a single-platform OCI archive against an independently pinned source."""
from __future__ import annotations
import hashlib
import json
import re
import sys
import tarfile
from pathlib import Path, PurePosixPath

OCI_MANIFEST = 'application/vnd.oci.image.manifest.v1+json'
OCI_INDEX = 'application/vnd.oci.image.index.v1+json'
OCI_CONFIG = 'application/vnd.oci.image.config.v1+json'
OCI_LAYER = 'application/vnd.oci.image.layer.v1.tar+gzip'
BLOB = re.compile(r'blobs/sha256/([0-9a-f]{64})\Z')
DIGEST = re.compile(r'sha256:([0-9a-f]{64})\Z')
HEX_COMMIT = re.compile(r'[0-9a-f]{40}\Z')
REVISION = 'org.opencontainers.image.revision'
TITLE = 'org.opencontainers.image.title'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def stream_hash(file):
    digest = hashlib.sha256()
    for chunk in iter(lambda: file.read(4 * 1024 * 1024), b''):
        digest.update(chunk)
    return digest.hexdigest()


def stable_hash(path):
    with open(path, 'rb') as file:
        return stream_hash(file)


def verify(path, source, component, inputs, metadata):
    require(HEX_COMMIT.fullmatch(source), 'invalid expected commit')
    require(component in ('runtime', 'migration'), 'invalid expected component')
    require(Path(path).is_file() and not Path(path).is_symlink(), 'unsafe archive path')
    with tarfile.open(path, mode='r:') as archive:
        headers = {}
        dirs = set()
        for entry in archive:
            name = entry.name.removeprefix('./')
            if name in ('', '.') and entry.isdir():
                continue
            require(name == str(PurePosixPath(name)) and not PurePosixPath(name).is_absolute(), 'invalid archive path')
            require(name not in headers and name not in dirs, 'duplicate archive path')
            if entry.isdir():
                require(name in ('blobs', 'blobs/sha256'), 'unexpected archive directory')
                dirs.add(name)
                continue
            require(entry.isreg() and (name in ('oci-layout', 'index.json') or BLOB.fullmatch(name)), 'unexpected archive entry')
            headers[name] = entry
        for name in ('oci-layout', 'index.json'):
            require(name in headers, 'missing OCI layout header')
        used = {'oci-layout', 'index.json'}

        def content(name, json_bytes=False):
            require(name in headers, 'missing referenced blob')
            info = headers[name]
            f = archive.extractfile(info)
            with f:
                if json_bytes:
                    require(info.size < (1 << 20), 'oversized JSON object')
                    data = f.read()
                    value = json.loads(data)
                    require(isinstance(value, dict), 'invalid JSON OCI object')
                    return value, hashlib.sha256(data).hexdigest()
                return None, stream_hash(f)

        def blob(descriptor, media_type, as_json=False):
            require(descriptor.get('mediaType') == media_type, 'unexpected OCI media type')
            m = DIGEST.fullmatch(descriptor.get('digest', ''))
            require(m and type(descriptor.get('size')) is int, 'invalid OCI descriptor')
            name = f'blobs/sha256/{m[1]}'
            require(name in headers and descriptor['size'] == headers[name].size, 'wrong OCI blob size')
            value, actual = content(name, as_json)
            require(actual == m[1], 'OCI blob digest mismatch')
            used.add(name)
            return value

        layout, _ = content('oci-layout', True)
        require(layout.get('imageLayoutVersion') == '1.0.0', 'unsupported OCI layout version')
        index, index_hash = content('index.json', True)
        manifests = index.get('manifests', [])
        require(index.get('schemaVersion') == 2 and len(manifests) == 1, 'need exactly one image manifest')
        outer = leaf = manifests[0]
        if outer.get('mediaType') == OCI_INDEX:
            nested = blob(outer, OCI_INDEX, True)
            require(nested.get('schemaVersion') == 2 and len(nested.get('manifests', [])) == 1, 'invalid nested OCI index')
            leaf = nested['manifests'][0]
        manifest = blob(leaf, OCI_MANIFEST, True)
        require(metadata.get('containerimage.digest') in (leaf['digest'], outer['digest'], f'sha256:{index_hash}'), 'Buildx manifest mismatch')
        require(metadata.get('containerimage.config.digest') == manifest['config']['digest'], 'Buildx config mismatch')
        require(manifest.get('schemaVersion') == 2, 'unsupported OCI image manifest')
        cfg = blob(manifest['config'], OCI_CONFIG, True)
        require(cfg.get('os') == 'linux' and cfg.get('architecture') == 'amd64', 'wrong config platform')
        p = leaf.get('platform', {})
        require(not p or (p.get('os') == 'linux' and p.get('architecture') == 'amd64'), 'wrong index platform')
        labels = cfg.get('config', {}).get('Labels', {})
        require(labels.get(REVISION) == source and labels.get(TITLE) == f'alegria-ovh-durable-{component}', 'wrong source or component label')
        require(inputs.get('revision') == source, 'wrong source inputs')
        for name in ('recipe', 'lock', 'source'):
            value = inputs.get(f'{name}_sha', '')
            require(re.fullmatch(r'[0-9a-f]{64}', value) and labels.get(f'com.alegria.github-build.{name}-sha256') == value, 'wrong build input digest')
        if component == 'runtime':
            require(cfg['config'].get('Cmd') == ['node', 'dist/apps/api/main.js'], 'wrong runtime launch entry')
        layers = manifest['layers']
        diff_ids = cfg.get('rootfs', {}).get('diff_ids', [])
        require(layers and len(layers) == len(diff_ids) and all(DIGEST.fullmatch(d) for d in diff_ids), 'invalid filesystem layer count')
        for layer in layers:
            blob(layer, OCI_LAYER)
        require(used == set(headers), 'unreferenced OCI content')
        return {'target': component, 'archive': f'sha256:{stable_hash(path)}', 'manifest': leaf['digest'], 'config': manifest['config']['digest'],
                'revision': source, 'platform': 'linux/amd64', 'bytes': Path(path).stat().st_size}


if __name__ == '__main__':
    if len(sys.argv) != 6:
        raise SystemExit('verification requires archive, expected Git SHA, component, inputs and metadata')
    try:
        args = sys.argv[1:4]
        inputs = dict(line.split('=', 1) for line in Path(sys.argv[4]).read_text().splitlines())
        metadata = json.loads(Path(sys.argv[5]).read_text())
        report = verify(*args, inputs, metadata)
    except (OSError, ValueError, KeyError, AttributeError, TypeError, tarfile.TarError) as exc:
        raise SystemExit(f'OCI archive rejected: {exc}') from None
    print(json.dumps(report, sort_keys=True, separators=(',', ':')))
