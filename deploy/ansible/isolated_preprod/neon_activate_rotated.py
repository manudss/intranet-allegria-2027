#!/usr/bin/env python3
"""Enable two SQL roles only after a completed and securely captured native password reset."""
import os
import re
import sys
import time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_provision as p
from neon_prime_nologin import no_clients
from psycopg import Error, connect, sql

phase='context'


def main():
    global phase
    gate=p.gate
    gate.require(os.environ.get('GITHUB_REPOSITORY') == gate.REPO and os.environ.get('GITHUB_REF') == gate.REF and os.environ.get('GITHUB_EVENT_NAME') == 'push' and os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'unreviewed execution context')
    gate.require(os.environ.pop('PRIME_RUN_ID','') == '51925458309' and os.environ.pop('NATIVE_RESET_RECEIPT','') == 'both-rotated-captured-vaulted', 'missing priming or native reset receipt')
    gate.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    key=os.environ.pop('NEON_API_KEY','')
    passwords={p.MIGRATE:os.environ.pop('ISOLATED_NEON_MIGRATOR_PASSWORD',''),p.RUNTIME:os.environ.pop('ISOLATED_NEON_RUNTIME_PASSWORD','')}
    gate.require(key and len(set(passwords.values()))==2 and all(12 <= len(pw) <= 128 and pw.isascii() and pw.isprintable() for pw in passwords.values()),'invalid credential fields')
    read=gate.get_factory(key)
    start=time.monotonic()
    phase='management inventory'
    gate.management(read,new_db=p.DB,new_roles=(p.MIGRATE,p.RUNTIME))
    for db in sorted(gate.NEIGHBORS):
        phase='neighbor read-only ACL'
        with p.connect_owner(db,gate.admin_password(read,db),readonly=True) as old:
            p.session(old,db,gate.OWNER)
            p.neighbor_unchanged(old)
            no_clients(old)
    phase='dedicated admin route'
    pw=gate.admin_password(read,p.DB,extra_allowed=(p.DB,))
    with p.connect_owner(p.DB,pw) as new:
        p.session(new,p.DB,gate.OWNER)
        with new.transaction():
            phase='dedicated NOLOGIN verification'
            no_clients(new)
            gate.require(p.acl(new)==p.attributes(False),'stop: roles are not exactly disabled and limited')
            n=new.execute("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND left(n.nspname,3)<>'pg_'").fetchone()[0]
            gate.require(n==0,'new database is not empty')
            for name in (p.MIGRATE,p.RUNTIME):
                phase='enable restricted login'
                new.execute(sql.SQL('ALTER ROLE {} LOGIN').format(sql.Identifier(name)))
            phase='ACL validation before commit'
            gate.require(p.acl(new)==p.attributes(True),'ACL differs; transaction rolled back')
            phase='commit LOGIN flags without credential SQL'
        print('Two restricted login-only changes committed.',flush=True)
    for role in (p.MIGRATE,p.RUNTIME):
        phase='separate TLS role login proof'
        with connect(host=gate.HOST,port=5432,dbname=p.DB,user=role,password=passwords.pop(role),sslmode='verify-full',
                     sslrootcert='/etc/ssl/certs/ca-certificates.crt',connect_timeout=8,autocommit=True,
                     options='-c default_transaction_read_only=on -c statement_timeout=5000') as con:
            p.session(con,p.DB,role)
            gate.require(con.execute('SHOW transaction_read_only').fetchone()==('on',),'role test not read-only')
    print('Both limited roles authenticated by TLS against the new, still empty database. %.2f s.'%(time.monotonic()-start),flush=True)


if __name__=='__main__':
    try:
        main()
    except p.gate.Refused as exc:
        sys.exit(str(exc))
    except Error as exc:
        code=exc.sqlstate or 'unavailable'
        sys.exit(f'Failed during {phase}: SQLSTATE {code if re.fullmatch(r"[0-9A-Z]{5}",code) else "unavailable"}; do not rerun before reconciliation.')
    except Exception as exc:
        sys.exit(f'Failed during {phase}: {type(exc).__name__}; do not rerun before reconciliation.')
