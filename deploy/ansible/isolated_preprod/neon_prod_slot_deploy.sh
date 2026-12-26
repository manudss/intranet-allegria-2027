#!/usr/bin/env bash
# Only the private new slot and the separately provisioned Neon production database.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_PROJECT_NAME COMPOSE_FILE
sha=$1
runtime=$2
migrator=$3
fingerprint=$4
scratch=$5
[[ "$sha" =~ ^[0-9a-f]{40}$ && "$runtime" =~ ^sha256:[0-9a-f]{64}$ && "$migrator" =~ ^sha256:[0-9a-f]{64}$ && "$runtime" != "$migrator" ]]
[[ "$fingerprint" =~ ^[0-9a-f]{64}$ && "$scratch" = /run/alegria-neon-newprod-deploy && $EUID = 0 ]]
slot=/opt/alegria-production-neon
cd "$slot"
[[ ! -L "$slot" && $(stat -c '%u:%g:%a' "$slot") == 0:0:700 ]]
[[ ! -L .transport-lock && -f .transport-lock ]]
exec 9<>.transport-lock
flock -n 9
for p in identity.env runtime.env migration.env .roles-committed .release-pending .release-current compose.yml; do
  [[ ! -e $p && ! -L $p ]]
done
[[ -z $(ss -Hlt 'sport = :18090') && -n $(ss -Hlt 'sport = :18086') ]]
[[ $(awk '/^MemAvailable:/ {print $2}' /proc/meminfo) -gt 1572864 ]]
# Use a temporary registry-login config; the payload is never printed.
export DOCKER_CONFIG="$scratch/docker-config"
install -d -m 0700 "$DOCKER_CONFIG"
read -r actor < "$scratch/registry-actor"
[[ "$actor" =~ ^[a-zA-Z0-9_-]{1,50}$ ]]
docker login ghcr.io --username "$actor" --password-stdin < "$scratch/registry-token"
rm -f -- "$scratch/registry-token"
repo=ghcr.io/manudss/intranet-allegria-2027-vps-production
export PROD_RUNTIME_IMAGE="$repo@$runtime"
image="$repo@$migrator"
for ref in "$PROD_RUNTIME_IMAGE" "$image"; do
  docker pull "$ref"
  [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref") == "$sha" ]]
done
# Root in the container is needed only to write into the root-owned credential stage.
oslimit=(--rm --cap-drop ALL --security-opt no-new-privileges --memory 1g --cpus 1.5)
/usr/bin/python3 -I "$scratch/neon_prod_slot_unseal.py" "$fingerprint" < "$scratch/packet" |
  docker run "${oslimit[@]}" -i --user 0:0 --read-only --mount "type=bind,src=$slot,dst=/stage" \
    --mount "type=bind,src=$scratch/neon_prod_slot_bootstrap.mjs,dst=/app/neon_prod_slot_bootstrap.mjs,readonly" \
    "$image" node /app/neon_prod_slot_bootstrap.mjs
rm -f -- .transport-private.pem "$scratch/packet"
[[ -f .roles-committed ]]
for f in identity.env runtime.env migration.env; do [[ $(stat -c '%u:%g:%a' "$f") == 0:0:600 ]]; done
for kind in runtime migration; do
  docker run "${oslimit[@]}" --user node --env-file "$kind.env" --env-file identity.env \
    --mount "type=bind,src=$scratch/neon_prod_slot_check.cjs,dst=/app/check-database.cjs,readonly" \
    "$image" node /app/check-database.cjs "$kind"
done
install -m 0600 "$scratch/neon_prod_slot_compose.yml" compose.yml
compose=(docker compose --env-file /dev/null --project-name alegria-production-neon -f compose.yml)
"${compose[@]}" config --quiet
printf 'target=%s\nruntime=%s\nmigration=%s\n' "$sha" "$PROD_RUNTIME_IMAGE" "$image" > .release-pending
install -d -m 0700 logs
log=$(mktemp "logs/migration-$sha.XXXXXXXX")
docker run "${oslimit[@]}" --user node --env-file migration.env --env-file identity.env -e NODE_ENV=production \
  -e ALEGRIA_PRODUCTION_STRICT_DB=true "$image" npm run migration:run > "$log" 2>&1
verified=false
stop_unverified() {
  if [[ "$verified" != true ]]; then "${compose[@]}" stop api || true; fi
}
trap stop_unverified EXIT
"${compose[@]}" up -d --pull never --wait --wait-timeout 120 api
bash "$scratch/neon_prod_slot_smoke.sh" http://127.0.0.1:18090
for origin in https://intranet.alegria2027.fr https://m.alegria2027.fr; do
  code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H "Origin: $origin" 'http://127.0.0.1:18090/api/auth/logout')
  [[ "$code" == 204 ]]
done
code=$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://fixture.invalid' 'http://127.0.0.1:18090/api/auth/logout')
[[ "$code" == 403 ]]
[[ $(ss -Hlt 'sport = :18090' | awk '{print $4}') == 127.0.0.1:18090 ]]
mv -- .release-pending .release-current
verified=true
printf 'New production private release verified: %s\n' "$sha"
