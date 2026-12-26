"""Offline receiver orchestration with synthetic Caddy and state; no host commands."""
import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import main_update as receiver
from update_contract import ADOPTION_PROJECT, ADOPTION_ROUTES, ADOPTION_SCHEMA, CAPTURE, HOSTS, REPOSITORY, sha


class MixedAdoptionTests(unittest.TestCase):
    def setUp(self):
        hold=tempfile.TemporaryDirectory();self.addCleanup(hold.cleanup)
        self.root=Path(hold.name)
        self.raw=b''.join(h+b' {\n'+(CAPTURE if i==0 else b'')+f'\treverse_proxy 127.0.0.1:{ADOPTION_ROUTES[h]}\n'.encode()+b'}\n' for i,h in enumerate(HOSTS))
        self.raw+=b'legacy-prod.invalid {\n\trespond 200\n}\n';self.edge=self.raw
        self.source='b'*40;self.ledger='c'*64;self.bad_health=None;self.post_switch_fail=False;self.occupied=set(ADOPTION_ROUTES.values())
        images={role:{'ref':f'ghcr.io/{REPOSITORY}-preproduction@sha256:'+d*64,'manifest_digest':'sha256:'+d*64,
                      'config_digest':'sha256:'+c*64,'platform':'linux/amd64'} for role,d,c in [('runtime','d','e'),('migration','f','9')]}
        self.release={'schema':'alegria-ovh-release-v1','mode':'stage','environment':'preproduction','repository':REPOSITORY,
                      'ref':'refs/heads/main','source_sha':self.source,'source_tree':'c'*40,'workflow_sha':self.source,
                      'run_id':501,'run_attempt':1,'images':images,'sizing':{'compressed_bytes':12,'expanded_file_bytes_4k':50}}
        policy={'schema':'alegria-main-managed-policy-v1','enabled':True,'repo':REPOSITORY,'branch':'refs/heads/main',
                'target':['br-shy-tooth-bhi2mm60','ep-falling-boat-bhax47ko','allegria_auth_preprod']}
        self.objects={'policy.json':policy,'active.json':{'source_sha':'a'*40,'run_id':500,'schema':ADOPTION_SCHEMA,
                      'routes':{h.decode():p for h,p in ADOPTION_ROUTES.items()},'edgeSha256':sha(self.raw),
                      'ledger':self.ledger,'project':ADOPTION_PROJECT},'smoke.json':{}}
        stack=contextlib.ExitStack();self.addCleanup(stack.close)
        p=lambda name,**kwargs:stack.enter_context(patch.object(receiver,name,**kwargs))
        p('OPS',new=self.root);stack.enter_context(patch.object(receiver.os,'geteuid',return_value=0))
        p('check');p('locks',side_effect=contextlib.nullcontext);p('root_bytes',side_effect=lambda *a:self.edge)
        p('obj',side_effect=lambda file:self.objects[file.name]);self.cmd=p('cmd',side_effect=self.command)
        self.stopped=[]
        self.install=p('install_edge',side_effect=self.install_fixture);self.inspect=p('inspect_release')
        self.migrate=p('migration',side_effect=self.migration);self.stage=p('run_slot');self.put=p('put',side_effect=self.write_fixture)
        p('compose_slot',return_value=(('fixture-compose',),{}));p('checks',side_effect=self.checks);self.get=p('request',side_effect=self.request_fixture)

    def command(self,*args,**kwargs):
        if args[0]=='/usr/bin/ss':return '\n'.join(f'LISTEN 0 10 127.0.0.1:{port} 0.0.0.0:*' for port in sorted(self.occupied))
        if args[3:4] in (('stop',),('rm',)):self.stopped.append(args);return ''
        if args[0]=='fixture-compose' or args[3:5]==('ps','-a'):return 'abcdef123456' if any('service=' in a for a in args) else ''
        if args[3:4]==('inspect',):return 'unchanged-production-fixture running'
        raise AssertionError(args)

    def write_fixture(self,path,value,existing=False):
        path.touch();self.objects[path.name]=value

    def install_fixture(self,edge):self.edge=edge

    def checks(self,port,smoke):
        if port is None and self.post_switch_fail:raise RuntimeError('fixture post-switch refusal')

    def request_fixture(self,host,path,port=None):
        return (503 if self.bad_health is not None and port==self.bad_health else 200,[],b'')

    def migration(self,release,mode,plan=None):
        if mode=='plan-managed-additive':return {'additivePlan':{'source':self.source,'ledgerBefore':self.ledger,'ledgerAfter':self.ledger,'migrations':[]}}
        return {'migrationsApplied':0,'seedRun':False}

    def test_wrong_marker_and_unavailable_rollback_port_stop_before_writes(self):
        initial=self.objects['active.json'];self.objects['active.json']={**initial,'edgeSha256':'f'*64}
        with self.assertRaisesRegex(ValueError,'active-marker-mismatch'):receiver.main(self.release)
        self.objects['active.json']=initial;self.bad_health=18092
        with self.assertRaisesRegex(ValueError,'previous-runtime-not-retained'):receiver.main(self.release)
        for f in (self.install,self.inspect,self.migrate,self.stage,self.put):f.assert_not_called()
        self.assertEqual(self.edge,self.raw)

    def test_failed_acceptance_restores_exact_split_and_uses_three_public_checks(self):
        self.post_switch_fail=True
        initial=self.objects['active.json']
        with self.assertRaisesRegex(RuntimeError,'fixture post-switch refusal'):receiver.main(self.release)
        self.assertEqual(self.edge,self.raw)
        self.assertEqual(self.install.call_count,2)
        self.assertEqual(self.objects['active.json'],initial)
        self.assertTrue((self.root/'pending.json').exists())
        for h in HOSTS:self.get.assert_any_call(h.decode(),'/health',None)
        self.assertNotIn('complete.json',self.objects)

    def test_verified_adoption_retains_both_old_instances_and_persists_previous_routes(self):
        initial=self.objects['active.json']
        with contextlib.redirect_stdout(io.StringIO()):receiver.main(self.release)
        self.assertEqual(self.objects['active.json']['port'],18090)
        self.assertEqual(self.objects['standby.json'],initial)
        self.assertEqual(self.objects['edge.before.caddy'],self.raw)
        self.assertEqual(self.edge.count(b'\treverse_proxy 127.0.0.1:18090\n'),3)
        self.assertTrue(self.objects['complete.json']['oldTargetRetained'])
        self.assertFalse((self.root/'pending.json').exists())
        for h,p in ADOPTION_ROUTES.items():self.get.assert_any_call(h.decode(),'/health',p)
        self.assertFalse(any('stop' in call.args or 'rm' in call.args for call in self.cmd.call_args_list))

    def test_second_update_keeps_the_mixed_routing_usable_and_never_retires_it(self):
        initial=self.objects['active.json']
        with contextlib.redirect_stdout(io.StringIO()):receiver.main(self.release)
        self.assertEqual(self.objects['standby.json'],initial)
        self.assertEqual(self.objects['edge.before.caddy'],self.raw)
        self.assertEqual(self.stopped,[])
        self.source='9'*40
        second={**self.release,'source_sha':self.source,'workflow_sha':self.source,'run_id':502}
        with contextlib.redirect_stdout(io.StringIO()):receiver.main(second)
        self.assertEqual(self.objects['active.json']['port'],18091)
        self.assertEqual(self.objects['standby.json']['port'],18090)
        self.assertEqual(self.stopped,[])
        self.assertTrue(all('alegria-legacy-mixed' not in ' '.join(str(x) for x in call) for call in self.cmd.call_args_list))
        self.assertEqual(self.edge.count(b'\treverse_proxy 127.0.0.1:18091\n'),3)


if __name__=='__main__':unittest.main()
