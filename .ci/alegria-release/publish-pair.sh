#!/usr/bin/env bash
set -euo pipefail
umask 077
out=${1:?}
[[ "$IMAGE" == ghcr.io/manudss/intranet-allegria-2027-preproduction ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "$GITHUB_RUN_ID" =~ ^[1-9][0-9]*$ && "$GITHUB_RUN_ATTEMPT" =~ ^[1-9][0-9]*$ ]]
[[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
cred=$(mktemp -d "$RUNNER_TEMP/regcred.XXXXXXXX")
trap 'rm -rf -- "$cred"' EXIT
printf '%s\n' "$GH_TOKEN" | skopeo login --authfile "$cred/auth.json" --username "$GITHUB_ACTOR" --password-stdin ghcr.io
unset GH_TOKEN
for component in runtime migration; do
  # Run-specific discovery tags, not reusable tags. The VPS never pulls them.
  tag="release-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$component"
  digest=$(jq -er --arg c "$component" '.images[$c].manifest_digest' "$out/receipt.json")
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
  if skopeo inspect --authfile "$cred/auth.json" --raw "docker://$IMAGE:$tag" > "$cred/check" 2> "$cred/error"; then
    echo 'Refusing to replace an existing release tag.' >&2; exit 1
  fi
  grep -Fqi 'manifest unknown' "$cred/error" || { echo 'Cannot prove the release tag is absent.' >&2; exit 1; }
  skopeo copy --authfile "$cred/auth.json" --preserve-digests "oci:$out/$component.oci:release" "docker://$IMAGE:$tag"
  printf '{"auths":{}}\n' > "$cred/public.json"
  skopeo inspect --raw --authfile "$cred/public.json" "docker://$IMAGE@$digest" > "$cred/check"
  [[ "sha256:$(sha256sum "$cred/check" | cut -d' ' -f1)" == "$digest" ]]
done
