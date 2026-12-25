import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

source = Path(__file__).resolve().parents[1] / 'mailman' / 'import_oci.py'
spec = importlib.util.spec_from_file_location('mailman_import', source)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
REV = '1' * 40


def canonical(item):
    return json.dumps(item, sort_keys=True, separators=(',', ':')).encode() + b'\n'


def make_receipt(data, image_id):
    return {'protocol': mod.NAMESPACE, 'repository': mod.REPO, 'workflow': mod.WORKFLOW,
            'source_ref': 'refs/heads/main', 'revision': REV, 'run_id': '123',
            'architecture': 'linux/amd64', 'image_id': image_id,
            'archive_sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data)}


def archive(path, tag=None, role='mailman-ovh-fictional'):
    conf = {'architecture': 'amd64', 'os': 'linux', 'config': {'User': '12021:12021', 'Labels': {
        'org.opencontainers.image.revision': REV, 'org.alegria.purpose': role,
        'org.alegria.mailman.version': '3.3.10'}}}
    raw = canonical(conf)
    digest = hashlib.sha256(raw).hexdigest()
    expected = f'{mod.TAG_NAME}:{REV}'
    metadata = [{'Config': 'blobs/sha256/' + digest, 'RepoTags': [tag or expected], 'Layers': []}]
    with tarfile.open(path, 'w') as bundle:
        for fn, body in (('manifest.json', canonical(metadata)), ('blobs/sha256/' + digest, raw)):
            entry = tarfile.TarInfo(fn)
            entry.size = len(body)
            bundle.addfile(entry, io.BytesIO(body))
    return make_receipt(path.read_bytes(), 'sha256:' + digest)


class MailmanImport(unittest.TestCase):
    def test_receipt_must_match_the_only_release_source(self):
        valid = make_receipt(b'fixture', 'sha256:' + 'b' * 64)
        self.assertEqual(mod.header(canonical(valid)), valid)
        for changes in ({'bytes': mod.LIMIT + 1}, {'source_ref': 'refs/heads/elsewhere'},
                        {'architecture': 'linux/arm64'}, {'tag': 'latest'}, {'run_id': '0'}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                mod.header(canonical(dict(valid, **changes)))

    def test_stream_requires_the_actual_bound_bytes_and_digest(self):
        valid = make_receipt(b'fixture', 'sha256:' + 'b' * 64)
        with tempfile.TemporaryFile() as f:
            mod.stream_payload(io.BytesIO(b'fixture'), f, valid)
            f.seek(0)
            self.assertEqual(f.read(), b'fixture')
        for raw in (b'', b'fixturd', b'fixture\n'):
            with tempfile.TemporaryFile() as f, self.assertRaises(ValueError):
                mod.stream_payload(io.BytesIO(raw), f, valid)

    def test_archive_staging_tag_and_identity_match_the_signed_receipt(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / 'image.tar'
            valid = archive(path)
            self.assertEqual(mod.validate_archive(path, valid), f'{mod.TAG_NAME}:{REV}')
            with self.assertRaises(ValueError):
                mod.validate_archive(path, dict(valid, image_id='sha256:' + 'e' * 64))
            invalid = archive(path, tag='unrelated:latest')
            with self.assertRaises(ValueError):
                mod.validate_archive(path, invalid)
            invalid = archive(path, role='wrong-role')
            with self.assertRaises(ValueError):
                mod.validate_archive(path, invalid)

    def test_offline_signer_binding_on_the_exact_receipt_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            key = root / 'ephemeral'
            receipt = canonical(make_receipt(b'fixture', 'sha256:' + 'b' * 64))
            mod.run('/usr/bin/ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-f', str(key), timeout=8)
            (root / 'signers').write_text(mod.SIGNER + ' ' + key.with_suffix('.pub').read_text())
            (root / 'receipt').write_bytes(receipt)
            mod.run('/usr/bin/ssh-keygen', '-Y', 'sign', '-f', str(key), '-n', mod.NAMESPACE,
                    str(root / 'receipt'), timeout=8)
            verify = ['/usr/bin/ssh-keygen', '-Y', 'verify', '-f', str(root / 'signers'),
                      '-I', mod.SIGNER, '-n', mod.NAMESPACE, '-s', str(root / 'receipt.sig')]
            mod.run(*verify, input=receipt, timeout=8)
            with self.assertRaises(subprocess.CalledProcessError):
                mod.run(*verify, input=receipt.replace(b'"123"', b'"124"'), timeout=8)


if __name__ == '__main__':
    unittest.main()
