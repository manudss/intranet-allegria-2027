#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
root=$(cd -- "$(dirname -- "$0")/../../.." && pwd)
cd "$root"
# The service under test is the exact fixed-path implementation. Never reuse a runner's existing project.
base=/opt/alegria-mailman-managed
project=alegria-mailman-fixture
volume=${project}_state
[[ ! -e "$base" && ! -L "$base" ]]
[[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]
if docker volume ls --format '{{.Name}}' | grep -Fxq "$volume"; then exit 1; fi
scratch=$(mktemp -d)
sudo -n install -d -m 0700 "$base"
clean() {
  if sudo -n test -f "$base/active.json"; then
    sudo -n docker compose --project-directory "$base" -p "$project" -f "$base/active.json" down -v
  elif sudo -n test -f "$base/next.json"; then
    sudo -n docker compose --project-directory "$base" -p "$project" -f "$base/next.json" down -v
  fi
  sudo -n rm -rf -- "$base"
  rm -rf -- "$scratch"
}
trap clean EXIT
revision=$(git rev-parse HEAD)
[[ $revision =~ ^[a-f0-9]{40}$ ]]
if [[ -n ${ALEGRIA_REHEARSAL_IMAGE_ID:-} ]]; then
  image=$ALEGRIA_REHEARSAL_IMAGE_ID
else
  docker build --platform linux/amd64 --iidfile "$scratch/image" \
    --label "org.opencontainers.image.revision=$revision" -f deploy/ansible/mailman/Dockerfile .
  image=$(<"$scratch/image")
fi
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
run() {
  python3 - "$1" "$image" "$revision" <<'PY' | sudo -n /usr/bin/python3 -I deploy/ansible/tests/mailman-runner-diagnostic.py
import json
import sys
r = {'protocol': 'mailman-fixture-v1', 'action': sys.argv[1]}
if r['action'] in ('apply', 'plan'):
    r.update(image=sys.argv[2], revision=sys.argv[3])
print(json.dumps(r))
PY
}
run preflight | jq -e '.protocol == "mailman-fixture-v1" and .status == "preflight-ok"'
run plan | jq -e '.status == "plan-ok"'
run apply | jq -e '.status == "healthy"'
run test | jq -e '.status == "synthetic-delivery-local"'
compose() {
  sudo -n docker compose --project-directory "$base" -p "$project" -f "$base/active.json" "$@"
}
compose restart --timeout 45 core
compose up --detach --pull never --wait --wait-timeout 100
compose exec -T core python /opt/alegria-mailman/probe.py verify
run status | jq -e '.status == "healthy"'
run apply | jq -e '.status == "already-healthy"'
mem() {
  compose exec -T core cat /sys/fs/cgroup/memory.peak
  compose exec -T core cat /sys/fs/cgroup/memory.events | awk '$1 == "oom_kill" { if ($2 == 0) clean=1 } END { exit !clean }'
}
mem
docker tag "$image" alegria-mailman-fixture-ci:healthy
cat > "$scratch/unhealthy.Dockerfile" <<'DOCKERFILE'
FROM alegria-mailman-fixture-ci:healthy
HEALTHCHECK --interval=1s --timeout=1s --start-period=0s --retries=2 CMD ["/usr/bin/false"]
DOCKERFILE
docker build --platform linux/amd64 --iidfile "$scratch/unhealthy" -f "$scratch/unhealthy.Dockerfile" "$scratch"
good_image=$image
image=$(<"$scratch/unhealthy")
if run apply; then echo 'The controller accepted a deliberately unhealthy runtime'; exit 1; fi
image=$good_image
run status | jq -e '.status == "healthy"'
compose exec -T core python /opt/alegria-mailman/probe.py verify
compose exec -T core python /opt/alegria-mailman/probe.py synthetic
mem
if [[ ${ALEGRIA_COEXISTENCE_FIXTURE:-} == yes ]]; then
  # These are known synthetic projects on this same disposable runner, not a user inventory.
  busybox=busybox@sha256:ab3c17bffe320906cb217e1ef8d840a2c188a4a133b53216f6f10acb6360981d
  id=$(compose ps -q core)
  docker inspect --format '{{json .HostConfig}}' "$id" | jq -e \
    '.NetworkMode == "none" and (.PortBindings == null or .PortBindings == {})' >/dev/null
  docker run --rm --network alegria-target-nextcloud_fixture "$busybox" \
    wget -T 8 -qO- http://nextcloud.alegria.invalid/status.php | jq -e '.installed'
  docker run --rm --network alegria-target-mail-capture_fixture "$busybox" wget -qO- http://capture:8025/api/v1/messages | jq -e '.total == 0'
  for port in 19100 19101 19102; do
    curl --noproxy '*' -fsS "http://127.0.0.1:$port/" | grep -Fx 'v2'
  done
  if [[ ${ALEGRIA_COEXISTENCE_PROD_SHAPE:-} == yes ]]; then
    bash deploy/ansible/tests/rehearse-prod-shape.sh verify
  fi
  printf '%s\n' 'Concurrent proofs passed; point-in-time docker memory usage, not an OVH sizing recommendation:'
  docker stats --no-stream --format '{{.Name}} memory={{.MemUsage}}'
fi
printf '%s\n' 'Persistent Mailman: exact restricted image, healthy managed install, local-only synthetic delivery and unchanged roster after restart.'
