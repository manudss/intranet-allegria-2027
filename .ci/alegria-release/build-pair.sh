#!/usr/bin/env bash
set -euo pipefail
umask 077
out=${1:?}
[[ "$RUNNER_ENVIRONMENT" == github-hosted && "$GITHUB_REF" == refs/heads/main && "$GITHUB_SHA" == "$GITHUB_WORKFLOW_SHA" ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && $(git rev-parse HEAD) == "$GITHUB_SHA" ]]
[[ $(git rev-parse 'HEAD^{tree}') == "$RELEASE_TREE" ]]
mkdir "$out"
work=$(mktemp -d "$RUNNER_TEMP/source.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/context"
git -c tar.umask=0002 archive --format=tar "$GITHUB_SHA" > "$work/source.tar"
[[ $(git get-tar-commit-id < "$work/source.tar") == "$GITHUB_SHA" ]]
tar -xf "$work/source.tar" -C "$work/context"
archive_hash=$(sha256sum "$work/source.tar" | cut -d' ' -f1)
recipe_hash=$(sha256sum "$work/context/Dockerfile.preview" | cut -d' ' -f1)
lock_hash=$(sha256sum "$work/context/package-lock.json" | cut -d' ' -f1)
printf 'revision=%s\nsource_sha=%s\nlock_sha=%s\nrecipe_sha=%s\n' "$GITHUB_SHA" "$archive_hash" "$lock_hash" "$recipe_hash" > "$out/inputs"
for component in runtime migration; do
  target=runtime; [[ $component != migration ]] || target=build
  docker buildx build --platform linux/amd64 --file "$work/context/Dockerfile.preview" --target "$target" \
    --provenance=false --sbom=false \
    --label "org.opencontainers.image.revision=$GITHUB_SHA" \
    --label "org.opencontainers.image.title=alegria-ovh-durable-$component" \
    --label "com.alegria.github-build.recipe-sha256=$recipe_hash" \
    --label "com.alegria.github-build.source-sha256=$archive_hash" \
    --label "com.alegria.github-build.lock-sha256=$lock_hash" \
    --tag "alegria-ovh-durable-$component:$GITHUB_SHA" --metadata-file "$out/$component.metadata.json" \
    --output "type=oci,dest=$out/$component.oci.tar,oci-mediatypes=true,compression=gzip" "$work/context"
done
