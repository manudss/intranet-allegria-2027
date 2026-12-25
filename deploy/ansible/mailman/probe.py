"""Explicit synthetic operator test. No parameters, users, addresses or relays."""
from base64 import b64encode
from email.message import EmailMessage
from http.client import HTTPConnection, HTTPException
import fcntl
import json
import re
import secrets
import smtplib
import sys
import time
from pathlib import Path
from urllib.parse import urlencode
from core import HOST, LMTP, RECIPIENTS, REST, STATE

DOMAIN = 'lists.alegria.example'
ADDRESS = 'alegria-recette-vps@' + DOMAIN
LIST = ADDRESS.replace('@', '.')
OWNER = 'owner@volunteer.example'
CAPTURE_FILE = Path('/tmp/mailman-capture')
MEMBER_ID = re.compile(r'^[a-f0-9]{32}$')


def local_request(method, path, expected, auth, data=None):
    # One fresh socket per request, no proxy or redirect, and a bounded reply.
    # Reads may retry interrupted connections; mutations must be reconciled instead.
    headers = {'Authorization': f'Basic {auth}', 'Connection': 'close'}
    if data is not None:
        data = urlencode(data).encode('ascii')
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
    attempts = 3 if method == 'GET' else 1
    for attempt in range(attempts):
        conn = HTTPConnection(HOST, REST, timeout=5)
        try:
            conn.request(method, f'/3.1/{path}', body=data, headers=headers)
            response = conn.getresponse()
            if response.status not in expected:
                raise RuntimeError(f'Unexpected synthetic Core status: {response.status}')
            payload = response.read(65537)
            if len(payload) > 65536:
                raise RuntimeError('Refusing an oversized synthetic Core response')
            return response.status, response.headers, payload
        except (OSError, HTTPException):
            if attempt + 1 == attempts:
                raise
            time.sleep(0.4 * (attempt + 1))
        finally:
            conn.close()


def scenario(mode):
    config = json.loads((STATE / 'lab.json').read_text())
    auth = b64encode(f'rehearsal:{config["password"]}'.encode()).decode('ascii')

    def call(method, path, expected, data=None):
        return local_request(method, path, expected, auth, data)

    def roster():
        response = json.loads(call('GET', f'lists/{LIST}/roster/member', {200})[2])
        entries = response.get('entries', [])
        if (response.get('total_size') != len(entries) or len(entries) > len(RECIPIENTS)
            or not all(x['list_id'] == LIST and x['role'] == 'member' and
                       x['email'] in RECIPIENTS and MEMBER_ID.fullmatch(x['member_id']) for x in entries)):
            raise RuntimeError('Refusing an unexpected or incomplete fixture roster')
        return {x['email'] for x in entries}

    if mode == 'verify':
        if roster() != RECIPIENTS:
            raise RuntimeError('The exact persisted synthetic roster was not found')
        print('Persistent Mailman synthetic roster verified without changes.')
        return

    existing = call('GET', f'lists/{LIST}', {200, 404})
    if existing[0] == 404:
        zone = call('GET', f'domains/{DOMAIN}', {200, 404})
        if zone[0] == 404:
            call('POST', 'domains', {201}, data={'mail_host': DOMAIN})
        call('POST', 'lists', {201}, data={'fqdn_listname': ADDRESS})
    present = roster()
    call('PATCH', f'lists/{LIST}/config', {204}, data={
        'display_name': 'Alegria test VPS (synthetic only)',
        'default_member_action': 'hold', 'default_nonmember_action': 'discard',
        'send_welcome_message': 'false', 'send_goodbye_message': 'false',
        'digests_enabled': 'false', 'digest_send_periodic': 'false', 'archive_policy': 'never',
        'advertised': 'false', 'subscription_policy': 'moderate', 'unsubscription_policy': 'moderate',
    })
    for email in sorted(RECIPIENTS - present):
        added = call('POST', 'members', {201}, data={
            'list_id': LIST, 'subscriber': email, 'role': 'member',
            'pre_verified': 'true', 'pre_confirmed': 'true', 'pre_approved': 'true',
            'send_welcome_message': 'false', 'delivery_mode': 'regular',
        })
        if email == OWNER:
            member = added[1].get('Location', '').split('/')[-1]
            if not MEMBER_ID.fullmatch(member):
                raise RuntimeError('Unexpected synthetic member ID')
            call('PATCH', f'members/{member}', {204}, data={'moderation_action': 'accept'})
    if roster() != RECIPIENTS:
        raise RuntimeError('Incomplete synthetic roster after reconciliation')

    # Clear only the bounded witness (tmpfs), not Core state; a unique message is not replayed.
    CAPTURE_FILE.unlink(missing_ok=True)
    token = secrets.token_hex(12)
    msg = EmailMessage()
    msg['From'] = OWNER
    msg['To'] = ADDRESS
    msg['Subject'] = f'ALEGRIA-SYNTH-{token}'
    msg['Message-ID'] = f'<{token}@fixture.example>'
    msg.set_content('Synthetic local witness only. No distribution outside this container.')
    with smtplib.LMTP(HOST, LMTP, timeout=5) as lmtp:
        lmtp.send_message(msg)
    expected = 'reader@volunteer.example'
    end = time.monotonic() + 25
    while time.monotonic() < end:
        if CAPTURE_FILE.is_file() and f'{token} {expected}\n' in CAPTURE_FILE.read_text():
            print('Mailman local delivery verified. No external route or real recipients.')
            return
        time.sleep(.3)
    raise RuntimeError('Local synthetic delivery was not captured')


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in ('synthetic', 'verify'):
        raise SystemExit('Expected synthetic or verify')
    with (STATE / 'probe.lock').open('a', encoding='ascii') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        scenario(sys.argv[1])
