#!/usr/bin/env bash
# Test the established OpenSSH client on a loopback-only throwaway sshd.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
work=$(mktemp -d "$HOME/.alegria-ssh.XXXXXXXX")
trap 'if [[ -f "$work/sshd.pid" ]]; then sudo kill "$(sudo cat "$work/sshd.pid")"; fi; rm -rf -- "$work"' EXIT
port=24222
ssh-keygen -q -t ed25519 -N '' -f "$work/host"
ssh-keygen -q -t ed25519 -N '' -f "$work/wrong"
ssh-keygen -q -t ed25519 -N '' -f "$work/client"
sudo install -d -m 0755 /run/sshd
cat >"$work/sshd.conf" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $work/host
PidFile $work/sshd.pid
AuthorizedKeysFile $work/client.pub
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
UsePAM yes
AllowUsers $USER
AllowTcpForwarding no
X11Forwarding no
EOF
sudo /usr/sbin/sshd -f "$work/sshd.conf" -E "$work/sshd.log"
challenge=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
record() {
  python3 - "$challenge" "$1" <<'PY'
import json, sys
from pathlib import Path
key = ' '.join(Path(sys.argv[2]).read_text().split()[:2])
print(json.dumps({'host': '127.0.0.1', 'task_id': 42, 'challenge': sys.argv[1], 'key': key}))
PY
}
pin() {
  local fingerprint
  fingerprint=$(ssh-keygen -lf "$1" | awk '{print $2}')
  record "$2" | python3 -B "$GITHUB_WORKSPACE/deploy/ansible/host_identity.py" --host 127.0.0.1 \
    --port "$port" --task-id 42 --challenge "$challenge" --fingerprint "$fingerprint" --output "$3"
}
if pin "$work/host.pub" "$work/wrong.pub" "$work/refused"; then echo 'Substituted enrollment key accepted'; exit 1; fi
[[ ! -e "$work/refused" ]]
pin "$work/host.pub" "$work/host.pub" "$work/known"
pin "$work/wrong.pub" "$work/wrong.pub" "$work/wrong-known"
connect() {
  ssh -F /dev/null -o BatchMode=yes -o ConnectTimeout=4 -o IdentitiesOnly=yes \
    -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$1" \
    -p "$port" -i "$work/client" "$USER@127.0.0.1" true
}
if ! connect "$work/known"; then sudo tail -30 "$work/sshd.log"; exit 1; fi
if connect "$work/wrong-known"; then echo 'Unexpected SSH success with wrong host pin'; exit 1; fi
printf 'Pinned SSH accepted the expected host key and refused a different key.\n'
