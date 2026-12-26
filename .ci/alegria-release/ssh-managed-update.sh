#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$GITHUB_REPOSITORY" == manudss/intranet-allegria-2027 && "$GITHUB_REF" == refs/heads/main && "$GITHUB_EVENT_NAME" == workflow_run &&
   "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_SHA" == "$GITHUB_WORKFLOW_SHA" ]]
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" && "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" == "$GITHUB_SHA" ]]
[[ "$OVH_MANAGED_SSH_HOST" == vps-ea2c908c.vps.ovh.net && -n "$OVH_MANAGED_SSH_KEY" && -n "$OVH_MANAGED_SSH_KNOWN_HOSTS" ]]
work=$(mktemp -d "$RUNNER_TEMP/alegria-managed.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
run="$GITHUB_RUN_ID"
artifact="alegria-preproduction-receipt-$run-$GITHUB_RUN_ATTEMPT"
[[ "$run" =~ ^[0-9]+$ && "$GITHUB_RUN_ATTEMPT" =~ ^[0-9]+$ ]]
art=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/artifacts?per_page=20")
jq -e --arg name "$artifact" '[.artifacts[]|select(.name==$name and .expired==false and .size_in_bytes<=32768)]|length==1' <<< "$art" > "$work/artifact-check.json"
mkdir "$work/receipt"
gh run download "$run" --repo "$GITHUB_REPOSITORY" --name "$artifact" --dir "$work/receipt"
export RECEIPT_TREE="$(git rev-parse 'HEAD^{tree}')" PUBLISHED_RUN_ID="$run" RELEASE_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT"
python3 -I .ci/alegria-release/check-published-receipt.py "$work/receipt/receipt.json"
[[ "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" == "$GITHUB_SHA" ]]
printf '%s\n' "$OVH_MANAGED_SSH_KEY" > "$work/key"
printf '%s\n' "$OVH_MANAGED_SSH_KNOWN_HOSTS" > "$work/known_hosts"
unset GH_TOKEN OVH_MANAGED_SSH_KEY OVH_MANAGED_SSH_KNOWN_HOSTS SSH_AUTH_SOCK
[[ $(wc -l < "$work/known_hosts") -eq 1 ]]
ssh-keygen -lf "$work/known_hosts" > "$work/fingerprint"
[[ $(awk '{print $2}' "$work/fingerprint") == SHA256:RiO3XZEaKZx3MY9YvQrVjzVbEx++2xBYcJu8iDt+cBg ]]
ssh -F /dev/null -T -i "$work/key" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$work/known_hosts" -o GlobalKnownHostsFile=/dev/null -o ConnectTimeout=10 -o ServerAliveInterval=20 \
  "alegria-ovh-main@$OVH_MANAGED_SSH_HOST" alegria-managed-update-v1 < "$work/receipt/receipt.json" | head -c 16385 > "$work/result.json"
[[ $(wc -c < "$work/result.json") -le 16384 ]]
jq -es --arg sha "$GITHUB_SHA" --arg rid "$run" '
  length == 1 and (.[0] | .result=="managed-ovh-main-active-v1" and .source_sha==$sha and .run_id==($rid|tonumber) and
    .seedRun==false and (.ledger|test("^[a-f0-9]{64}$")) and (.migrationsApplied |type=="number" and .>=0 and .<=50) and
    .testHosts==3 and .oldTargetRetained==true and .productionUnchanged==true)
' "$work/result.json" > "$work/verified.json"
printf 'Préproduction OVH mise à jour sur les trois hôtes de test. Migrations additives : %s. Aucun seed.\n' "$(jq -r '.migrationsApplied' "$work/result.json")" >> "$GITHUB_STEP_SUMMARY"
