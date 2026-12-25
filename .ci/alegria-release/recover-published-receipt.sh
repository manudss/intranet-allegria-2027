#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$GITHUB_REPOSITORY" == manudss/intranet-allegria-2027 && "$GITHUB_REF" == refs/heads/main && "$GITHUB_SHA" == "$GITHUB_WORKFLOW_SHA" ]]
[[ "$PUBLISHED_RUN_ID" =~ ^[1-9][0-9]{0,15}$ && "$PUBLISHED_RUN_ID" != "$GITHUB_RUN_ID" ]]
[[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
workflow=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/preproduction-deploy.yml" --jq .id)
[[ "$workflow" =~ ^[1-9][0-9]*$ ]]
attempt=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$PUBLISHED_RUN_ID" | \
  jq -er --arg repo "$GITHUB_REPOSITORY" --arg sha "$GITHUB_SHA" --arg run "$PUBLISHED_RUN_ID" --arg workflow "$workflow" '
    select((.id|tostring) == $run and (.workflow_id|tostring) == $workflow and .path == ".github/workflows/preproduction-deploy.yml" and
      .head_branch == "main" and .head_sha == $sha and .head_repository.full_name == $repo and .repository.full_name == $repo and
      .status == "completed" and .conclusion == "success" and (.event == "workflow_run" or .event == "workflow_dispatch")) | .run_attempt')
[[ "$attempt" =~ ^[1-9][0-9]{0,3}$ ]]
out="$RUNNER_TEMP/alegria-stage"
mkdir "$out"
gh run download "$PUBLISHED_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "alegria-preproduction-receipt-$PUBLISHED_RUN_ID-$attempt" --dir "$out"
RECEIPT_TREE=$(git rev-parse 'HEAD^{tree}') RELEASE_RUN_ATTEMPT="$attempt" python3 -I .ci/alegria-release/check-published-receipt.py "$out/receipt.json"
