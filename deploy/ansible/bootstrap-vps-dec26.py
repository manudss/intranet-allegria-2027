#!/usr/bin/env python3
"""Temporary GitHub-only SSH operation: Ubuntu package bootstrap, never a database or provider endpoint."""
import os, shlex, subprocess, sys, tempfile, time
from pathlib import Path
import yaml

TARGET='vps-ea2c908c.vps.ovh.net'

def main():
    assert os.environ.get('GITHUB_REPOSITORY')=='manudss/intranet-allegria-2027'
    assert os.environ.get('GITHUB_REF')=='refs/heads/review/alegria-vps-bootstrap-dec26'
    pin=os.environ.pop('BOOTSTRAP_PIN').strip(); key=os.environ.pop('BOOTSTRAP_KEY').strip()
    assert len(pin.splitlines())==1 and len(pin.split())==3 and pin.split()[:2]==[TARGET,'ssh-ed25519']
    assert key.startswith('-----BEGIN OPENSSH PRIVATE KEY-----') and key.endswith('-----END OPENSSH PRIVATE KEY-----')
    root=Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(dir=os.environ['RUNNER_TEMP'],prefix='alegria-ssh-') as d:
        p=Path(d)
        for name,text in (('key',key),('known',pin)):
            fd=os.open(p/name,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'w') as f: f.write(text+'\n')
        opts=['-F','/dev/null','-o','StrictHostKeyChecking=yes','-o','GlobalKnownHostsFile=/dev/null','-o',f'UserKnownHostsFile={p}/known','-o','HostKeyAlgorithms=ssh-ed25519','-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','ConnectTimeout=10']
        check=['ssh',*opts,'-i',str(p/'key'),'ubuntu@'+TARGET]
        def get(cmd,timeout=45):
            return subprocess.run(check+[cmd],timeout=timeout,check=True,text=True,capture_output=True).stdout.strip()
        start=time.monotonic()
        osinfo=get('hostname -s; . /etc/os-release; printf "%s\n" "$VERSION_ID"; sudo -n id -u')
        assert osinfo.splitlines()==[TARGET.split('.')[0],'26.04','0'], 'independent new target identity and privilege mismatch'
        print('pinned_ssh_seconds',round(time.monotonic()-start,2),flush=True)
        tasks=yaml.safe_load((root/'roles/managed_stack/tasks/main.yml').read_text())[:3]
        assert [next(k for k in t if k.startswith('ansible.builtin.')) for t in tasks]==['ansible.builtin.assert','ansible.builtin.apt','ansible.builtin.systemd_service']
        (p/'tasks.yml').write_text(yaml.safe_dump([{'name':'Verified Alegria Ubuntu foundation','hosts':'alegria','become':True,'gather_facts':False,'tasks':tasks}],sort_keys=False))
        inventory={'alegria':{'hosts':{TARGET:{'ansible_connection':'ssh','ansible_user':'ubuntu','ansible_python_interpreter':'/usr/bin/python3','ansible_ssh_private_key_file':str(p/'key'),'ansible_ssh_common_args':shlex.join(opts),'alegria_operation':'fresh','alegria_root':'/opt/alegria-managed','alegria_catalog':{}}}}}
        (p/'inventory.yml').write_text(yaml.safe_dump(inventory,sort_keys=False))
        command=[Path(sys.executable).with_name('ansible-playbook'),'-i',p/'inventory.yml',p/'tasks.yml']
        env={**os.environ,'ANSIBLE_HOST_KEY_CHECKING':'True','ANSIBLE_SSH_CONTROL_PATH_DIR':str(p/'control'),'ANSIBLE_NOCOLOR':'1'}
        facts='set -e; dpkg-query -W docker.io docker-compose-v2 ca-certificates; sudo -n systemctl is-enabled docker; sudo -n systemctl is-active docker; sudo -n systemctl show docker -p MainPID --value; sudo -n docker compose version'
        t=time.monotonic(); subprocess.run(command,check=True,timeout=535,env=env); first=get(facts)
        print(first, '\nbootstrap_seconds',round(time.monotonic()-t,2),flush=True)
        t=time.monotonic(); subprocess.run(command,check=True,timeout=270,env=env); assert first==get(facts), 'second pass changed Docker process identity or package versions'; print('repeat_seconds',round(time.monotonic()-t,2),flush=True)
        t=time.monotonic(); subprocess.run(command[:-1]+[root/'bootstrap-loopback-dec26.yml'],check=True,timeout=180,env=env); print('fixture_seconds',round(time.monotonic()-t,2),flush=True)

if __name__=='__main__': main()
