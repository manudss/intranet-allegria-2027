#!/usr/bin/env bash
# Exercise the exact deployment key restriction on a loopback-only GitHub runner.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
cd -- "$(dirname -- "$0")/../../.."
account=alegria-mailman
helper=/usr/local/libexec/alegria-mailman-apply
command=/usr/local/libexec/alegria-mailman-command
rule=/etc/sudoers.d/alegria-mailman-fixture
keyfile=/etc/ssh/alegria-mailman-fixture-keys
port=24223
if getent passwd "$account"; then exit 1; fi
for path in "$helper" "$command" "$rule" "$keyfile"; do sudo -n test ! -e "$path" && sudo -n test ! -L "$path"; done
work=$(mktemp -d)
created=no
clean() {
  if [[ -f "$work/sshd.pid" ]]; then sudo -n kill "$(sudo -n cat "$work/sshd.pid")"; fi
  if [[ $created == yes ]]; then
    sudo -n rm -f -- "$helper" "$command" "$rule" "$keyfile"
    # The just-closed SSH test sessions may still be exiting when the trap fires.
    if pgrep -u "$account" >/dev/null; then
      sudo -n loginctl terminate-user "$account" || true
    fi
    for _ in {1..50}; do
      if ! pgrep -u "$account" >/dev/null; then break; fi
      sleep 0.2
    done
    if pgrep -u "$account" >/dev/null; then
      echo 'Fixture account still has a session on the throwaway runner' >&2
      exit 1
    fi
    sudo -n userdel "$account"
  fi
  rm -rf -- "$work"
}
trap clean EXIT
ssh-keygen -q -t ed25519 -N '' -f "$work/host"
ssh-keygen -q -t ed25519 -N '' -f "$work/client"
printf '[127.0.0.1]:%s %s\n' "$port" "$(cut -d ' ' -f 1,2 "$work/host.pub")" > "$work/known"
sudo -n useradd --system --no-create-home --home-dir / --shell /bin/sh "$account"
created=yes
sudo -n install -d -m 0755 /usr/local/libexec /run/sshd
sudo -n install -m 0755 deploy/ansible/mailman/bootstrap/force-command.sh "$command"
sudo -n /usr/sbin/visudo -c -f deploy/ansible/mailman/bootstrap/sudoers
sudo -n install -m 0440 deploy/ansible/mailman/bootstrap/sudoers "$rule"
# Root-owned receipt stub: no Docker, no file writes, no access to the user's VPS.
cat > "$work/receipt" <<'PY'
#!/usr/bin/python3 -I
import json
import os
import sys
r = sys.stdin.buffer.read(1025)
if os.geteuid() != 0 or sys.argv[1:] != ['--deployment'] or len(r) > 1024:
    raise SystemExit(1)
if json.loads(r) != {'protocol': 'mailman-fixture-v1', 'action': 'preflight'}:
    raise SystemExit(1)
print(json.dumps({'protocol': 'mailman-fixture-v1', 'status': 'fixture-transport-only'}))
PY
sudo -n install -m 0755 "$work/receipt" "$helper"
# sshd reads this user-specific key as the authorized user, without seeing either private key.
printf 'restrict,command="%s" %s\n' "$command" "$(cat "$work/client.pub")" > "$work/authorized_keys"
sudo -n install -m 0644 "$work/authorized_keys" "$keyfile"
cat > "$work/sshd.conf" <<CONF
Port $port
ListenAddress 127.0.0.1
HostKey $work/host
PidFile $work/sshd.pid
AuthorizedKeysFile $keyfile
StrictModes yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
PermitUserEnvironment no
PermitUserRC no
UsePAM yes
AllowUsers $account
DisableForwarding yes
PermitTTY no
Subsystem sftp internal-sftp
CONF
sudo -n /usr/sbin/sshd -t -f "$work/sshd.conf"
sudo -n /usr/sbin/sshd -f "$work/sshd.conf" -E "$work/sshd.log"
args=(-F /dev/null -o BatchMode=yes -o ConnectTimeout=5 -o IdentitiesOnly=yes -o IdentityAgent=none
  -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$work/known"
  -i "$work/client")
connect() { ssh -T "${args[@]}" -p "$port" "$account@127.0.0.1" "$@"; }
ask() { printf '%s\n' '{"protocol":"mailman-fixture-v1","action":"preflight"}'; }
if ! ask | connect alegria-mailman-v1 | jq -e '.status == "fixture-transport-only"'; then
  sudo -n tail -n 15 "$work/sshd.log"
  exit 1
fi
if ask | connect; then echo 'Unexpected general SSH shell'; exit 1; fi
if ask | connect status; then echo 'Unexpected arbitrary SSH command'; exit 1; fi
if printf 'pwd\n' | sftp -b - "${args[@]}" -P "$port" "$account@127.0.0.1"; then
  echo 'Unexpected file transfer capability'; exit 1
fi
if ask | sudo -n -u "$account" /usr/bin/sudo -n -- "$helper" unexpected; then
  echo 'Unexpected delegated argument capability'; exit 1
fi
printf '%s\n' 'Pinned Mailman SSH accepted only the forced command and refused shell, arbitrary commands, file transfers and sudo arguments.'
