#!/usr/bin/env bash
# Install root-owned and invoke through a dedicated SSH forced command, not as a general shell.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
cd /opt/alegria-preproduction
exec 9>.deploy.lock
flock -n 9 || { echo 'A preproduction deploy is already running.' >&2; exit 1; }
[[ -f .database-target-approved ]] || { echo 'Database target not yet approved for preproduction writes.' >&2; exit 1; }

IFS= read -r sha
IFS= read -r actor
IFS= read -r token
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$actor" =~ ^[A-Za-z0-9-]{1,50}$ && -n "$token" ]]

export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
printf '%s' "$token" | docker login ghcr.io --username "$actor" --password-stdin >/dev/null
unset token

repo=ghcr.io/manudss/intranet-allegria-2027-preproduction
runtime="$repo:$sha"
migrate="$repo:migrate-$sha"
docker pull "$runtime"
docker pull "$migrate"
# Pin what was pulled before migrating or starting. Do not reuse image tags after a pull.
export PREPROD_IMAGE_REF
PREPROD_IMAGE_REF=$(docker image inspect --format '{{index .RepoDigests 0}}' "$runtime")
migrate_ref=$(docker image inspect --format '{{index .RepoDigests 0}}' "$migrate")
[[ "$PREPROD_IMAGE_REF" == "$repo"@sha256:* && "$migrate_ref" == "$repo"@sha256:* ]]
[[ "${PREPROD_IMAGE_REF##*@sha256:}" =~ ^[a-f0-9]{64}$ && "${migrate_ref##*@sha256:}" =~ ^[a-f0-9]{64}$ ]]
docker compose --env-file hosts.env config --quiet

# Check both exact Neon logins before any write. Root owns these files; GitHub never sees them.
for mode in migration runtime; do
  docker run --rm --user node --cap-drop ALL --security-opt no-new-privileges --memory 1g \
    --env-file "$mode.env" --env-file identity.env \
    --mount type=bind,src="$PWD/check-database.cjs",dst=/app/check-database.cjs,readonly \
    "$migrate_ref" node /app/check-database.cjs "$mode"
done

docker run --rm --user node --cap-drop ALL --security-opt no-new-privileges --memory 1g \
  -e ALEGRIA_PREPROD_STRICT_DB=true --env-file migration.env "$migrate_ref" npm run migration:run

old=$(docker compose --env-file hosts.env ps -q api)
old_image=''
if [[ -n "$old" ]]; then old_image=$(docker inspect --format '{{.Config.Image}}' "$old"); fi
if ! docker compose --env-file hosts.env up -d --wait --wait-timeout 120 api; then
  if [[ -n "$old_image" ]]; then
    PREPROD_IMAGE_REF="$old_image" docker compose --env-file hosts.env up -d --pull never --wait --wait-timeout 120 api
  else
    docker compose --env-file hosts.env stop api
  fi
  echo 'Health check failed. Review database compatibility before any rollback.' >&2
  exit 1
fi
# Rattachement idempotent au reseau du noyau Mailman. `docker compose up` recree le
# conteneur api, donc un rattachement fait une seule fois a l'installation ne survit pas
# au deploiement suivant : on le refait apres chaque demarrage reussi. Le reseau n'existe
# que si la pile Mailman est installee ; sans lui, la preprod demarre normalement.
mailman_network=alegria-target-mailman_mailman
if docker network inspect "$mailman_network" >/dev/null 2>&1; then
  api_container=$(docker compose --env-file hosts.env ps -q api)
  if [[ -z "$api_container" ]]; then
    echo 'Rattachement Mailman impossible : conteneur api introuvable apres le demarrage.' >&2
    exit 1
  fi
  attached=$(docker network inspect "$mailman_network" \
    --format '{{range $id, $container := .Containers}}{{$id}} {{end}}')
  if [[ " $attached " != *" $api_container "* ]]; then
    docker network connect "$mailman_network" "$api_container"
    echo 'API de preprod rattachee au reseau du noyau Mailman.'
  fi
fi
printf 'Preproduction running: %s\n' "$sha"
