#!/usr/bin/env python3
"""Build the sole runtime env file from the authenticated protected inputs."""
import os,sys
from pathlib import Path
from urllib.parse import quote
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_provision as p
from psycopg import connect

def main():
 g=p.gate
 g.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
 pw=os.environ.pop('ISOLATED_NEON_RUNTIME_PASSWORD','')
 g.require(12<=len(pw)<=128 and pw.isascii() and pw.isprintable(),'runtime credential missing')
 with connect(host=g.HOST,port=5432,dbname=p.DB,user=p.RUNTIME,password=pw,sslmode='verify-full',sslrootcert='/etc/ssl/certs/ca-certificates.crt',connect_timeout=8,autocommit=True,options='-c default_transaction_read_only=on') as c:
  p.session(c,p.DB,p.RUNTIME)
  g.require(p.acl(c)==p.attributes(True) and c.execute('SELECT count(*) FROM public.users').fetchone()==(140,),'runtime preflight does not match isolated seeded target')
 os.umask(0o077)
 f=Path(sys.argv[1]); uri=f'postgresql://{p.RUNTIME}:{quote(pw,safe="")}@{g.HOST}:5432/{p.DB}?sslmode=verify-full'
 with f.open('x') as out: out.write(f'DATABASE_URL={uri}\n')
 print('Runtime credential verified read-only against exact dedicated destination.',flush=True)

if __name__=='__main__':
 try: main()
 except Exception: sys.exit('Runtime environment preflight failed; no deployment.')
