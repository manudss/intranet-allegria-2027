#!/usr/bin/env python3
"""One attempt to create an empty, Auth-off database and two limited logins."""
import os
import sys
import time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import neon_readiness as gate
from psycopg import connect, sql

DB = 'allegria_preprod_ovh'
MIGRATE = 'alegria_preprod_ovh_migrate'
RUNTIME = 'alegria_preprod_ovh_api'


def connect_owner(db, pw, readonly=False):
    return connect(host=gate.HOST, port=5432, dbname=db, user=gate.OWNER, password=pw,
                   sslmode='verify-full', sslrootcert='/etc/ssl/certs/ca-certificates.crt', connect_timeout=8,
                   application_name='alegria_ovh_provision_once', autocommit=True,
                   options='-c statement_timeout=8000 -c lock_timeout=2500' + (' -c default_transaction_read_only=on' if readonly else ''))


def session(con, db, user):
    row = con.execute("SELECT current_database(), current_user, current_setting('neon.branch_id',true), current_setting('neon.endpoint_id',true), pg_is_in_recovery()").fetchone()
    gate.require(row == (db, user, gate.BRANCH, gate.ENDPOINT, False) and con.pgconn.ssl_in_use, 'unattested dedicated session')


def acl(con):
    rights = con.execute("""SELECT r.rolname, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
             r.rolinherit, (SELECT count(*) FROM pg_auth_members m WHERE m.member=r.oid),
             has_database_privilege(r.oid,current_database(),'CONNECT'), has_database_privilege(r.oid,current_database(),'TEMP'),
             has_database_privilege(r.oid,current_database(),'CREATE'), has_schema_privilege(r.oid,'public','USAGE'),
             has_schema_privilege(r.oid,'public','CREATE'), r.rolcanlogin
             FROM pg_roles r WHERE r.rolname IN (%s,%s) ORDER BY r.rolname""", (MIGRATE,RUNTIME)).fetchall()
    return rights


def attributes(login):
    return [(RUNTIME, False, False, False, False, False, False, 0, True, False, False, True, False, login),
            (MIGRATE, False, False, False, False, False, False, 0, True, False, False, True, True, login)]


def absent(con):
    return con.execute("SELECT NOT EXISTS (SELECT FROM pg_database WHERE datname=%s), NOT EXISTS (SELECT FROM pg_roles WHERE rolname IN (%s,%s))", (DB,MIGRATE,RUNTIME)).fetchone() == (True,True)


def neighbor_unchanged(con):
    exposed = con.execute("""SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND left(n.nspname,3) <> 'pg_'
            AND c.relkind IN ('r','v','m','f','p') AND
            (has_any_column_privilege(%s,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR
             has_any_column_privilege(%s,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR
             has_table_privilege(%s,c.oid,'DELETE,TRUNCATE,TRIGGER') OR has_table_privilege(%s,c.oid,'DELETE,TRUNCATE,TRIGGER'))""", (MIGRATE,RUNTIME,MIGRATE,RUNTIME)).fetchone()[0]
    perms = con.execute("""SELECT count(*) FROM pg_namespace n WHERE n.nspname NOT IN ('pg_catalog','information_schema')
            AND left(n.nspname,3) <> 'pg_' AND (has_schema_privilege(%s,n.oid,'CREATE') OR has_schema_privilege(%s,n.oid,'CREATE'))""",(MIGRATE,RUNTIME)).fetchone()[0]
    inherited = con.execute('SELECT has_database_privilege(%s,current_database(),\'CREATE\'), has_database_privilege(%s,current_database(),\'CREATE\')',(MIGRATE,RUNTIME)).fetchone()
    gate.require(exposed == 0 and perms == 0 and inherited == (False,False), 'roles inherit persistent privileges on a neighbor; logins remain disabled')


def provision(passwords, read):
    start = time.monotonic()
    gate.management(read)
    neighbors = sorted(gate.NEIGHBORS)
    for n in neighbors:
        gate.database_probe(connect, read, n)
    bootstrap = neighbors[-1]
    pw = gate.admin_password(read, bootstrap)
    with connect_owner(bootstrap, pw) as initial:
        session(initial, bootstrap, gate.OWNER)
        gate.require(absent(initial), 'candidate database or roles already exist; reconcile instead of retrying')
        initial.execute(sql.SQL('CREATE DATABASE {} TEMPLATE template0').format(sql.Identifier(DB)))
        print('Created exact empty logical database on dedicated compute. No neighboring ACL touched.', flush=True)
        with connect_owner(DB, pw) as new:
            session(new, DB, gate.OWNER)
            with new.transaction():
                for name in (MIGRATE, RUNTIME):
                    new.execute(sql.SQL('CREATE ROLE {} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT').format(sql.Identifier(name)))
                new.execute(sql.SQL('REVOKE ALL ON DATABASE {} FROM PUBLIC').format(sql.Identifier(DB)))
                new.execute(sql.SQL('GRANT CONNECT ON DATABASE {} TO {}, {}').format(sql.Identifier(DB),sql.Identifier(MIGRATE),sql.Identifier(RUNTIME)))
                new.execute('REVOKE ALL ON SCHEMA public FROM PUBLIC')
                new.execute(sql.SQL('GRANT USAGE, CREATE ON SCHEMA public TO {}').format(sql.Identifier(MIGRATE)))
                new.execute(sql.SQL('GRANT USAGE ON SCHEMA public TO {}').format(sql.Identifier(RUNTIME)))
                gate.require(acl(new) == attributes(False), 'initial limited ACL differs')
            for n in neighbors:
                with connect_owner(n, gate.admin_password(read, n), readonly=True) as old:
                    session(old,n,gate.OWNER)
                    neighbor_unchanged(old)
            with new.transaction():
                gate.require(acl(new) == attributes(False), 'unarmed ACL changed')
                for name in (MIGRATE, RUNTIME):
                    cipher = new.pgconn.encrypt_password(passwords.pop(name).encode(), name.encode(), b'scram-sha-256').decode('ascii')
                    gate.require(cipher.startswith('SCRAM-SHA-256$'), 'SCRAM protection unavailable')
                    new.execute(sql.SQL('ALTER ROLE {} LOGIN PASSWORD {}').format(sql.Identifier(name), sql.Literal(cipher)))
                gate.require(acl(new) == attributes(True), 'final ACL differs')
    print('Limited SQL logins enabled and verified. Migrator schema DDL only; runtime no DDL, TEMP, future or app-data grants; no administrative membership.', flush=True)
    print('Provisioning phase %.2f s; no migration, seed, app startup or other environment change.' % (time.monotonic()-start), flush=True)


def main():
    gate.require(os.environ.get('GITHUB_REPOSITORY') == gate.REPO and os.environ.get('GITHUB_REF') == gate.REF and os.environ.get('GITHUB_EVENT_NAME') == 'push' and os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'unreviewed execution context')
    gate.require(os.environ.pop('READINESS_RUN_ID', '') == '51923578137', 'unreviewed readiness receipt')
    gate.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    key = os.environ.pop('NEON_API_KEY', '')
    passwords = {MIGRATE: os.environ.pop('ISOLATED_NEON_MIGRATOR_PASSWORD', ''), RUNTIME: os.environ.pop('ISOLATED_NEON_RUNTIME_PASSWORD', '')}
    gate.require(key and len(set(passwords.values())) == 2 and all(20 <= len(p) <= 128 and p.isascii() and p.isprintable() for p in passwords.values()), 'secret inputs missing or invalid')
    provision(passwords, gate.get_factory(key))


if __name__ == '__main__':
    try:
        main()
    except gate.Refused as e:
        sys.exit(str(e))
    except Exception:
        sys.exit('SQL or provider response refused; reconcile catalog before any retry, never rerun this attempt.')
