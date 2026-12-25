#!/usr/bin/env python3
"""Cross-check exact registry bytes for a reviewed release. Offline; never contacts GHCR or Docker."""
import hashlib
from importlib.machinery import SourceFileLoader
import json
import os
from pathlib import Path
import stat
import sys

helper = SourceFileLoader('alegria_plan', str(Path(__file__).with_name('plan-release.py'))).load_module()

LEAF_MEDIA = {'application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json'}
CONFIG_MEDIA = {'application/vnd.oci.image.config.v1+json', 'application/vnd.docker.container.image.v1+json'}
LAYER_MEDIA = {'application/vnd.oci.image.layer.v1.tar+gzip', 'application/vnd.oci.image.layer.v1.tar+zstd',
               'application/vnd.docker.image.rootfs.diff.tar.gzip'}


def pair_bytes(path, file_name):
    fd = os.open(path / file_name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        st = os.fstat(stream.fileno())
        helper.need(stat.S_ISREG(st.st_mode) and 0 < st.st_size <= 2_000_000, 'invalid saved registry response')
        raw = stream.read(2_000_001)
    helper.need(len(raw) <= 2_000_000, 'saved registry response too large')
    return raw


def checked_doc(raw, expected):
    helper.need(expected == 'sha256:' + hashlib.sha256(raw).hexdigest(), 'saved registry digest mismatch')
    doc = json.loads(raw, object_pairs_hook=helper.object_pairs)
    helper.need(isinstance(doc, dict), 'registry response is not an object')
    return doc


def verify_role(release, role, manifest_raw, config_raw):
    image = release['images'][role]
    manifest = checked_doc(manifest_raw, image['manifest_digest'])
    helper.need(manifest.get('schemaVersion') == 2 and manifest.get('mediaType') in LEAF_MEDIA
                and 'manifests' not in manifest and 'artifactType' not in manifest, 'not a leaf image manifest')
    cfg_descriptor = manifest.get('config')
    helper.need(isinstance(cfg_descriptor, dict) and cfg_descriptor.get('mediaType') in CONFIG_MEDIA
                and cfg_descriptor.get('digest') == image['config_digest']
                and cfg_descriptor.get('size') == len(config_raw), 'wrong image config descriptor')
    helper.need(not cfg_descriptor.get('urls'), 'external config URL not allowed')
    cfg = checked_doc(config_raw, image['config_digest'])
    helper.need(cfg.get('os') == 'linux' and cfg.get('architecture') == 'amd64', 'config platform mismatch')
    labels = cfg.get('config', {}).get('Labels', {}) or {}
    helper.need(labels.get('org.opencontainers.image.revision') == release['source_sha'], 'config revision mismatch')
    layers = manifest.get('layers')
    helper.need(isinstance(layers, list) and 1 <= len(layers) <= 200, 'invalid number of layers')
    for layer in layers:
        helper.need(isinstance(layer, dict) and layer.get('mediaType') in LAYER_MEDIA
                    and isinstance(layer.get('digest'), str) and helper.DIGEST.fullmatch(layer['digest'])
                    and helper.whole(layer.get('size'),1,1<<50) and not layer.get('urls'),
                    'invalid or external image layer')
    rootfs = cfg.get('rootfs', {})
    diff_ids = rootfs.get('diff_ids', [])
    helper.need(rootfs.get('type') == 'layers' and isinstance(diff_ids, list) and len(diff_ids) == len(layers)
                and all(isinstance(d,str) and helper.DIGEST.fullmatch(d) for d in diff_ids), 'bad config layer bindings')
    return {'config_bytes': len(config_raw), 'manifest_bytes': len(manifest_raw),
            'compressed_layers_bytes_no_reuse': sum(layer['size'] for layer in layers), 'layer_count': len(layers)}


def main(release_path, input_path):
    release = helper.read_input(release_path)
    helper.need(release['schema'] == 'alegria-ovh-release-v1' and release['environment'] == 'preproduction'
                and release['mode'] == 'stage' and release['ref'] == 'refs/heads/main', 'unexpected receipt scope')
    root = Path(input_path)
    helper.need(root.resolve(strict=True) == root and root.is_dir(), 'input directory must be canonical')
    result = {role: verify_role(release, role, pair_bytes(root, f'{role}.manifest.json'),
                                pair_bytes(root, f'{role}.config.json')) for role in ('runtime','migration')}
    layers_total = sum(v['compressed_layers_bytes_no_reuse'] for v in result.values())
    # Some builders count blob configs/manifest overhead as well. Check minimum
    # rather than rejecting a conservative receipt with these additional bytes.
    helper.need(helper.whole(release['sizing']['compressed_bytes'], layers_total, 1<<50), 'compressed sizing receipt smaller than manifests')
    print(json.dumps({'result': 'registry-byte-binding-only', 'images': result, 'compressed_layer_total_no_reuse': layers_total}, sort_keys=True))


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: check-registry-receipt.py RELEASE.json SAVED_REGISTRY_RESPONSE_DIRECTORY')
    try:
        main(*sys.argv[1:])
    except (ValueError, KeyError, TypeError, OSError, AttributeError) as exc:
        raise SystemExit('registry receipt refused: ' + (str(exc) if type(exc) is ValueError else 'invalid registry input')) from None
