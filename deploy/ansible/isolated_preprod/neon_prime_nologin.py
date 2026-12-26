#!/usr/bin/env python3
"""Prime passwords while both verified SQL-created roles remain NOLOGIN."""
import os
import re
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_provision as p
from psycopg import Error, sql

phase='context'


def no_clients(con):
    users=con.execute("SELECT count(*) FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND datname IS NOT NULL AND COALESCE(backend_type,'client backend')='client backend' AND NOT COALESCE((datname='postgres' AND usename='cloud_admin' AND client_addr IN ('127.0.0.1'::inet,'::1'::inet) AND state='idle' AND xact_start IS NULL), false)").fetchone()[0]
    p.gate.require(users==0,'unexpected existing client sessions; stop before any changes')


def main():
    global phase
    g=p.gate
    g.require(os.environ.get('GITHUB_REPOSITORY')==g.REPO and os.environ.get('GITHUB_REF')==g.REF and os.environ.get('GITHUB_EVENT_NAME')=='push' and os.environ.get('GITHUB_RUN_ATTEMPT')=='1','unreviewed context')
    g.require(os.environ.pop('RECONCILE_RUN_ID','')=='51924450899','wrong reconciliation receipt')
    g.require(os.environ.pop('SYSTEM_SESSION_PROBE_ID','')=='51925340304','missing platform-only session receipt')
    g.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    key=os.environ.pop('NEON_API_KEY','')
    temps={p.MIGRATE:os.environ.pop('ISOLATED_NEON_MIGRATOR_PASSWORD',''),p.RUNTIME:os.environ.pop('ISOLATED_NEON_RUNTIME_PASSWORD','')}
    g.require(key and len(set(temps.values()))==2 and all(32<=len(x)<=128 and x.isascii() and x.isprintable() for x in temps.values()),'temporary credential requirements not met')
    read=g.get_factory(key)
    phase='dedicated inventory'
    g.management(read,new_db=p.DB,new_roles=(p.MIGRATE,p.RUNTIME))
    for db in sorted(g.NEIGHBORS):
        phase='neighbor read-only ACL'
        with p.connect_owner(db,g.admin_password(read,db),readonly=True) as old:
            p.session(old,db,g.OWNER)
            p.neighbor_unchanged(old)
            no_clients(old)
    phase='new database TLS attestation'
    pw=g.admin_password(read,p.DB,extra_allowed=(p.DB,))
    with p.connect_owner(p.DB,pw) as new:
        p.session(new,p.DB,g.OWNER)
        with new.transaction():
            phase='database is empty and disabled'
            no_clients(new)
            g.require(p.acl(new)==p.attributes(False),'either role is enabled or ACL differs')
            n=new.execute("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND left(n.nspname,3)<>'pg_'").fetchone()[0]
            g.require(n==0,'new database is not empty')
            print('No unapproved sessions observed; only the documented provider-internal tuple is ignored.',flush=True)
            phase='set unusable temporary passwords'
            for role in (p.MIGRATE,p.RUNTIME):
                # Short-lived placeholders only. Neon requires this over verified TLS; the
                # vendor may retain statements. These roles remain NOLOGIN until replacement.
                new.execute(sql.SQL('ALTER ROLE {} PASSWORD {}').format(sql.Identifier(role),sql.Literal(temps.pop(role))))
            phase='pre-commit verify both still disabled'
            g.require(p.acl(new)==p.attributes(False),'ACL differs or role not NOLOGIN')
            phase='commit temporary passwords for NOLOGIN roles'
        phase='post-commit disabled verification'
        g.require(p.acl(new)==p.attributes(False),'post-commit ACL differs')
    print('Two temporary credentials applied through verified TLS. Both roles remain NOLOGIN. No migration/seed and no neighbor mutation.',flush=True)


if __name__=='__main__':
    try:
        main()
    except p.gate.Refused as exc:
        sys.exit(str(exc))
    except Error as exc:
        code=exc.sqlstate or ''
        sys.exit(f'Failed during {phase}; SQLSTATE {code if re.fullmatch(r"[0-9A-Z]{5}",code) else "unavailable"}. Reconcile before any repeat.')
    except Exception:
        sys.exit(f'Failed during {phase}; no exception detail printed. Reconcile before any repeat.')
