"""Switch only the three verified test upstreams from the retained slot. No DB mutation."""
import fcntl,json,os,stat,subprocess,sys
from pathlib import Path
sys.path.insert(0,'/opt/alegria-managed-neon-preprod')
from neon_managed_bootstrap import D,ROOT,image,run,write
from neon_managed_test_edge import BASES,CAP,CAP_PATH,CFG,LOCK,checked,cli,digest,load,need,req,staged,sync_dir
CADDY='88725b7664e2dac0e936b42f3d11e944619f4ffc1dd10af032ee53ba47d7aeba'
S='4af75c2f4582036494de6a3094e4d345c4f6d732'
BEFORE=b'\treverse_proxy 127.0.0.1:18087\n';AFTER=b'\treverse_proxy 127.0.0.1:18089\n'
WORK=ROOT/'volunteer-v1'

def delta(before):
    need(digest(before)==CADDY and before.count(BEFORE)==3 and before.count(AFTER)==0 and before.count(CAP)==1,'unexpected_current_caddy')
    for host in BASES:
        tag=host.encode()+b' {\n';need(before.count(tag)==1,'vhost_count')
        block=before.split(tag,1)[1].split(b'\n}\n',1)[0]+b'\n'
        need(block.count(BEFORE)==1 and (CAP in block)==(host=='test-intranet.alegria2027.fr'),'vhost_scope')
    after=before.replace(BEFORE,AFTER)
    need(after.count(AFTER)==3 and after.replace(AFTER,BEFORE)==before,'reversible_delta');return after

def snapshot(host,port=None):
    ingress='public' if port is None else 'slot_'+str(port)
    suffix=host.split('.')[0].replace('-','_')
    p,h,body=req(host,'/' if port is None else BASES[host],port)
    need(p==200 and ('<base href="'+BASES[host]+'">').encode() in body,'frontend_build_'+ingress+'_'+suffix);html=digest(body)
    need(req(host,'/health',port)[0]==200,'upstream_health')
    if port is None:need(req(host,'/api/docs')[0]==404,'public_docs_guard')
    p,_,b=req(host,'/api/public/program/2027-07-01',port)
    need(p==200 and json.loads(b).get('date')=='2027-07-01' and isinstance(json.loads(b).get('sequences'),list),'public_programme')
    p,_,b=req(host,'/api/auth/test-account',port)
    need(p==200 and b'@test.alegria2027.fr' in b,'test_signup_available')
    if port is None:need(h.get('x-robots-tag')=='noindex, nofollow','indexing_guard')
    return html

def proxy_matches(slot):
    for host in BASES:need(snapshot(host)==slot[host],'edge_slot_not_exact')
    need(req('test-intranet.alegria2027.fr',CAP_PATH)[0]==401,'signed_capture_unavailable')

def go(mode):
    need(os.geteuid()==0 and mode in ('promote','return'),'bad_mode');os.umask(0o077)
    with os.fdopen(os.open(LOCK,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK),'rb') as lock:
        st=os.fstat(lock.fileno());need(stat.S_ISREG(st.st_mode) and st.st_uid==st.st_gid==0 and st.st_nlink==1 and not st.st_mode&0o022,'edge_lock')
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        proof=checked(WORK/'complete.json',0o600);r=json.loads(proof)
        need(r['source']==S and r['port']==18089 and r['result']=='volunteer-private-first-login-verified' and r['firstLoginRole']=='ANIMATOR' and
            all(r[x] is True for x in ('noEmail','profileWithAccount','profileWithoutAccount')) and r['edgeChanged'] is False and
            not r['migrationsAppliedByResume'] and r['seedRun'] is False and r['seededRetained']==140,'exact_candidate_proof')
        prior={host:snapshot(host,18087) for host in BASES}; candidate={}
        if mode=='promote':
            candidate={host:snapshot(host,18089) for host in BASES}
            receipt=json.loads(checked(WORK/'receipt.json',0o600)); need(receipt['source']==S and receipt['run']=='51964407574','bad_image_receipt')
            runtime=receipt['images']['runtime']; ref=image(runtime)
            actual=run(*D,'inspect','--format','{{.Image}} {{.Config.Image}} {{.State.Health.Status}}','alegria-managed-volunteer-v1-api-1').split()
            need(len(actual)==3 and actual[0] in (runtime['config_digest'],runtime['manifest_digest']) and actual[1:]==[ref,'healthy'],'candidate_image_attestation')
        cur=checked(CFG,0o644); backup=WORK/'edge-before-18087.caddy'; mark=WORK/'edge-volunteer.complete.json'
        if mode=='promote':
            before=cur; after=delta(before);proxy_matches(prior)
            need(not os.path.lexists(backup) and not os.path.lexists(mark),'previous_attempt_exists')
            with os.fdopen(os.open(backup,os.O_CREAT|os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
                f.write(before);f.flush();os.fsync(f.fileno())
            sync_dir(WORK)
        else:
            before=checked(backup,0o600);after=delta(before);prev=json.loads(checked(mark,0o600))
            need(cur==after and prev['afterSha']==digest(after) and prev['beforeSha']==digest(before),'not_exact_active_candidate')
        target=after if mode=='promote' else before
        with staged(target) as new,staged(cur) as saved:
            cli('/usr/sbin/runuser','--user','caddy','--','/usr/bin/caddy','validate','--config',str(new),'--adapter','caddyfile')
            need(checked(CFG,0o644)==cur,'concurrent_edge_update')
            try:
                load(new);proxy_matches(candidate if mode=='promote' else prior)
                need(checked(CFG,0o644)==target,'active_config_mismatch')
                if mode=='promote':write(mark,{'beforeSha':digest(before),'afterSha':digest(after),'proofSha':digest(proof),'source':S,'previousPort':18087,'port':18089})
            except BaseException:
                if mode=='promote':load(saved);proxy_matches(prior)
                raise
        print(json.dumps({'volunteerEdge':mode,'exactTestHosts':3,'capturePreserved':True,'otherBytesUnchanged':True,'dbUnchanged':True,'activePort':18089 if mode=='promote' else 18087,'priorRetained':True,'activeSha':digest(target)}))

try:
    need(len(sys.argv)==2,'mode');go(sys.argv[1]);
except RuntimeError as e:
    s=str(e);raise SystemExit('Volunteer edge stopped at '+(s if s.isascii() and s.replace('_','').isalnum() else 'guard')+'. Check active route before retry.') from None
except Exception:
    raise SystemExit('Volunteer edge did not confirm; verify which exact route is active before retry.') from None
