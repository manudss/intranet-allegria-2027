#!/usr/bin/env bash
# Exact prod source, fixture data, internal network. No actual stage, release, or production endpoint.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
cd "$(dirname "$0")/../../.."
prod=8452323f9ea1fa32fce78f4faed6f74d28d06cf6
source="$GITHUB_WORKSPACE/.proof-prod-source"
[[ $(git -C "$source" rev-parse HEAD) == "$prod" && -z $(git -C "$source" status --porcelain) ]]
api=alegria-vps-candidate:$prod
migration=alegria-vps-candidate:migrate-$prod
database=docker.io/library/postgres@sha256:a14efa697bb582f59212a4f2005ba9429e8d5d1211c0473420c5355b81413006
if [[ ${1:-} == build ]]; then
  docker build --platform linux/amd64 --label "org.opencontainers.image.revision=$prod" \
    --target build --tag "$migration" -f "$source/Dockerfile.preview" "$source"
  docker build --platform linux/amd64 --label "org.opencontainers.image.revision=$prod" \
    --tag "$api" -f "$source/Dockerfile.preview" "$source"
  docker pull "$database"
  exit 0
fi
[[ ${1:-} == verify ]]
for image in "$api" "$migration"; do
  [[ $(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$prod" ]]
done
project=alegria-production-fixture
network=${project}_sandbox
[[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]
[[ -z $(docker volume ls -q --filter "label=com.docker.compose.project=$project") ]]
[[ -z $(docker network ls -q --filter "label=com.docker.compose.project=$project") ]]
work=$(mktemp -d)
compose() { docker compose --env-file /dev/null --project-directory "$work" -f "$work/compose.json" "$@"; }
cleanup() {
  ec=$?; trap - EXIT
  if [[ -f "$work/compose.json" ]]; then compose down -v --remove-orphans || ec=1; fi
  rm -rf -- "$work"
  exit "$ec"
}
trap cleanup EXIT
python3 -B - "$source/deploy/production/compose.yml" "$api" "$database" "$work/compose.json" <<'M8QN'
import json, sys, yaml
from pathlib import Path
sys.path.insert(0, 'deploy/ansible/tests')
from prod_shape_fixture import render
from test_clean_host_composition import fixture, port_plan, RESERVED
source, api, db, output = sys.argv[1:]
plan = render(yaml.safe_load(Path(source).read_text()), api, db)
ports, _ = port_plan([*fixture(), (plan['name'],plan)], RESERVED)
assert ports[19104] == plan['name']+'/api'
Path(output).write_text(json.dumps(plan))
M8QN
compose up --detach --pull never db
[[ $(docker network inspect --format '{{.Internal}}' "$network") == true ]]
[[ -z $(docker port "$(compose ps -q db)") ]]
for n in {1..25}; do if compose exec -T db pg_isready -h 127.0.0.1 -U fixture -d fixture; then break; fi; sleep 2; done
compose exec -T db pg_isready -h 127.0.0.1 -U fixture -d fixture
migrate() {
  docker run --rm --network "$network" --user node --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --cpus 1.5 -e NODE_ENV=production -e DB_SSL=false \
    -e DATABASE_URL=postgresql://fixture:fixture-only@db:5432/fixture "$migration" npm run migration:run
}
sql() { compose exec -T db psql -X -qAt -v ON_ERROR_STOP=1 -U fixture -d fixture -c "$1"; }
empty() { [[ $(sql 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM participants), (SELECT count(*) FROM document_links)') == '0|0|0' ]]; }
migrate
before=$(sql 'SELECT count(*) FROM migrations')
[[ $before =~ ^[1-9][0-9]*$ ]]
migrate
[[ $(sql 'SELECT count(*) FROM migrations') == "$before" ]]
empty
compose up --detach --pull never --wait --wait-timeout 85 api
compose exec -T api node - <<'J7SM'
const assert = require('node:assert/strict');
(async () => {
  const base = 'http://127.0.0.1:3000';
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.status, 'ok');
  assert.equal(health.environment, 'production');
  assert.equal(health.database, 'up');
  for (const route of ['/', '/site/', '/m/']) {
    const html = await (await fetch(base + route)).text();
    assert.match(html, /<app-root/);
    const asset = html.match(/src="(main-[A-Za-z0-9]+\.js)"/)[1];
    assert.match((await fetch(base + route + asset)).headers.get('content-type'), /javascript|ecmascript/);
  }
  assert.ok([401,403].includes((await fetch(base + '/api/users/me')).status));
})().catch(err => { console.error(err); process.exit(1); });
J7SM
empty
printf 'Production-shaped fixture: %s migrations, no user/content seeds, real API and three frontends with isolated PostgreSQL; no release, real Auth/Neon/Render, public route or email.\n' "$before"
