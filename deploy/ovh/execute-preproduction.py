#!/usr/bin/env python3
"""Root-local preproduction executor; not the SSH receiver and never a promotion tool."""
import io
import json
from importlib.machinery import SourceFileLoader
import os
from pathlib import Path
import re
import sys
import urllib.request

sys.dont_write_bytecode=True
HERE=Path(__file__).resolve().parent
CONF=Path('/etc/alegria-ovh/preproduction')
LOCKS=(Path('/opt/alegria-preproduction/.deploy.lock'),Path('/opt/alegria-production/.deploy.lock'),CONF/'stage.lock')
load=lambda name:SourceFileLoader('alegria_'+name.replace('-','_'),str(HERE/(name+'.py'))).load_module()
receiver=load('receive-preproduction')
plan=load('plan-release')
registry=load('check-registry-receipt')
host=load('host-readiness')
engine=load('docker-stage-ops')
state=load('executor-state')
results=load('persistent-receipt')
bootstrap=load('stage-controller')


def need(cond,text): state.need(cond,text)


def exact_fields(obj,keys): plan.fields(obj,keys,'host stage policy')


def phase_check(phase,release):
    exact_fields(phase,'schema mode source_sha stage_enabled target slot expected_ledger seed_plan_digest additive_plan')
    need(phase['schema']=='alegria-ovh-stage-policy-v1' and type(phase['stage_enabled']) is bool,'invalid host v1 stage policy')
    need(phase['source_sha']==release['source_sha'] and phase['mode'] in ('bootstrap','initial-seed','additive'),
         'phase does not match independently reviewed immutable release')
    exact_fields(phase['target'],'project branch endpoint database origin migration_role runtime_role capture_domain issuer')
    exact_fields(phase['slot'],'project port containerd_data_root')
    need(re.fullmatch(r'alegria-preproduction-next-[0-9a-f]{10}',phase['slot']['project']) and
         type(phase['slot']['port']) is int and 1024<=phase['slot']['port']<=65535, 'candidate slot not distinct')
    need(re.fullmatch(r'(?=.{1,150}$)[a-zA-Z0-9_-]+',phase['target']['project']), 'reviewed Neon project invalid')
    ledger=phase['expected_ledger']
    if phase['mode']=='bootstrap':
        exact_fields(ledger,'first last count sha256')
        need(type(ledger['count']) is int and ledger['count']>0 and re.fullmatch(r'[a-f0-9]{64}',ledger['sha256'])
             and all(re.fullmatch(r'[A-Za-z0-9]+',ledger[k]) for k in ('first','last')), 'invalid bootstrap ledger review')
        need(phase['seed_plan_digest'] is None and phase['additive_plan'] is None,'bootstrap does not seed or run additive upgrade')
    elif phase['mode']=='initial-seed':
        need(isinstance(ledger,str) and re.fullmatch(r'[a-f0-9]{64}',ledger) and
             re.fullmatch(r'sha256:[a-f0-9]{64}',phase['seed_plan_digest']) and phase['additive_plan'] is None,
             'seed plan is not separately attested')
    else:
        pending=phase['additive_plan']
        exact_fields(pending,'source ledgerBefore ledgerAfter migrations')
        need(ledger is None and phase['seed_plan_digest'] is None and pending['source']==release['source_sha'] and
             all(re.fullmatch(r'[a-f0-9]{64}',pending[k]) for k in ('ledgerBefore','ledgerAfter')) and
             isinstance(pending['migrations'],list) and len(pending['migrations'])<=50,'invalid reviewed additive plan')
        for row in pending['migrations']:
            exact_fields(row,'name timestamp')
            need(re.fullmatch(r'[A-Za-z][A-Za-z0-9]*[0-9]{13}',row['name']) and re.fullmatch(r'[1-9][0-9]{12}',row['timestamp'])
                 and row['name'].endswith(row['timestamp']),'invalid reviewed migration ledger row')


def previous_ok(log,mode,source):
    boot=log.get(('bootstrap','once'))
    seed=log.get(('initial-seed','once'))
    if mode=='bootstrap':
        need(not log,'already initialized or attempted; read remote ledger instead of re-bootstrap')
    elif mode=='initial-seed':
        need(boot is not None and boot['source_sha']==source and seed is None, 'initial seed only after same source schema bootstrap, never repeat')
    else:
        need(boot is not None and seed is not None and ('additive',source) not in log, 'not initialized or additive release already attempted')
    return boot,seed


def marker_equal(observed,committed):
    return observed=={'source':committed['source_sha'],'ledger_sha256':committed['ledger'],
                      'plan_digest':committed['planDigest'],'counts':committed['counts']}


def run_stage(release,phase,journal,driver,audit,http_health,old_health,reserve):
    need(release.get('result')=='receiver-validated-only' and release.get('environment')=='preproduction', 'preproduction receiver binding missing')
    phase_check(phase,release)
    mode=phase['mode']; target=phase['target']; slot=phase['slot']; source=release['source_sha']
    mig=release['images']['migration']['ref']
    rt=release['images']['runtime']['ref']
    boot_log,seed_log=previous_ok(journal.view(),mode,source)
    read=audit(); project=slot['project']
    if not phase['stage_enabled']:
        return {'result':'host-ready-readonly','mode':mode,'stage_completed':False,'details':read}
    for role,image in release['images'].items():
        driver.pull(image['ref'])
        driver.assert_image(image,source)
    reserve()
    need(driver.database_probe('runtime',mig).get('result')=='runtime-db-identity-verified', 'runtime DB not verified')
    if mode=='bootstrap':
        need(driver.database_probe('before-migration',mig).get('result')=='dedicated-empty-db-identity-verified','bootstrap target is not empty')
    elif mode=='initial-seed':
        ledger=phase['expected_ledger']
        need(boot_log['ledger']==ledger and driver.database_probe('seed-status',mig,ledger).get('result')=='seed-absent-empty-scopes',
             'pre-seed state differs from committed bootstrap')
    else:
        before=phase['additive_plan']['ledgerBefore']
        seed_read=driver.database_probe('seed-status',mig,before)
        need(seed_read.get('result')=='seed-marker-read' and marker_equal(seed_read.get('marker'),seed_log),
             'initialized seed marker differs from the verified seed journal')
    journal.put(mode,source,'intent',{'release_images':release['images']})
    if mode=='bootstrap':
        led=bootstrap.Ledger(**phase['expected_ledger'])
        t=bootstrap.Target(branch=target['branch'],endpoint=target['endpoint'],database=target['database'],origin=target['origin'],
                           migration_role=target['migration_role'],runtime_role=target['runtime_role'],capture_domain=target['capture_domain'],
                           issuer=target['issuer'],project=project,port=slot['port'])
        receipt=driver.apply_first_migration(project,release)
        bootstrap.check_migration(receipt,release,t,led)
        need(driver.database_probe('after-migration',mig,led.sha256).get('result')=='independent-ledger-verified', 'bootstrap ledger readback did not match')
        journal.put(mode,source,'committed',{'ledger':led.sha256})
        return {'result':'bootstrap-committed-readback','stage_completed':False,'activation_completed':False}
    auth={'ledger':phase['expected_ledger'],'seed_plan_digest':phase['seed_plan_digest'],'additive_plan':phase['additive_plan']}
    receipt=driver.persistent_step(project,release,mode,auth)
    confirmed=results.check(receipt,release,mode,auth)
    readback=driver.database_probe('seed-status',mig,confirmed['ledger'])
    expected_seed={'source_sha':source,**confirmed} if mode=='initial-seed' else seed_log
    need(readback.get('result')=='seed-marker-read' and marker_equal(readback.get('marker'),expected_seed), 'persistent operation not independently confirmed')
    journal.put(mode,source,'committed',confirmed)
    reserve(); audit()
    journal.put('startup',source,'intent',{'ref':rt,'project':project,'port':slot['port']})
    driver.start_candidate_only(project,slot['port'],rt,target['origin'])
    need(http_health(slot['port']) and old_health()==read['old_container_ids'], 'candidate or historical service health/routing identity changed')
    journal.put('startup',source,'committed',{'ref':rt,'project':project,'port':slot['port']})
    return {'result':'candidate-local-healthy','source_sha':source,'mode':mode,'stage_completed':True,
            'auth_recette_completed':False,'activation_completed':False}


def main(*, fresh_host=False):
    need(len(sys.argv)==1 and os.geteuid()==0 and not os.environ.get('SSH_ORIGINAL_COMMAND'), 'root-local executor refuses arguments and forced SSH use')
    receiver.trusted_dir(HERE); conf=receiver.trusted_dir(CONF)
    refs=host.FRESH_PROFILE if fresh_host else host.LEGACY_PROFILE
    locks=(Path('/opt/alegria-ovh-preprod-isolated/.deploy.lock'),Path('/run/alegria-edge-update.lock'),CONF/'stage.lock') if fresh_host else LOCKS
    root_files=receiver.trusted_dir(conf/'slot-files'); registry_dir=receiver.trusted_dir(conf/'registry')
    journal_dir=receiver.trusted_dir(conf/'journal')
    cfg=lambda name:plan.read_input(conf/name,trusted=True)
    release,cap,proof,phase=[cfg(name) for name in ('release.json','capacity.json','reviewed-source.json','phase.json')]
    released=receiver.receive(io.BytesIO(json.dumps(release,separators=(',',':')).encode('ascii')+b'\n'),cap,proof,
                             lambda n:registry.pair_bytes(registry_dir,n),plan.space)
    phase_check(phase,released)
    need(released.get('result')=='receiver-validated-only','host intake failed')
    runtime,migration=[state.protected_env(root_files/name) for name in ('runtime.env','migration.env')]
    state.check_env(runtime,migration,phase['target'],fresh_demo=fresh_host)
    slot=phase['slot']; target=phase['target']
    if fresh_host:
        need(phase['stage_enabled'] is False, 'fresh-host stage unarmed until reviewed managed-demo-seed and issuer proof are wired')
        need(slot['port']==18087, 'fresh-host candidate port must not collide with 18081 or annexes')
        need(target['origin']=='https://test-intranet.alegria2027.fr', 'fresh-host Auth primary origin must be the reviewed test intranet')
        need(target['database'] not in ('allegria_preprod_ovh','allegria_auth_preprod'), 'do not reuse the live legacy or reserved rehearsal database')
    driver=engine.Engine(root_files)
    host_policy={**cap,'containerd_data_root':slot['containerd_data_root']}
    preflight=lambda:host.audit({**host_policy,'min_before_bytes':cap['peak_bytes']+cap['reserve_bytes']},slot['project'],slot['port'],reference=refs)
    later=lambda:host.audit({**host_policy,'min_before_bytes':cap['reserve_bytes']},slot['project'],slot['port'],reference=refs)
    checks=[0]
    def audit():
        checks[0]+=1
        return preflight() if checks[0]==1 else later()
    def reserve():
        need(all(host.fs(p)[0]==cap['required_device'] and host.fs(p)[1]>=cap['reserve_bytes']
                 for p in (cap['data_root'],slot['containerd_data_root'])), 'operating reserve below reviewed threshold')
    def old_health():
        result={}
        for name in refs:
            data=host.read(*host.DOCKER,'inspect','--type','container','--format','{{.Id}} {{.State.Health.Status}}',name).strip().split()
            need(len(data)==2 and data[1]=='healthy','historical API no longer healthy')
            result[name]=data[0]
        return result
    def health(port):
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self,*args,**kwargs): return None
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
        with opener.open(f'http://127.0.0.1:{port}/health',timeout=5) as resp:
            return resp.status==200
    for lock in locks:
        receiver.trusted_dir(lock.parent)
    with state.exclusive_locks(locks):
        fd=os.open(journal_dir,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:
            journal=state.OperationJournal(fd,(target['project'],target['branch'],target['database']))
            outcome=run_stage(released,phase,journal,driver,audit,health,old_health,reserve)
        finally: os.close(fd)
    print(json.dumps(outcome,sort_keys=True))


if __name__=='__main__':
    try: main()
    except (state.StateError,ValueError,TypeError,KeyError,OSError,
            host.NotReady,engine.EngineError,results.WrongReceipt,bootstrap.StageError) as exc:
        own=(state.StateError,host.NotReady,engine.EngineError,results.WrongReceipt,bootstrap.StageError)
        raise SystemExit('local stage stopped: '+(str(exc) if isinstance(exc,own) else 'missing or invalid evidence; inspect journals before retry')) from None
