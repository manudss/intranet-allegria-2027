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
[[ "${OVH_ANNEX_PHASE-}" == jitsi-loopback-web-ovh-media-only ]]
[[ "$(cat deploy/ansible/isolated_preprod/annex-jitsi-stage-once.txt)" == "${OVH_ANNEX_CLOUD_RECEIPT:?}" ]]
export OVH_ANNEX_JITSI_KIT_PATH="$tmp/jitsi-kit"
export OVH_ANNEX_JITSI_ORGANIZER_PATH="$tmp/jitsi-password"
/usr/bin/python3 -I deploy/ansible/isolated_preprod/prepare_jitsi_kit.py "$OVH_ANNEX_JITSI_KIT_PATH"
unset OVH_ANNEX_JITSI_KIT_B64
if [[ "${OVH_ANNEX_JITSI_RECOVERY_RECEIPT:-}" == 51932060601 ]]; then
  [[ -z "${OVH_ANNEX_JITSI_ORGANIZER_PASSWORD:-}" ]]
  unset OVH_ANNEX_JITSI_ORGANIZER_PATH OVH_ANNEX_JITSI_ORGANIZER_PASSWORD
else
  [[ -z "${OVH_ANNEX_JITSI_RECOVERY_RECEIPT:-}" ]]
  printf '%s' "${OVH_ANNEX_JITSI_ORGANIZER_PASSWORD:?}" > "$OVH_ANNEX_JITSI_ORGANIZER_PATH"
  unset OVH_ANNEX_JITSI_ORGANIZER_PASSWORD
fi
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/annex_jitsi.yml > "$tmp/jitsi.log" 2>&1; then
  awk '/^TASK /{task=$0} /^fatal:/{print task}' "$tmp/jitsi.log" >&2
  echo 'Jitsi setup failed; do not publish HTTPS or reset the organizer. Reconcile the protected local state.' >&2
  exit 4
fi
awk '/^alegria-ovh-isolated[ ]+:/{print}' "$tmp/jitsi.log"
printf 'Pinned Jitsi healthy on loopback with the dedicated organizer and historical IPv4 UDP10000. Same kit replayed; test API still healthy. Public HTTPS is separate.\n'
