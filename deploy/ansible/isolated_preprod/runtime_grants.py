#!/usr/bin/env python3
"""Explicit, bounded grants for the reviewed historical app tables and sequences."""
import os, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_initialize as i
from psycopg import connect, sql
p=i.p; g=i.g
TECHNICAL=frozenset(('migrations','person_notes_split_log','places_access_log'))
APPEND=frozenset(('access_audit_logs','access_rule_logs','access_scan_events','mission_status_logs','program_change_logs','registration_audit','rgpd_audit_events','shift_status_logs','volunteer_audit_logs','registration_health_versions'))
ALL=['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']


def plan(c):
    names={line.split(b'\t')[0].decode() for line in i.verified_ref('expected-fd47-preseed-counts.tsv',i.PRESEED).splitlines()}
    observed={(ns,t,owner) for ns,t,owner in i.tables(c)}
    g.require(observed=={('public',t,p.MIGRATE) for t in names} and TECHNICAL|APPEND<=names,'isolated table catalog changed')
    tablemap={t: ([] if t in TECHNICAL else ALL[:2] if t in APPEND else ALL[:4]) for t in names}
    seqs=c.execute("""SELECT s.relname,t.relname,pg_get_userbyid(s.relowner) FROM pg_class s JOIN pg_namespace sn ON sn.oid=s.relnamespace
       LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=s.oid AND d.refclassid='pg_class'::regclass AND d.refobjsubid>0 AND d.deptype IN ('a','i')
       LEFT JOIN pg_class t ON t.oid=d.refobjid WHERE s.relkind='S' AND sn.nspname='public' ORDER BY s.relname""").fetchall()
    g.require(len({s for s,t,o in seqs})==len(seqs) and all(o==p.MIGRATE for s,t,o in seqs),'unexpected sequence catalog')
    return tablemap,{s:t in names and 'INSERT' in tablemap[t] for s,t,o in seqs}


def verify(c,tablemap,seqmap):
    for t,rights in sorted(tablemap.items()):
        all_rights=c.execute("SELECT array_agg(v ORDER BY v) FILTER(WHERE has_table_privilege(%s, %s, v)) FROM unnest(%s::text[]) AS u(v)",(p.RUNTIME,'public.'+t,ALL)).fetchone()[0] or []
        g.require(sorted(rights)==all_rights,'unexpected runtime table privilege')
        anygrant=c.execute("SELECT EXISTS(SELECT 1 FROM unnest(%s::text[]) v WHERE has_table_privilege(%s,%s,v||' WITH GRANT OPTION'))",(ALL,p.RUNTIME,'public.'+t)).fetchone()[0]
        g.require(not anygrant,'unexpected runtime grant option')
    for s,allowed in seqmap.items():
        got=c.execute("SELECT has_sequence_privilege(%s,%s,'USAGE'), has_sequence_privilege(%s,%s,'UPDATE')",(p.RUNTIME,'public.'+s,p.RUNTIME,'public.'+s)).fetchone()
        g.require(got==(allowed,False),'unexpected runtime sequence privilege')


def main():
    g.require(os.environ.get('GITHUB_REPOSITORY')==g.REPO and os.environ.get('GITHUB_REF')==g.REF and os.environ.get('GITHUB_RUN_ATTEMPT')=='1','wrong run context')
    g.require(os.environ.pop('ISOLATED_INITIALIZATION_RECEIPT','')=='51926153045','missing same-target initialization reconciliation receipt')
    g.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    mpw=os.environ.pop('ISOLATED_NEON_MIGRATOR_PASSWORD',''); rp=os.environ.pop('ISOLATED_NEON_RUNTIME_PASSWORD','')
    g.require(mpw and rp and mpw!=rp,'missing separate credential')
    params=dict(host=g.HOST,port=5432,dbname=p.DB,sslmode='verify-full',sslrootcert='/etc/ssl/certs/ca-certificates.crt',connect_timeout=8,autocommit=True)
    with connect(**params,user=p.MIGRATE,password=mpw) as c:
        p.session(c,p.DB,p.MIGRATE)
        with c.transaction():
            i.no_auth(c)
            g.require(p.acl(c)==p.attributes(True) and i.ledger(c)==i.verified_ref('expected-fd47-ledger.tsv',i.LEDGER),'target ACL or ledger differs')
            g.require(c.execute('SELECT count(*) FROM public.users').fetchone()==(140,),'fictitious seed count differs')
            tables,seqs=plan(c)
            for t,rights in sorted(tables.items()):
                if rights:
                    c.execute(sql.SQL('GRANT {} ON TABLE public.{} TO {}').format(sql.SQL(', ').join(map(sql.SQL,rights)),sql.Identifier(t),sql.Identifier(p.RUNTIME)))
            for s,needed in seqs.items():
                if needed:
                    c.execute(sql.SQL('GRANT USAGE ON SEQUENCE public.{} TO {}').format(sql.Identifier(s),sql.Identifier(p.RUNTIME)))
            verify(c,tables,seqs)
    with connect(**params,user=p.RUNTIME,password=rp,options='-c default_transaction_read_only=on') as c:
        p.session(c,p.DB,p.RUNTIME)
        i.no_auth(c)
        g.require(p.acl(c)==p.attributes(True),'runtime SQL role settings changed')
        verify(c,tables,seqs)
        g.require(c.execute('SELECT count(*) FROM public.users').fetchone()==(140,),'runtime read proof changed')
    print('Runtime matched explicit reviewed table and related sequence ACLs. No DDL, TEMP, ledger, migration-only controls, TRUNCATE, or grant option.',flush=True)


if __name__=='__main__':
    try: main()
    except g.Refused as exc: sys.exit(str(exc))
    except Exception: sys.exit('Runtime grants or TLS check failed; raw driver output suppressed. Reconcile before deploying.')
