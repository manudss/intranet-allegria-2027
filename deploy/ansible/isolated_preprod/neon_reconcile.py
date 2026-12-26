#!/usr/bin/env python3
"""Read-only reconciliation of the observed one-attempt dedicated DB creation."""
import os
import re
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_provision as p
from psycopg import Error

phase = 'context'


def main():
    global phase
    gate = p.gate
    gate.require(os.environ.get('GITHUB_REPOSITORY') == gate.REPO and os.environ.get('GITHUB_REF') == gate.REF and os.environ.get('GITHUB_EVENT_NAME') == 'push' and os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'unreviewed reconciliation execution')
    gate.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    key = os.environ.pop('NEON_API_KEY','')
    gate.require(key,'management access missing')
    read=gate.get_factory(key)
    phase='management inventory'
    gate.management(read,new_db=p.DB,new_roles=(p.MIGRATE,p.RUNTIME))
    print('Management GET confirmed the three expected database names and two new roles, in the dedicated branch only.',flush=True)
    phase='new-db route'
    with p.connect_owner(p.DB, gate.admin_password(read,p.DB,extra_allowed=(p.DB,)),readonly=True) as con:
        con.execute('BEGIN TRANSACTION READ ONLY')
        try:
            p.session(con,p.DB,gate.OWNER)
            phase='new-db attributes'
            got=p.acl(con)
            gate.require(got in (p.attributes(True),p.attributes(False)), 'unexpected role access; no write')
            print('Both role LOGIN flags are ' + ('enabled' if got==p.attributes(True) else 'disabled') + '; base ACLs match the creation plan.',flush=True)
            phase='new-db relations'
            n=con.execute("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND left(n.nspname,3)<>'pg_'").fetchone()[0]
            gate.require(n==0,'new database is not empty')
            print('Dedicated database remains empty; no application relations or migration ledger.',flush=True)
        finally:
            con.execute('ROLLBACK')
    for i,db in enumerate(sorted(gate.NEIGHBORS)):
        phase=f'neighbor {i+1} route'
        with p.connect_owner(db,gate.admin_password(read,db),readonly=True) as con:
            con.execute('BEGIN TRANSACTION READ ONLY')
            try:
                p.session(con,db,gate.OWNER)
                phase=f'neighbor {i+1} ACL'
                p.neighbor_unchanged(con)
                print(f'Neighbor {i+1}: neither new role has persistent schema or relation rights.',flush=True)
            finally:
                con.execute('ROLLBACK')
    print('Read-only reconciliation done.',flush=True)


if __name__=='__main__':
    try:
        main()
    except p.gate.Refused as exc:
        sys.exit(str(exc))
    except Error as exc:
        code=exc.sqlstate or 'unavailable'
        sys.exit(f'Read-only SQL stopped during {phase}: SQLSTATE {code if re.fullmatch(r"[0-9A-Z]{5}",code) else "unavailable"}; no mutation attempted.')
    except Exception:
        sys.exit(f'Read-only evidence unavailable during {phase}; no mutation attempted.')
