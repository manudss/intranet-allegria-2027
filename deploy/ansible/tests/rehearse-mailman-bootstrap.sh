#!/usr/bin/env bash
# Real enroll/replay and SSH boundary on a GitHub-hosted disposable runner only.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
cd "$(dirname "$0")/../../.."
base=/opt/alegria-mailman-managed
homes=/var/lib/alegria-mailman-ssh
for target in "$base" "$homes" /etc/sudoers.d/alegria-mailman /usr/local/libexec/alegria-mailman-{apply,import,command,test-command}; do
  sudo -n test ! -e "$target"; sudo -n test ! -L "$target"
done
work=$(mktemp -d)
clean() {
  result=$?
  trap - EXIT
  if [[ -f "$work/sshd.pid" ]]; then sudo -n kill "$(sudo -n cat "$work/sshd.pid")" || true; fi
  sudo -n rm -f /etc/sudoers.d/alegria-mailman /usr/local/libexec/alegria-mailman-{apply,import,command,test-command}
  for name in alegria-mailman alegria-mailman-test; do
    if getent passwd "$name"; then
      # PAM may leave a short-lived login manager after the last loopback probe.
      if sudo -n loginctl show-user "$name" --property=State --value | grep -Eq '^(active|online|closing|lingering)$'; then
        sudo -n loginctl terminate-user "$name" || true
      fi
      for _ in {1..10}; do
        if ! sudo -n pgrep -u "$name" | grep -q '[0-9]'; then break; fi
        sleep 1
      done
      sudo -n userdel "$name" || result=1
    fi
    if getent group "$name"; then sudo -n groupdel "$name" || result=1; fi
  done
  sudo -n rm -rf -- "$base" "$homes"
  rm -rf -- "$work"
  exit "$result"
}
for name in alegria-mailman alegria-mailman-test; do
  if getent passwd "$name" || getent group "$name"; then exit 1; fi
done
trap clean EXIT
umask 077
for kind in host install test signer; do ssh-keygen -q -t ed25519 -N '' -f "$work/$kind"; done
sudo -n install -d -m 0755 /run/sshd
printf '[alegria_mailman_bootstrap]\nlocalhost ansible_connection=local ansible_python_interpreter=/usr/bin/python3\n' > "$work/inventory"
python3 - "$work" <<'A8RC'
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
keys = {name: ' '.join((p/(name+'.pub')).read_text().split()[:2]) for name in ('install','test','signer')}
data = dict(mailman_bootstrap_intent='stage-mailman-receivers-v1',
            mailman_bootstrap_qualification='github-hosted-fictional-fixture',
            mailman_bootstrap_known_hosts=str(p/'known'))
data.update({f'mailman_bootstrap_{name}_key': key for name,key in keys.items()})
(p/'config.json').write_text(json.dumps(data))
data['mailman_bootstrap_install_key'] = keys['signer']
(p/'duplicate.json').write_text(json.dumps(data))
data['mailman_bootstrap_install_key'], data['mailman_bootstrap_signer_key'] = keys['signer'], keys['install']
(p/'rotate.json').write_text(json.dumps(data))
A8RC
stage() { ansible-playbook -i "$work/inventory" deploy/ansible/bootstrap-mailman-host.yml -e "@$work/$1.json"; }
if stage duplicate; then echo 'Duplicate public identities were accepted'; exit 1; fi
sudo -n test ! -e "$base"
first=$SECONDS; stage config; printf 'Mailman host stage seconds=%s\n' "$((SECONDS-first))"
second=$SECONDS; stage config | tee "$work/replay.log"; grep -Eq 'changed=0 +unreachable=0 +failed=0' "$work/replay.log"
printf 'Mailman host stage replay seconds=%s\n' "$((SECONDS-second))"
if stage rotate; then echo 'Implicit key rotation was accepted'; exit 1; fi
for account in alegria-mailman alegria-mailman-test; do
  test "$(id -G "$account" | wc -w)" = 1
  test "$(sudo -n stat -c '%U:%a' "$homes/$account/.ssh/authorized_keys")" = root:644
  sudo -n passwd -S "$account" | grep -Eq ' (L|LK) '
done
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
printf '[127.0.0.1]:%s %s\n' "$port" "$(cut -d ' ' -f 1,2 "$work/host.pub")" > "$work/known"
cat > "$work/sshd.conf" <<V5MD
Port $port
ListenAddress 127.0.0.1
HostKey $work/host
PidFile $work/sshd.pid
AuthorizedKeysFile .ssh/authorized_keys
StrictModes yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
PermitUserEnvironment no
PermitUserRC no
UsePAM yes
AllowUsers alegria-mailman alegria-mailman-test
DisableForwarding yes
PermitTTY no
Subsystem sftp internal-sftp
V5MD
sudo -n /usr/sbin/sshd -t -f "$work/sshd.conf"
sudo -n /usr/sbin/sshd -f "$work/sshd.conf" -E "$work/sshd.log"
connect() {
  local identity="$1" account="$2"; shift 2
  ssh -F /dev/null -T -p "$port" -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=yes \
    -o IdentitiesOnly=yes -o IdentityAgent=none -o GlobalKnownHostsFile=/dev/null \
    -o "UserKnownHostsFile=$work/known" -i "$work/$identity" "$account@127.0.0.1" "$@"
}
req() { printf '%s\n' '{"protocol":"mailman-fixture-v1","action":"preflight"}'; }
req | connect install alegria-mailman alegria-mailman-v1 | jq -e '.status=="preflight-ok"'
if req | connect test alegria-mailman alegria-mailman-v1; then exit 1; fi
if req | connect install alegria-mailman-test alegria-mailman-v1; then exit 1; fi
if req | connect test alegria-mailman-test alegria-mailman-import-v1; then exit 1; fi
if connect install alegria-mailman sh; then exit 1; fi
if sudo -n -u alegria-mailman-test /usr/bin/sudo -n -- /usr/local/libexec/alegria-mailman-apply --deployment; then exit 1; fi
sudo -n test ! -e "$base/active.json"
printf '%s\n' 'Stage and exact replay passed; crossed identities, import by the test account, shell, and rotation refused. No image imported and no Mailman project started.'
