from importlib.machinery import SourceFileLoader
from pathlib import Path
m=SourceFileLoader('alegria_lifecycle',str(Path(__file__).with_name('preproduction-lifecycle.py'))).load_module()
identity={'environment':'preproduction','neon_project':'example-1','neon_branch':'br-persistent','neon_endpoint':'ep-persistent',
          'neon_database':'fictional_preprod','installation_id':'test-installation-identifier'}
observed={**identity,'marker':'ovh_neon_auth_durable_target','tls_and_roles_verified':True,
          'seed_marker_absent':True,'application_schema_empty':True,'initialization':'marker-only'}
policy={**identity,'bootstrap_enabled':True,'seed_plan_digest':'sha256:'+'a'*64}
release={'environment':'preproduction','ref':'refs/heads/main','intake_verified':True}
initial={**observed,'initialization':'schema-committed-seed-not-started','application_data_empty':True,'initial_identity_data_empty':True}
steady={**observed,'initialization':'initialized','seed_marker_absent':False,'seed_marker_committed':True,'migration_ledger_sha256':'b'*64}
seed_review={**release,'seed_is_insert_only':True,'reviewed_seed_plan_digest':policy['seed_plan_digest']}
steady_review={**release,'additive_migrations_reviewed':True,'expected_migration_ledger_before':steady['migration_ledger_sha256']}
call=lambda obs=observed, state='new', rel=release, p=policy:m.gate(p,obs,{'state':state},rel)

def rejects(text, call):
    try: call()
    except m.LifecycleRefused as e: assert text in str(e), str(e)
    else: raise AssertionError('unsafe lifecycle accepted')

assert call()['action']=='bootstrap-schema-only' and call()['seed_allowed'] is False
assert call(initial,'bootstrapped',seed_review)['action']=='initial-insert-only-seed'
assert call(steady,'initialized',steady_review)['action']=='persistent-migrations-only'
for what, payload in [('neon_branch','br-render-main'),('neon_endpoint','ep-other'),('neon_database','postgres'),('installation_id','copied')]:
    rejects('dedicated target',lambda:call({**observed,what:payload}))
rejects('non-OVH',lambda:call(rel={**release,'environment':'production'}))
rejects('lifecycle action',lambda:call(rel={**release,'seed':True}))
rejects('lifecycle action',lambda:call(steady,'initialized',{**steady_review,'reset':True}))
rejects('previous write uncertain',lambda:call(initial,'seed-intent',seed_review))
rejects('nonempty',lambda:call({**initial,'application_data_empty':False},'bootstrapped',seed_review))
rejects('nonempty',lambda:call({**initial,'initial_identity_data_empty':False},'bootstrapped',seed_review))
rejects('seed proof',lambda:call(initial,'bootstrapped',release))
rejects('not reconciled',lambda:call(steady,'new',steady_review))
rejects('ledger mismatch',lambda:call(steady,'initialized',{**steady_review,'expected_migration_ledger_before':'c'*64}))
rejects('not explicitly armed',lambda:call(p={**policy,'bootstrap_enabled':False}))
print('OK: bootstrap distinct, seed only insert-only and empty, steady migrations only, other targets and ambiguous attempts fail closed.')
