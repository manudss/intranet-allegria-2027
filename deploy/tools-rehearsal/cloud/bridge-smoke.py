#!/usr/bin/env python3
"""Exercise the Nextcloud lab origin with a fixture identity from a simulated trusted proxy."""
from http.client import HTTPConnection
from http.cookies import SimpleCookie
import json
from urllib.parse import urlsplit

HOST = 'cloud.suite-rehearsal.invalid'
PORT = 18188
IDENTITY = 'suite-fixture-reader'


def requests(identity):
    cookies = SimpleCookie()
    def get(path):
        url = urlsplit(path)
        assert not url.netloc or url.netloc == HOST
        conn = HTTPConnection('127.0.0.1', PORT, timeout=22)
        headers = {'Host': HOST, 'X-Forwarded-Proto': 'https', 'OCS-APIRequest': 'true'}
        if identity is not None:
            headers['X-Alegria-Nc-User'] = identity
        if cookies:
            headers['Cookie'] = '; '.join(f'{k}={v.value}' for k, v in cookies.items())
        conn.request('GET', url.path + ('?' + url.query if url.query else ''), headers=headers)
        res = conn.getresponse()
        for key, value in res.getheaders():
            if key.lower() == 'set-cookie':
                cookies.load(value)
        status, location, body = res.status, res.getheader('Location'), res.read(1_000_000)
        conn.close()
        return status, location, body
    return get


for identity, should_admit in ((IDENTITY, True), ('fixture-unprovisioned', False), (None, False)):
    get = requests(identity)
    status, location, body = get('/index.php/login')
    print('Environment login', 'provisioned' if should_admit else 'denied fixture', status)
    for _ in range(5):
        if not location or status not in (301, 302, 303, 307, 308):
            break
        status, location, body = get(location)
    status, _, body = get('/ocs/v2.php/cloud/user?format=json')
    try:
        data = json.loads(body)['ocs']['data']
        uid = data.get('id') if isinstance(data, dict) else None
    except (ValueError, KeyError):
        uid = None
    print('Account API', status, 'fixture reader' if uid == IDENTITY else 'no fixture identity')
    assert (status == 200 and uid == IDENTITY) == should_admit
    assert should_admit or not uid