#!/usr/bin/env python3
"""One-time legacy migration+fixture seed, against a newly empty exact target only."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote
from psycopg import connect, sql

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import neon_provision as p

g=p.gate
IMAGE='ghcr.io/manudss/intranet-allegria-2027-preproduction@sha256:ce92dedd7957cf30dedd512b23589a0ae63265b1e8ef4c63d923e2c16876a62d'
CONFIG='sha256:31a647e70e85eadde76e1f0d0e3649ee0e4721d70a5835d37200749f74bb0368'
LEDGER='87d1ed510c2b30e74df9f1f5389e533b265f14a4534528915f4c9396b7364378'
PRESEED='0a20a7d314823db150d7eb51828db4868e3d82af9778a3fad093db81a371853e'
phase='init'


def verified_ref(name,digest):
    b=(HERE/name).read_bytes()
    g.require(hashlib.sha256(b).hexdigest()==digest,'fixture reference changed')
    return b


def witness(pw):
    return connect(host=g.HOST,port=5432,dbname=p.DB,user=p.MIGRATE,password=pw,sslmode='verify-full',
                   sslrootcert='/etc/ssl/certs/ca-certificates.crt', connect_timeout=8,autocommit=True,
                   application_name='alegria_ovh_legacy_readonly_witness',
                   options='-c default_transaction_read_only=on -c statement_timeout=8000')


def tables(c):
    return c.execute("SELECT n.nspname,c.relname,pg_get_userbyid(c.relowner) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','p','v','m','f') AND n.nspname NOT IN ('pg_catalog','information_schema') AND left(n.nspname,3)<>'pg_' ORDER BY c.relname COLLATE \"C\"").fetchall()


def no_auth(c):
    g.require(c.execute("SELECT to_regnamespace('neon_auth') IS NULL").fetchone()==(True,),'Auth schema exists; stop')


def attest(c):
    p.session(c,p.DB,p.MIGRATE)
    no_auth(c)
    g.require(c.execute('SHOW transaction_read_only').fetchone()==('on',),'witness not read-only')
    g.require(p.acl(c)==p.attributes(True),'limited role ACL changed')


def preseed_counts(c):
    rows=tables(c)
    g.require(len(rows)==95 and all(s=='public' and owner==p.MIGRATE for s,t,owner in rows),'unexpected table catalog or owner')
    queries=(sql.SQL('SELECT {} AS t,count(*) AS n FROM public.{}').format(sql.Literal(t),sql.Identifier(t)) for s,t,o in rows)
    # The catalog names are passed as identifiers and literals, never code.
    counts=c.execute(sql.SQL('SELECT t,n FROM ({}) AS f ORDER BY t COLLATE "C"').format(sql.SQL(' UNION ALL ').join(queries))).fetchall()
    return '\n'.join(t+'\t'+str(n) for t,n in counts).encode()+b'\n'


def ledger(c):
    rows=c.execute('SELECT "timestamp",name FROM public.migrations ORDER BY "timestamp",name COLLATE "C"').fetchall()
    return '\n'.join(f'{t}\t{n}' for t,n in rows).encode()+b'\n'


def run_container(envfile, name, task, out, seconds):
    start=time.monotonic()
    with out.open('xb') as log:
        ok=subprocess.run(['docker','run','--name',name,'--rm','--pull=never','--user','node','--cap-drop','ALL',
                          '--security-opt','no-new-privileges:true','--env-file',str(envfile),IMAGE,'npm','run',task],
                         stdout=log,stderr=subprocess.STDOUT,timeout=seconds,check=False).returncode==0
    g.require(ok,'legacy image job failed; reconcile exact target before any continuation')
    return time.monotonic()-start


def main():
    global phase
    g.require(os.environ.get('GITHUB_REPOSITORY')==g.REPO and os.environ.get('GITHUB_REF')==g.REF and os.environ.get('GITHUB_EVENT_NAME')=='push' and os.environ.get('GITHUB_RUN_ATTEMPT')=='1','unreviewed context')
    g.require(os.environ.pop('ISOLATED_DDL_SEED_ARM','')=='exact-new-db-one-seed-no-public-listener','missing isolated initialization marker')
    g.require(os.environ.pop('ISOLATED_LOGIN_RECEIPT','')=='51926060597','missing restricted TLS login receipt')
    g.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    pw=os.environ.pop('ISOLATED_NEON_MIGRATOR_PASSWORD','')
    g.require(12<=len(pw)<=128 and pw.isascii() and pw.isprintable(),'missing limited migrator credential')
    expected=verified_ref('expected-fd47-ledger.tsv',LEDGER)
    counts=verified_ref('expected-fd47-preseed-counts.tsv',PRESEED)
    phase='OCI pull by exact digest'
    with open(os.devnull,'wb') as quiet:
        subprocess.run(['docker','pull','--platform','linux/amd64',IMAGE],stdout=quiet,stderr=quiet,timeout=165,check=True)
    meta=json.loads(subprocess.check_output(['docker','image','inspect',IMAGE],stderr=subprocess.DEVNULL,timeout=10))[0]
    g.require(meta['Id']==CONFIG and meta['Architecture']=='amd64' and meta['Os']=='linux' and IMAGE in meta['RepoDigests'],'historical OCI leaf or config mismatch')
    print('Exact historical migration image and config confirmed.',flush=True)
    phase='first read-only identity and blankness proof'
    with witness(pw) as c:
        attest(c)
        g.require(not tables(c),'isolated target is not completely blank; do not repeat initialization')
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='alegria-init-',dir=os.environ['RUNNER_TEMP']) as d:
        folder=Path(d); env=folder/'database.env'
        uri=f'postgresql://{p.MIGRATE}:{quote(pw,safe="")}@{g.HOST}:5432/{p.DB}?sslmode=verify-full'
        env.write_text(f'DATABASE_URL={uri}\nALEGRIA_PREPROD_STRICT_DB=true\nPREVIEW_DEPLOYMENT=true\nFAMILY_MAIL_PROVIDER=disabled\nPREPROD_DISABLE_EXTERNAL_MAP_SERVICES=true\n')
        run=os.environ['GITHUB_RUN_ID']
        g.require(run.isascii() and run.isdecimal(),'invalid workflow context')
        names=['alegria-isolated-'+run+'-'+part for part in ('migrate','seed','replay')]
        try:
            phase='52 exact historical migrations'
            migration=run_container(env,names[0],'migration:run',folder/'migrate.log',225)
            phase='read-only full baseline before seed'
            with witness(pw) as c:
                attest(c)
                g.require(ledger(c)==expected and preseed_counts(c)==counts,'ledger or preseed baseline differs; no seed')
            print(f'52 exact migrations passed in {migration:.2f} s. All 95 table counts match the clean unseeded reference.',flush=True)
            phase='one fictitious small seed, never retried'
            seed=run_container(env,names[1],'seed:api:small',folder/'seed.log',200)
            phase='seed reconciliation and snapshot'
            with witness(pw) as c:
                attest(c)
                seeded=preseed_counts(c)
                g.require(ledger(c)==expected,'seed modified ledger')
                exact=c.execute('SELECT count(*) FROM public.users').fetchone()
                g.require(exact==(140,), 'unexpected size of fictitious user set; stop and do not reseed')
            print(f'One fictitious seed passed in {seed:.2f} s. No mail; exact migration ledger preserved.',flush=True)
            phase='migration replay, no seed'
            replay=run_container(env,names[2],'migration:run',folder/'replay.log',150)
            g.require(b'No migrations are pending' in (folder/'replay.log').read_bytes(),'pending migration status not confirmed')
            with witness(pw) as c:
                attest(c)
                g.require(ledger(c)==expected and preseed_counts(c)==seeded,'replay changed schema, ledger or row counts')
            print(f'Replay finished in {replay:.2f} s, no pending migration or new seed; ledger checksum {LEDGER}.',flush=True)
        finally:
            with open(os.devnull,'wb') as quiet:
                subprocess.run(['docker','rm','-f',*names],stdout=quiet,stderr=quiet,timeout=12,check=False)


if __name__=='__main__':
    try: main()
    except g.Refused as exc: sys.exit(f'{phase}: {exc}')
    except Exception: sys.exit(f'Initialization stopped during {phase}; no raw driver output, reconcile before continuation.')
