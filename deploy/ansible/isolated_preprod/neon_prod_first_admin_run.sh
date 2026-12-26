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
printf '%s\n' 'alegria-ovh-isolated ansible_connection=ssh ansible_user=ubuntu ansible_python_interpreter=/usr/bin/python3' > "$tmp/inventory"
export ANSIBLE_HOST_KEY_CHECKING=True
export ANSIBLE_SSH_USETTY=false
export ANSIBLE_PIPELINING=true
export ANSIBLE_SSH_ARGS="-F $tmp/ssh_config -o ControlMaster=no -o RequestTTY=no"
export ANSIBLE_NOCOLOR=1
bin="$RUNNER_TEMP/ansible-ovh/bin"
[[ "${ISOLATED_EDGE_STAGE-}" == neon-prod-first-admin-private ]]
receipt=deploy/ansible/isolated_preprod/neon_prod_first_admin_receipt.txt
readarray -t task < "$receipt"
[[ ${#task[@]} == 2 && ${task[1]} == 82c59bbe38ea580ac11b96fc0deb8270313fc946 ]]
if [[ ${task[0]} == prepare ]]; then
  export FIRST_ADMIN_PHASE=prepare FIRST_ADMIN_FINGERPRINT=""
elif [[ ${task[0]} == prepare-readonly ]]; then
  export FIRST_ADMIN_PHASE=prepare-readonly FIRST_ADMIN_FINGERPRINT=""
elif [[ ${task[0]} =~ ^readonly:([a-f0-9]{64})$ ]]; then
  export FIRST_ADMIN_PHASE=verify-readonly FIRST_ADMIN_FINGERPRINT=${BASH_REMATCH[1]}
  [[ "${NEON_PROD_FIRST_ADMIN_CIPHERTEXT:?}" =~ ^[A-Za-z0-9+/]{512}$ ]]
  printf '%s' "$NEON_PROD_FIRST_ADMIN_CIPHERTEXT" > "$tmp/packet"
else
  [[ ${task[0]} =~ ^[a-f0-9]{64}$ && "${NEON_PROD_FIRST_ADMIN_CIPHERTEXT:?}" =~ ^[A-Za-z0-9+/]{512}$ ]]
  export FIRST_ADMIN_PHASE=verify-and-assign FIRST_ADMIN_FINGERPRINT=${task[0]}
  printf '%s' "$NEON_PROD_FIRST_ADMIN_CIPHERTEXT" > "$tmp/packet"
fi
unset NEON_PROD_FIRST_ADMIN_CIPHERTEXT
export FIRST_ADMIN_PACKET_DIR="$tmp"
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/neon_prod_first_admin.yml > "$tmp/admin.log" 2>&1; then
  grep -Eo 'FIRST_ADMIN_SMOKE (intranet|mobile) (login|strict_cookie|login_admin|profile|profile_admin|logout|logout_cookie|post_logout) [0-9]{1,3}' "$tmp/admin.log" || true
  echo 'First admin operation stopped. Reconcile provider and app state before repeating.' >&2
  exit 4
fi
if [[ "$FIRST_ADMIN_PHASE" == prepare* ]]; then
  grep -Eo 'FIRST_ADMIN_PUBLIC_KEY=[A-Za-z0-9+/=]{450,650}' "$tmp/admin.log" | sort -u
elif [[ "$FIRST_ADMIN_PHASE" == verify-readonly ]]; then
  grep -Eo 'FIRST_ADMIN_SMOKE (intranet|mobile) (login|strict_cookie|login_admin|profile|profile_admin|logout|logout_cookie|post_logout) [0-9]{1,3}' "$tmp/admin.log"
else
  grep -F -m1 'First verified application ADMIN committed. No provider administrator permission changed.' "$tmp/admin.log" | sed -E 's/.*(First verified application ADMIN committed\. No provider administrator permission changed\.).*/\1/'
  grep -F -m1 'Intranet and mobile origins: managed login, strict cookie, ADMIN session and effective logout verified on loopback.' "$tmp/admin.log" | sed -E 's/.*(Intranet and mobile origins: managed login, strict cookie, ADMIN session and effective logout verified on loopback\.).*/\1/'
fi
