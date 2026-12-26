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
[[ "${OVH_PROD_RECOVERY_OPERATION-}" == private-only-no-schema ]]
mapfile -t receipt < deploy/ansible/isolated_preprod/production-recovery-private-once.txt
[[ ${#receipt[@]} == 2 && "${receipt[0]}" == "${OVH_PROD_RECOVERY_EXPECTED:?}" && "${receipt[1]}" =~ ^[a-f0-9]{64}$ ]]
export OVH_PROD_RECOVERY_TRANSPORT_FINGERPRINT="${receipt[1]}"
[[ "${OVH_PROD_RECOVERY_CIPHERTEXT:?}" =~ ^[A-Za-z0-9+/]{512}$ ]]
[[ $(git ls-remote https://github.com/manudss/intranet-allegria-2027.git refs/heads/prod | cut -f1) == 8452323f9ea1fa32fce78f4faed6f74d28d06cf6 ]]
export OVH_PROD_RECOVERY_ENVELOPE_PATH="$tmp/envelope"
printf '%s' "$OVH_PROD_RECOVERY_CIPHERTEXT" > "$OVH_PROD_RECOVERY_ENVELOPE_PATH"
unset OVH_PROD_RECOVERY_CIPHERTEXT
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/production-recovery-private.yml > "$tmp/private.log" 2>&1; then
  awk '/^TASK /{task=$0} /^fatal:/{print task}' "$tmp/private.log" >&2
  printf 'Private production restore not verified; no automatic re-run, no edge.\n' >&2
  exit 4
fi
awk '/^alegria-ovh-isolated[ ]+:/{print}' "$tmp/private.log"
printf 'Private loopback production only, with exact role and immutable image, no schema mutations.\n'
