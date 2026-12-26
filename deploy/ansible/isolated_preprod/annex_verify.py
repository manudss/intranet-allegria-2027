#!/usr/bin/env python3
import http.client, json, socket, sys, time
from edge_verify import IP, get

HOSTS={'cloud':'cloud.alegria2027.fr','visio':'visio.alegria2027.fr','mailpit':'mailpit.alegria2027.fr'}
phase=sys.argv[1]
host=HOSTS[phase]

def dns():
    addrs={item[4][0] for item in socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)}
    if addrs!={IP}:
        sys.exit(f'{host}: exact current DNS does not match reviewed OVH IP.')

def probe():
    if phase=='cloud':
        sc,headers,raw=get(host,'/status.php')
        metadata=json.loads(raw)
        if sc!=200 or metadata.get('versionstring')!='35.0.4' or not metadata.get('installed') or metadata.get('maintenance') or metadata.get('needsDbUpgrade'):
            return False
        if get(host,'/login')[0]!=200 or get(host,'/remote.php/dav/')[0]!=401:
            return False
        return get(host,'/.well-known/caldav')[0]==301
    if phase=='visio':
        sc,_,body=get(host,'/config.js')
        return sc==200 and b'config' in body and get(host,'/')[0]==200
    if phase=='mailpit':
        status,headers,_=get(host,'/')
        return status==401 and headers.get('cache-control')=='no-store' and headers.get('referrer-policy')=='no-referrer' and headers.get('x-robots-tag')=='noindex, nofollow' and get(host,'/api/v1/search?query=readonly-smoke')[0]==401 and get(host,'/api/v1/send')[0]==404
    return False

dns()
if sys.argv[2:]!=['verify']:
    print(f'DNS preflight: {host} resolves only to the reviewed OVH address.',flush=True)
    sys.exit(0)
end=time.monotonic()+160
while time.monotonic()<end:
    try:
        if probe():
            print(f'https://{host}/: public TLS and expected service checks verified.',flush=True)
            sys.exit(0)
    except (OSError, ValueError, http.client.HTTPException):
        pass
    time.sleep(8)
sys.exit(f'{host}: HTTPS check incomplete or behavior differs. Inspect the exact service before retrying.')
