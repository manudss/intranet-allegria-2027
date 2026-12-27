"""Read-only probes and the one authorized synthetic scenario through the UI endpoint."""
from http.client import HTTPConnection
import json
import os
import time

port = int(os.environ.get('ALEGRIA_REHEARSAL_UI_PORT', 18080))
host = f'127.0.0.1:{port}'

def request(method, path, headers=None):
    conn = HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request(method, path, headers=headers or {})
        result = conn.getresponse()
        return result.status, result.read()
    finally:
        conn.close()

# Le conteneur demarre PostgreSQL et le noyau Mailman avant d'ouvrir son port : la fenetre
# d'attente doit couvrir ce demarrage, sinon le test echoue au hasard selon la charge du
# runner (ConnectionRefusedError sur le premier appel).
deadline = time.monotonic() + float(os.environ.get('ALEGRIA_REHEARSAL_START_TIMEOUT', '180'))
last_error = None
while True:
    try:
        code, html = request('GET', '/')
        if code == 200:
            break
    except OSError as error:
        last_error = error
    if time.monotonic() >= deadline:
        raise AssertionError(f'Fixture UI did not start before the deadline: {last_error!r}')
    time.sleep(1)

assert b'Lancer le sc' in html
origin = 'http://' + host
route = '/api/rehearsal'
code, data = request('GET', route)
assert code == 200 and json.loads(data)['status'] == 'ready'
assert request('GET', '/3.1/system/versions')[0] == 404
foreign = {'Origin': 'https://outside.invalid', 'X-Alegria-Fixture': 'run'}
assert request('POST', route, foreign)[0] == 403
headers = {'Origin': origin, 'X-Alegria-Fixture': 'run'}
assert request('POST', route, headers)[0] == 202
assert request('POST', route, headers)[0] == 409
for _ in range(180):
    code, data = request('GET', route)
    assert code == 200
    outcome = json.loads(data)
    if outcome['status'] != 'running':
        break
    time.sleep(.75)
else:
    raise AssertionError('Fixture UI never confirmed a result')
assert outcome['status'] == 'passed' and len(outcome['checks']) == 3, outcome
assert request('POST', route, headers)[0] == 409
print('UI HTTP proof: blocked cross-origin, ran one controlled synthetic scenario, returned only three green checks.')
