#!/usr/bin/env python3
"""Preproduction stage state machine, reviewed/tested with fake host actions only.

No platform adapter is wired here. The shell-free fixed receiver must call this
in-process (never through a caller-supplied executable) after binding its exact
receipt to reviewed metadata. No routing or production action is implemented.
"""
from dataclasses import dataclass
import re


class StageError(RuntimeError):
    pass


def require(ok, why):
    if not ok:
        raise StageError(why)


@dataclass(frozen=True)
class Target:
    branch: str
    endpoint: str
    database: str
    origin: str
    migration_role: str
    runtime_role: str
    capture_domain: str
    issuer: str
    project: str
    port: int


@dataclass(frozen=True)
class Ledger:
    first: str
    last: str
    count: int
    sha256: str


def check_migration(receipt, release, target, ledger):
    expected = {'source':release['source_sha'], 'migrationManifest':release['images']['migration']['manifest_digest'],
        'runtimeManifest':release['images']['runtime']['manifest_digest'], 'branch':target.branch,
        'endpoint':target.endpoint, 'database':target.database, 'origin':target.origin, 'migrationRole':target.migration_role,
        'runtimeRole':target.runtime_role, 'captureDomain':target.capture_domain,
        'issuer':target.issuer, 'marker':'ovh_neon_auth_durable_target', 'sql':'committed',
        'connection':'closed', 'first':ledger.first, 'last':ledger.last, 'ledgerSha256':ledger.sha256}
    require(isinstance(receipt,dict) and all(receipt.get(k)==v for k,v in expected.items()), 'migration receipt did not confirm exact target and ledger')
    require(all(receipt.get(key) is True for key in ('wasEmpty','legacyHashPreserved','uniqueProviderIdentity')),
            'migration receipt did not confirm preconditions and constraints')
    require(type(receipt.get('count')) is int and receipt['count']==ledger.count and ledger.count > 0,
            'migration ledger count differs from reviewed source')
    for key in ('users','userRoleLinks'):
        require(type(receipt.get(key)) is int and receipt[key] == 0, 'migration receipt unexpectedly contained users')


def stage(verified, target, ledger, host):
    """Run a single first stage for one fixed dedicated database, not its later upgrades.

    The adapter interface is intentionally narrow; refuses to implement either
    promotion or automatic cleanup. See README for durable journal semantics.
    """
    require(verified.get('result')=='receiver-validated-only' and verified.get('environment')=='preproduction',
            'receipt did not pass preproduction intake')
    require(re.fullmatch(r'alegria-preproduction-next-[0-9a-f]{10}',target.project) and 1024<=target.port<=65535,
            'candidate project or slot is not distinct')
    require(re.fullmatch(r'[0-9a-f]{64}',ledger.sha256) and ledger.count>0, 'reviewed ledger absent')
    # This is database-scoped, not run-scoped: different run IDs or image hashes
    # cannot bypass an earlier uncertain write to the same dedicated target.
    with host.lock(target):
        require(host.journal_state(target)=='new', 'target already attempted; read the ledger instead of repeating')
        host.assert_historical_services_healthy()
        host.preflight(target, verified)   # positive checks, no pull/migration writes
        for role in ('runtime','migration'):
            image=verified['images'][role]
            host.pull(image['ref'])       # --platform linux/amd64; no token, no build or tag
            host.assert_local_image(role, image, verified['source_sha'])
        host.require_running_reserve()
        host.assert_database_ready_readonly(target, verified)  # roles, exact marker, empty app DB
        # Must be O_EXCL and fsync(file + dir) before giving a process write access.
        host.create_migration_intent(target, verified)
        receipt=host.apply_migration_once(target, verified)
        check_migration(receipt, verified, target, ledger)
        host.persist_committed(target, receipt)
        host.assert_database_committed_independently(target, receipt)
        host.require_running_reserve()
        host.assert_slot_still_free(target)
        host.start_candidate_only(target, verified['images']['runtime']['ref'])
        host.assert_local_candidate_healthy(target)
        host.assert_historical_services_healthy()
        host.persist_staged(target)
    return {'result':'candidate-local-healthy', 'environment':'preproduction', 'source_sha':verified['source_sha'],
            'stage_completed':True,'activation_completed':False,'app_auth_test_completed':False}
