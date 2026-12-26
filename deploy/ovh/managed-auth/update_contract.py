"""Pure guard functions for the Ansible-managed, main-only OVH release receiver."""
import hashlib
import json
import re

REPOSITORY='manudss/intranet-allegria-2027'
HOSTS=(b'test-intranet.alegria2027.fr',b'test-m.alegria2027.fr',b'test-site.alegria2027.fr')
SLOTS=(18087,18089,18090,18091)
ADOPTION_SCHEMA='alegria-main-adopt-mixed-v1'
ADOPTION_PROJECT='alegria-legacy-mixed'
# The one observed legacy split. Port 18092 may be retained but is never a new slot.
ADOPTION_ROUTES=dict(zip(HOSTS,(18092,18089,18089),strict=True))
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


def _upstream(port):
    return b'\treverse_proxy 127.0.0.1:'+str(port).encode('ascii')+b'\n'


def _route_edits(raw,routes,new):
    require(0<len(raw)<=65536 and new in SLOTS and new not in routes.values() and
      set(routes)==set(HOSTS) and (dict(routes)==ADOPTION_ROUTES or
      len(set(routes.values()))==1 and all(p in SLOTS for p in routes.values())), 'invalid-slot')
    require(raw.count(CAPTURE)==1 and raw.count(_upstream(new))==0,'unexpected-edge-shape')
    for port in set(routes.values()):
        require(raw.count(_upstream(port))==sum(p==port for p in routes.values()),'unexpected-edge-shape')
    edits=[]
    for host in HOSTS:
        anchor=host+b' {\n'
        # Match the literal, top-level vhost (not a comment or a similarly named site).
        markers=list(re.finditer(rb'^'+re.escape(anchor),raw,re.M))
        require(len(markers)==1 and raw.count(anchor)==1,'duplicate-test-host')
        start=markers[0].end();end=raw.find(b'\n}\n',start)
        require(end>=start,'unclosed-test-host')
        block=raw[start:end+1];old=_upstream(routes[host])
        require(block.count(old)==1 and sum(block.count(_upstream(p)) for p in set(routes.values()))==1 and
          (CAPTURE in block)==(host==HOSTS[0]),'unexpected-test-host')
        # Reject a second fallback even if its port is outside managed slots.
        # The only other permitted proxy in this vhost is the unchanged capture route.
        proxies=[x+b'\n' for x in re.findall(rb'^[ \t]*reverse_proxy(?:[ \t][^\r\n]*)?$',block,re.M)]
        require(sorted(proxies)==sorted([old]+([CAPTURE] if host==HOSTS[0] else [])),'unexpected-test-proxy')
        pos=start+block.index(old);edits.append((pos,old,_upstream(new)))
    return edits


def edge_transition(raw,routes,new):
    edits=_route_edits(raw,routes,new)
    result=raw
    for pos,old,replacement in sorted(edits,reverse=True):
        result=result[:pos]+replacement+result[pos+len(old):]
    require(len(result)==len(raw) and result.count(_upstream(new))==3,'unbounded-edge-delta')
    inverse=result
    for pos,old,replacement in sorted(edits,reverse=True):
        inverse=inverse[:pos]+old+inverse[pos+len(replacement):]
    require(inverse==raw,'unbounded-edge-delta')
    return result


def edge_delta(raw,old,new):
    return edge_transition(raw,dict.fromkeys(HOSTS,old),new)


def state_routes(state):
    common={'source_sha','run_id','edgeSha256','ledger','project'}
    require(isinstance(state,dict) and re.fullmatch(SHA,state.get('source_sha','')) and
      type(state.get('run_id')) is int and 0<state['run_id']<=10**16 and re.fullmatch(HASH,state.get('ledger','')) and
      re.fullmatch(HASH,state.get('edgeSha256','')) and re.fullmatch(r'alegria-[a-z0-9-]{8,90}',state.get('project','')),
      'invalid-release-state')
    if set(state)==common|{'port'}:
        require(type(state['port']) is int and state['port'] in SLOTS and state['project']!=ADOPTION_PROJECT,'active-marker-mismatch')
        return dict.fromkeys(HOSTS,state['port'])
    require(set(state)==common|{'schema','routes'} and state['schema']==ADOPTION_SCHEMA and
      state['project']==ADOPTION_PROJECT and isinstance(state['routes'],dict) and
      state['routes']=={h.decode():p for h,p in ADOPTION_ROUTES.items()},'invalid-adoption-state')
    return dict(ADOPTION_ROUTES)


def active_state(state,release,raw):
    routes=state_routes(state)
    require(state['edgeSha256']==sha(raw),'active-marker-mismatch')
    require(release['run_id']>state['run_id'] and release['source_sha']!=state['source_sha'],'stale-or-repeated-release')
    return routes


def standby_state(standby,previous,routes):
    if standby is None:return {}
    ports=state_routes(standby)
    require('port' in previous and standby['run_id']<previous['run_id'] and
      standby['edgeSha256']!=previous['edgeSha256'] and not (set(ports.values()) & set(routes.values())), 'unexpected-standby-state')
    return ports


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
