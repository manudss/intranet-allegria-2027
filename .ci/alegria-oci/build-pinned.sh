#!/usr/bin/env bash
# REVIEW TEMPLATE. This driver and its pin must be supplied by the independently approved workflow, never by the candidate checkout.
set -euo pipefail
umask 077
source_repo=${1:?candidate checkout path required}
expected_sha=${2:?independently approved candidate SHA required}
expected_tree=${3:?independently approved candidate tree required}
expected_parent=${4:?public base SHA required}
expected_workflow_sha=${5:?independently approved build workflow revision required}
mode=${6:-measure-only}
case "$mode" in measure-only|engine-load-and-fixtures) ;; *) exit 1 ;; esac
[[ ${GITHUB_RUN_ATTEMPT-} == 1 ]]
requested_ref=refs/heads/review/ovh-auth-fixture
if [[ $mode == engine-load-and-fixtures ]]; then
  requested_ref=refs/heads/review/ovh-auth-engine-check-v2
  engine=${ALEGRIA_TEST_ENGINE_PATH:?dedicated OCI daemon required}
  [[ $engine == "$RUNNER_TEMP"/alegria-engine.* && -d $engine && -x "$engine/docker/docker" && -S "$engine/engine.sock" ]]
  [[ $(realpath "$engine/engine.sock") == "$engine/engine.sock" ]]
fi
driver=$(cd -- "$(dirname -- "$0")" && pwd -P)
for v in "$expected_sha" "$expected_tree" "$expected_parent" "$expected_workflow_sha"; do [[ $v =~ ^[0-9a-f]{40}$ ]]; done
[[ ${GITHUB_ACTIONS-} == true && ${GITHUB_EVENT_NAME-} == push &&
  ${GITHUB_REF-} == "$requested_ref" && ${GITHUB_WORKFLOW_SHA-} == "$expected_workflow_sha" ]]
[[ $(git -C "$source_repo" rev-list --parents -1 HEAD) == "$expected_sha $expected_parent" ]]
[[ $(git -C "$source_repo" rev-parse 'HEAD^{tree}') == "$expected_tree" ]]
# Candidate bytes come only from the reviewed Git commit. The bootstrap workflow must be on a separately protected ref.
work=$(mktemp -d "${RUNNER_TEMP:?}/alegria-oci-build.XXXXXXXX")
mkdir -m 700 "$work/source" "$work/docker" "$work/out"
builder="alegria-fixture-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
cleanup() {
  dkr buildx rm --force "$builder" >/tmp/alegria-buildx-cleanup.log 2>&1 || true
  rm -rf -- "$work/source" "$work/source.tar" "$work/docker"
  if [[ ! -f "$work/out/BUILD-RECEIPT" ]]; then rm -rf -- "$work"; fi
}
trap cleanup EXIT
git -C "$source_repo" -c tar.umask=0002 archive --format=tar "$expected_sha" > "$work/source.tar"
[[ $(git get-tar-commit-id < "$work/source.tar") == "$expected_sha" ]]
tar -xf "$work/source.tar" -C "$work/source"
source_hash=$(sha256sum "$work/source.tar" | cut -d' ' -f1)
recipe_hash=$(sha256sum "$work/source/Dockerfile.preview" | cut -d' ' -f1)
lock_hash=$(sha256sum "$work/source/package-lock.json" | cut -d' ' -f1)
rm -f -- "$work/source.tar"
printf 'revision=%s\nsource_sha=%s\nlock_sha=%s\nrecipe_sha=%s\n' "$expected_sha" "$source_hash" "$lock_hash" "$recipe_hash" > "$work/out/inputs"
: > "$work/out/digests.jsonl"
# Use the runner's local engine; no host/token override or registry credentials from job env.
dkr() { env -i PATH="$PATH" HOME="$work" DOCKER_CONFIG="$work/docker" docker "$@"; }
oci() { env -i PATH="$PATH" HOME="$work" "$engine/docker/docker" --host "unix://$engine/engine.sock" --config "$engine/cli" "$@"; }
if [[ $mode == engine-load-and-fixtures ]]; then
  oci info --format '{{json .DriverStatus}}' | jq -e 'any(.[]; .[0] == "driver-type" and (.[1]|startswith("io.containerd.snapshotter")))' > "$work/containerd-confirmed"
fi
dkr buildx create --name "$builder" --driver docker-container
for component in runtime migration; do
  target=runtime; [[ $component != migration ]] || target=build
  dkr buildx build --builder "$builder" --platform linux/amd64 --file "$work/source/Dockerfile.preview" --target "$target" \
    --provenance=false --sbom=false \
    --label "org.opencontainers.image.revision=$expected_sha" \
    --label "org.opencontainers.image.title=alegria-ovh-durable-$component" \
    --label "com.alegria.github-build.recipe-sha256=$recipe_hash" \
    --label "com.alegria.github-build.source-sha256=$source_hash" \
    --label "com.alegria.github-build.lock-sha256=$lock_hash" \
    --tag "alegria-ovh-durable-$component:$expected_sha" --metadata-file "$work/out/$component.metadata.json" \
    --output "type=oci,dest=$work/$component.oci.tar,oci-mediatypes=true,compression=gzip" "$work/source"
  python3 -I "$driver/verify_oci.py" "$work/$component.oci.tar" "$expected_sha" "$component" \
    "$work/out/inputs" "$work/out/$component.metadata.json" > "$work/$component.json"
  printf '%s archive bytes: ' "$component"; wc -c < "$work/$component.oci.tar"
  df -PB1 "$work"
  if [[ $mode == engine-load-and-fixtures ]]; then
    # No fallback dialect. Only an engine confirmed to load OCI directly is acceptable here.
    oci image load --input "$work/$component.oci.tar"
    id=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["config"])' "$work/$component.json")
    [[ $(oci image inspect "$id" --format '{{.Id}}') == "$id" ]]
    if [[ $component == migration ]]; then
      oci run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$id" node scripts/ovh-auth-signup-fixture.mjs
      oci run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$id" node node_modules/vitest/vitest.mjs run \
        --config apps/api/vitest.config.mts ovh-test-signup auth-email public-routes
    else
      oci run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$id" node -e \
        'for (const p of ["dist/apps/api/main.js", "dist/apps/web/browser/index.html", "dist/apps/mobile/browser/index.html"]) require("node:fs").accessSync(p)'
    fi
  fi
  cat "$work/$component.json" >> "$work/out/digests.jsonl"
  mv -- "$work/$component.oci.tar" "$work/out/$component.oci.tar"
done
# Only this marker makes the pair eligible for separate staging review; no upload, no credential, no OVH call.
(cd "$work/out"; sha256sum migration.oci.tar runtime.oci.tar > SHA256SUMS)
printf 'sha=%s\ntree=%s\nparent=%s\nworkflow_sha=%s\nrun_id=%s\nrun_attempt=%s\nvalidation=%s\n' "$expected_sha" "$expected_tree" "$expected_parent" "$expected_workflow_sha" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}" "$mode" > "$work/out/BUILD-RECEIPT"
printf '%s\n' "$work/out"
