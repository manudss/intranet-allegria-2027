from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse, parse_qs
import importlib.util
import json
import os
import re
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

def verify(temp):
    web, inbound, smtp = core.ports()
    db, _, _ = core.ports()
    sink = core.Sink()
    capture = core.Controller(sink, hostname=core.HOST, port=smtp)
    capture.start()
    rest = f'http://{core.HOST}:{web}/3.1/'
    state = temp/'first'
    username = 'rehearsal'
    def command(action, *params):
        subprocess.run([sys.executable, str(source_lab/'service.py'), '--state', str(state), action, *params], check=True, timeout=45)
    def install():
        command('install', '--rest', str(web), '--lmtp', str(inbound), '--smtp-capture', str(smtp))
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
