#!/usr/bin/env python3
from importlib.machinery import SourceFileLoader
from pathlib import Path
import os
import tempfile

m=SourceFileLoader('alegria_execute',str(Path(__file__).with_name('execute-preproduction.py'))).load_module()
source='a'*40
initial='1'*64
after_next='2'*64
seed_plan='sha256:'+'3'*64
counts={'delegations':3,'placesCreated':4,'roomsCreated':5,'programSequences':6,'documentCategoriesVerified':7}
project='alegria-preproduction-next-123456789a'
target={'project':'fictional','branch':'br-fixture','endpoint':'ep-fixture','database':'fixture_preprod',
        'origin':'https://fixture.invalid','issuer':'https://ep-fixture.neonauth.region.provider.neon.tech/fixture_preprod/auth',
        'migration_role':'fixture_migration','runtime_role':'fixture_runtime','capture_domain':'mail.fixture.invalid'}
pkg='ghcr.io/manudss/intranet-allegria-2027-preproduction'

def release(rev):
    return {'result':'receiver-validated-only','environment':'preproduction','source_sha':rev,'images':{
        role:{'manifest_digest':'sha256:'+x*64,'ref':pkg+'@sha256:'+x*64} for role,x in [('runtime','d'),('migration','e')]}}

def phase(mode,rev=source,armed=True):
    led={'first':'First','last':'Last','count':54,'sha256':initial}
    return {'schema':'alegria-ovh-stage-policy-v1','mode':mode,'source_sha':rev,'stage_enabled':armed,'target':target,
            'slot':{'project':project,'port':18099,'containerd_data_root':'/fictional'},
            'expected_ledger':led if mode=='bootstrap' else initial if mode=='initial-seed' else None,
            'seed_plan_digest':seed_plan if mode=='initial-seed' else None,
            'additive_plan':{'source':rev,'ledgerBefore':initial,'ledgerAfter':after_next,
            'migrations':[{'name':'AddNote1792200000000','timestamp':'1792200000000'}]} if mode=='additive' else None}

class Fake:
    def __init__(self): self.events=[]; self.marker=None; self.ledger=None; self.fail_seed=False; self.fail_start=False
    def pull(self,*a): self.events.append('pull')
    def assert_image(self,*a): self.events.append('inspect-image')
    def start_candidate_only(self,*a):
        self.events.append('start-only-candidate')
        if self.fail_start: raise m.engine.EngineError('fixture startup failure')
    def database_probe(self,mode,ref,ledger=None):
        self.events.append(mode)
        if mode=='runtime': return {'result':'runtime-db-identity-verified'}
        if mode=='before-migration': return {'result':'dedicated-empty-db-identity-verified'}
        assert ledger==self.ledger
        if mode=='after-migration': return {'result':'independent-ledger-verified'}
        if self.marker is not None: return {'result':'seed-marker-read','marker':self.marker}
        return {'result':'seed-absent-empty-scopes'}
    @staticmethod
    def base(rev,mode): return {'mode':mode,'source':rev,'environment':'preproduction','application':'alegria','sql':'committed',
            'migrationManifest':'sha256:'+'e'*64,'runtimeManifest':'sha256:'+'d'*64}
    def apply_first_migration(self,project,release):
        self.events.append('bootstrap-only'); self.ledger=initial
        return {**self.base(release['source_sha'],'bootstrap'),'branch':target['branch'],'endpoint':target['endpoint'],
            'database':target['database'],'origin':target['origin'],'migrationRole':target['migration_role'],
            'runtimeRole':target['runtime_role'],'captureDomain':target['capture_domain'],'issuer':target['issuer'],
            'marker':'ovh_neon_auth_durable_target','connection':'closed','first':'First','last':'Last','ledgerSha256':initial,
            'wasEmpty':True,'legacyHashPreserved':True,'uniqueProviderIdentity':True,'count':54,'users':0,'userRoleLinks':0}
    def persistent_step(self,project,release,mode,authority):
        self.events.append(mode)
        if mode=='initial-seed':
            self.marker={'source':source,'ledger_sha256':initial,'plan_digest':seed_plan,'counts':counts}
            if self.fail_seed: raise m.engine.EngineError('uncertain seed result after simulated commit')
            return {**self.base(source,mode),'counts':counts,'usersCreated':0,'userRoleLinksCreated':0,'ledgerSha256':initial,'planDigest':seed_plan}
        self.ledger=after_next
        return {**self.base(release['source_sha'],mode),'ledgerBefore':initial,'ledgerAfter':after_next,'migrationsApplied':1,'seedRun':False}

old={'api':'old-id'}

def run(mode,fd,h,rev=source,arm=True,mut=lambda p:p):
    j=m.state.OperationJournal(fd,(target['project'],target['branch'],target['database']))
    return m.run_stage(release(rev),mut(phase(mode,rev,arm)),j,h,lambda:{'old_container_ids':old},lambda _:True,lambda:old,lambda:None)


def refuse(msg,act):
    try: act()
    except (m.state.StateError,m.engine.EngineError,m.results.WrongReceipt) as e: assert msg in str(e), str(e)
    else: raise AssertionError(msg)


with tempfile.TemporaryDirectory() as scratch:
    fd=os.open(scratch,os.O_RDONLY|os.O_DIRECTORY)
    try:
        h=Fake()
        read=run('bootstrap',fd,h,arm=False); assert read['result']=='host-ready-readonly' and h.events==[]
        refuse('not initialized',lambda:run('additive',fd,h,rev='b'*40))
        assert run('bootstrap',fd,h)['result']=='bootstrap-committed-readback'
        refuse('re-bootstrap',lambda:run('bootstrap',fd,h))
        assert run('initial-seed',fd,h)['stage_completed'] is True
        refuse('never repeat',lambda:run('initial-seed',fd,h))
        applied=run('additive',fd,h,rev='b'*40)
        assert applied['stage_completed'] and not applied['activation_completed'] and not applied['auth_recette_completed']
        assert h.events.count('initial-seed')==h.events.count('bootstrap-only')==1
        assert h.events.count('start-only-candidate')==2
        refuse('already attempted',lambda:run('additive',fd,h,rev='b'*40))
    finally: os.close(fd)

with tempfile.TemporaryDirectory() as scratch:
    fd=os.open(scratch,os.O_RDONLY|os.O_DIRECTORY)
    try:
        h=Fake(); h.fail_seed=True; run('bootstrap',fd,h)
        refuse('uncertain seed',lambda:run('initial-seed',fd,h))
        assert h.marker is not None
        refuse('unfinished journal',lambda:run('initial-seed',fd,h))
        refuse('unfinished journal',lambda:run('additive',fd,h,rev='c'*40))
        assert h.events.count('initial-seed')==1 and 'start-only-candidate' not in h.events
    finally: os.close(fd)

runtime={
    'OVH_AUTH_TARGET_BRANCH':target['branch'],'OVH_AUTH_TARGET_ENDPOINT':target['endpoint'],'OVH_AUTH_TARGET_DATABASE':target['database'],
    'OVH_AUTH_TARGET_ORIGIN':target['origin'],'OVH_AUTH_TARGET_RUNTIME_ROLE':target['runtime_role'],'OVH_AUTH_TARGET_MIGRATION_ROLE':target['migration_role'],
    'OVH_AUTH_TARGET_CAPTURE_DOMAIN':target['capture_domain'],'NEON_AUTH_APP_ORIGIN':target['origin'],'NEON_AUTH_BASE_URL':target['issuer'],
    'ALEGRIA_PREPROD_STRICT_DB':'true','NEON_AUTH_DURABLE_CANARY':'true',
    'DATABASE_URL':'postgresql://fixture_runtime:fictional@ep-fixture-pooler.region.provider.neon.tech/fixture_preprod?sslmode=verify-full'}
mig={**runtime,'DATABASE_URL_DIRECT':'postgresql://fixture_migration:fictional@ep-fixture.region.provider.neon.tech/fixture_preprod?sslmode=verify-full',
     'NEON_AUTH_SEED_TARGET':'durable-ovh-preprod'}
m.state.check_env(runtime,mig,target)
refuse('unexpected or missing',lambda:m.state.check_env({**runtime,'DATABASE_URL_DIRECT':mig['DATABASE_URL_DIRECT']},mig,target))
refuse('unexpected or missing',lambda:m.state.check_env({**runtime,'NEON_AUTH_OVH_TEST_SIGNUP':'capture-only'},mig,target))
wrong={**mig,'DATABASE_URL_DIRECT':mig['DATABASE_URL_DIRECT'].replace('ep-fixture.', 'ep-render-main.')}
refuse('exact role',lambda:m.state.check_env(runtime,wrong,target))

# Bloc Mailman de preprod : absent par defaut, complet et strict quand il est declare.
mailman={'ALEGRIA_MAILMAN_MODE':'preproduction','ALEGRIA_MAILMAN_LIST_DOMAIN':'test.liste.alegria2027.fr',
         'ALEGRIA_MAILMAN_STAGE_INSTANCE':'recette','ALEGRIA_MAILMAN_CORE_URL':'http://core:8001/3.1/',
         'ALEGRIA_MAILMAN_CORE_USER':'mailman-rest',
         'ALEGRIA_MAILMAN_CORE_PASSWORD':'fixture-rest-7f3c9a1b5d2e8c40',
         'ALEGRIA_MAILMAN_WRITE_ENABLED':'true','ALEGRIA_MAILMAN_SYNC_ENABLED':'true',
         'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS':'60'}
m.state.check_env({**runtime,**mailman},mig,target)
refuse('complete or absent',lambda:m.state.check_env({**runtime,**{k:v for k,v in mailman.items() if k!='ALEGRIA_MAILMAN_CORE_PASSWORD'}},mig,target))
refuse('runtime environment only',lambda:m.state.check_env(runtime,{**mig,**mailman},target))
refuse('not preproduction',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_MODE':'production'},mig,target))
refuse('staging domain',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_LIST_DOMAIN':'liste.alegria2027.fr'},mig,target))
refuse('stage instance',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_STAGE_INSTANCE':'Recette 1'},mig,target))
refuse('internal network',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_CORE_URL':'https://core.alegria2027.fr/3.1/'},mig,target))
refuse('managed one',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_CORE_USER':'restadmin'},mig,target))
refuse('placeholder',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_CORE_PASSWORD':'motdepasse-exemple'},mig,target))
refuse('enable flag',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_WRITE_ENABLED':'yes'},mig,target))
refuse('requires the synchronization loop',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_SYNC_ENABLED':'false'},mig,target))
refuse('synchronization interval',lambda:m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS':'5'},mig,target))
# La boucle seule, sans ecriture, reste acceptee : c'est un mode d'observation.
m.state.check_env({**runtime,**mailman,'ALEGRIA_MAILMAN_WRITE_ENABLED':'false'},mig,target)
print('OK: host executor lifecycle across real fsynced journal and mocked Docker/Neon; no replay after ambiguous commit; no Render, prod, activation or real writes.')
