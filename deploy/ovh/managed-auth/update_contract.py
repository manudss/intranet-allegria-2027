"""Pure guard functions for the Ansible-managed, main-only OVH release receiver."""
import hashlib
import json
import re

REPOSITORY='manudss/intranet-allegria-2027'
HOSTS=(b'test-intranet.alegria2027.fr',b'test-m.alegria2027.fr',b'test-site.alegria2027.fr')
SLOTS=(18087,18089,18090,18091)
CAPTURE=b'\treverse_proxy @neon_preprod_capture 127.0.0.1:18088\n'
SHA=r'[a-f0-9]{40}'
HASH=r'[a-f0-9]{64}'
DG=r'sha256:[a-f0-9]{64}'


def require(flag, reason):
    if not flag:raise ValueError(reason)


def pairs(rows):
    out={}
    for k,v in rows:
        require(k not in out,'duplicate-field');out[k]=v
    return out


def bounded_message(stream):
    raw=stream.readline(16385)
    require(0<len(raw)<=16384 and raw.endswith(b'\n') and not stream.read(1),'bad-release-envelope')
    return json.loads(raw,object_pairs_hook=pairs)


def validate_release(release):
    require(set(release)=={'schema','mode','environment','repository','ref','source_sha','source_tree','workflow_sha','run_id','run_attempt','images','sizing'},'invalid-release-fields')
    require((release['schema'],release['mode'],release['environment'],release['repository'],release['ref'])==
      ('alegria-ovh-release-v1','stage','preproduction',REPOSITORY,'refs/heads/main'),'wrong-release-audience')
    require(all(re.fullmatch(SHA,release[k]) for k in ('source_sha','source_tree','workflow_sha')) and
      release['source_sha']==release['workflow_sha'],'wrong-workflow-source')
    require(type(release['run_id']) is int and 0<release['run_id']<=10**16 and
      type(release['run_attempt']) is int and 0<release['run_attempt']<=1000,'wrong-run')
    stats=release['sizing'];require(set(stats)=={'compressed_bytes','expanded_file_bytes_4k'} and
      all(type(n) is int and 0<n<28*1024**3 for n in stats.values()),'wrong-size')
    images=release['images'];require(set(images)=={'runtime','migration'},'wrong-image-pair')
    for row in images.values():
        require(set(row)=={'ref','config_digest','manifest_digest','platform'} and row['platform']=='linux/amd64' and
          all(re.fullmatch(DG,row[k]) for k in ('config_digest','manifest_digest')) and row['config_digest']!=row['manifest_digest'] and
          row['ref']=='ghcr.io/'+REPOSITORY+'-preproduction@'+row['manifest_digest'],'wrong-image-reference')
    require(all(images['runtime'][k]!=images['migration'][k] for k in ('config_digest','manifest_digest')),'same-image-pair')
    return release


def sha(data):return hashlib.sha256(data).hexdigest()


def edge_delta(raw,old,new):
    require(old in SLOTS and new in SLOTS and old!=new and 0<len(raw)<=65536,'invalid-slot')
    def line(p):return b'\treverse_proxy 127.0.0.1:'+str(p).encode('ascii')+b'\n'
    a,b=line(old),line(new)
    require(raw.count(a)==3 and raw.count(b)==0 and raw.count(CAPTURE)==1,'unexpected-edge-shape')
    for host in HOSTS:
        anchor=host+b' {\n'
        require(raw.count(anchor)==1,'duplicate-test-host')
        block=raw.split(anchor,1)[1].split(b'\n}\n',1)[0]+b'\n'
        require(block.count(a)==1 and (CAPTURE in block)==(host==HOSTS[0]),'unexpected-test-host')
    new_raw=raw.replace(a,b)
    require(new_raw.count(b)==3 and new_raw.replace(b,a)==raw,'unbounded-edge-delta')
    return new_raw


def active_state(state,release,raw):
    require(set(state)=={'source_sha','run_id','port','edgeSha256','ledger','project'} and re.fullmatch(SHA,state['source_sha']) and
      type(state['run_id']) is int and state['port'] in SLOTS and re.fullmatch(HASH,state['ledger']) and
      re.fullmatch(r'alegria-[a-z0-9-]{8,90}',state['project']) and state['edgeSha256']==sha(raw),'active-marker-mismatch')
    require(release['run_id']>state['run_id'] and release['source_sha']!=state['source_sha'],'stale-or-repeated-release')
    return 18090 if state['port']==18089 else 18089


def validate_plan(plan,source,ledger):
    require(set(plan)=={'source','ledgerBefore','ledgerAfter','migrations'} and plan['source']==source and
      plan['ledgerBefore']==ledger and all(re.fullmatch(HASH,plan[k]) for k in ('ledgerBefore','ledgerAfter')) and
      isinstance(plan['migrations'],list) and len(plan['migrations'])<=50,'unreviewed-plan')
    if not plan['migrations']:require(plan['ledgerBefore']==plan['ledgerAfter'],'no-op-changed-ledger')
    last=0; names=set()
    for row in plan['migrations']:
        require(set(row)=={'name','timestamp'} and re.fullmatch(r'[1-9][0-9]{12}',row['timestamp']) and
          re.fullmatch(r'[A-Za-z][A-Za-z0-9]*[0-9]{13}',row['name']) and row['name'].endswith(row['timestamp']) and
          int(row['timestamp'])>last and row['name'] not in names,'bad-reviewed-order')
        last=int(row['timestamp']);names.add(row['name'])
    return plan
