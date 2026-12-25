#!/usr/bin/env bash
# GitHub build runner only. No provider management, registry writes or deploy.
set -euo pipefail
umask 077
source_commit=$(git rev-parse --verify HEAD)
[[ "$source_commit" =~ ^[a-f0-9]{40}$ ]]
if [[ ${GITHUB_ACTIONS-} != true || ${GITHUB_SHA-} != "$source_commit" || ${GITHUB_REF-} != refs/heads/review/ovh-auth-fixture ]]; then
  printf 'Refused: only the reviewed build-only ref on its exact GitHub runner.\n' >&2
  exit 1
fi
out=$(mktemp -d "${RUNNER_TEMP:?}/ovh-auth-fixture.XXXXXXXX")
ctx=$(mktemp -d "${RUNNER_TEMP:?}/ovh-auth-context.XXXXXXXX")
trap 'rm -rf -- "$ctx"' EXIT
git archive --format=tar "$source_commit" | tar -xf - -C "$ctx"
# The content is one reviewed public commit. No workspace files, secret build args, labels or registry auth.
runtime="alegria-auth-fixture:runtime-$source_commit"
migration="alegria-auth-fixture:migrate-$source_commit"
for target in runtime build; do
  if [[ $target == runtime ]]; then tag=$runtime; else tag=$migration; fi
  docker buildx build --file "$ctx/Dockerfile.preview" --platform linux/amd64 --target "$target" \
    --label "org.opencontainers.image.revision=$source_commit" --tag "$tag" --load "$ctx"
  [[ $(docker image inspect "$tag" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}') == "$source_commit" ]]
done
# Tests use an in-memory/local fixture with no access to external network.
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$migration" \
  node scripts/ovh-auth-signup-fixture.mjs
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$migration" \
  node node_modules/vitest/vitest.mjs run --config apps/api/vitest.config.mts ovh-test-signup auth-email public-routes
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges "$runtime" \
  node -e 'for (const path of ["dist/apps/api/main.js", "dist/apps/web/browser/index.html", "dist/apps/mobile/browser/index.html"]) require("node:fs").accessSync(path);'
docker save "$runtime" "$migration" | gzip -1 > "$out/images.tar.gz"
(
  cd "$out"
  sha256sum images.tar.gz > SHA256SUMS
  printf 'source_commit=%s\nformat=docker-save+gzip\n' "$source_commit" > BUILD-RECEIPT
  printf 'runtime_image_id=%s\nmigration_image_id=%s\n' \
    "$(docker image inspect "$runtime" --format '{{.Id}}')" "$(docker image inspect "$migration" --format '{{.Id}}')" >> BUILD-RECEIPT
)
printf '%s\n' "$out"
