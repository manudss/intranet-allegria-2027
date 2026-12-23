#!/usr/bin/env bash
# Run only against the isolated PostgreSQL container created below. No external credentials.
set -euo pipefail
runtime=${1:?runtime image required}
migration=${2:?migration image required}
[[ "$runtime" == alegria-vps-candidate:* && "$migration" == alegria-vps-candidate:migrate-* ]]
project=alegria-vps-check-$$
net=$project-net
pg=$project-db
api=$project-api
cleanup() {
  docker rm -fv "$api" "$pg" || true
  docker network rm "$net" || true
}
trap cleanup EXIT
# The disposable database never has a published host port.
docker network create "$net"
docker run -d --name "$pg" --network "$net" --memory 512m --cpus 1 \
  -e POSTGRES_USER=candidate -e POSTGRES_PASSWORD=candidate-only -e POSTGRES_DB=candidate postgres:17-alpine
for _ in $(seq 1 30); do
  if docker exec "$pg" pg_isready -h 127.0.0.1 -U candidate -d candidate; then break; fi
  sleep 1
done
docker exec "$pg" pg_isready -h 127.0.0.1 -U candidate -d candidate
url="postgresql://candidate:candidate-only@$pg:5432/candidate"
migrate() {
  docker run --rm --network "$net" --user node --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --cpus 1.5 -e NODE_ENV=production -e DB_SSL=false -e DATABASE_URL="$url" \
    "$migration" npm run migration:run
}
sql() { docker exec "$pg" psql -X -qAt -v ON_ERROR_STOP=1 -U candidate -d candidate -c "$1"; }
empty() {
  [[ $(sql 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM participants), (SELECT count(*) FROM document_links)') == '0|0|0' ]]
}
migrate
empty
before=$(sql 'SELECT count(*) FROM migrations')
[[ "$before" =~ ^[1-9][0-9]*$ ]]
sql 'CREATE SCHEMA candidate_rehearsal; CREATE TABLE candidate_rehearsal.sentinel (id int); INSERT INTO candidate_rehearsal.sentinel VALUES (907)'
migrate
[[ $(sql 'SELECT count(*) FROM migrations') == "$before" ]]
[[ $(sql 'SELECT id FROM candidate_rehearsal.sentinel') == 907 ]]
empty

docker run -d --name "$api" --network "$net" --user node --cap-drop ALL --security-opt no-new-privileges \
  --memory 1g --cpus 1.5 -e NODE_ENV=production -e DB_SSL=false -e DATABASE_URL="$url" \
  -e CORS_ORIGIN=http://127.0.0.1:18084 -e PREVIEW_DEPLOYMENT=false -e FAMILY_MAIL_PROVIDER=disabled \
  -e PREPROD_DISABLE_EXTERNAL_MAP_SERVICES=true -p 127.0.0.1::3000 "$runtime"
base=http://$(docker port "$api" 3000/tcp)
for _ in $(seq 1 45); do
  if curl -fsS "$base/health"; then break; fi
  sleep 2
done
if ! bash "$(dirname "$0")/smoke.sh" "$base"; then
  docker logs --tail 150 "$api"
  exit 1
fi
empty
printf 'Validated %s migrations; replay unchanged; no users, participants or document links after API startup.\n' "$before"
