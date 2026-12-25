#!/usr/bin/env bash
# Hosted CI only. Builds and seed target are local to this runner; the test network has no egress.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_RUN_ID:-} =~ ^[1-9][0-9]{0,19}$ && ${GITHUB_RUN_ATTEMPT:-} =~ ^[1-9][0-9]{0,5}$ ]]
[[ ${GITHUB_SHA:-} =~ ^[a-f0-9]{40}$ && $(git rev-parse HEAD) == "$GITHUB_SHA" ]]
prefix="alegria-render-main-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
seed_image="$prefix-seed"
app_image="$prefix-runtime"
docker build --target build -f Dockerfile.preview -t "$seed_image" .
docker build --target runtime -f Dockerfile.preview --label "org.opencontainers.image.revision=$GITHUB_SHA" -t "$app_image" .
docker pull postgres:17
network=$(docker network create --internal "$prefix")
db= auth= app=
cleanup() {
  local rc=$?
  if [[ "$rc" != 0 && -n "$app" ]]; then
    printf '%s\n' 'Runtime diagnostics (local fictional Docker only):'
    docker inspect --format 'Status={{.State.Status}} OOMKilled={{.State.OOMKilled}} ExitCode={{.State.ExitCode}}' "$app" || true
    docker logs --tail 50 "$app" || true
  fi
  for id in "$app" "$auth" "$db"; do
    if [[ -n "$id" ]]; then docker rm -f "$id" || true; fi
  done
  docker network rm "$network" || true
}
trap cleanup EXIT
db=$(docker run -d --name "$prefix-db" --network "$network" -e POSTGRES_USER=fixture_user \
  -e POSTGRES_PASSWORD=disposable_fixture -e POSTGRES_DB=neondb postgres:17)
for _ in $(seq 1 35); do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U fixture_user -d neondb; then break; fi
  sleep 2
done
docker exec "$db" pg_isready -h 127.0.0.1 -U fixture_user -d neondb
db_env=(-e DB_HOST=localhost -e DB_PORT=5432 -e DB_USER=fixture_user -e DB_PASSWORD=disposable_fixture -e DB_NAME=neondb)
fixture_env=(
  -e NODE_ENV=test -e NEON_AUTH_SEED_TARGET=ci-fixture
  -e NEON_AUTH_BASE_URL=http://127.0.0.1:18729/allegria_auth_preview/auth
  -e NEON_AUTH_APP_ORIGIN=http://localhost:3000
  -e NEON_AUTH_SERVICE_EMAIL=ci-fixture@allegria.local
  -e NEON_AUTH_SERVICE_PASSWORD=local-auth-fixture-only
)
auth=$(docker run -d --name "$prefix-auth" --network "container:$db" --cap-drop ALL \
  --security-opt no-new-privileges "${fixture_env[@]}" --entrypoint node "$seed_image" scripts/neon-auth-fixture.mjs)
ready=false
for _ in $(seq 1 20); do
  if docker exec "$auth" node -e 'fetch("http://127.0.0.1:18729/health").then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))'; then ready=true; break; fi
  sleep 1
done
[[ "$ready" == true ]]
export FAMILY_HEALTH_ENCRYPTION_KEY
FAMILY_HEALTH_ENCRYPTION_KEY=$(openssl rand -base64 32)
docker run --rm --network "container:$db" --cap-drop ALL --security-opt no-new-privileges \
  "${fixture_env[@]}" "${db_env[@]}" -e FAMILY_HEALTH_ENCRYPTION_KEY -e PREVIEW_DEPLOYMENT=true \
  --entrypoint /bin/sh "$seed_image" -ec 'npm run migration:run && npm run seed:api'
# The runtime has no fixture, no issuer, no capture/SMTP flags and no legacy authentication mode.
docker rm -f "$auth"
auth=
app=$(docker run -d --name "$prefix-runtime" --network "container:$db" --memory 512m \
  "${db_env[@]}" -e FAMILY_HEALTH_ENCRYPTION_KEY \
  -e DATABASE_URL=postgresql://fixture_user:disposable_fixture@127.0.0.1:5432/neondb \
  -e DB_SSL=false -e CORS_ORIGIN=http://127.0.0.1:3000 "$app_image")
# Render health checks are external to the process. Keep the probe outside the app's
# 512 MiB memory group while still sharing only the isolated fixture network namespace.
docker run --rm -i --network "container:$db" --cap-drop ALL --security-opt no-new-privileges \
  --entrypoint node "$app_image" --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
const request = (path, init={}) => fetch(`http://127.0.0.1:3000${path}`, { ...init, redirect:'error', signal:AbortSignal.timeout(3000) });
let ready=false;
for (let i=0; i<45; i++) {
  try { if ((await request('/health')).ok) { ready=true;break; } } catch { /* boot */ }
  await setTimeout(2000);
}
assert.ok(ready, 'The Auth-closed candidate did not start. Do not expose the runtime.');
for(const route of ['/', '/m/', '/site/']) {
  const response=await request(route);
  assert.ok(response.ok);
  assert.match(await response.text(),/<html/i);
}
const mail=await request('/api/auth/email-options');
assert.ok(mail.ok);
assert.equal((await mail.json()).enabled,false);
assert.equal((await request('/api/auth/test-account')).status,404);
assert.equal((await request('/api/rehearsal')).status,404);
const login=await request('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://127.0.0.1:3000'},body:JSON.stringify({email:'nobody@allegria.local',password:'not-a-real-password'})});
assert.ok([403,503].includes(login.status),'Expected login to fail closed.');
assert.equal(login.headers.get('Set-Cookie'),null);
NODE

# Separate proof: no fixture Auth service, no managed identity configuration, no reset.
docker rm -f "$app"
app=
fixture_db=alegria_render_main_fixture
docker exec "$db" createdb -U fixture_user "$fixture_db"
marker=$(docker run --rm --network "container:$db" --cap-drop ALL --security-opt no-new-privileges \
  -e GITHUB_ACTIONS -e GITHUB_RUN_ID -e GITHUB_RUN_ATTEMPT -e GITHUB_SHA -e ALEGRIA_RENDER_FIXTURE_ONLY=docker-loopback-v1 \
  --entrypoint /app/node_modules/.bin/tsx "$seed_image" .ci/alegria-render-main/prepare-loopback-fixture.ts)
[[ "$marker" =~ ^sha256:[0-9a-f]{64}$ ]]
# The runtime principal can inspect but not replace the receipt. No cloud credentials are used.
docker exec -i "$db" psql -v ON_ERROR_STOP=1 -U fixture_user -d "$fixture_db" <<'SQL'
CREATE ROLE fixture_runtime LOGIN PASSWORD 'disposable_runtime';
GRANT USAGE ON SCHEMA alegria_render_control TO fixture_runtime;
GRANT SELECT ON alegria_render_control.release TO fixture_runtime;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO fixture_runtime;
SQL
docker exec "$db" psql -U fixture_user -d "$fixture_db" -v ON_ERROR_STOP=1 -Atc \
  "SELECT has_table_privilege('fixture_runtime','alegria_render_control.release','SELECT') AND NOT has_table_privilege('fixture_runtime','alegria_render_control.release','INSERT,UPDATE,DELETE,TRUNCATE')" | grep -Fx t
bound_image="$prefix-bound-runtime"
docker build -f .ci/alegria-render-main/Dockerfile.bound-fixture --build-arg "BASE_IMAGE=$app_image" \
  --build-arg "SOURCE_SHA=$GITHUB_SHA" -t "$bound_image" .
run_bound() {
  local expected_marker=$1 expected_source=$2
  app=$(docker run -d --name "$prefix-bound" --network "container:$db" --memory 512m \
    -e FAMILY_HEALTH_ENCRYPTION_KEY -e DB_SSL=false -e CORS_ORIGIN=http://127.0.0.1:3000 \
    -e DATABASE_URL=postgresql://fixture_runtime:disposable_runtime@127.0.0.1:5432/alegria_render_main_fixture \
    -e ALEGRIA_RENDER_MAIN_TEST=closed-auth-v1 -e ALEGRIA_RENDER_MAIN_DATABASE="$fixture_db" \
    -e ALEGRIA_RENDER_MAIN_SOURCE="$expected_source" -e ALEGRIA_RENDER_MAIN_SEED_MARKER="$expected_marker" "$bound_image")
}
probe_bound() {
  docker run --rm -i --network "container:$db" --cap-drop ALL --security-opt no-new-privileges \
    --entrypoint node "$app_image" --input-type=module - "$1" "$2" "$3" <<'NODE'
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';
const [status,source,marker]=process.argv.slice(2);
let response;
for (let i=0; i<35; i++) {
  try { response = await fetch('http://127.0.0.1:3000/health',{signal:AbortSignal.timeout(2500)}); break; } catch { /* boot */ }
  await setTimeout(1000);
}
assert.equal(response?.status,Number(status));
const report=await response.json();
if (status==='200') {
  assert.equal(report.revision,source);
  assert.equal(report.seedMarker,marker);
  const mail=await fetch('http://127.0.0.1:3000/api/auth/email-options',{signal:AbortSignal.timeout(2500)});
  assert.ok(mail.ok);
  assert.equal((await mail.json()).enabled,false);
} else {
  assert.equal(report.revision,undefined);
  assert.equal(report.seedMarker,undefined);
}
NODE
}
run_bound "$marker" "$GITHUB_SHA"
probe_bound 200 "$GITHUB_SHA" "$marker"
docker rm -f "$app"
app=
wrong_marker=sha256:0000000000000000000000000000000000000000000000000000000000000000
[[ "$marker" != "$wrong_marker" ]]
run_bound "$wrong_marker" "$GITHUB_SHA"
probe_bound 503 "$GITHUB_SHA" "$wrong_marker"
