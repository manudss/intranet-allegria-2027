#!/usr/bin/env bash
# No migrations, seed, old release gate, proxy, or public listener on this path.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset COMPOSE_FILE COMPOSE_PROJECT_NAME DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG NODE_OPTIONS
[[ $(id -u) == 0 && $# == 0 ]]
root=/opt/alegria-production
[[ ! -L $root && $(stat -c '%u:%g:%a' "$root") == 0:0:750 ]]
cd -- "$root"
[[ ! -L .deploy.lock ]]
exec 9>.deploy.lock
flock -n 9
for file in identity.env runtime.env; do
  [[ -f $file && ! -L $file && $(stat -c '%u:%g:%a' "$file") == 0:0:600 ]]
done
for file in .cutover-approved migration.env .recovered-private .recovery-transport/private.pem; do
  [[ ! -e $file && ! -L $file ]]
done
for file in compose.yml check-database.cjs smoke.sh; do
  [[ -f $file && ! -L $file && $(stat -c '%u:%g' "$file") == 0:0 ]]
done
[[ -z $(ss -Hlt 'sport = :18086') ]]
source=8452323f9ea1fa32fce78f4faed6f74d28d06cf6
config=sha256:a6b9a8a085e9a1304a9ce4028bbddc2734236deb755a84ef65d22cbce6438a2a
export PROD_RUNTIME_IMAGE=ghcr.io/manudss/intranet-allegria-2027-vps-production@sha256:4ce87aad4ec59f21ea587352b13bd8ffddf6f9a6bdfae460d9a72d69265a126b
compose=(docker --host unix:///var/run/docker.sock compose --env-file /dev/null --project-name alegria-production -f "$root/compose.yml")
[[ -z $("${compose[@]}" ps -aq api) ]]
docker --host unix:///var/run/docker.sock pull "$PROD_RUNTIME_IMAGE"
[[ $(docker image inspect --format '{{.Id}}' "$PROD_RUNTIME_IMAGE") == "$config" ]]
[[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$PROD_RUNTIME_IMAGE") == "$source" ]]
"${compose[@]}" config --quiet
docker --host unix:///var/run/docker.sock run --rm --user node --cap-drop ALL --security-opt no-new-privileges --memory 320m --cpus 0.75 --read-only \
  --env-file runtime.env --env-file identity.env --mount "type=bind,src=$root/check-database.cjs,dst=/app/check-database.cjs,readonly" \
  "$PROD_RUNTIME_IMAGE" node /app/check-database.cjs runtime
if ! "${compose[@]}" up --detach --wait --wait-timeout 120 --pull never --no-build api || ! bash smoke.sh http://127.0.0.1:18086; then
  "${compose[@]}" stop api
  echo 'The new production runtime did not pass private smoke and is stopped; no database or ingress rollback attempted.' >&2
  exit 4
fi
[[ $(ss -Hlt 'sport = :18086' | awk '{print $4}') == 127.0.0.1:18086 ]]
( set -o noclobber; printf 'source=%s\nimage=%s\nconfig=%s\nloopback=127.0.0.1:18086\n' "$source" "$PROD_RUNTIME_IMAGE" "$config" > .recovered-private )
printf 'Exact immutable production runtime passed private smoke; no edge, migration, seed, mail or health data activation.\n'
