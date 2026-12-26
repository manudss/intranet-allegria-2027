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
[[ "${ISOLATED_EDGE_STAGE-}" == neon-prod-broker-dark-bootstrap ]]
readarray -t intent < deploy/ansible/isolated_preprod/neon_prod_broker_bootstrap_normalized_receipt.txt
[[ ${#intent[@]} == 4 && ${intent[0]} == 72bd02d483f5839a05aeb9e7bfdf89a3b3fefb96 && ${intent[1]} =~ ^[1-9][0-9]{5,14}$ && ${intent[2]} =~ ^[1-9][0-9]{5,14}$ && ${intent[3]} =~ ^[a-f0-9]{64}$ ]]
[[ $(git -C "$GITHUB_WORKSPACE/release-src" rev-parse HEAD) == "${intent[0]}" ]]
[[ $(sha256sum deploy/ansible/isolated_preprod/neon_prod_broker_bootstrap.pub | cut -d ' ' -f1) == "${intent[3]}" ]]
repo=manudss/intranet-allegria-2027
pr=$(gh api "repos/$repo/pulls/119")
jq -e --arg sha "${intent[0]}" --arg repo "$repo" '.state=="open" and .head.sha==$sha and .head.repo.full_name==$repo and .base.ref=="prod" and .base.repo.full_name==$repo' <<< "$pr" | grep -qx true
for pair in "${intent[1]} ci.yml" "${intent[2]} vps-production.yml"; do
  read -r run path <<< "$pair"
  gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "${intent[0]}" --arg path ".github/workflows/$path" --arg repo "$repo" \
    '.event=="pull_request" and .conclusion=="success" and .head_sha==$sha and .path==$path and .head_repository.full_name==$repo and any(.pull_requests[]?; .number==119)' | grep -qx true
done
unset GH_TOKEN
export BROKER_REVIEW_SRC="$GITHUB_WORKSPACE/release-src"
if ! "$bin/ansible-playbook" -i "$tmp/inventory" deploy/ansible/isolated_preprod/neon_prod_broker_bootstrap.yml > "$tmp/broker.log" 2>&1; then
  awk '/^TASK /{task=$0} /^fatal:/{print task}' "$tmp/broker.log" >&2
  grep -Eo 'BROKER_DARK_STOP (prerequisites|edge_lock|original_edge|broker_install|fragment_write|edge_compare|edge_reload|broker_initialize|broker_receipt)' "$tmp/broker.log" >&2 || true
  echo 'Dedicated broker initialization not proved. Reconcile private state and Caddy before a repeat.' >&2
  exit 4
fi
grep -Fq 'Dedicated broker installed. Caddy route tree unchanged. First slot ready; active_sha=none.' "$tmp/broker.log"
printf '%s\n' 'Dedicated broker installed. Caddy route tree unchanged. First slot ready; active_sha=none.'
