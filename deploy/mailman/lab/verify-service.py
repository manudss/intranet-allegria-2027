"""Prove install and restart on a disposable Linux runner, with no external SMTP."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import requests
from aiosmtpd.controller import Controller

from verify import HOST, ports


class RejectExternalCapture:
    attempted_data = False

    async def handle_RCPT(self, server, session, envelope, address, options):
        if not address.endswith('.example'):
            return '550 Only synthetic .example addresses accepted'
        envelope.rcpt_tos.append(address)
        return '250 Synthetic fixture accepted'

    async def handle_DATA(self, server, session, envelope):
        # No stored bodies and no delivery paths; this check does not send mail.
        self.attempted_data = True
        return '550 Synthetic lifecycle test should not send messages'


with tempfile.TemporaryDirectory(prefix='alegria-service-check-') as state:
    rest, lmtp, smtp = ports()
    sink = RejectExternalCapture()
    capture = Controller(sink, hostname=HOST, port=smtp)
    capture.start()
    script = Path(__file__).with_name('service.py')
    command = [sys.executable, str(script), '--state', state]
    private_state = Path(state)/'lab.json'
    core = Path(state)/'core'

    def action(name, *parameters):
        subprocess.run(command + [name, *parameters], check=True, timeout=45)

    try:
        action('install', '--rest', str(rest), '--lmtp', str(lmtp), '--smtp-capture', str(smtp))
        assert private_state.stat().st_mode & 0o077 == 0
        assert not (core/'master.pid').exists()
        action('start')
        action('status')
        alias = 'alegria-restart@lists.alegria.example'
        api = f'http://{HOST}:{rest}/3.1/'
        with requests.Session() as session:
            session.trust_env = False
            settings = json.loads(private_state.read_text())
            session.auth = ('rehearsal', settings['password'])
            zone = session.post(api + 'domains', data={'mail_host': alias.split('@')[1]}, timeout=2)
            assert zone.status_code == 201
            listing = session.post(api + 'lists', data={'fqdn_listname': alias}, timeout=2)
            assert listing.status_code == 201
            action('restart')
            action('status')
            listing = session.get(api + 'lists/' + alias.replace('@', '.'), timeout=2)
            assert listing.status_code == 200
            assert listing.json()['fqdn_listname'] == alias
        assert not sink.attempted_data
        print('Verified: fresh install did not start Mailman; restart preserved its synthetic list.')
    finally:
        if private_state.is_file():
            action('stop')
        capture.stop()
