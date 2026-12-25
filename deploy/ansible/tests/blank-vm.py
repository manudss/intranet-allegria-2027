#!/usr/bin/env python3
"""Single guest lifetime; only official Ubuntu package reads, never a provider host."""
import contextlib, hashlib, http.server, json, os, re, shlex, shutil, socket, subprocess as sp, sys, tempfile, threading, time, urllib.parse
from pathlib import Path
import yaml

ROOT = Path(__file__).resolve().parents[1]
TMP = Path(os.environ['RUNNER_TEMP'])

def run(args, limit=30, **opts):
    return sp.run(list(map(str,args)), check=True, text=True, timeout=limit, **opts)

def get(args, limit=20):
    return run(args,limit,capture_output=True).stdout.strip()

def signed_ubuntu_origin(target):
    if not re.fullmatch(r'[!-~]+',target) or '?' in target or '#' in target:
        return None
    try:
        u=urllib.parse.urlsplit(target)
    except ValueError:
        return None
    # The apt client emits %2b for a literal plus in package versions. Normalize only that byte.
    path=re.sub(r'%2[bB]', '+', u.path)
    if (u.scheme!='http' or u.netloc not in {'archive.ubuntu.com','security.ubuntu.com'} or u.query or u.fragment
        or not re.fullmatch(r'/ubuntu/(?:dists|pool)/[A-Za-z0-9./+_~-]+',path)
        or any(x in ('','.','..') for x in path.split('/')[1:])):
        return None
    return 'https://'+u.netloc+path

class Packages(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        origin=signed_ubuntu_origin(self.path)
        if not origin:
            self.send_error(403); return
        with sp.Popen(['curl','-sS','--max-time','120','--proto','=https','-D','-',origin],stdout=sp.PIPE,stderr=sp.DEVNULL) as p:
            try:
                status=p.stdout.readline().decode('ascii').split()
                if len(status)<2 or not status[1].isdigit(): self.send_error(502); return
                code=int(status[1]); length=None
                while line:=p.stdout.readline():
                    if line in (b'\r\n',b'\n'): break
                    if line.lower().startswith(b'content-length:'): length=line.split(b':',1)[1].strip()
                self.send_response(code if code in (200,404) else 502)
                if length is not None and length.isdigit(): self.send_header('Content-Length',length.decode())
                self.end_headers(); shutil.copyfileobj(p.stdout,self.wfile)
            except (OSError, ValueError): pass
            finally:
                if p.poll() is None: p.terminate()

@contextlib.contextmanager
def process(args,**kw):
    child=sp.Popen(list(map(str,args)),stdin=sp.DEVNULL,**kw)
    try: yield child
    finally:
        if child.poll() is None: child.terminate()
        try: child.wait(5)
        except sp.TimeoutExpired: child.kill(); child.wait(5)

def main():
    assert os.getenv('GITHUB_ACTIONS')=='true' and os.getenv('RUNNER_ENVIRONMENT')=='github-hosted'
    assert os.getenv('GITHUB_REPOSITORY')=='manudss/intranet-allegria-2027' and os.getenv('GITHUB_REF')=='refs/heads/review/alegria-remote-fresh-night'
    with tempfile.TemporaryDirectory(dir=TMP,prefix='alegria-blank-') as directory, http.server.ThreadingHTTPServer(('127.0.0.1',0),Packages) as mirror:
        p=Path(directory); serial=p/'serial.log'; start=time.monotonic()
        for kind in ('client','wrong'):
            run(['ssh-keygen','-q','-t','ed25519','-N','','-f',p/kind])
        pub=' '.join((p/'client.pub').read_text().split()[:2])
        (p/'meta').write_text('instance-id: remote-alegria-ci-fixture\nlocal-hostname: remote-alegria-ci-fixture\n')
        (p/'net').write_text('version: 2\nethernets:\n  fixture:\n    match:\n      macaddress: "52:54:00:12:34:56"\n    dhcp4: true\n    dhcp6: false\n    accept-ra: false\n    optional: true\n')
        (p/'user').write_text(f'''#cloud-config
users:
  - name: fixture
    shell: /bin/bash
    lock_passwd: true
    sudo: ['ALL=(ALL) NOPASSWD:ALL']
    ssh_authorized_keys:
      - {pub}
ssh_pwauth: false
disable_root: true
ssh_deletekeys: true
ssh_genkeytypes: [ed25519]
package_update: false
package_upgrade: false
apt:
  preserve_sources_list: true
  http_proxy: http://127.0.0.1:3128/
  conf: |
    Acquire::Languages "none";
    Acquire::Retries "1";
write_files:
  - path: /etc/apt/apt.conf.d/90-fixture
    content: 'APT::Periodic::Enable "0";'
''')
        run(['cloud-localds','--network-config='+str(p/'net'),p/'seed.img',p/'user',p/'meta'])
        run(['qemu-img','create','-q','-f','qcow2','-F','qcow2','-b',TMP/'resolute-server-cloudimg-amd64.img',p/'root.qcow2','8G'])
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
        kvm=os.access('/dev/kvm',os.R_OK|os.W_OK)
        args=['qemu-system-x86_64','-machine','q35,accel='+('kvm' if kvm else 'tcg'),'-cpu','host' if kvm else 'max','-m','2304','-smp','2',
              '-display','none','-vga','none','-monitor','none','-serial',f'file:{serial}','-no-reboot',
              '-drive',f'file={p}/root.qcow2,if=virtio,format=qcow2', '-drive',f'file={p}/seed.img,if=virtio,format=raw,readonly=on',
              '-netdev',f'user,id=fixture,restrict=on,hostfwd=tcp:127.0.0.1:{port}-:22','-device','virtio-net-pci,netdev=fixture,romfile=']
        threading.Thread(target=mirror.serve_forever,daemon=True).start()
        try:
            with process(args, stdout=sp.DEVNULL) as vm:
                timed={}
                def mark(name):
                    timed[name]=round(time.monotonic()-start,2)
                    print(f'milestone {name} {timed[name]}s',flush=True)
                while time.monotonic()-start<200:
                    assert vm.poll() is None, 'guest failed to boot'
                    m=re.search(r'-----BEGIN SSH HOST KEY KEYS-----[\r\n]+(ssh-ed25519 [A-Za-z0-9+/=]+) root@remote-alegria-ci-fixture',serial.read_text(errors='replace') if serial.exists() else '')
                    if m: break
                    time.sleep(0.6)
                else: raise RuntimeError('independent serial key never appeared')
                mark('serial_key')
                for name,key in [('known',m[1]),('bad',' '.join((p/'wrong.pub').read_text().split()[:2]))]:
                    (p/name).write_text(f'[127.0.0.1]:{port} {key}\n'); (p/name).chmod(0o600)
                common=['-F','/dev/null','-o','StrictHostKeyChecking=yes','-o','HostKeyAlgorithms=ssh-ed25519','-o','GlobalKnownHostsFile=/dev/null','-o','IdentitiesOnly=yes','-o','BatchMode=yes']
                ssh=['ssh',*common,'-o','ConnectTimeout=4','-p',port,'-i',p/'client']
                target='fixture@127.0.0.1'; good=['-o',f'UserKnownHostsFile={p}/known']; remote=ssh+good+[target]
                ready_by=time.monotonic()+105
                while time.monotonic()<ready_by:
                    try:
                        attempt=sp.run(list(map(str,remote+['true'])),capture_output=True,timeout=13)
                    except sp.TimeoutExpired:
                        time.sleep(1); continue
                    if attempt.returncode==0: break
                    if b'Host key verification failed' in attempt.stderr or b'REMOTE HOST IDENTIFICATION HAS CHANGED' in attempt.stderr:
                        raise RuntimeError('wrong host key for actual disposable guest; never retry identity mismatch')
                    if b'Permission denied (publickey)' in attempt.stderr:
                        raise RuntimeError('verified host rejected the disposable client key')
                    time.sleep(1)
                else: raise RuntimeError('independently pinned SSH did not become responsive within 105 seconds')
                bad=sp.run(list(map(str,ssh+['-o',f'UserKnownHostsFile={p}/bad',target,'true'])),capture_output=True,timeout=8)
                assert bad.returncode==255 and b'Host key verification failed' in bad.stderr and not bad.stdout
                assert get(remote+['. /etc/os-release; printf "%s\n" "$VERSION_ID"; sudo -n cat /var/lib/cloud/data/instance-id; if command -v docker >/dev/null; then exit 1; fi']).splitlines()==['26.04','remote-alegria-ci-fixture']
                mark('pristine_ssh')
                fwd=['-o','ExitOnForwardFailure=yes','-N','-R',f'127.0.0.1:3128:127.0.0.1:{mirror.server_port}']
                with process(ssh+good+fwd+[target]) as tunnel:
                    time.sleep(1); assert tunnel.poll() is None
                    run(remote+['curl -fsS --max-time 22 -x http://127.0.0.1:3128 -o /tmp/ubuntu-release-probe http://archive.ubuntu.com/ubuntu/dists/resolute/InRelease && test -s /tmp/ubuntu-release-probe'],30)
                    mark('signed_mirror_transport')
                    tasks=yaml.safe_load((ROOT/'roles/managed_stack/tasks/main.yml').read_text())[:3]
                    assert [next(k for k in task if k.startswith('ansible.builtin.')) for task in tasks]==['ansible.builtin.assert','ansible.builtin.apt','ansible.builtin.systemd_service']
                    (p/'play.yml').write_text(yaml.safe_dump([{'name':'Remote pristine fixture','hosts':'alegria','gather_facts':False,'become':True,'tasks':tasks}],sort_keys=False))
                    inv={'alegria':{'hosts':{'disposable':{'ansible_host':'127.0.0.1','ansible_port':port,'ansible_user':'fixture','ansible_connection':'ssh','ansible_python_interpreter':'/usr/bin/python3','ansible_ssh_private_key_file':str(p/'client'),'ansible_ssh_common_args':shlex.join(common+good),'alegria_root':'/opt/alegria-managed','alegria_operation':'fresh','alegria_catalog':{'site':{}}}}}}
                    (p/'inv.json').write_text(json.dumps(inv))
                    ansible=[Path(sys.executable).with_name('ansible-playbook'),'-i',p/'inv.json',p/'play.yml']
                    cmd='set -e; dpkg-query -W docker.io docker-compose-v2 ca-certificates; sudo -n systemctl is-enabled docker; sudo -n systemctl is-active docker; sudo -n systemctl show docker -p MainPID --value; sudo -n docker compose version'
                    run(ansible,510,env={**os.environ,'ANSIBLE_NOCOLOR':'1','ANSIBLE_SSH_CONTROL_PATH_DIR':str(p/'control')}); mark('install_first')
                    first=get(remote+[cmd]); print(first,flush=True)
                    run(ansible,230,env={**os.environ,'ANSIBLE_NOCOLOR':'1','ANSIBLE_SSH_CONTROL_PATH_DIR':str(p/'control')}); mark('install_second')
                    assert first==get(remote+[cmd]), 'second pass changed package/runtime identity'
                fixture=p/'fixture'; fixture.mkdir(); (fixture/'www').mkdir(); (fixture/'bin').mkdir()
                (fixture/'www/index.html').write_text('alegria-loopback-fixture\n')
                shutil.copyfile('/bin/busybox',fixture/'bin/busybox'); (fixture/'bin/busybox').chmod(0o755)
                (fixture/'Dockerfile').write_text('FROM scratch\nCOPY bin/busybox /bin/busybox\nCOPY www /www\nUSER 65532:65532\nCMD ["/bin/busybox", "httpd", "-f", "-p", "8080", "-h", "/www"]\n')
                hash_=hashlib.sha256((fixture/'bin/busybox').read_bytes()).hexdigest()
                with (p/'fixture.tar').open('wb') as f: sp.run(['tar','-cf','-','-C',str(fixture),'.'],check=True,stdout=f)
                with (p/'fixture.tar').open('rb') as f: run(remote+['mkdir -m 700 ~/fixture; tar -xf - -C ~/fixture'],30,stdin=f)
                assert get(remote+['sha256sum ~/fixture/bin/busybox']).split()[0]==hash_
                run(remote+['set -e; sudo -n docker build --network none -t alegria-fixture-local ~/fixture; id=$(sudo -n docker image inspect --format "{{.Id}}" alegria-fixture-local); sudo -n docker run --pull never --cap-drop ALL --read-only -dp 127.0.0.1:19140:8080 "$id"'],95)
                assert get(remote+['curl --max-time 5 --retry 3 --retry-connrefused -fsS http://127.0.0.1:19140/'])=='alegria-loopback-fixture'
                mark('loopback_fixture'); print(json.dumps({'vm':'Ubuntu 26.04','accelerated':kvm,'milestones_seconds':timed,'no_provider':True}),flush=True)
        finally:
            mirror.shutdown()

if __name__=='__main__': main()
