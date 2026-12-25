#!/usr/bin/env python3
"""Verify the exact OCI pair and print numeric, zero-reuse layer data. Never extract it."""
import gzip
import hashlib
import json
from pathlib import Path
import sys
import tarfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_oci import DIGEST, OCI_INDEX, require, verify

MAX_LAYER_RAW = 8 * 1024**3
MAX_PAIR_RAW = 24 * 1024**3
BLOCK = 4096
NUMBERS = ('compressed_bytes', 'tar_bytes', 'regular_bytes', 'regular_4k_rounded_bytes', 'entry_count')


class CountHash:
    def __init__(self, source, limit):
        self.source, self.limit, self.size = source, limit, 0
        self.h = hashlib.sha256()

    def read(self, size):
        require(0 <= size <= 4 * 1024**2, 'bad stream request')
        b = self.source.read(size)
        self.h.update(b)
        self.size += len(b)
        require(self.size <= self.limit, 'stream limit')
        return b

    def digest(self):
        return 'sha256:' + self.h.hexdigest()


def layer_stats(archive, descriptor, diff_id, remaining):
    require(DIGEST.fullmatch(diff_id), 'bad diff id')
    with archive.extractfile('blobs/sha256/' + descriptor['digest'][7:]) as layer:
        compressed = CountHash(layer, descriptor['size'])
        with gzip.GzipFile(fileobj=compressed) as gunzip:
            raw = CountHash(gunzip, min(MAX_LAYER_RAW, remaining))
            count, regular, blocks = 0, 0, 0
            with tarfile.open(fileobj=raw, mode='r|') as contents:
                for member in contents:
                    require(member.size >= 0, 'negative tar member size')
                    count += 1
                    if member.isfile():
                        regular += member.size
                        blocks += ((member.size + BLOCK - 1) // BLOCK) * BLOCK
                    require(count <= 2_000_000 and blocks <= MAX_LAYER_RAW, 'layer member limit')
            while raw.read(1024 * 1024):
                pass  # Include all trailing TAR records in the uncompressed hash/count.
    require(compressed.size == descriptor['size'] and compressed.digest() == descriptor['digest'], 'compressed digest/size mismatch')
    require(raw.digest() == diff_id and raw.size > 0, 'uncompressed diff ID/size mismatch')
    return dict(digest=descriptor['digest'], diff_id=diff_id, compressed_bytes=compressed.size,
                tar_bytes=raw.size, regular_bytes=regular, regular_4k_rounded_bytes=blocks, entry_count=count)


def describe(out, sha):
    inputs = dict(line.split('=', 1) for line in (out / 'inputs').read_text().splitlines())
    report, remaining = [], MAX_PAIR_RAW
    for name in ('runtime', 'migration'):
        path = out / (name + '.oci.tar')
        metadata = json.loads((out / (name + '.metadata.json')).read_bytes())
        verified = verify(path, sha, name, inputs, metadata)
        with tarfile.open(path, 'r:') as archive:
            def get_json(name):
                with archive.extractfile(name) as f:
                    return json.load(f)

            def read_blob(digest):
                return get_json('blobs/sha256/' + digest[7:])

            top = get_json('index.json')['manifests'][0]
            leaf = read_blob(top['digest'])['manifests'][0] if top['mediaType'] == OCI_INDEX else top
            require(leaf['digest'] == verified['manifest'], 'leaf digest mismatch')
            manifest = read_blob(leaf['digest'])
            config = read_blob(verified['config'])
            layers = []
            for descriptor, diff_id in zip(manifest['layers'], config['rootfs']['diff_ids'], strict=True):
                stats = layer_stats(archive, descriptor, diff_id, remaining)
                remaining -= stats['tar_bytes']
                layers.append(stats)
            meta_bytes = leaf['size'] + manifest['config']['size']
            if top['mediaType'] == OCI_INDEX:
                meta_bytes += top['size']
        report.append(dict(component=name, manifest=verified['manifest'], config=verified['config'],
                           descriptor=top['digest'], manifest_and_config_bytes=meta_bytes, layers=layers,
                           totals={key: sum(x[key] for x in layers) for key in NUMBERS}))
    totals = {key: sum(image['totals'][key] for image in report) for key in NUMBERS}
    totals['manifest_and_config_bytes'] = sum(x['manifest_and_config_bytes'] for x in report)
    return dict(format='alegria-oci-registry-sizing-v1', revision=sha, platform='linux/amd64',
                accounting='all layer occurrences, no reuse credited', images=report, totals=totals)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Expected build output directory and source revision')
    try:
        output = describe(Path(sys.argv[1]), sys.argv[2])
    except (ArithmeticError, AttributeError, EOFError, IndexError, KeyError, OSError, ValueError,
            TypeError, tarfile.TarError, zlib.error):
        # No archive names, member names, or content in the public failure logs.
        raise SystemExit('OCI layer data rejected: invalid format, digest, size, or limit') from None
    print(json.dumps(output, sort_keys=True, separators=(',', ':')))
