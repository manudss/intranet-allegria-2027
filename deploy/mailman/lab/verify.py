"""Run a loopback-only Core 3.3.10 and execute the real adapter against it."""
import shutil
import smtplib
import socket
import subprocess
import sys
import tempfile
import time
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from pathlib import Path

import requests
from aiosmtpd.controller import Controller

HOST = '127.0.0.1'
FIXTURE = 'alegria-fixture@lists.alegria.example'
LIST_ID = FIXTURE.replace('@', '.')
USERNAME = 'loopback-fixture'
PASSWORD = 'only-valid-on-the-ephemeral-loopback-fixture'
HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CODE = ROOT / 'apps/api/src/app/core/mailing-lists'


class Sink:
    def __init__(self):
        self.messages = []

    async def handle_DATA(self, server, session, envelope):
        if not all(x.endswith('.example') for x in envelope.rcpt_tos):
            return '550 Only fixture addresses accepted'
        msg = BytesParser(policy=policy.default).parsebytes(envelope.content)
        self.messages.append((tuple(envelope.rcpt_tos), msg))
        return '250 Captured for local test'


def ports():
    sockets = [socket.socket() for _ in range(3)]
    try:
        for sock in sockets:
            sock.bind((HOST, 0))
        return [sock.getsockname()[1] for sock in sockets]
    finally:
        for sock in sockets:
            sock.close()


def wait_for(test, info):
    for _ in range(190):
        try:
            result = test()
            if result:
                return result
        except requests.ConnectionError:
            pass
        time.sleep(0.1)
    raise AssertionError(info)


def post(port, sender, subject):
    assert sender.endswith('.example')
    msg = EmailMessage()
    msg['From'] = sender
    msg['To'] = FIXTURE
    msg['Subject'] = subject
    msg['Message-ID'] = f'<{subject}@fixture.example>'
    msg.set_content(subject + '\n' + 'Un message de test sans information personnelle.\n' * 680)
    assert len(msg.as_bytes()) > 30 * 1024
    with smtplib.LMTP(HOST, port, timeout=5) as client:
        client.send_message(msg)


def verify(temp):
    tsc = ROOT / 'node_modules/typescript/bin/tsc'
    if not (ROOT / 'node_modules/typescript/lib/tsc.js').is_file():
        tsc = shutil.which('tsc')
    if not tsc:
        raise RuntimeError('Install TypeScript (npm ci) before running the lab')
    subprocess.run([
        'node', str(tsc), '--ignoreConfig', '--target', 'es2022', '--module', 'Node16',
        '--moduleResolution', 'Node16', '--noCheck', '--outDir', str(temp / 'js'),
        str(CODE / 'mailman-core.ts'), str(CODE / 'mailing-list-plan.ts'), str(CODE / 'volunteer-mailing-lab-seed.ts'), str(CODE / 'volunteer-list-source.ts'),
    ], check=True)
    web, inbound, sink_port = ports()
    app = temp / 'mailman.cfg'
    app.write_text(f'''[mailman]
layout: here
sender_headers: from

[paths.here]
var_dir: {temp / 'state'}

[webservice]
hostname: {HOST}
port: {web}
admin_user: {USERNAME}
admin_pass: {PASSWORD}
show_tracebacks: no
workers: 1

[mta]
incoming: mailman.mta.null.NullMTA
lmtp_host: {HOST}
lmtp_port: {inbound}
smtp_host: {HOST}
smtp_port: {sink_port}
''')
    mailman = Path(sys.executable).with_name('mailman')
    cmd = [str(mailman), '-C', str(app)]
    sink = Sink()
    capture = Controller(sink, hostname=HOST, port=sink_port)
    capture.start()
    api = f'http://{HOST}:{web}/3.1/'
    session = requests.Session()
    session.trust_env = False
    session.auth = (USERNAME, PASSWORD)

    def get(resource):
        reply = session.get(api + resource, timeout=2)
        reply.raise_for_status()
        return reply.json()

    def driver(action):
        subprocess.run(['node', str(HERE / 'driver.cjs'), str(temp / 'js'), action,
                        str(web), USERNAME, PASSWORD], check=True)

    try:
        subprocess.run(cmd + ['start'], check=True)
        wait_for(lambda: get('system/versions'), 'REST did not start')
        zone = session.post(api + 'domains', data={'mail_host': 'lists.alegria.example'}, timeout=3)
        assert zone.status_code == 201, zone.status_code
        driver('init')
        time.sleep(2)
        assert not sink.messages, 'reconcile generated messages'

        post(inbound, 'owner@volunteer.example', 'direct')
        wait_for(lambda: any('reader@volunteer.example' in to and 'direct' in msg['Subject']
                             for to, msg in sink.messages), 'direct post was not received')
        post(inbound, 'reader@volunteer.example', 'moderated')
        wait_for(lambda: any('moderated' in row['subject'] for row in get(f'lists/{LIST_ID}/held').get('entries', [])),
                 'member post did not enter moderation')
        post(inbound, 'outside@outside.example', 'outside')
        wait_for(lambda: get(f'lists/{LIST_ID}/roster/nonmember')['total_size'], 'outside post was not processed')
        assert not any('outside' in msg['Subject'] or 'moderated' in msg['Subject'] for _, msg in sink.messages)
        assert not any('digest@volunteer.example' in to for to, _ in sink.messages), 'digest was sent early'
        subprocess.run(cmd + ['digests', '--periodic', '--list', LIST_ID], check=True)
        digest = wait_for(lambda: next((msg for to, msg in sink.messages if 'digest@volunteer.example' in to), None),
                          'scheduled digest was not received')
        assert 'direct' in digest.as_string()
        assert 'moderated' not in digest.as_string() and 'outside' not in digest.as_string()

        roster_path = f'lists/{LIST_ID}/roster/member'
        reader = next(row for row in get(roster_path)['entries'] if row['email'] == 'reader@volunteer.example')
        result = session.delete(api + f'members/{reader["member_id"]}',
                                params={'pre_confirmed': 'false', 'pre_approved': 'false'}, timeout=3)
        assert result.status_code == 202, result.status_code
        assert get(roster_path)['total_size'] == 3
        driver('remove')
        assert get(roster_path)['total_size'] == 2
        before_seed = len(sink.messages)
        driver('seed')
        time.sleep(1)
        assert len(sink.messages) == before_seed, 'seeding subscribers generated mail'
    finally:
        subprocess.run(cmd + ['stop'], check=False)
        wait_for(lambda: not (temp / 'state/master.pid').exists(), 'Mailman did not stop')
        capture.stop()
        session.close()


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='alegria-mailman-') as path:
        verify(Path(path))
    print('OK: capture SMTP locale, liste vérifiée et cinq autres listes fictives créées dans le banc.')
