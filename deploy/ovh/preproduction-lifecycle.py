#!/usr/bin/env python3
"""Pure gate distinguishing first-install seed from persistent OVH releases.

Inputs must come from fixed trusted host policy, independent read-only Neon
probe and authoritative journals. This module neither calls a seed nor a DB.
It is intentionally not wired to the current fake stage controller.
"""
import re


class LifecycleRefused(RuntimeError):
    pass


def need(ok, note):
    if not ok:
        raise LifecycleRefused(note)


ENV='preproduction'
ASSERTED_TARGET_KEYS=('neon_project','neon_branch','neon_endpoint','neon_database','installation_id')


def gate(policy, observed, journal, release):
    """Return non-executable next-step boundary. CI must never choose seed mode."""
    need(policy.get('environment')==observed.get('environment')==release.get('environment')==ENV,
         'non-OVH-preproduction environment')
    need(release.get('ref')=='refs/heads/main' and release.get('intake_verified') is True,
         'unverified main release')
    need('seed' not in release and 'reset' not in release and 'lifecycle' not in release,
         'CI cannot select a database lifecycle action')
    need(all(isinstance(policy.get(k),str) and policy[k] and policy[k]==observed.get(k)
             for k in ASSERTED_TARGET_KEYS), 'unverified or changed dedicated target or installation identity')
    need(observed.get('marker')=='ovh_neon_auth_durable_target' and observed.get('tls_and_roles_verified') is True,
         'Neon target not independently verified')
    need(journal.get('state') not in ('migration-intent','seed-intent','uncertain'),
         'previous write uncertain; reconcile exact remote ledger and seed markers, never replay')
    state=observed.get('initialization')
    if state=='marker-only':
        need(journal.get('state')=='new' and policy.get('bootstrap_enabled') is True
             and observed.get('application_schema_empty') is True and observed.get('seed_marker_absent') is True,
             'initial schema bootstrap is not explicitly armed or empty')
        return {'action':'bootstrap-schema-only','seed_allowed':False,'reset_allowed':False,'writes':False}
    if state=='schema-committed-seed-not-started':
        need(journal.get('state')=='bootstrapped' and policy.get('bootstrap_enabled') is True
             and observed.get('application_data_empty') is True and observed.get('initial_identity_data_empty') is True
             and observed.get('seed_marker_absent') is True,
             'initial seed disallowed on nonempty or unverified state')
        pinned=policy.get('seed_plan_digest')
        need(isinstance(pinned,str) and re.fullmatch(r'sha256:[a-f0-9]{64}',pinned) and pinned==release.get('reviewed_seed_plan_digest')
             and release.get('seed_is_insert_only') is True, 'approved initial-only seed proof missing')
        return {'action':'initial-insert-only-seed','seed_allowed':True,'reset_allowed':False,'writes':False}
    if state=='initialized':
        need(journal.get('state')=='initialized' and observed.get('seed_marker_committed') is True,
             'persistent installation not reconciled; never fall back to bootstrap')
        before=observed.get('migration_ledger_sha256')
        need(isinstance(before,str) and re.fullmatch(r'[a-f0-9]{64}',before) and
             before==release.get('expected_migration_ledger_before'), 'independent pre-release ledger mismatch')
        need(release.get('additive_migrations_reviewed') is True,
             'persistent release has no reviewed compatible migration path')
        return {'action':'persistent-migrations-only','seed_allowed':False,'reset_allowed':False,'writes':False}
    raise LifecycleRefused('unknown lifecycle or lost marker; read-only reconciliation needed')
