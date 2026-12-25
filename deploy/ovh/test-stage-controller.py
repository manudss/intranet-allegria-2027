#!/usr/bin/env python3
from contextlib import contextmanager
from importlib.machinery import SourceFileLoader
from pathlib import Path

m=SourceFileLoader('stage_controller',str(Path(__file__).with_name('stage-controller.py'))).load_module()
t=m.Target('br-fictional','ep-fictional','test_db','https://fixture.invalid','migrator','runner','capture.invalid','https://issuer.invalid/auth','alegria-preproduction-next-123456789a',18099)
l=m.Ledger('First','Last',37,'9'*64)
r={'result':'receiver-validated-only','environment':'preproduction','source_sha':'a'*40,
   'images': {role:{'manifest_digest':'sha256:'+n*64,'ref':'fake@sha256:'+n*64} for role,n in [('runtime','a'),('migration','b')]}}

class Host:
    def __init__(self, fail=None): self.events=[]; self.journal='new'; self.fail=fail
    @contextmanager
    def lock(self,*_):
        self.events.append('lock')
        try: yield
        finally: self.events.append('unlock')
    def journal_state(self,*_): return self.journal
    def create_migration_intent(self,*_): self.events.append('intent'); assert self.journal=='new'; self.journal='intent'
    def apply_migration_once(self,*_):
        self.events.append('migrate'); assert self.journal=='intent'
        if self.fail=='ambiguous': raise m.StageError('ambiguous')
        return {'source':r['source_sha'],'migrationManifest':r['images']['migration']['manifest_digest'],
            'runtimeManifest':r['images']['runtime']['manifest_digest'],'branch':t.branch,'endpoint':t.endpoint,
            'database':t.database if self.fail!='bad-receipt' else 'wrong','origin':t.origin,'migrationRole':t.migration_role,'runtimeRole':t.runtime_role,'captureDomain':t.capture_domain,
            'issuer':t.issuer,'marker':'ovh_neon_auth_durable_target','sql':'committed','connection':'closed',
            'first':l.first,'last':l.last,'ledgerSha256':l.sha256,'count':l.count,'users':0,'userRoleLinks':0,
            'wasEmpty':True,'legacyHashPreserved':True,'uniqueProviderIdentity':True}
    def persist_committed(self,*_): self.events.append('committed'); self.journal='committed'
    def persist_staged(self,*_): self.events.append('staged'); self.journal='staged'
    def __getattr__(self, event):
        def call(*_):
            self.events.append(event)
            if event==self.fail: raise m.StageError(event)
        return call

ok=Host(); got=m.stage(r,t,l,ok); assert got['stage_completed'] and not got['activation_completed'] and not got['app_auth_test_completed']
assert ok.events==['lock','assert_historical_services_healthy','preflight','pull','assert_local_image','pull','assert_local_image',
    'require_running_reserve','assert_database_ready_readonly','intent','migrate','committed','assert_database_committed_independently',
    'require_running_reserve','assert_slot_still_free','start_candidate_only','assert_local_candidate_healthy',
    'assert_historical_services_healthy','staged','unlock']

def fail(msg, h):
    try: m.stage(r,t,l,h)
    except m.StageError as e: assert msg in str(e), str(e)
    else: raise AssertionError(msg)

for method in ('preflight','pull','assert_local_image','assert_database_ready_readonly'):
    h=Host(method); fail(method,h); assert 'migrate' not in h.events and h.journal=='new'
for method,error,state in [('ambiguous','ambiguous','intent'),('bad-receipt','exact target','intent'),
                            ('assert_database_committed_independently','independently','committed'),
                            ('assert_slot_still_free','slot','committed'),('assert_local_candidate_healthy','candidate','committed')]:
    h=Host(method); fail(error,h); assert h.journal==state
    fail('already attempted',h); assert h.events.count('migrate')==1
    assert 'staged' not in h.events
fail('already attempted',ok); assert ok.events.count('migrate')==1
print('OK: operation order and stop conditions verified with fake host; no retry after an uncertain/committed migration, no activation path.')
