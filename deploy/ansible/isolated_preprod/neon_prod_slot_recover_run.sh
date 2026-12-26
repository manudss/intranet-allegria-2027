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
[[ "${ISOLATED_EDGE_STAGE-}" == neon-prod-slot-nologin-recovery ]]
readarray -t release < deploy/ansible/isolated_preprod/neon_prod_slot_recovery_receipt.txt
[[ ${#release[@]} == 4 ]]
export NEON_PROD_CANDIDATE=${release[0]} NEON_PROD_RUNTIME=${release[1]} NEON_PROD_MIGRATOR=${release[2]} NEON_PROD_FINGERPRINT=${release[3]}
[[ "$NEON_PROD_CANDIDATE" =~ ^[a-f0-9]{40}$ && "$NEON_PROD_RUNTIME" =~ ^sha256:[a-f0-9]{64}$ && "$NEON_PROD_MIGRATOR" =~ ^sha256:[a-f0-9]{64}$ && "$NEON_PROD_FINGERPRINT" =~ ^[a-f0-9]{64}$ ]]
[[ "${NEON_PROD_SLOT_CIPHERTEXT:?}" =~ ^[A-Za-z0-9+/]{512}$ && "${NEON_PROD_SLOT_NEON_API_CIPHERTEXT:?}" =~ ^[A-Za-z0-9+/]{512}$ ]]
for pair in '52015864528 ci.yml' '52015864516 vps-production.yml'; do
  read -r run workflow <<< "$pair"
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run" | jq -e \
    --arg sha "$NEON_PROD_CANDIDATE" --arg path ".github/workflows/$workflow" --arg repo "$GITHUB_REPOSITORY" \
    '.head_sha == $sha and .path == $path and .event == "push" and .conclusion == "success" and .head_repository.full_name == $repo and .head_branch == "release/alegria-production-better-auth-hardened"' >/dev/null
done
[[ $(git ls-remote https://github.com/manudss/intranet-allegria-2027.git refs/heads/prod | cut -f1) == 8452323f9ea1fa32fce78f4faed6f74d28d06cf6 ]]
export NEON_PROD_PACKET_DIR="$tmp"
printf '%s' "$NEON_PROD_SLOT_CIPHERTEXT" > "$tmp/packet"
printf '%s' "$NEON_PROD_SLOT_NEON_API_CIPHERTEXT" > "$tmp/api-packet"
unset NEON_PROD_SLOT_CIPHERTEXT NEON_PROD_SLOT_NEON_API_CIPHERTEXT GH_TOKEN
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/neon_prod_slot_recover.yml > "$tmp/edge.log" 2>&1; then
  awk '/^TASK /{task=$0} /^fatal:/{print task}' "$tmp/edge.log" >&2
  grep -Eo 'Read-only retry checkpoint: (recovery_host_attested|recovery_credentials_loaded|recovery_api_project_attested|recovery_disposable_nologin_committed|recovery_runtime_native_reset_finished|recovery_neo_native_resets_finished|recovery_rotated_files_staged|recovery_login_only_committed|recovery_default_privileges_committed|scoped_roles_created|scoped_roles_attested|migration_started|migration_completed|private_release_verified|stopped_before_known_stage)' "$tmp/edge.log" | tail -1 >&2 || true
  echo 'Private production not verified. Do not repeat. Reconcile the new slot and DB before any follow-up.' >&2
  exit 4
fi
awk '/^alegria-ovh-isolated[ ]+:/{print}' "$tmp/edge.log"
echo 'New production private pass. No ingress changed.'
