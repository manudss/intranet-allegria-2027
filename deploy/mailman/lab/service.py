"""Repeatable private Mailman lab install/restart; never publishes DNS or opens a public port."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import Request, ProxyHandler, build_opener
from base64 import b64encode

HOST = '127.0.0.1'
# Le demarrage du noyau Mailman prend quelques secondes sur un runner charge : une borne
# trop courte fait echouer le job au hasard. La valeur reste reglable par l'environnement.
START_TIMEOUT = float(os.environ.get('ALEGRIA_MAILMAN_START_TIMEOUT', '180'))
HERE = Path(__file__).resolve().parent


def wait_for(check, label):
    for _ in range(150):
        try:
            if check():
                return
        except (URLError, OSError):
            pass
        time.sleep(0.1)
    raise RuntimeError(label)


def control(args, state):
    control_file = state/'lab.json'
    cfg = state/'mailman.cfg'
    if args.action == 'install':
        if control_file.exists() or cfg.exists():
            raise RuntimeError('State already installed; use start or restart')
        ports = (args.rest, args.lmtp, args.smtp_capture)
        if None in ports or len(set(ports)) != 3 or any(not 1024 <= port <= 65535 for port in ports):
            raise RuntimeError('Provide three distinct nonprivileged loopback ports')
        subprocess.run([sys.executable, '-c', 'from importlib.metadata import version; assert version("mailman")=="3.3.10"'], check=True)
        password = secrets.token_hex(32)
        # Only the isolated interactive fixture opts in. Keep inbound, outbound, pipeline,
        # REST, LMTP and virgin (welcome/notification) handling active for the real assertions.
        compact_runners = ''
        if args.compact_interactive_fixture:
            compact_runners = ''.join(f'\n[runner.{name}]\nstart: no\n' for name in (
                'archive', 'bounces', 'command', 'retry', 'task', 'digest'))
        cfg.write_text(f'''[mailman]
layout: here
sender_headers: from
[paths.here]
var_dir: {state}/core
[webservice]
hostname: {HOST}
port: {args.rest}
admin_user: rehearsal
admin_pass: {password}
show_tracebacks: no
workers: 1
[mta]
incoming: mailman.mta.null.NullMTA
lmtp_host: {HOST}
lmtp_port: {args.lmtp}
smtp_host: {HOST}
smtp_port: {args.smtp_capture}
{compact_runners}''')
        control_file.write_text(json.dumps({'rest': args.rest, 'lmtp': args.lmtp, 'smtp': args.smtp_capture, 'password': password}))
        print('Private lab installed, not started.')
        return
    if not control_file.is_file() or not cfg.is_file():
        raise RuntimeError('Install a lab in this directory first')
    settings = json.loads(control_file.read_text())
    mailman = Path(sys.executable).with_name('mailman')
    command = [str(mailman), '-C', str(cfg)]
    opener = build_opener(ProxyHandler({}))
    auth = b64encode(f'rehearsal:{settings["password"]}'.encode()).decode()
    pid_file = state/'core/master.pid'

    def ready():
        req = Request(f'http://{HOST}:{settings["rest"]}/3.1/system/versions', headers={'Authorization': f'Basic {auth}'})
        with opener.open(req, timeout=1) as response:
            return response.status == 200

    def stop():
        if pid_file.exists():
            subprocess.run(command + ['stop'], check=True, timeout=START_TIMEOUT)
            wait_for(lambda: not pid_file.exists(), 'Mailman did not stop')

    def start():
        if pid_file.exists():
            wait_for(ready, 'Already running but REST did not become ready')
            return
        # Require a separate, already started loopback test capture. Never auto-publish or relay.
        with socket.create_connection((HOST, settings['smtp']), timeout=2) as smtp:
            if not smtp.recv(512).startswith(b'220'):
                raise RuntimeError('Private SMTP capture is not ready')
            smtp.sendall(b'QUIT\r\n')
        subprocess.run(command + ['start'], check=True, timeout=START_TIMEOUT)
        try:
            wait_for(ready, 'Mailman REST did not become ready')
        except Exception:
            stop()
            raise

    if args.action in ('stop', 'restart'):
        stop()
    if args.action in ('start', 'restart'):
        start()
    if args.action == 'status':
        if not pid_file.exists() or not ready():
            raise RuntimeError('Private lab is not running')
    print(f'Private lab: {args.action} OK (loopback only).')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('action', choices=('install', 'start', 'stop', 'restart', 'status'))
    p.add_argument('--state', type=Path, required=True)
    p.add_argument('--rest', type=int)
    p.add_argument('--lmtp', type=int)
    p.add_argument('--smtp-capture', type=int)
    p.add_argument('--compact-interactive-fixture', action='store_true',
                   help='Disable runners unrelated to the isolated interactive fixture at installation')
    args = p.parse_args()
    os.umask(0o077)
    if args.state.is_symlink():
        p.error('State must not be a symbolic link')
    state = args.state.resolve()
    if any(char in str(state) for char in '\r\n[]'):
        p.error('Invalid state directory')
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    if state.stat().st_uid != os.getuid() or state.stat().st_mode & 0o077:
        p.error('Use a private, user-owned state directory with mode 0700')
    with (state/'service.lock').open('a', encoding='utf8') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        control(args, state)
