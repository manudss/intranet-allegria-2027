#!/usr/bin/env python3
"""Create the Neon Auth account-management user from the VPS. The password never leaves the host."""
import fcntl, json, os, secrets, stat, sys, urllib.request, urllib.error

ROOT = '/opt/alegria-production-neon'
EMAIL = 'emmanuel+alegria-service@dss.name'
ORIGIN = 'https://intranet.alegria2027.fr'
ISSUER = 'https://ep-gentle-dawn-bhqub7pb.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth'


def stop(reason):
    print('SERVICE_ACCOUNT refused ' + reason)
    sys.exit(3)


def protected(path):
    info = os.lstat(path)
    if not (stat.S_ISREG(info.st_mode) and info.st_uid == 0 and stat.S_IMODE(info.st_mode) == 0o600):
        stop('protected-file')


def write(path, text):
    temp = path + '.new'
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as handle:
        handle.write(text)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(temp, path)


def call(path, body, cookie=None):
    headers = {'origin': ORIGIN, 'accept': 'application/json', 'content-type': 'application/json',
               'user-agent': 'alegria-operator'}
    if cookie:
        headers['cookie'] = cookie
    request = urllib.request.Request(ISSUER + '/' + path, data=json.dumps(body).encode(), headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.status, json.loads(response.read() or b'null'), response.headers.get_all('set-cookie') or []
    except urllib.error.HTTPError as error:
        return error.code, None, []


def main():
    lock = os.open(ROOT + '/.transport-lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    env_path = ROOT + '/runtime.env'
    pending = ROOT + '/.service-account.pending'
    protected(env_path)
    with open(env_path) as handle:
        text = handle.read()
    values = dict(line.split('=', 1) for line in text.splitlines() if '=' in line)
    if values.get('ALEGRIA_PROD_AUTH_ISSUER', '').rstrip('/') != ISSUER:
        stop('issuer')
    stored = 'NEON_AUTH_SERVICE_EMAIL' in values
    if stored:
        if values['NEON_AUTH_SERVICE_EMAIL'] != EMAIL or not values.get('NEON_AUTH_SERVICE_PASSWORD'):
            stop('existing-values')
        password = values['NEON_AUTH_SERVICE_PASSWORD']
    else:
        if os.path.lexists(pending):
            protected(pending)
        else:
            write(pending, secrets.token_urlsafe(32))
        with open(pending) as handle:
            password = handle.read()
        status, _, _ = call('sign-up/email', {'email': EMAIL, 'password': password, 'name': 'Alegria service comptes'})
        print('SERVICE_ACCOUNT signup %d' % status)
    status, data, cookies = call('sign-in/email', {'email': EMAIL, 'password': password})
    if status != 200 or not data or not data.get('user', {}).get('id'):
        stop('signin-%d' % status)
    user = data['user']['id']
    if not stored:
        write(env_path, text.rstrip('\n') + '\nNEON_AUTH_SERVICE_EMAIL=' + EMAIL +
              '\nNEON_AUTH_SERVICE_PASSWORD=' + password + '\n')
        os.unlink(pending)
    session = next((c.split(';')[0] for c in cookies if c.startswith('__Secure-neon-auth.session_token=')), None)
    if session:
        call('sign-out', {}, session)
    print('SERVICE_ACCOUNT ready id=' + user)


main()
