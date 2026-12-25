#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_SHA" == "$GITHUB_WORKFLOW_SHA" ]]
[[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
[[ "$SSH_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && -n "$SSH_KEY" && -n "$SSH_KNOWN_HOSTS" ]]
ssh_dir=$(mktemp -d "$RUNNER_TEMP/ssh.XXXXXXXX")
trap 'rm -rf -- "$ssh_dir"' EXIT
printf '%s\n' "$SSH_KEY" > "$ssh_dir/key"
printf '%s\n' "$SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
unset GH_TOKEN SSH_KEY SSH_KNOWN_HOSTS
ssh -F /dev/null -T -i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o UserKnownHostsFile="$ssh_dir/known_hosts" -o GlobalKnownHostsFile=/dev/null \
    -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 \
    "alegria-preprod@$SSH_HOST" < "$RUNNER_TEMP/alegria-stage/receipt.json" | head -c 16385 > "$ssh_dir/result.json"
if [[ $(wc -c < "$ssh_dir/result.json") -gt 16384 ]] || ! jq -es --arg sha "$GITHUB_SHA" '
  length == 1 and (.[0] | .result == "candidate-local-healthy" and .environment == "preproduction" and
  .source_sha == $sha and .stage_completed == true and .activation_completed == false and .app_auth_test_completed == false)
' "$ssh_dir/result.json" >/dev/null 2>&1; then
  echo 'Le VPS ne confirme pas le stage local exact. Ne pas rejouer sans relire le journal et Neon.' >&2
  exit 1
fi
printf '%s\n' 'Candidat sain en loopback ; ni bascule ni inscription test attestée.' >> "$GITHUB_STEP_SUMMARY"
