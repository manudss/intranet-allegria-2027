#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${GITHUB_REPOSITORY-}" == manudss/intranet-allegria-2027 && "${GITHUB_REF-}" == refs/heads/review/alegria-preprod-ovh-authoff-dec26 && "${GITHUB_RUN_ATTEMPT-}" == 1 && "${GITHUB_EVENT_NAME-}" == push ]] || exit 2
[[ "${ISOLATED_RUNTIME_RECEIPT-}" =~ ^[0-9]{6,}$ ]]
[[ "$(cat deploy/ansible/isolated_preprod/retire-ssh-approved-once.txt)" == "$ISOLATED_RUNTIME_RECEIPT" ]]
tmp=$(mktemp -d "$RUNNER_TEMP/alegria-ssh.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
printf '%s\n' "${ISOLATED_OVH_SSH_PRIVATE_KEY:?}" > "$tmp/key"
printf '%s\n' "${ISOLATED_OVH_SSH_HOST_PIN:?}" > "$tmp/known_hosts"
unset ISOLATED_OVH_SSH_PRIVATE_KEY ISOLATED_OVH_SSH_HOST_PIN SSH_AUTH_SOCK
[[ $(wc -l < "$tmp/known_hosts") -eq 1 ]]
read -r host kind pub extra < "$tmp/known_hosts"
[[ "$host" =~ ^vps-[0-9a-f]{8}\.vps\.ovh\.net$ && "$kind" == ssh-ed25519 && "$pub" =~ ^[A-Za-z0-9+/=]{68}$ && -z "$extra" ]]
ssh-keygen -lf "$tmp/known_hosts" > "$tmp/host-fingerprint"
[[ $(cut -d ' ' -f 2 "$tmp/host-fingerprint") == SHA256:RiO3XZEaKZx3MY9YvQrVjzVbEx++2xBYcJu8iDt+cBg ]]
ssh-keygen -lf "$tmp/key" > "$tmp/client-fingerprint"
[[ $(cut -d ' ' -f 2 "$tmp/client-fingerprint") == SHA256:DJ9B4x4/CDOZeZVwdOd3QJzYViA1gceVec0wk3ttPfk ]]
[[ "$tmp" =~ ^[a-zA-Z0-9/._-]+$ ]]
cat > "$tmp/ssh_config" <<CFG
Host alegria-ovh-isolated
    HostName $host
    User ubuntu
    Port 22
    BatchMode yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    IdentitiesOnly yes
    IdentityAgent none
    IdentityFile $tmp/key
    StrictHostKeyChecking yes
    UserKnownHostsFile $tmp/known_hosts
    GlobalKnownHostsFile /dev/null
    HostKeyAlgorithms ssh-ed25519
    UpdateHostKeys no
    ConnectTimeout 8
CFG
printf '%s\n' 'alegria-ovh-isolated ansible_connection=ssh ansible_user=ubuntu ansible_python_interpreter=/usr/bin/python3' > "$tmp/inventory"
export ANSIBLE_HOST_KEY_CHECKING=True
export ANSIBLE_SSH_USETTY=false
export ANSIBLE_PIPELINING=true
export ANSIBLE_SSH_ARGS="-F $tmp/ssh_config -o ControlMaster=no -o RequestTTY=no"
export ANSIBLE_NOCOLOR=1
bin="$RUNNER_TEMP/ansible-ovh/bin"
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/retire.yml > "$tmp/retire.log" 2>&1; then
  echo 'Exact temporary key retirement failed; no further writes attempted.' >&2
  exit 4
fi
awk '/^alegria-ovh-isolated[ ]+:/{print}' "$tmp/retire.log"
if ! "$bin/ansible" -i "$tmp/inventory" all -m ansible.builtin.ping > "$tmp/new-connection.log" 2>&1; then
  echo 'Post-retirement permanent-key SSH proof did not pass; investigate without repeating.' >&2
  exit 5
fi
if ! "$bin/ansible" -i "$tmp/inventory" all -m ansible.builtin.uri -a 'url=http://127.0.0.1:18081/health status_code=200 use_proxy=false follow_redirects=none' > "$tmp/health.log" 2>&1; then
  echo 'Permanent key authentication passed, but isolated health did not; investigate read-only.' >&2
  exit 6
fi
printf 'Temporary bootstrap key absent. A new SSH connection still authenticated with only the protected permanent key, and loopback returned HTTP 200.\n'
