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
[[ "${ISOLATED_EDGE_STAGE-}" == neon-prod-broker-comparator-only ]]
readarray -t receipt < deploy/ansible/isolated_preprod/neon_prod_broker_upgrade_receipt.txt
# Seven lines: PR number, PR head, merge commit, ci.yml run, vps-production.yml run, PR head ref, broker digest.
[[ ${#receipt[@]} == 7 && ${receipt[0]} =~ ^[1-9][0-9]{0,5}$ && ${receipt[1]} =~ ^[a-f0-9]{40}$ && ${receipt[2]} =~ ^[a-f0-9]{40}$ && ${receipt[3]} =~ ^[1-9][0-9]{5,14}$ && ${receipt[4]} =~ ^[1-9][0-9]{5,14}$ && ${receipt[5]} =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$ && ${receipt[6]} =~ ^[a-f0-9]{64}$ ]]
repo=manudss/intranet-allegria-2027
pr=$(gh api "repos/$repo/pulls/${receipt[0]}")
head_ref=$(jq -er --arg sha "${receipt[1]}" --arg merge "${receipt[2]}" --arg repo "$repo" --arg ref "${receipt[5]}" 'select(.merged and .head.sha==$sha and .merge_commit_sha==$merge and .head.repo.full_name==$repo and .base.ref=="prod" and .base.repo.full_name==$repo) | .head.ref | select(.==$ref)' <<< "$pr")
[[ $(gh api "repos/$repo/branches/prod" --jq '.commit.sha') == "${receipt[2]}" ]]
for pair in "${receipt[3]} ci.yml" "${receipt[4]} vps-production.yml"; do
  read -r run path <<< "$pair"
  # GitHub can clear the pull_requests array after merge. Match the verified
  # PR source branch, same repository, and exact source SHA instead.
  gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "${receipt[1]}" --arg path ".github/workflows/$path" --arg repo "$repo" --arg ref "$head_ref" '.event=="pull_request" and .status=="completed" and .conclusion=="success" and .head_sha==$sha and .head_branch==$ref and .path==$path and .head_repository.full_name==$repo' | grep -qx true
done
GH_REPO="$repo" gh api "repos/$repo/contents/deploy/production/release-cycle/broker.py?ref=${receipt[2]}" --jq '.content' | base64 --decode > "$tmp/broker.py"
[[ $(sha256sum "$tmp/broker.py" | cut -d ' ' -f1) == "${receipt[6]}" ]]
unset GH_TOKEN
printf '%s\n' 'Exact merged PR, source branch, SHA, CI and launcher digest verified; checking the VPS without reloading Caddy.'
python3 - "$tmp" <<'PY'
import base64, hashlib, sys
from pathlib import Path
root=Path(sys.argv[1]); data=(root/'broker.py').read_bytes()
compile(data,'broker.py','exec')
wrapper=Path('deploy/ansible/isolated_preprod/neon_prod_broker_upgrade.py').read_text()
assert wrapper.count('@@PAYLOAD@@')==1 and wrapper.count('@@SHA256@@')==1
(root/'upgrade.py').write_text(wrapper.replace('@@PAYLOAD@@',base64.b64encode(data).decode()).replace('@@SHA256@@',hashlib.sha256(data).hexdigest()))
PY
"$bin/ansible" -i "$tmp/inventory" alegria-ovh-isolated --become -m ansible.builtin.script -a "$tmp/upgrade.py executable=/usr/bin/python3"
