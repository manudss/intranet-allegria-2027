"""Persistent synthetic Core only, with fixed loopback ports and a non-relaying sink."""
from email import policy
from email.parser import BytesParser
from pathlib import Path
import fcntl
import os
import re
import signal
import socket
import subprocess
import sys
from threading import Event

from aiosmtpd.controller import Controller

HOST = '127.0.0.1'
REST, LMTP, CAPTURE = 18191, 18024, 18252
STATE = Path('/var/lib/alegria-mailman')
SERVICE = Path(__file__).with_name('service.py')
RECIPIENTS = {'owner@volunteer.example', 'reader@volunteer.example'}
TEST_ID = re.compile(r'\bALEGRIA-SYNTH-([a-f0-9]{24})\b')


def command(action, *extra):
    subprocess.run([sys.executable, str(SERVICE), action, '--state', str(STATE), *extra],
                   check=True, timeout=45)


class FixtureCapture:
    """Only record a bounded, synthetic delivery witness. Never store or forward mail."""
    async def handle_RCPT(self, _server, _session, envelope, address, _options):
        address = address.lower()
        if address not in RECIPIENTS:
            return '550 Only the two synthetic test recipients are accepted'
        envelope.rcpt_tos.append(address)
        return '250 OK'

    async def handle_DATA(self, _server, _session, envelope):
        message = BytesParser(policy=policy.default).parsebytes(envelope.content)
        match = TEST_ID.search(str(message['Subject'] or ''))
        if match:
            with (Path('/tmp') / 'mailman-capture').open('a', encoding='ascii') as output:
                for address in set(envelope.rcpt_tos):
                    output.write(f"{match[1]} {address}\n")
        return '250 Captured locally, not forwarded'


def serve():
    stopped = Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopped.set())
    with (STATE / 'instance.lock').open('a', encoding='ascii') as instance:
        fcntl.flock(instance, fcntl.LOCK_EX | fcntl.LOCK_NB)
        markers = [STATE / p for p in ('lab.json', 'mailman.cfg')]
        if not any(p.exists() for p in markers):
            command('install', '--rest', str(REST), '--lmtp', str(LMTP), '--smtp-capture',
                    str(CAPTURE), '--compact-interactive-fixture')
        if not all(p.is_file() and not p.is_symlink() for p in markers):
            raise RuntimeError('Partial Core state; review without resetting the volume')
        capture = Controller(FixtureCapture(), hostname=HOST, port=CAPTURE, data_size_limit=64 * 1024)
        capture.start()
        try:
            command('start')
            while not stopped.wait(8):
                command('status')
        finally:
            try:
                command('stop')
            finally:
                capture.stop()


def health():
    command('status')
    with socket.create_connection((HOST, CAPTURE), timeout=1) as smtp:
        if not smtp.recv(512).startswith(b'220'):
            raise RuntimeError('Local capture is not ready')
        smtp.sendall(b'QUIT\r\n')


if __name__ == '__main__':
    os.umask(0o077)
    if len(sys.argv) != 2 or sys.argv[1] not in ('serve', 'health'):
        raise SystemExit('Expected serve or health')
    {'serve': serve, 'health': health}[sys.argv[1]]()
