#!/usr/bin/env bash
# This script may run only in the second phase of the approved GitHub-hosted test.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS-} == true && ${RUNNER_ENVIRONMENT-} == github-hosted && ${GITHUB_REPOSITORY-} == manudss/intranet-allegria-2027 &&
  ${GITHUB_EVENT_NAME-} == push && ${GITHUB_RUN_ATTEMPT-} == 1 && ${GITHUB_REF-} == refs/heads/review/ovh-auth-engine-check-v3 ]]
out=${1:?}; src=${2:?}; tree=${3:?}; parent=${4:?}; wf=${5:?}
for sha in "$src" "$tree" "$parent" "$wf"; do [[ $sha =~ ^[0-9a-f]{40}$ ]]; done
[[ $wf == "${GITHUB_SHA:?}" && $wf == "${GITHUB_WORKFLOW_SHA:?}" && ${GITHUB_RUN_ID:?} =~ ^[0-9]+$ ]]
root=$(realpath "$RUNNER_TEMP")
[[ $out == "$root"/alegria-oci-build.*/out && $(realpath "$out") == "$out" ]]
engine=${ALEGRIA_TEST_ENGINE_PATH:?}
[[ $engine == "$root"/alegria-engine.* && $(realpath "$engine") == "$engine" &&
  -S "$engine/engine.sock" && -S "$engine/exec/containerd/containerd.sock" ]]
files='BUILD-RECEIPT SHA256SUMS digests.jsonl inputs migration.metadata.json migration.oci.tar runtime.metadata.json runtime.oci.tar'
[[ $(find "$out" -mindepth 1 -maxdepth 1 -type f -printf '%f\n' | sort | paste -sd' ' -) == "$files" ]]
[[ -z $(find "$out" -mindepth 1 -maxdepth 1 ! -type f -print -quit) ]]
[[ $(cat "$out/BUILD-RECEIPT") == "$(printf 'sha=%s\ntree=%s\nparent=%s\nworkflow_sha=%s\nrun_id=%s\nrun_attempt=1\nvalidation=engine-build-only' "$src" "$tree" "$parent" "$wf" "$GITHUB_RUN_ID")" ]]
total=$(find "$out" -maxdepth 1 -type f -printf '%s\n' | awk '{ s+=$1 } END {printf "%.0f",s}')
[[ $total -gt 0 && $total -le 1200000000 ]]
(cd "$out"; diff -u SHA256SUMS <(sha256sum migration.oci.tar runtime.oci.tar))
cli() { env -i PATH="$PATH" HOME="$engine" "$engine/docker/docker" --host "unix://$engine/engine.sock" --config "$engine/cli" "$@"; }
content() { sudo -n "$engine/docker/ctr" --address "$engine/exec/containerd/containerd.sock" --namespace moby content get "$1"; }
sha_of() { local sum; sum=$(sha256sum); printf 'sha256:%s\n' "${sum%% *}"; }
[[ -z $(cli image ls --quiet) ]]
driver=$(cd -- "$(dirname -- "$0")" && pwd -P)
: > "$engine/verified-digests.jsonl"
for component in runtime migration; do
  archive="$out/$component.oci.tar"
  proof=$(python3 -I "$driver/verify_oci.py" "$archive" "$src" "$component" "$out/inputs" "$out/$component.metadata.json")
  printf '%s\n' "$proof" >> "$engine/verified-digests.jsonl"
  manifest=$(jq -er .manifest <<< "$proof"); config=$(jq -er .config <<< "$proof")
  outer=$(tar -xOf "$archive" index.json | jq -er '.manifests[0].digest')
  for digest in "$manifest" "$config" "$outer"; do [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]; done
  tag="alegria-ovh-durable-$component:$src"
  cli image load --input "$archive"
  image=$(cli image inspect "$tag" --format '{{.Id}}')
  [[ $image == "$manifest" || $image == "$outer" ]]
  if [[ $image != "$manifest" ]]; then
    [[ $(content "$outer" | sha_of) == "$outer" ]]
    content "$outer" | jq -e --arg digest "$manifest" '.manifests | length == 1 and .[0].digest == $digest'
  fi
  [[ $(content "$manifest" | sha_of) == "$manifest" ]]
  [[ $(content "$manifest" | jq -er .config.digest) == "$config" ]]
  [[ $(content "$config" | sha_of) == "$config" ]]
  printf '%s: loaded image, manifest and config verified\n' "$component"
  run=(run --rm --pull never --platform linux/amd64 --network none --cap-drop ALL --security-opt no-new-privileges "$image")
  if [[ $component == migration ]]; then
    cli "${run[@]}" node scripts/ovh-auth-signup-fixture.mjs
    cli "${run[@]}" node node_modules/vitest/vitest.mjs run --config apps/api/vitest.config.mts ovh-test-signup auth-email public-routes
  else
    cli "${run[@]}" node -e 'for (const p of ["dist/apps/api/main.js", "dist/apps/web/browser/index.html", "dist/apps/mobile/browser/index.html"]) require("node:fs").accessSync(p)'
  fi
done
cmp "$out/digests.jsonl" "$engine/verified-digests.jsonl"
{
  printf 'OCI engine qualification, no downloadable image retained.\n\nPinned source: `%s`\n\n' "$src"
  printf 'Evidence (runtime then migration):\n\n```jsonl\n'
  cat "$engine/verified-digests.jsonl"
  printf '```\n'
} >> "$GITHUB_STEP_SUMMARY"
