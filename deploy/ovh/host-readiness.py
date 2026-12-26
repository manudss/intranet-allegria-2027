#!/usr/bin/env python3
"""Read-side checks for the reviewed OVH topology; never pulls or alters units."""
import json
import os
from pathlib import Path
import re
import subprocess


class NotReady(RuntimeError):
    pass


def need(ok, text):
    if not ok:
        raise NotReady(text)


ENV={'PATH':'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','HOME':'/root'}
DOCKER=('/usr/bin/docker','--host','unix:///var/run/docker.sock')


def read(*args):
    try:
        got=subprocess.run(args,env=ENV,stdout=subprocess.PIPE,stderr=subprocess.PIPE,stdin=subprocess.DEVNULL,timeout=12,check=True)
        need(len(got.stdout)<=2_000_000,'read response too large')
        return got.stdout.decode('utf8')
    except (subprocess.SubprocessError,OSError,UnicodeError):
        raise NotReady('required host read did not complete') from None


def fs(path):
    p=Path(path)
    need(p.is_absolute() and p.resolve(strict=True)==p and p.is_dir(),'unsafe or missing data root')
    spec=os.statvfs(p)
    return p.stat().st_dev,spec.f_bavail*spec.f_frsize


LEGACY_PROFILE=('alegria-preproduction-api-1','alegria-production-api-1')
FRESH_PROFILE=('alegria-ovh-preprod-isolated-api-1',)


def audit(policy, slot_project, slot_port, get=read, filesystem=fs, *, reference=LEGACY_PROFILE):
    need(re.fullmatch(r'alegria-preproduction-next-[0-9a-f]{10}',slot_project), 'not a distinct candidate project')
    need(type(slot_port) is int and 1024<=slot_port<=65535,'invalid port')
    # Root is discovered from the real engine, never assumed from the received JSON.
    info=json.loads(get(*DOCKER,'info','--format','{{json .}}'))
    need(info.get('OSType')=='linux' and info.get('Architecture') in ('x86_64','amd64'), 'unexpected engine architecture')
    need(info.get('Driver')=='overlayfs' and ['driver-type','io.containerd.snapshotter.v1'] in info.get('DriverStatus',[]),
         'expected storage driver missing')
    need(info.get('DockerRootDir')==policy['data_root'],'unexpected Docker data root')
    docker_dev,docker_free=filesystem(info['DockerRootDir'])
    ctr_dev,ctr_free=filesystem(policy['containerd_data_root'])
    need(docker_dev==ctr_dev==policy['required_device'],'Docker and containerd snapshots are not on the allowed common filesystem')
    need(min(docker_free,ctr_free)>=policy['min_before_bytes'],'not enough filesystem capacity')
    listener=get('/usr/bin/ss','-H','-ltn')
    if reference==FRESH_PROFILE:
        bindings=[r.split()[3] for r in listener.splitlines() if len(r.split())>=5 and r.split()[3].rsplit(':',1)[-1]=='18081']
        need(bindings==['127.0.0.1:18081'],'fresh live test listener is missing or not bound to its exact loopback')
        kernel=get('/usr/bin/cat','/proc/meminfo')
        available=re.search(r'^MemAvailable:\s+([0-9]+)\s+kB$',kernel,re.M)
        need(available is not None and int(available[1])>=3*1024*1024,'fresh host memory reserve below 3 GiB with adjuncts')
    for line in listener.splitlines():
        fields=line.split()
        need(len(fields)>=5,'unknown listener format')
        need(fields[3].rsplit(':',1)[-1]!=str(slot_port),'candidate port occupied')
    for args in (('ps','-aq'),('volume','ls','-q'),('network','ls','-q')):
        current=get(*DOCKER,*args,'--filter',f'label=com.docker.compose.project={slot_project}')
        need(not current.strip(), 'candidate project already exists; do not reuse or delete it')
    # Inspect only the few non-secret state fields, never Config.Env.
    need(reference in (LEGACY_PROFILE,FRESH_PROFILE),'unknown protected host topology')
    historical={}
    for name in reference:
        row=get(*DOCKER,'inspect','--type','container','--format','{{.Id}} {{.State.Health.Status}}',name).strip().split()
        need(len(row)==2 and re.fullmatch(r'[0-9a-f]{64}',row[0]) and row[1]=='healthy','historical service unhealthy or absent')
        historical[name]=row[0]
    return {'result':'host-readiness-only','slot_project':slot_project,'slot_port':slot_port,
            'available_data_bytes':min(docker_free,ctr_free),'old_container_ids':historical,'writes':False}
