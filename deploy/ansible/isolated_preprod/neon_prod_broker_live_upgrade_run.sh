#!/usr/bin/env bash
# Live broker launcher upgrade. Verifies merged evidence, then replaces only the launcher.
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
# Eleven lines. First the mode (verify or install), then: PR number, PR head, merge commit,
# ci.yml run, vps-production.yml run, PR head ref, new launcher digest, current launcher digest
# (unknown in verify), expected active sha, expected previous sha or none.
readarray -t receipt < deploy/ansible/isolated_preprod/neon_prod_broker_live_upgrade_receipt.txt
[[ ${#receipt[@]} == 11 \
  && ${receipt[0]} =~ ^(verify|install)$ \
  && ${receipt[1]} =~ ^[1-9][0-9]{0,5}$ \
  && ${receipt[2]} =~ ^[a-f0-9]{40}$ \
  && ${receipt[3]} =~ ^[a-f0-9]{40}$ \
  && ${receipt[4]} =~ ^[1-9][0-9]{5,14}$ \
  && ${receipt[5]} =~ ^[1-9][0-9]{5,14}$ \
  && ${receipt[6]} =~ ^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$ \
  && ${receipt[7]} =~ ^[a-f0-9]{64}$ \
  && (${receipt[8]} =~ ^[a-f0-9]{64}$ || ${receipt[8]} == unknown) \
  && ${receipt[9]} =~ ^[a-f0-9]{40}$ \
  && (${receipt[10]} =~ ^[a-f0-9]{40}$ || ${receipt[10]} == none) ]]
mode=${receipt[0]}
[[ "$mode" != install || ${receipt[8]} =~ ^[a-f0-9]{64}$ ]]
repo=manudss/intranet-allegria-2027
pr=$(gh api "repos/$repo/pulls/${receipt[1]}")
head_ref=$(jq -er --arg sha "${receipt[2]}" --arg merge "${receipt[3]}" --arg repo "$repo" --arg ref "${receipt[6]}" 'select(.merged and .head.sha==$sha and .merge_commit_sha==$merge and .head.repo.full_name==$repo and .base.ref=="prod" and .base.repo.full_name==$repo) | .head.ref | select(.==$ref)' <<< "$pr")
[[ $(gh api "repos/$repo/branches/prod" --jq '.commit.sha') == "${receipt[3]}" ]]
for pair in "${receipt[4]} ci.yml" "${receipt[5]} vps-production.yml"; do
  read -r run path <<< "$pair"
  gh api "repos/$repo/actions/runs/$run" | jq -e --arg sha "${receipt[2]}" --arg path ".github/workflows/$path" --arg repo "$repo" --arg ref "$head_ref" '.event=="pull_request" and .status=="completed" and .conclusion=="success" and .head_sha==$sha and .head_branch==$ref and .path==$path and .head_repository.full_name==$repo' | grep -qx true
done
GH_REPO="$repo" gh api "repos/$repo/contents/deploy/production/release-cycle/broker.py?ref=${receipt[3]}" --jq '.content' | base64 --decode > "$tmp/broker.py"
[[ $(sha256sum "$tmp/broker.py" | cut -d ' ' -f1) == "${receipt[7]}" ]]
unset GH_TOKEN
printf '%s\n' "Exact merged PR, source branch, SHA, CI and launcher digest verified; mode=$mode."
python3 - "$tmp" "$mode" "${receipt[8]}" "${receipt[9]}" "${receipt[10]}" <<'PY'
import base64, hashlib, sys
from pathlib import Path
root = Path(sys.argv[1])
data = (root / 'broker.py').read_bytes()
compile(data, 'broker.py', 'exec')
wrapper = Path('deploy/ansible/isolated_preprod/neon_prod_broker_live_upgrade.py').read_text()
values = {'@@PAYLOAD@@': base64.b64encode(data).decode(), '@@SHA256@@': hashlib.sha256(data).hexdigest(),
          '@@MODE@@': sys.argv[2], '@@OLD_SHA256@@': sys.argv[3], '@@ACTIVE@@': sys.argv[4], '@@PREVIOUS@@': sys.argv[5]}
for token in values:
    assert wrapper.count(token) == 1, token
for token, value in values.items():
    wrapper = wrapper.replace(token, value)
(root / 'upgrade.py').write_text(wrapper)
PY
"$bin/ansible" -i "$tmp/inventory" alegria-ovh-isolated --become -m ansible.builtin.script -a "$tmp/upgrade.py executable=/usr/bin/python3"
