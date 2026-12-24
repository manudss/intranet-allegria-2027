#!/usr/bin/env python3
"""Rehearse Alegria suite configuration without opening DNS, Caddy, SMTP or media."""
import argparse
import base64
from email.message import EmailMessage
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import smtplib
import socket
import stat
import subprocess
import time

HERE = Path(__file__).resolve().parent
BRAND = HERE / 'brand/logo-alegria.png'
BRAND_SHA = 'c3195654f4f21d0f1ec24fa295845fb84934ac61794257cc27382a74e8b3daab'
CLOUD_PORT = 18188
CLOUD_HOST = 'cloud.suite-rehearsal.invalid'


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def cloud_module():
    spec = importlib.util.spec_from_file_location('cloud', HERE / 'cloud/cloud.py')
    cloud = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cloud)
    return cloud


def cloud_paths(lab):
    require(re.fullmatch('[a-f0-9]{12}', lab), 'Use a 12-character lowercase hexadecimal rehearsal ID.')
    root = Path('/run') / ('alegria-suite-rehearsal-' + lab)
    require(root.resolve() == root, 'Lab path must not contain a symlink.')
    return root, 'alegria-suite-rehearsal-' + lab + '-cloud'


def verify_run_dir(root):
    st = root.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and (stat.S_IMODE(st.st_mode) == 0o700),
            'Lab state must be root-owned and private.')


def check_loopback_slot():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(('127.0.0.1', CLOUD_PORT))


def set_cloud_brand(cloud, state):
    require(hashlib.sha256(BRAND.read_bytes()).hexdigest() == BRAND_SHA, 'Wrong logo digest.')
    for key, value in [('name', 'Alegria 2027'), ('slogan', 'Fichiers et wiki de l’équipe'),
                       ('primary_color', '#d52f57'), ('background_color', '#ffffff'),
                       ('background', 'backgroundColor')]:
        cloud.occ(state, 'theming:config', key, value)
    cid = cloud.compose(state, ['ps', '-q', 'web']).strip()
    require(re.fullmatch('[a-f0-9]{12,64}', cid), 'Unexpected rehearsal web container ID.')
    docker = cloud.docker_base()
    owner = subprocess.check_output(docker + ['inspect', '--format',
        '{{index .Config.Labels "com.docker.compose.project"}}', cid], text=True).strip()
    require(owner == cloud.PROJECT, 'Refusing to copy branding to a non-rehearsal project.')
    logo = '/tmp/alegria-suite-theme-' + secrets.token_hex(8) + '.png'
    subprocess.run(docker + ['cp', str(BRAND), f'{cid}:{logo}'], check=True, stdout=subprocess.PIPE)
    try:
        cloud.occ(state, 'theming:config', 'logo', logo)
    finally:
        subprocess.run(docker + ['exec', cid, 'rm', '-f', '--', logo], check=True)
    require('#d52f57' in cloud.occ(state, 'theming:config', 'primary_color').lower(), 'Brand color not saved.')
    print('Nextcloud: logo and color set in the rehearsal only.')


def cloud_rehearsal(args):
    require(os.geteuid() == 0, 'Rehearsal requires the root operator of the designated test VPS.')
    root, project = cloud_paths(args.id)
    verify_run_dir(root)
    require(HERE == root / 'bundle', 'Cloud rehearsal bundle must be staged below the private lab root.')
    cloud = cloud_module()
    cloud.PROJECT = project
    state = root / 'cloud'
    if args.action == 'stop':
        cloud.check_state(state)
        cloud.compose(state, ['down', '--volumes', '--timeout', '8'])
        print('Only the rehearsal cloud project and its generated test volumes were removed.')
        return
    state = cloud.private_dir(str(state), create=True)
    existing = (state / 'cloud.env').exists()
    if not existing:
        check_loopback_slot()
    else:
        own_web = cloud.compose(state, ['ps', '-q', '--status', 'running', 'web']).strip()
        if not own_web:
            check_loopback_slot()
        else:
            require(re.fullmatch('[a-f0-9]{12,64}', own_web), 'Unexpected rehearsal web container ID.')
    cloud.check_bundle()
    print(cloud.prepare(state, CLOUD_HOST, CLOUD_PORT))
    env = cloud.check_state(state)
    print(cloud.plan(state, env))
    if args.action == 'plan':
        return
    # Generated fixture for an ephemeral, unpublished app. Never a real account or a shared credential.
    bootstrap = root / 'bootstrap-test-only'
    if not cloud.installed(env) and not (state / 'installed').exists() and not bootstrap.exists():
        cloud.write_new(bootstrap, (secrets.token_urlsafe(36) + '\n').encode(), 0o600)
    args.admin = 'suite-test-admin'
    args.admin_password_file = str(bootstrap) if bootstrap.exists() else None
    cloud.bootstrap(state, env, args)
    bootstrap.unlink(missing_ok=True)
    cloud.finalize(state, env)
    set_cloud_brand(cloud, state)
    info = cloud.local_status(env)
    print(f"Nextcloud {info['versionstring']} ready on loopback only: {CLOUD_HOST} -> 127.0.0.1:{CLOUD_PORT}.")


def cloud_bridge_rehearsal(args):
    require(os.geteuid() == 0, 'Rehearsal requires root on the designated test VPS.')
    root, project = cloud_paths(args.id)
    verify_run_dir(root)
    require(HERE == root / 'bundle', 'Cloud bridge bundle must be under the private lab root.')
    cloud = cloud_module()
    cloud.PROJECT = project
    state = root / 'cloud'
    env = cloud.check_state(state)
    if args.action == 'plan':
        print('Nextcloud bridge candidate: signed user_saml 8.6.0, upstream-authenticated environment identity, existing accounts only.')
        return
    require(args.action == 'apply', 'Stop the Cloud rehearsal with the cloud target.')
    require(cloud.installed(env), 'Start the isolated Nextcloud first.')
    apps = json.loads(cloud.occ(state, 'app:list', '--output=json'))
    if 'user_saml' not in set(apps['enabled']) | set(apps['disabled']):
        cloud.occ(state, 'app:install', 'user_saml', '--keep-disabled')
    version = cloud.occ(state, 'config:app:get', 'user_saml', 'installed_version').strip()
    require(version == '8.6.0', 'The installed App Store release differs from the tested pin.')
    require(not cloud.occ(state, 'integrity:check-app', 'user_saml').strip(), 'The adapter did not pass the app integrity check.')
    for setting, value in {'type': 'environment-variable', 'general-require_provisioned_account': '1',
                           'general-allow_multiple_user_back_ends': '1'}.items():
        cloud.occ(state, 'config:app:set', 'user_saml', setting, '--value=' + value)
    cloud.occ(state, 'app:enable', 'user_saml')
    cloud.occ(state, 'saml:config:set', '--general-uid_mapping=HTTP_X_ALEGRIA_NC_USER', '1')
    print('Nextcloud signed environment-identity adapter prepared in the local rehearsal; no route exposed.')


def jitsi_rehearsal(args):
    require(os.geteuid() == 0, 'Rehearsal requires the root operator of the designated test VPS.')
    root, cloud_project = cloud_paths(args.id)
    verify_run_dir(root)
    require(HERE == root / 'bundle', 'Jitsi rehearsal bundle must be staged below the private lab root.')
    source = HERE / 'jitsi'
    state = source / 'state'
    for path in (state, state / 'jitsi-config', state / 'jitsi-storage'):
        require(path == path.resolve(), 'Unexpected rehearsal symlink.')
        path.mkdir(mode=0o750, exist_ok=True)
    # These directories are mounted inside a rootless web container. They contain only staged theme assets.
    (state / 'jitsi-config').chmod(0o755)
    for filename, dest in [('jitsi-config.js', 'custom-config.js'),
                           ('jitsi-interface.js', 'custom-interface_config.js')]:
        target = state / 'jitsi-config' / dest
        expected = (HERE / 'brand' / filename).read_bytes()
        if target.exists():
            require(target.is_file() and not target.is_symlink() and target.read_bytes() == expected,
                    'Rehearsal config differs from its staged file.')
        else:
            with target.open('xb') as stream:
                stream.write(expected)
            target.chmod(0o644)
    project = cloud_project.removesuffix('-cloud') + '-jitsi'
    cmd = ['docker', '--host', 'unix:///var/run/docker.sock', 'compose', '-p', project,
           '-f', str(source / 'web-only.compose.yml')]
    env = {key: os.environ[key] for key in ('PATH', 'HOME', 'LANG') if key in os.environ}
    def run(*parts):
        return subprocess.run(cmd + list(parts), env=env, check=True, capture_output=True, text=True).stdout
    config = json.loads(run('config', '--format', 'json'))
    require(set(config['services']) == {'web'}, 'Rehearsal must not run signaling or a video bridge.')
    web = config['services']['web']
    ports = [(p.get('host_ip'), int(p['published']), p['target'], p['protocol']) for p in web['ports']]
    require(ports == [('127.0.0.1', 18189, 8000, 'tcp')], 'Jitsi rehearsal origin must be local only.')
    require(web['read_only'] and web['mem_limit'] and not web.get('privileged'), 'Unsafe rehearsal container mode.')
    if args.action == 'stop':
        print(run('down', '--volumes', '--timeout', '8').strip())
        print('Only the rehearsal Jitsi web was stopped.')
    elif args.action == 'apply':
        if not run('ps', '-q', '--status', 'running', 'web').strip():
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.bind(('127.0.0.1', 18189))
        run('up', '-d', '--no-build', '--pull', 'never')
        print('Jitsi branding rehearsal started on loopback only. No signaling, media port or real call.')
    else:
        print('Jitsi branding rehearsal plan: exact release, web only, no media, loopback HTTP only.')


def jitsi_auth_rehearsal(args):
    require(os.geteuid() == 0, 'Rehearsal requires root on the designated test VPS.')
    root, cloud_project = cloud_paths(args.id)
    verify_run_dir(root)
    require(HERE == root / 'bundle', 'Jitsi bundle must live under the private lab root.')
    state = root / 'jitsi-auth'
    require(state.resolve() == state, 'Unexpected Jitsi state symlink.')
    state.mkdir(mode=0o700, exist_ok=True)
    verify_run_dir(state)
    app = state / 'data'
    for relative in ('web', 'prosody/config', 'prosody/prosody-plugins-custom', 'jicofo', 'jvb',
                     'storage/jibri', 'storage/prosody', 'storage/transcripts', 'storage/web',
                     'tmp/web-load-test', 'tmp/web-crontabs', 'web/custom-ca'):
        dest = app / relative
        require(dest.resolve() == dest, 'Unexpected Jitsi fixture symlink.')
        dest.mkdir(parents=True, exist_ok=True, mode=0o755)
    os.chown(app / 'storage/prosody', 1000, 1000)
    for filename, dest in [('jitsi-config.js', 'custom-config.js'), ('jitsi-interface.js', 'custom-interface_config.js')]:
        target = app / 'web' / dest
        expected = (HERE / 'brand' / filename).read_bytes()
        if target.exists():
            require(target.is_file() and not target.is_symlink() and target.read_bytes() == expected, 'Unexpected lab branding file.')
        else:
            with target.open('xb') as stream:
                stream.write(expected)
            target.chmod(0o644)
    cloud = cloud_module()
    envfile = state / 'jwt.env'
    expected_env = {
        'CONFIG': str(app), 'REHEARSAL_BRAND_DIR': str(HERE / 'brand'), 'HTTP_PORT': '18189', 'HTTPS_PORT': '18489',
        'PILOT_WEB_PORT': '18189', 'PILOT_MEDIA_BIND': '127.0.0.1', 'PUBLIC_URL': 'https://visio.suite-rehearsal.invalid',
        'JITSI_IMAGE_REPO': 'ghcr.io/jitsi', 'JITSI_IMAGE_VERSION': 'stable-11653', 'RESTART_POLICY': 'no',
        'TZ': 'Europe/Paris', 'ENABLE_AUTH': '1', 'AUTH_TYPE': 'jwt', 'ENABLE_GUESTS': '0', 'ENABLE_LOBBY': '0',
        'ENABLE_JITSI_AUDIO_LEVELS': '0', 'ENABLE_P2P': '0', 'ENABLE_RECORDING': '0', 'DISABLE_LOCAL_RECORDING': '1',
        'ENABLE_LIVESTREAMING': '0', 'ENABLE_TRANSCRIPTIONS': '0', 'DISABLE_HTTPS': '1', 'ENABLE_LETSENCRYPT': '0',
        'ENABLE_HTTP_REDIRECT': '0', 'ENABLE_XMPP_WEBSOCKET': '1', 'XMPP_DOMAIN': 'visio.suite-rehearsal.invalid',
        'XMPP_MUC_DOMAIN': 'muc.visio.suite-rehearsal.invalid',
        'JVB_PORT': '10099', 'JVB_ADVERTISE_IPS': '127.0.0.1#10099', 'JICOFO_MAX_MEMORY': '640m', 'VIDEOBRIDGE_MAX_MEMORY': '1536m',
        'JWT_APP_ID': 'alegria-suite-jitsi-fixture', 'JWT_ACCEPTED_ISSUERS': 'alegria-suite-jitsi-fixture',
        'JWT_ACCEPTED_AUDIENCES': 'alegria-suite-jitsi-fixture', 'JWT_AUTH_TYPE': 'token', 'JWT_ALLOW_EMPTY': '0',
        'JWT_ENABLE_DOMAIN_VERIFICATION': '1', 'JWT_SIGN_TYPE': 'HS256',
    }
    keys = {'JWT_APP_SECRET', 'JICOFO_AUTH_PASSWORD', 'JVB_AUTH_PASSWORD'}
    if not envfile.exists():
        env_values = {**expected_env, **{key: secrets.token_hex(32) for key in keys}}
        cloud.write_new(envfile, ''.join(f'{k}={v}\n' for k,v in env_values.items()).encode(), 0o600)
    cloud.assert_regular(envfile, 0o600)
    values = dict(line.split('=',1) for line in envfile.read_text().splitlines())
    require(set(values) == set(expected_env) | keys and all(values[k] == v for k,v in expected_env.items())
            and all(re.fullmatch('[a-f0-9]{64}',values[k]) for k in keys), 'Unexpected Jitsi fixture configuration.')
    project = cloud_project.removesuffix('-cloud') + '-jitsi-auth'
    prefix = cloud.docker_base() + ['compose', '--env-file', str(envfile), '-p', project,
        '-f', str(HERE / 'jitsi/vendor/docker-compose.yml'), '-f', str(HERE / 'jitsi/pilot.compose.yml'),
        '-f', str(HERE / 'jitsi/auth-overlay.compose.yml')]
    env = {key: os.environ[key] for key in ('PATH', 'HOME', 'LANG') if key in os.environ}
    def run(*parts):
        return subprocess.run(prefix + list(parts), env=env, check=True, capture_output=True, text=True).stdout
    conf = json.loads(run('config', '--format', 'json'))
    require(set(conf['services']) == {'web','prosody','jicofo','jvb'}, 'Unexpected Jitsi auth fixture services.')
    for service, details in conf['services'].items():
        ports = [(p.get('host_ip'), int(p['published']), p['target'], p['protocol']) for p in details.get('ports', [])]
        require(ports == ([('127.0.0.1',18189,8000,'tcp')] if service == 'web' else []), 'Jitsi fixture may not publish media or signaling.')
        require(not details.get('privileged') and not details.get('network_mode') and details.get('cpus') and details.get('mem_limit'), 'Unsafe Jitsi auth fixture.')
    p = conf['services']['prosody']['environment']
    require(all(p.get(k) == v for k,v in {'ENABLE_GUESTS':'0', 'AUTH_TYPE':'jwt', 'JWT_ALLOW_EMPTY':'0',
        'JWT_ENABLE_DOMAIN_VERIFICATION':'1', 'JWT_SIGN_TYPE':'HS256'}.items()), 'Unexpected rendered JWT config.')
    if args.action == 'plan':
        print('Jitsi authentication plan: four pinned containers; no public media, HTTPS, or guests.')
    elif args.action == 'stop':
        run('down', '--volumes', '--timeout', '8')
        print('Only Jitsi authentication rehearsal containers were removed.')
    else:
        if not run('ps','-q','--status','running','web').strip():
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(('127.0.0.1',18189))
        run('up','-d','--no-build','--pull','never')
        print('Isolated Jitsi authentication stack started; only its web origin is bound to loopback.')


def mailpit_rehearsal(args):
    require(os.geteuid() == 0, 'Rehearsal requires root on the designated test VPS.')
    root, cloud_project = cloud_paths(args.id)
    verify_run_dir(root)
    require(HERE == root / 'bundle', 'Mailpit rehearsal bundle must be under the private lab root.')
    project = cloud_project.removesuffix('-cloud') + '-mailpit'
    source = HERE / 'mailpit'
    state = source / 'state'
    require(state.resolve() == state, 'Unexpected Mailpit state symlink.')
    state.mkdir(mode=0o700, exist_ok=True)
    verify_run_dir(state)
    docker = ['docker', '--host', 'unix:///var/run/docker.sock']
    prefix = docker + ['compose', '-p', project, '-f', str(source / 'rehearsal.compose.yml')]
    env = {key: os.environ[key] for key in ('PATH', 'HOME', 'LANG') if key in os.environ}
    def run(*parts):
        return subprocess.run(prefix + list(parts), env=env, check=True, capture_output=True, text=True).stdout
    config = json.loads(run('config', '--format', 'json'))
    require(set(config['services']) == {'mailpit'}, 'Unexpected rehearsal service.')
    svc = config['services']['mailpit']
    ports = [(p.get('host_ip'), int(p['published']), p['target'], p['protocol']) for p in svc['ports']]
    require(ports == [('127.0.0.1', 18190, 8025, 'tcp')], 'Mailpit rehearsal must not bind a mail transport on the host.')
    require(svc['read_only'] and not svc.get('privileged') and not svc.get('network_mode'), 'Unsafe Mailpit fixture.')
    require(not any('RELAY' in k or 'FORWARD' in k or 'WEBHOOK' in k for k in svc['environment']), 'Mail transfer beyond this fixture is forbidden.')
    if args.action == 'plan':
        print('Mailpit plan: loopback UI only, private fixture SMTP, no forwarding, no public DNS or SMTP.')
        return
    if args.action == 'stop':
        run('down', '--volumes', '--timeout', '8')
        print('Only the rehearsal Mailpit project was removed.')
        return
    password_file = state / 'fixture-reader'
    htpasswd = state / 'web.htpasswd'
    cloud = cloud_module()
    if not password_file.exists() and not htpasswd.exists():
        pwd = secrets.token_urlsafe(36)
        h = subprocess.check_output(['openssl', 'passwd', '-6', '-stdin'], input=pwd+'\n', text=True).strip()
        cloud.write_new(password_file, (pwd+'\n').encode(), 0o600)
        cloud.write_new(htpasswd, ('fixture-reader:'+h+'\n').encode(), 0o640)
        os.chown(htpasswd, 0, 10485)
    else:
        cloud.assert_regular(password_file, 0o600)
        cloud.assert_regular(htpasswd, 0o640)
        pwd = password_file.read_text().strip()
    if not run('ps', '-q', '--status', 'running', 'mailpit').strip():
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(('127.0.0.1', 18190))
    run('up', '-d', '--no-build', '--pull', 'never')
    cid = run('ps', '-q', 'mailpit').strip()
    require(re.fullmatch('[a-f0-9]{12,64}', cid), 'Unexpected fixture container ID.')
    network = json.loads(subprocess.check_output(docker + ['inspect', '--format', '{{json .NetworkSettings.Networks}}', cid], text=True))
    require(set(network) == {project + '_default'}, 'Unexpected Mailpit fixture network.')
    ip = network[project + '_default']['IPAddress']
    token = 'Basic ' + base64.b64encode(('fixture-reader:'+pwd).encode()).decode()
    def get(path, authorization=None):
        c = http.client.HTTPConnection('127.0.0.1',18190,timeout=4)
        try:
            c.request('GET', path, headers={'Authorization': authorization} if authorization else {})
            r = c.getresponse()
            return r.status, r.read(300_000)
        finally:
            c.close()
    for _ in range(15):
        try:
            if get('/')[0] == 401:
                break
        except OSError:
            pass
        time.sleep(.6)
    require(get('/api/v1/search?query=fixture')[0] == 401, 'Anonymous mailbox access was not denied.')
    with smtplib.SMTP(ip, 1025, timeout=6) as smtp:
        smtp.ehlo()
        require(smtp.mail('sender@suite.invalid')[0] == 250 and smtp.rcpt('outside@example.invalid')[0] == 550,
                'Fixture denied-domain check failed.')
        smtp.rset()
        msg = EmailMessage()
        msg['From'], msg['To'] = 'sender@suite.invalid', 'recipient@suite.invalid'
        nonce = 'suite-rehearsal-' + secrets.token_hex(8)
        msg['Subject'] = nonce
        msg.set_content('Fictional mailbox rehearsal data.')
        smtp.send_message(msg)
    import urllib.parse
    for _ in range(15):
        status, raw = get('/api/v1/search?' + urllib.parse.urlencode({'query': 'subject:"' + nonce + '"'}), token)
        require(status == 200, 'The protected fixture search did not succeed.')
        messages = json.loads(raw).get('messages', [])
        if messages:
            break
        time.sleep(.4)
    require(len(messages)==1 and messages[0]['Subject']==nonce, 'The synthetic message was not found exactly once.')
    status, raw = get('/api/v1/message/' + urllib.parse.quote(messages[0]['ID'],safe=''), token)
    require(status==200 and b'Fictional mailbox rehearsal data.' in raw, 'The protected message did not match the fixture.')
    print('Mailpit recreated; anonymous reader and outside-domain mail denied, one synthetic message captured and read.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--id', required=True)
    parser.add_argument('target', choices=('cloud', 'cloud-bridge', 'jitsi-brand', 'jitsi-auth', 'mailpit'))
    parser.add_argument('action', choices=('plan', 'apply', 'stop'))
    args = parser.parse_args()
    if args.action == 'apply':
        require(os.geteuid() == 0, 'Use the root operator of the designated test host.')
        cloud_module().check_engine()
    {'cloud': cloud_rehearsal, 'cloud-bridge': cloud_bridge_rehearsal, 'jitsi-brand': jitsi_rehearsal,
     'jitsi-auth': jitsi_auth_rehearsal, 'mailpit': mailpit_rehearsal}[args.target](args)


if __name__ == '__main__':
    main()
