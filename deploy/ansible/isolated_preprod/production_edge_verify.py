#!/usr/bin/env python3
"""Independent HTTPS gate for the restored production names; never send or sign in."""
import http.client
import json
import re
import socket
import ssl
import sys
import time

EXPECTED={'intranet.alegria2027.fr':'/','site.alegria2027.fr':'/site/','m.alegria2027.fr':'/m/'}
PINNED='217.182.64.104'

def need(x):
    if not x: raise ValueError('unsupported origin behavior')

def dns():
    for h in EXPECTED:
        addresses={i[4][0] for i in socket.getaddrinfo(h,443,type=socket.SOCK_STREAM)}
        need(addresses=={PINNED})

def get(host,path):
    c=http.client.HTTPSConnection(host,443,timeout=8,context=ssl.create_default_context())
    try:
        c.request('GET',path,headers={'Accept-Encoding':'identity'})
        r=c.getresponse()
        return r.status,{k.lower():v for k,v in r.getheaders()},r.read(1500000)
    finally:c.close()

def qualify(host,base):
    status,head,body=get(host,'/')
    need(status==200 and head.get('cache-control')=='private, no-store' and f'<base href="{base}">'.encode() in body)
    file=re.search(rb'src="(main-[A-Za-z0-9]+\.js)"',body)
    need(file is not None)
    sc,h,bundle=get(host,base+file[1].decode('ascii'))
    need(sc==200 and ('javascript' in h.get('content-type','') or 'ecmascript' in h.get('content-type','')) and bool(bundle))
    for path in ('/api/docs','/api/docs-json'):
        need(get(host,path)[0]==404)
    need(get(host,'/api/users/me')[0] in (401,403))
    sc,_,body=get(host,'/health')
    health=json.loads(body)
    need(sc==200 and health.get('status')=='ok' and health.get('environment')=='production' and health.get('database')=='up')

def main():
    dns()
    if sys.argv[1:]==['dns']:
        print('Exact historic production hosts match pinned existing OVH IPv4; no DNS updates.')
        return
    need(sys.argv[1:]==['verify'])
    remaining=dict(EXPECTED); end=time.monotonic()+150
    while remaining and time.monotonic()<end:
        for host,base in list(remaining.items()):
            try: qualify(host,base)
            except (OSError,ValueError,http.client.HTTPException):continue
            print(f'https://{host}/: TLS, exact frontend base and asset, protected API, docs 404, production health verified.',flush=True)
            del remaining[host]
        if remaining: time.sleep(8)
    need(not remaining)

if __name__=='__main__':
    try: main()
    except Exception as e: raise SystemExit('Production HTTPS/DNS proof not established: '+type(e).__name__) from None
