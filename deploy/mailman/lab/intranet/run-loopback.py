from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse, parse_qs
import importlib.util
import json
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time

lab = Path(__file__).resolve().parent
source_lab = Path(os.environ['ALEGRIA_REHEARSAL_SOURCE_LAB'])
spec = importlib.util.spec_from_file_location('corelab', str(source_lab / 'verify.py'))
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
core.FIXTURE = 'alegria-recette-equipe@lists.alegria.example'
core.LIST_ID = core.FIXTURE.replace('@', '.')
OWNER = 'owner@volunteer.example'
READER = 'reader@volunteer.example'

@contextmanager
def native_postgres(temp, port):
    folder = os.environ.get('ALEGRIA_REHEARSAL_PG_BIN')
    if not folder:
        yield
        return
    # Dedicated to this disposable process; no HTTP proxy mounts the PostgreSQL port.
    root = Path(folder)
    data = temp / 'postgres'
    postgres = root / 'pg_ctl'
    subprocess.run([str(root/'initdb'), '-D', str(data), '-U', 'postgres', '--auth=trust',
                    '--locale=C.UTF-8', '--encoding=UTF8', '--no-instructions'],
                   check=True, timeout=25, stdout=subprocess.DEVNULL)
    options = (f'-h 127.0.0.1 -p {port} -k {shlex.quote(str(temp))} '
               '-c shared_buffers=16MB -c work_mem=1MB -c max_connections=8 '
               '-c fsync=off -c synchronous_commit=off -c jit=off')
    subprocess.run([str(postgres), '-D', str(data), '-l', str(temp/'postgres.log'),
                    '-o', options, '-w', '-t', '15', 'start'],
                   check=True, timeout=20, stdout=subprocess.DEVNULL)
    try:
        for db_name in ('fixture_disabled', 'fixture_enabled'):
            subprocess.run([str(root/'createdb'), '-h', str(temp), '-p', str(port), '-U', 'postgres', db_name],
                           check=True, timeout=10, stdout=subprocess.DEVNULL)
        print('Fixture checkpoint: native postgres ready', flush=True)
        yield
    finally:
        subprocess.run([str(postgres), '-D', str(data), '-w', '-t', '10', '-m', 'fast', 'stop'],
                       check=True, timeout=15, stdout=subprocess.DEVNULL)


def verify(temp):
    web, inbound, smtp = core.ports()
    db, _, _ = core.ports()
    with native_postgres(temp, db):
        run_scenario(temp, web, inbound, smtp, db)


def run_scenario(temp, web, inbound, smtp, db):
    sink = core.Sink()
    capture = core.Controller(sink, hostname=core.HOST, port=smtp)
    capture.start()
    rest = f'http://{core.HOST}:{web}/3.1/'
    state = temp/'first'
    username = 'rehearsal'
    def command(action, *params):
        subprocess.run([sys.executable, str(source_lab/'service.py'), '--state', str(state), action, *params], check=True, timeout=45)
    def install():
        compact = ['--compact-interactive-fixture'] if os.environ.get('ALEGRIA_COMPACT_REHEARSAL') == '1' else []
        command('install', '--rest', str(web), '--lmtp', str(inbound), '--smtp-capture', str(smtp), *compact)
        assert not (state/'core/master.pid').exists()
        settings = json.loads((state/'lab.json').read_text())
        command('start')
        command('status')
        with core.requests.Session() as session:
            session.trust_env = False
            session.auth = (username, settings['password'])
            zone = session.post(rest + 'domains', data={'mail_host':'lists.alegria.example'}, timeout=2)
            assert zone.status_code == 201
        return settings['password']
    checkpoint = dict.fromkeys(('added','removed','restart','rebuild'), False)
    class Probe(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_POST(self):
            try:
                nonlocal state
                response = 'OK'
                phase = parse_qs(urlparse(self.path).query)['phase'][0]
                assert phase in checkpoint and not checkpoint[phase]
                print(f'Fixture checkpoint: {phase}', flush=True)
                if phase == 'added':
                    assert not sink.messages, 'subscription generated mail'
                    core.post(inbound, OWNER, 'fictitious-added')
                    core.wait_for(lambda: any(READER in to and msg['Subject'].endswith('fictitious-added')
                        for to,msg in sink.messages), 'Added member did not receive fixture')
                elif phase == 'removed':
                    core.post(inbound, OWNER, 'fictitious-removed')
                    time.sleep(3)
                    assert not any(READER in to and msg['Subject'].endswith('fictitious-removed')
                        for to,msg in sink.messages), 'Removed member received fixture'
                    assert all(set(to).issubset({OWNER, READER}) for to,_ in sink.messages)
                elif phase == 'restart':
                    command('restart')
                    command('status')
                else:
                    command('stop')
                    state = temp/'rebuilt'
                    response = install()
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(response.encode())
                    checkpoint[phase] = True
                    return
                checkpoint[phase] = True
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'OK')
            except Exception as exc:
                safe = {'Added member did not receive fixture', 'Removed member received fixture'}
                hint = str(exc) if str(exc) in safe else type(exc).__name__
                print(f'Fixture probe failure: {hint}', flush=True)
                self.send_response(500)
                self.end_headers()
                self.wfile.write(str(exc).encode())
    probe = ThreadingHTTPServer((core.HOST, 0), Probe)
    thread = Thread(target=probe.serve_forever)
    thread.start()
    try:
        password = install()
        env = {**os.environ, 'FIXTURE_PROBE': f'http://{core.HOST}:{probe.server_port}/check'}
        driver = ['node', str(lab / 'dist/run.js'), rest, str(db), username, password]
        subprocess.run(driver + ['disabled'], check=True, timeout=35, env=env)
        subprocess.run(driver, check=True, timeout=105, env=env)
        assert all(checkpoint.values())
        print('SMTP : message fictif capturé uniquement en local, destinataire ajouté observé dans la capture, retiré absent du roster et de la capture de contrôle.')
    except Exception:
        # Sanitized diagnosis for the CI wrapper. Never print database rows, credentials or mail.
        for kind in ('error', 'mailman'):
            logfile = state/'core'/'logs'/f'{kind}.log'
            if logfile.is_file():
                with logfile.open(errors='replace') as stream:
                    for line in stream:
                        error = re.search(r'\b([A-Z][a-zA-Z]+(?:Error|Exception)):', line)
                        if error:
                            hint = next((v for v in ('Read-only file system', 'Permission denied',
                                                      'No such file or directory', 'Name or service not known')
                                         if v in line), '')
                            print(f'Fixture probe failure: Core {kind} {error.group(1)} {hint}', flush=True)
        raise
    finally:
        probe.shutdown()
        thread.join()
        probe.server_close()
        if (state/'lab.json').is_file():
            command('stop')
        capture.stop()

with tempfile.TemporaryDirectory(prefix='alegria-intranet-mailman-') as directory:
    verify(Path(directory))
