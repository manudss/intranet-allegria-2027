#!/usr/bin/env python3
"""Read-only Neon management and SQL preflight for the Auth-off OVH database."""
import json
import os
import re
import sys
from urllib.error import HTTPError
from urllib.parse import unquote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPO = 'manudss/intranet-allegria-2027'
REF = 'refs/heads/review/alegria-preprod-ovh-authoff-dec26'
ROOT = 'https://console.neon.tech/api/v2'
IDENTITY_DIGEST = 'fa001e8f432b23116ce4f9915600c6be9e718413edc9f4e289ed7d44e5436d63'
PROJECT = BRANCH = ENDPOINT = HOST = OWNER = ''
NEIGHBORS = frozenset()


class Refused(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def require(condition, message):
    if not condition:
        raise Refused(message)


def load_identity(source):
    import hashlib
    global PROJECT, BRANCH, ENDPOINT, HOST, OWNER, NEIGHBORS
    clean = source.strip()
    require(hashlib.sha256(clean.encode()).hexdigest() == IDENTITY_DIGEST, 'private identity does not match authenticated preflight record')
    d = json.loads(clean)
    require(set(d) == {'project', 'branch', 'endpoint', 'host', 'owner', 'neighbor_databases', 'salt'}, 'private identity shape refused')
    require(re.fullmatch(r'[a-f0-9]{64}', d['salt']), 'private identity salt refused')
    require(re.fullmatch(r'[a-z0-9-]{1,60}', d['project']) and re.fullmatch(r'br-[a-z0-9-]{1,60}', d['branch']) and re.fullmatch(r'ep-[a-z0-9-]{1,60}', d['endpoint']), 'private identity format refused')
    require(d['host'].startswith(d['endpoint'] + '.') and re.fullmatch(r'[a-z0-9.-]+\.neon\.tech', d['host']) and re.fullmatch(r'[a-z_][a-z0-9_]{0,62}', d['owner']), 'private direct hostname or role refused')
    require(len(set(d['neighbor_databases'])) == 2 and all(re.fullmatch(r'[a-z_][a-z0-9_]{0,62}', n) for n in d['neighbor_databases']), 'private neighbor inventory refused')
    PROJECT, BRANCH, ENDPOINT, HOST, OWNER = (d[k] for k in ('project', 'branch', 'endpoint', 'host', 'owner'))
    NEIGHBORS = frozenset(d['neighbor_databases'])


def get_factory(key):
    opener = build_opener(NoRedirect())

    def read(path, expected_missing=False):
        req = Request(ROOT + path, method='GET', headers={'Authorization': 'Bearer ' + key, 'Accept': 'application/json'})
        try:
            with opener.open(req, timeout=8) as r:
                require(r.status == 200 and not expected_missing, 'unexpected management status')
                raw = r.read(256_001)
                require(len(raw) < 256_001, 'unbounded management result')
                return json.loads(raw)
        except HTTPError as ex:
            if expected_missing and ex.code == 404:
                return None
            raise Refused('management GET refused (HTTP %d)' % ex.code) from None

    return read


def management(read, new_db=None, new_roles=()):
    p = f'/projects/{PROJECT}/branches/{BRANCH}'
    branch = read(p)['branch']
    require(branch.get('id') == BRANCH and branch.get('project_id') == PROJECT and branch.get('name') == 'preproduction' and branch.get('default') is False, 'branch identity refused')
    endpoints = read(p + '/endpoints')['endpoints']
    require(len(endpoints) == 1 and endpoints[0].get('id') == ENDPOINT and endpoints[0].get('type') == 'read_write' and endpoints[0].get('branch_id') == BRANCH and endpoints[0].get('host') == HOST, 'endpoint inventory refused')
    dbs = read(p + '/databases')['databases']
    all_databases = NEIGHBORS | ({new_db} if new_db else set())
    require(len(dbs) == len(all_databases) and {x.get('name') for x in dbs} == all_databases and all(x.get('branch_id') == BRANCH and x.get('owner_name') == OWNER for x in dbs), 'existing database inventory changed')
    roles = read(p + '/roles')['roles']
    all_roles = {OWNER} | set(new_roles)
    require(len(roles) == len(all_roles) and {x.get('name') for x in roles} == all_roles and all(x.get('branch_id') == BRANCH for x in roles), 'existing role inventory changed')
    require(read(p + '/auth', expected_missing=True) is None, 'Better Auth is not off')


def admin_password(read, db, extra_allowed=()):
    require(db in (NEIGHBORS | set(extra_allowed)), 'unapproved admin connection database')
    params = urlencode(dict(branch_id=BRANCH, endpoint_id=ENDPOINT, database_name=db, role_name=OWNER, pooled='false'))
    reply = read(f'/projects/{PROJECT}/connection_uri?' + params)
    uri = urlsplit(reply['uri'])
    require(uri.scheme == 'postgresql' and uri.hostname == HOST and uri.port in (5432, None) and uri.username == OWNER and uri.path == '/' + db and bool(uri.password) and not uri.fragment, 'management connection does not match pinned target')
    password = unquote(uri.password)
    require(8 <= len(password) <= 256 and not re.search('[\r\n\x00]', password), 'malformed credential response')
    return password


def database_probe(connect, read, db):
    with connect(host=HOST, port=5432, dbname=db, user=OWNER, password=admin_password(read, db),
                 sslmode='verify-full', sslrootcert='/etc/ssl/certs/ca-certificates.crt', connect_timeout=8,
                 application_name='alegria_ovh_qualification_readonly',
                 options='-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=2000',
                 autocommit=True) as con:
        con.execute('BEGIN TRANSACTION READ ONLY')
        try:
            row = con.execute("SELECT current_database(), current_user, current_setting('neon.branch_id',true), current_setting('neon.endpoint_id',true), current_setting('transaction_read_only'), pg_is_in_recovery()").fetchone()
            require(row == (db, OWNER, BRANCH, ENDPOINT, 'on', False) and con.pgconn.ssl_in_use, 'SQL session identity refused')
            perms = con.execute('SELECT rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname=current_user').fetchone()
            require(perms == (True, True), 'dedicated administrator lacks database/role creation rights')
            peers = con.execute("SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' AND datname=current_database() AND pid<>pg_backend_pid() AND usename <> 'neon_service'").fetchone()[0]
            require(peers == 0, 'other connections detected on dedicated compute')
            rels = con.execute("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','v','m','f','p') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'").fetchone()[0]
            public_object_rights = con.execute("""SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                CROSS JOIN LATERAL aclexplode(c.relacl) acl WHERE n.nspname NOT IN ('pg_catalog','information_schema')
                AND n.nspname NOT LIKE 'pg_%' AND acl.grantee=0""").fetchone()[0]
            public_schema_create = con.execute("""SELECT count(*) FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) acl
                WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
                AND acl.grantee=0 AND acl.privilege_type='CREATE'""").fetchone()[0]
            require(not public_object_rights and not public_schema_create, 'neighbor database has broad PUBLIC rights; no write permitted')
            return dict(application_relations_catalog_only=rels,
                        other_connections=peers, public_object_grants=public_object_rights, public_schema_create=public_schema_create)
        finally:
            con.execute('ROLLBACK')


def main():
    require(os.environ.get('GITHUB_REPOSITORY') == REPO and os.environ.get('GITHUB_REF') == REF and os.environ.get('GITHUB_EVENT_NAME') == 'push' and os.environ.get('GITHUB_RUN_ATTEMPT') == '1', 'unreviewed execution context')
    key = os.environ.pop('NEON_API_KEY', '')
    require(key, 'repository Neon key unavailable in this environment')
    load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY', ''))
    from psycopg import connect
    start = __import__('time').monotonic()
    read = get_factory(key)
    management(read)
    print('Management GET attested exact dedicated branch, compute, inventory and Auth off.', flush=True)
    for name in sorted(NEIGHBORS):
        print(json.dumps(database_probe(connect, read, name)), flush=True)
    print('Read-only Neon qualification completed in %.2f s. No creation or changes.' % (__import__('time').monotonic() - start), flush=True)


if __name__ == '__main__':
    try:
        main()
    except Refused as e:
        sys.exit(str(e))
    except Exception:
        sys.exit('Unexpected management or SQL response; details suppressed. No write attempted.')
