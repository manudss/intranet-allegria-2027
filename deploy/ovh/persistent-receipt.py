#!/usr/bin/env python3
"""Compare application results to exact pre-authorized releases, never to caller wishes."""


class WrongReceipt(RuntimeError):
    pass


def need(ok,note):
    if not ok:
        raise WrongReceipt(note)


def check(receipt,release,mode,authority):
    need(isinstance(receipt,dict),'missing persistent receipt')
    expected={'mode':mode,'source':release['source_sha'],'application':'alegria','environment':'preproduction','sql':'committed',
              'migrationManifest':release['images']['migration']['manifest_digest'],
              'runtimeManifest':release['images']['runtime']['manifest_digest']}
    need(all(receipt.get(field)==value for field,value in expected.items()),'receipt does not bind the exact source, image pair and committed operation')
    if mode=='initial-seed':
        expected.update(ledgerSha256=authority['ledger'],planDigest=authority['seed_plan_digest'])
        need(all(receipt.get(field)==value for field,value in expected.items()),'initial seed receipt did not match exact reviewed plan and ledger')
        for key in ('usersCreated','userRoleLinksCreated'):
            need(type(receipt.get(key)) is int and receipt[key]==0, 'initial seed created identity data')
        counts=receipt.get('counts')
        need(isinstance(counts,dict) and set(counts)=={'delegations','placesCreated','roomsCreated','programSequences','documentCategoriesVerified'}
             and all(type(v) is int and 0<v<=1_000_000 for v in counts.values()), 'unconfirmed initial seed counts')
        return {'operation':mode,'ledger':receipt['ledgerSha256'],'planDigest':receipt['planDigest'],'counts':counts}
    if mode=='additive':
        plan=authority['additive_plan']
        need(plan['source']==release['source_sha'] and receipt.get('ledgerBefore')==plan['ledgerBefore']
             and receipt.get('ledgerAfter')==plan['ledgerAfter'] and receipt.get('seedRun') is False,
             'additive receipt did not confirm exact ledgers and no seed')
        applied=receipt.get('migrationsApplied')
        pending=plan['migrations']
        need(isinstance(pending,list) and type(applied) is int and applied==len(pending), 'unconfirmed additive migration count')
        return {'operation':mode,'ledger':receipt['ledgerAfter'],'migrationsApplied':len(pending)}
    raise WrongReceipt('unsupported persistent receipt')
