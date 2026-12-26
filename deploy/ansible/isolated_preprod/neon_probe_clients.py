#!/usr/bin/env python3
"""Bounded read-only metadata diagnosis; no query text, addresses or raw names."""
import os,sys,time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import neon_provision as p


def main():
    g=p.gate
    g.require(os.environ.get('GITHUB_REPOSITORY')==g.REPO and os.environ.get('GITHUB_REF')==g.REF and os.environ.get('GITHUB_EVENT_NAME')=='push' and os.environ.get('GITHUB_RUN_ATTEMPT')=='1','unreviewed context')
    g.load_identity(os.environ.pop('ISOLATED_NEON_IDENTITY',''))
    read=g.get_factory(os.environ.pop('NEON_API_KEY',''))
    g.management(read,new_db=p.DB,new_roles=(p.MIGRATE,p.RUNTIME))
    n1,n2=sorted(g.NEIGHBORS)
    sql='''SELECT
      CASE datname WHEN %s THEN 'new' WHEN %s THEN 'neighbor-1' WHEN %s THEN 'neighbor-2' ELSE 'provider-or-other' END,
      CASE WHEN usename=%s THEN 'owner' WHEN usename IN (%s,%s) THEN 'restricted' WHEN usename='neon_service' THEN 'neon-service' WHEN usename='cloud_admin' AND datname='postgres' AND client_addr IN ('127.0.0.1'::inet,'::1'::inet) AND state='idle' AND xact_start IS NULL THEN 'documented-neon-system' WHEN usename='cloud_admin' THEN 'unexpected-cloud-admin-shape' WHEN usename IS NULL THEN 'hidden' ELSE 'other' END,
      CASE application_name WHEN 'compute_ctl:compute_activity_monitor' THEN 'provider-compute-activity' WHEN 'compute_ctl:compute_liveness_monitor' THEN 'provider-compute-liveness' WHEN 'compute_ctl:compute_monitor' THEN 'provider-compute-monitor' WHEN 'vm-monitor' THEN 'provider-vm-monitor' WHEN 'postgres-exporter' THEN 'provider-exporter' WHEN 'alegria_ovh_provision_once' THEN 'our-action' WHEN 'alegria_ovh_qualification_readonly' THEN 'our-readiness' WHEN '' THEN 'unset' ELSE 'other' END,
      CASE WHEN state IN ('active','idle','idle in transaction') THEN state ELSE 'unknown' END,
      CASE WHEN client_addr IS NULL THEN 'local-or-hidden' ELSE 'network' END,
      CASE WHEN backend_start>clock_timestamp()-interval '15 seconds' THEN 'under-15s'
           WHEN backend_start>clock_timestamp()-interval '1 minute' THEN 'under-1m' ELSE 'older-or-unknown' END,
      count(*)
      FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND datname IS NOT NULL AND COALESCE(backend_type,'client backend')='client backend'
      GROUP BY 1,2,3,4,5,6 ORDER BY 1,2,3,4,5,6'''
    with p.connect_owner(p.DB,g.admin_password(read,p.DB,extra_allowed=(p.DB,)),readonly=True) as c:
        p.session(c,p.DB,g.OWNER)
        g.require(c.execute('SHOW transaction_read_only').fetchone()==('on',),'read-only proof refused')
        for i in range(3):
            if i: time.sleep(4)
            stats=c.execute(sql,(p.DB,n1,n2,g.OWNER,p.MIGRATE,p.RUNTIME)).fetchall()
            print(f'Client metadata sample {i+1}: {sum(r[-1] for r in stats)} total.',flush=True)
            for r in stats: print(' / '.join(map(str,r)),flush=True)
            g.require(all(r[1]=='documented-neon-system' for r in stats),'unexpected non-platform client; no mutation permitted')


if __name__=='__main__':
    try: main()
    except p.gate.Refused as e: sys.exit(str(e))
    except Exception: sys.exit('Read-only client metadata unavailable; no mutation attempted.')
