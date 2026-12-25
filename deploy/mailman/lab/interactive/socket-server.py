"""One fixed Mailman replay behind a private Unix socket. No web listener."""
import os
from pathlib import Path
import stat
from socketserver import BaseRequestHandler, UnixStreamServer
import threading

from server import ACCESS, STATE, STATE_LOCK, replay

SOCKET = Path('/run/alegria-mailman-rehearsal/fixture.sock')


class FixtureRequest(BaseRequestHandler):
    def handle(self):
        self.request.settimeout(0.5)
        try:
            with self.request.makefile('rb') as request:
                command = request.read(8)
            if command not in (b'status\n', b'run\n'):
                return
            with STATE_LOCK:
                if command == b'run\n' and STATE['status'] == 'ready':
                    STATE['status'] = 'running'
                    threading.Thread(target=replay, daemon=True).start()
                state = STATE['status']
            self.request.sendall(state.encode('ascii') + b'\n')
        except OSError:
            return


def serve(path):
    if ACCESS is not None or path.exists() or path.is_symlink():
        raise SystemExit('Refusing an existing socket or a hosted fixture configuration.')
    mode = stat.S_IMODE(path.parent.stat().st_mode)
    if path.parent.is_symlink() or mode & 0o002:
        raise SystemExit('Refusing an untrusted fixture socket directory.')
    os.umask(0o117)
    with UnixStreamServer(str(path), FixtureRequest) as service:
        os.umask(0o077)
        try:
            service.serve_forever()
        finally:
            path.unlink(missing_ok=True)


if __name__ == '__main__':
    serve(SOCKET)
