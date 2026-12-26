#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${GITHUB_REPOSITORY-}" == manudss/intranet-allegria-2027 && "${GITHUB_REF-}" == refs/heads/review/alegria-preprod-ovh-authoff-dec26 && "${GITHUB_RUN_ATTEMPT-}" == 1 && "${GITHUB_EVENT_NAME-}" == push ]] || exit 2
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
printf '%s\n' 'alegria-ovh-isolated ansible_user=ubuntu ansible_python_interpreter=/usr/bin/python3' > "$tmp/inventory"
export ANSIBLE_HOST_KEY_CHECKING=True
export ANSIBLE_SSH_USETTY=false
export ANSIBLE_PIPELINING=true
export ANSIBLE_SSH_ARGS="-F $tmp/ssh_config -o ControlMaster=no -o RequestTTY=no"
a="$RUNNER_TEMP/ansible-ovh/bin/ansible"
start=$(date +%s)
if ! "$a" -i "$tmp/inventory" all -m ansible.builtin.ping > "$tmp/ansible-ping" 2>&1; then
  for entry in 'Host key verification failed|host key or destination pin' 'Permission denied|public key permission' 'PTY allocation request failed|pseudo-terminal policy' 'Could not resolve hostname|name resolution' 'Connection timed out|connection timeout' 'Connection refused|connection refused' 'interpreter|remote Python' 'dest does not exist|Ansible transfer path'; do
    needle=${entry%|*}; category=${entry##*|}
    if grep -qiF "$needle" "$tmp/ansible-ping"; then
      printf 'Ansible ping diagnosis: %s.\n' "$category" >&2
    fi
  done
  echo 'Permanent-key Ansible ping failed; old key still untouched.' >&2
  exit 3
fi
if ! "$a" -i "$tmp/inventory" all -b -m ansible.builtin.command -a 'docker info' > "$tmp/ansible-docker" 2>&1; then
  # Keep this runner diagnostic free of endpoint, host and credential values.
  echo 'Ansible ping passed, Docker inspection failed; old key still untouched.' >&2
  exit 4
fi
printf 'Strict pinned-host and new-key proof: Ansible ping and Docker daemon inspection passed in %ss. No public route, data or authorized_keys writes.\n' "$(( $(date +%s) - start ))"
