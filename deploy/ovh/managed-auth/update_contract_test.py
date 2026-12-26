import copy
import json
import io
import unittest
from update_contract import *

class ManagedReleaseTests(unittest.TestCase):
    def setUp(self):
        self.old=b''.join(h+b' {\n'+(CAPTURE if i==0 else b'')+b'\treverse_proxy 127.0.0.1:18089\n}\n' for i,h in enumerate(HOSTS))
        self.old+=b'legacy-prod.example {\n\treverse_proxy 127.0.0.1:18086\n}\n'
        self.release={'schema':'alegria-ovh-release-v1','mode':'stage','environment':'preproduction','repository':REPOSITORY,
          'ref':'refs/heads/main','source_sha':'a'*40,'source_tree':'b'*40,'workflow_sha':'a'*40,'run_id':8,'run_attempt':1,
          'images':{},'sizing':{'compressed_bytes':1368,'expanded_file_bytes_4k':3210}}
        for role,d,e in [('runtime','c','d'),('migration','e','f')]:
            self.release['images'][role]={'ref':'ghcr.io/'+REPOSITORY+'-preproduction@sha256:'+d*64,
              'config_digest':'sha256:'+e*64,'manifest_digest':'sha256:'+d*64,'platform':'linux/amd64'}

    def test_only_its_three_test_upstreams_change(self):
        moved=edge_delta(self.old,18089,18090)
        self.assertEqual(edge_delta(moved,18090,18089),self.old)
        self.assertEqual(moved.split(b'legacy-prod.example')[1],self.old.split(b'legacy-prod.example')[1])
        for bad in [self.old+HOSTS[0]+b' {\n}\n',self.old.replace(CAPTURE,b''),self.old.replace(b':18086',b':18089')]:
            with self.assertRaises(ValueError):edge_delta(bad,18089,18090)
        with self.assertRaises(ValueError):edge_delta(self.old,18089,18086)

    def test_keep_previous_running_and_refuse_stale_or_false_state(self):
        active={'source_sha':'c'*40,'run_id':7,'port':18089,'edgeSha256':sha(self.old),'ledger':'a'*64,'project':'alegria-verified-old'}
        self.assertEqual(active_state(active,self.release,self.old),18090)
        for bad in [dict(active,run_id=8),dict(active,source_sha='a'*40),dict(active,edgeSha256='f'*64)]:
            with self.assertRaises(ValueError):active_state(bad,self.release,self.old)

    def test_verified_artifacts_and_narrow_release_scope(self):
        self.assertEqual(validate_release(self.release),self.release)
        self.assertEqual(bounded_message(io.BytesIO(json.dumps(self.release).encode()+b'\n')),self.release)
        for bad in [b'{"a":1,"a":2}\n',b'{}\nignored',b'x'*17000]:
            with self.assertRaises(ValueError):bounded_message(io.BytesIO(bad))
        for bad in [dict(self.release,ref='refs/heads/prod'),dict(self.release,environment='production'),dict(self.release,workflow_sha='c'*40)]:
            with self.assertRaises(ValueError):validate_release(bad)
        changed=copy.deepcopy(self.release);changed['images']['runtime']['ref']='ghcr.io/other:latest'
        with self.assertRaises(ValueError):validate_release(changed)

    def test_pending_exact_or_no_op(self):
        p={'source':'a'*40,'ledgerBefore':'a'*64,'ledgerAfter':'b'*64,'migrations':[{'name':'Change1792130000000','timestamp':'1792130000000'}]}
        self.assertEqual(validate_plan(p,'a'*40,'a'*64),p)
        self.assertEqual(validate_plan(dict(p,migrations=[],ledgerAfter='a'*64),'a'*40,'a'*64)['migrations'],[])
        for bad in [dict(p,ledgerBefore='f'*64),dict(p,migrations=[]),dict(p,migrations=p['migrations']*2)]:
            with self.assertRaises(ValueError):validate_plan(bad,'a'*40,'a'*64)

if __name__=='__main__':unittest.main()
