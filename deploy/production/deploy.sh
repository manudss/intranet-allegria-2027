#!/usr/bin/env bash
# Install outside GitHub, root-owned. Invoke only via a dedicated SSH forced command.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset COMPOSE_FILE COMPOSE_PROJECT_NAME DOCKER_HOST DOCKER_CONTEXT
cd /opt/alegria-production
exec 9>.deploy.lock
flock -n 9 || { echo 'Another production deployment is running.' >&2; exit 1; }
[[ -f .cutover-approved && ! -L .cutover-approved ]] || { echo 'Production deployment is not armed.' >&2; exit 1; }
for file in .cutover-approved identity.env runtime.env migration.env check-database.cjs compose.yml smoke.sh; do
  [[ -f "$file" && ! -L "$file" && $(stat -c '%u' "$file") == 0 ]]
  [[ ! -w "$file" || $(id -u) == 0 ]]
  mode=$(stat -c '%a' "$file")
  (( (8#$mode & 0022) == 0 ))
done
for file in identity.env runtime.env migration.env; do
  [[ $(stat -c '%a' "$file") == 600 ]]
  # Give Docker and Compose the same raw input (no interpolation or whitespace ambiguity).
  ! grep -q $'\r' "$file"
  awk '/^[[:space:]]*($|#)/{next} !/^[A-Z_][A-Z0-9_]*=/{exit 1} {sub(/=.*/,""); if (seen[$0]++) exit 1}' "$file"
done

# Identity is out of band and cannot override either connection file. The migration file
# carries only the direct URL and cannot alter Node, pg or TLS behavior.
awk -F= '/^[[:space:]]*($|#)/{next} !/^(PROD_NEON_HOST|PROD_NEON_BRANCH_ID|PROD_DATABASE|PROD_RUNTIME_ROLE|PROD_MIGRATION_ROLE|PROD_BLOCKED_PREPROD_HOST|PROD_BLOCKED_PREPROD_BRANCH)=/{exit 1}' identity.env
awk '/^[[:space:]]*($|#)/{next} !/^DATABASE_URL=/{exit 1}' migration.env
! grep -Eq '^(NODE_OPTIONS|NODE_TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|PG[A-Z_]*|PROD_NEON_[A-Z_]*|PROD_BLOCKED_PREPROD_[A-Z_]*|PROD_DATABASE|PROD_RUNTIME_ROLE|PROD_MIGRATION_ROLE)=' runtime.env

IFS= read -r sha
IFS= read -r runtime_digest
IFS= read -r migration_digest
IFS= read -r actor
IFS= read -r token
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$actor" =~ ^[A-Za-z0-9-]{1,50}$ && -n "$token" ]]
[[ "$runtime_digest" =~ ^sha256:[a-f0-9]{64}$ && "$migration_digest" =~ ^sha256:[a-f0-9]{64}$ ]]
repo=ghcr.io/manudss/intranet-allegria-2027-vps-production
export PROD_RUNTIME_IMAGE="$repo@$runtime_digest"
migration_image="$repo@$migration_digest"
compose=(docker compose --env-file /dev/null --project-name alegria-production -f compose.yml)
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf -- "$DOCKER_CONFIG"' EXIT
printf '%s' "$token" | docker login ghcr.io --username "$actor" --password-stdin
unset token
for ref in "$PROD_RUNTIME_IMAGE" "$migration_image"; do
  docker pull "$ref"
  [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$ref") == "$sha" ]]
done
"${compose[@]}" config --quiet

limit=(--rm --user node --cap-drop ALL --security-opt no-new-privileges --memory 1g --cpus 1.5)
# The two files must expose different least-privilege roles on the same pinned Neon branch.
# Check both before the first application write. Never give the API the migration login.
for role in runtime migration; do
  docker run "${limit[@]}" --env-file "$role.env" --env-file identity.env \
    --mount type=bind,src="$PWD/check-database.cjs",dst=/app/check-database.cjs,readonly \
    "$migration_image" node /app/check-database.cjs "$role"
done
old=$("${compose[@]}" ps -q api)
old_ref=''
if [[ -n "$old" ]]; then old_ref=$(docker inspect --format '{{.Config.Image}}' "$old"); fi
printf 'target=%s\nruntime=%s\nmigration=%s\nprevious=%s\n' "$sha" "$PROD_RUNTIME_IMAGE" "$migration_image" "$old_ref" > .release-pending
# Use TypeORM directly. Do not invoke db:migrate (it chains the legacy preview wrapper).
install -d -m 0700 logs
# Relevés d'activité Neon écrits par l'API (uid 1000 = node dans l'image).
install -d -m 0750 -o 1000 -g 1000 state
log=$(mktemp "logs/migration-$sha.XXXXXXXX")
if ! docker run "${limit[@]}" --env-file migration.env -e NODE_ENV=production \
  -e ALEGRIA_PRODUCTION_STRICT_DB=true "$migration_image" npm run migration:run > "$log" 2>&1; then
  echo 'Migration did not complete. API unchanged; check the protected VPS migration log.' >&2
  exit 1
fi
if ! "${compose[@]}" up -d --pull never --wait --wait-timeout 120 api || ! bash smoke.sh http://127.0.0.1:18086; then
  echo 'Release not verified. Do not roll schema back automatically; see .release-pending and the runbook.' >&2
  exit 1
fi
mv -f -- .release-pending .release-current
printf 'Verified production release %s\n' "$sha"
