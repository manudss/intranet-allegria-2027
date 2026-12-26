#!/usr/bin/env python3
"""Public proof for exactly the three historically authorized test origins."""
import http.client
import json
import socket
import sys
import time

HOSTS = {'test-intranet.alegria2027.fr':'/','test-site.alegria2027.fr':'/site/','test-m.alegria2027.fr':'/m/'}
IP = '217.182.64.104'


def qualify_dns():
    for h in HOSTS:
        addresses = {item[4][0] for item in socket.getaddrinfo(h, 443, type=socket.SOCK_STREAM)}
        if addresses != {IP}:
            raise RuntimeError(f'Unexpected DNS mapping for {h}; refusing activation.')
    print(f'DNS preflight: all three test hosts resolve only to the same pinned OVH IPv4 ({IP}); DNS was not changed.', flush=True)


def get(host, path):
    connection = http.client.HTTPSConnection(host, 443, timeout=7)
    try:
        connection.request('GET', path, headers={'Accept-Encoding':'identity'})
        res = connection.getresponse()
        return res.status, dict((k.lower(),v) for k,v in res.getheaders()), res.read(160000)
    finally:
        connection.close()


def qualify_host(host, base, managed=False):
    home, headers, html = get(host, '/')
    if home != 200 or f'<base href="{base}"'.encode() not in html:
        raise RuntimeError('wrong homepage or frontend base path')
    if headers.get('x-robots-tag') != 'noindex, nofollow':
        raise RuntimeError('missing noindex safeguard')
    if get(host, '/health')[0] != 200:
        raise RuntimeError('loopback API not healthy through edge')
    status, _, body = get(host, '/api/public/program/2027-07-01')
    result = json.loads(body)
    if status != 200 or result.get('date') != '2027-07-01' or not isinstance(result.get('sequences'), list):
        raise RuntimeError('database-backed smoke did not return the reviewed response schema')
    if get(host, '/api/docs')[0] != 404:
        raise RuntimeError('API doc disclosure guard failed')
    if managed:
        status, _, signup = get(host, '/api/auth/test-account')
        if status != 200 or b'/api/auth/test-account/verify' not in signup or b'@test.alegria2027.fr' not in signup:
            raise RuntimeError('the new managed OTP interface is not the public upstream')


if __name__ == '__main__':
    qualify_dns()
    if sys.argv[1:] not in (['verify'], ['verify-managed']):
        sys.exit(0)
    pending = dict(HOSTS)
    deadline = time.monotonic() + 155
    while pending and time.monotonic() < deadline:
        for host, base in list(pending.items()):
            try:
                qualify_host(host, base, managed=sys.argv[1:]==['verify-managed'])
            except (OSError, ValueError, RuntimeError, http.client.HTTPException):
                continue
            print(f'https://{host}/ verified with public TLS validation, expected interface, /health 200, programme API 200 and API docs 404.', flush=True)
            del pending[host]
        if pending:
            time.sleep(8)
    if pending:
        sys.exit('Exact HTTPS check incomplete for: ' + ', '.join(pending))
