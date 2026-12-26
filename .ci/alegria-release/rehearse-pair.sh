#!/usr/bin/env bash
# Build the two immutable images of one exact commit on this throwaway runner, verify their
# manifests, then exercise them locally against a disposable database.
#
# Nothing leaves the runner: the OCI archives and the loaded images stay in RUNNER_TEMP, and the
# only kept output is the sanitized JSON report this script writes, stage by stage, so a failure
# still leaves readable evidence without any raw log or environment value.
#
# Usage: rehearse-pair.sh <source-sha> <source-tree>
set -euo pipefail
umask 077

sha=${1:?usage: rehearse-pair.sh <source-sha> <source-tree>}
tree=${2:?usage: rehearse-pair.sh <source-sha> <source-tree>}
[[ $sha =~ ^[0-9a-f]{40}$ && $tree =~ ^[0-9a-f]{40}$ ]]
cd "$(git rev-parse --show-toplevel)"
[[ $(git rev-parse "$sha^{tree}") == "$tree" ]] || { echo "rehearsal refused: $sha does not carry tree $tree" >&2; exit 1; }

out=${REHEARSAL_OUT:-$RUNNER_TEMP/alegria-rehearsal}
mkdir -p "$out"
work=$(mktemp -d "$RUNNER_TEMP/source.XXXXXXXX")
db="alegria-rehearsal-db-$$"
app="alegria-rehearsal-app-$$"
failed_stage=null
cleanup() { docker rm -f "$app" "$db" >/dev/null 2>&1 || true; rm -rf -- "$work"; }
merge() {
  python3 - "$out" "$sha" "$tree" "$failed_stage" <<'PY'
import json, sys
from pathlib import Path
out, sha, tree, failed = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
report = {'source_sha': sha, 'source_tree': tree, 'published': False, 'stages': {}}
for name in ('build', 'verify', 'load', 'probes', 'database', 'boot'):
    path = out / f'stage-{name}.json'
    if path.exists():
        report['stages'][name] = json.loads(path.read_text())
report['failed_stage'] = None if failed == 'null' else failed
(out / 'report.json').write_text(json.dumps(report, indent=2, sort_keys=True) + '\n')
PY
}
on_error() { status=$?; merge; echo "rehearsal failed at stage: $failed_stage" >&2; exit $status; }
trap 'on_error' ERR
trap cleanup EXIT

# 1. Source archive of the pinned commit, exactly as the production builder does it.
failed_stage=source
mkdir "$work/context"
git -c tar.umask=0002 archive --format=tar "$sha" > "$work/source.tar"
[[ $(git get-tar-commit-id < "$work/source.tar") == "$sha" ]]
tar -xf "$work/source.tar" -C "$work/context"
archive_hash=$(sha256sum "$work/source.tar" | cut -d' ' -f1)
recipe_hash=$(sha256sum "$work/context/Dockerfile.preview" | cut -d' ' -f1)
lock_hash=$(sha256sum "$work/context/package-lock.json" | cut -d' ' -f1)
printf 'revision=%s\nsource_sha=%s\nlock_sha=%s\nrecipe_sha=%s\n' \
  "$sha" "$archive_hash" "$lock_hash" "$recipe_hash" > "$out/inputs"

# 2. Both images, same targets and labels as .ci/alegria-release/build-pair.sh.
failed_stage=build
for component in runtime migration; do
  target=runtime; [[ $component != migration ]] || target=build
  docker buildx build --platform linux/amd64 --file "$work/context/Dockerfile.preview" --target "$target" \
    --provenance=false --sbom=false \
    --label "org.opencontainers.image.revision=$sha" \
    --label "org.opencontainers.image.title=alegria-ovh-durable-$component" \
    --label "com.alegria.github-build.recipe-sha256=$recipe_hash" \
    --label "com.alegria.github-build.source-sha256=$archive_hash" \
    --label "com.alegria.github-build.lock-sha256=$lock_hash" \
    --tag "alegria-ovh-durable-$component:$sha" --metadata-file "$out/$component.metadata.json" \
    --output "type=oci,dest=$out/$component.oci.tar,oci-mediatypes=true,compression=gzip" "$work/context"
  printf '%s %s\n' "$component" "$(stat -c%s "$out/$component.oci.tar")"
done | python3 -c 'import json,sys; print(json.dumps({k:int(v) for k,v in (l.split() for l in sys.stdin if l.strip())}, sort_keys=True))' \
  > "$out/stage-build.json"
merge

# 3. Independent manifest verification with the repository tool, one result per component.
failed_stage=verify
for component in runtime migration; do
  python3 -I .ci/alegria-release/verify_oci.py "$out/$component.oci.tar" "$sha" "$component" \
    "$out/inputs" "$out/$component.metadata.json" > "$out/$component.verify.json"
done
python3 - "$out" <<'PY' > "$out/stage-verify.json"
import json, sys
from pathlib import Path
out = Path(sys.argv[1])
print(json.dumps({c: {k: json.loads((out / f'{c}.verify.json').read_text())[k]
                      for k in ('manifest', 'config', 'archive', 'bytes', 'platform')}
                  for c in ('runtime', 'migration')}, sort_keys=True))
PY
merge

# 4. Load the archives into this runner's daemon only.
failed_stage=load
for component in runtime migration; do
  skopeo copy --quiet "oci-archive:$out/$component.oci.tar" "docker-daemon:alegria-rehearsal-$component:$sha"
done
printf '{"runtime":"ok","migration":"ok"}\n' > "$out/stage-load.json"
merge

# 5. Image probes: deterministic, no external service.
failed_stage=probes
runtime_probe=$(docker run --rm --entrypoint /usr/local/bin/node "alegria-rehearsal-runtime:$sha" \
  -e 'process.stdout.write(require("fs").existsSync("/app/dist/apps/api/main.js")?"main.js":"missing")')
[[ $runtime_probe == main.js ]]
migration_refusal=$(docker run --rm --entrypoint /usr/local/bin/node "alegria-rehearsal-migration:$sha" \
  /app/scripts/ovh-persistent-step.cjs unknown-rehearsal-mode 2>&1 || true)
grep -q 'Unknown preprod maintenance operation' <<< "$migration_refusal"
printf '{"runtime":"main.js","migration":"unknown-mode-refused"}\n' > "$out/stage-probes.json"
merge

# 6. Disposable database: creation, readiness and address, each recorded separately.
failed_stage=database
docker pull --quiet postgres:17 >/dev/null
db_created=false; db_ready=false; ready_seconds=null; create_error=null
if db_out=$(docker run -d --name "$db" -p 127.0.0.1::5432 -e POSTGRES_HOST_AUTH_METHOD=trust \
     postgres:17 -c alegria.test_cluster=isolated-rehearsal-v1 2>"$out/db-create.err"); then
  db_created=true
  for i in $(seq 1 45); do
    if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then
      db_ready=true; ready_seconds=$i; break
    fi
    sleep 1
  done
else
  create_error=$(tail -c 400 "$out/db-create.err" | tr '\n' ' ')
fi
DB_ERROR="$create_error" python3 - "$out" "$db_created" "$db_ready" "$ready_seconds" <<'PY' > "$out/stage-database.json"
import json, os, sys
out, created, ready, seconds = sys.argv[1:5]
error = os.environ.get('DB_ERROR', '')
print(json.dumps({'created': created == 'true', 'ready': ready == 'true',
                  'ready_seconds': None if seconds == 'null' else int(seconds),
                  'create_error': None if error in ('', 'null') else error}, sort_keys=True))
PY
merge
[[ $db_ready == true ]] || { echo "rehearsal: the disposable database never became ready" >&2; false; }
address=$(docker port "$db" 5432/tcp)
[[ $address =~ ^127\.0\.0\.1:([1-9][0-9]{3,4})$ ]]
port=${BASH_REMATCH[1]}

# 7. Boot probe: the runtime starts against the disposable database and answers /health.
failed_stage=boot
boot=refused
docker run -d --name "$app" -p 127.0.0.1::3000 \
  -e DATABASE_URL="postgres://postgres@127.0.0.1:$port/postgres" \
  -e DATABASE_URL_DIRECT="postgres://postgres@127.0.0.1:$port/postgres" \
  -e NODE_ENV=production "alegria-rehearsal-runtime:$sha" >/dev/null || true
if [[ $(docker inspect -f '{{.State.Running}}' "$app" 2>/dev/null) == true ]]; then
  app_port=$(docker port "$app" 3000/tcp | awk -F: 'NR==1{print $2}')
  for _ in $(seq 1 30); do
    if [[ -n $app_port ]] && curl -fsS -o /dev/null "http://127.0.0.1:$app_port/health"; then boot=ok; break; fi
    sleep 1
  done
fi
printf '{"runtime_boot":"%s"}\n' "$boot" > "$out/stage-boot.json"
failed_stage=null
merge
python3 - "$out/report.json" <<'PY'
import json, sys
print(json.dumps(json.load(open(sys.argv[1])), sort_keys=True))
PY
