#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
[[ ! -e /opt/alegria-ci-contract ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
cat > Dockerfile <<'EOF'
FROM busybox@sha256:ab3c17bffe320906cb217e1ef8d840a2c188a4a133b53216f6f10acb6360981d
ARG VERSION
ARG GOOD
RUN mkdir -p /www && printf '%s\n' "$VERSION" >/www/index.html && printf '#!/bin/sh\nexit %s\n' "$GOOD" >/bin/healthcheck && chmod 0555 /bin/healthcheck
CMD ["httpd", "-f", "-p", "8080", "-h", "/www"]
EOF
build() {
  local id
  docker build --network none --build-arg "VERSION=$1" --build-arg "GOOD=$2" -t alegria-fixture-build . >&2
  id=$(docker image inspect --format '{{.Id}}' alegria-fixture-build)
  docker tag "$id" "alegria-ci.invalid/fixture-http:${id#sha256:}"
  printf '%s\n' "alegria-ci.invalid/fixture-http:${id#sha256:}"
}
v1=$(build v1 0); v2=$(build v2 0); bad=$(build bad 1)
python3 - "$v1" "$v2" "$bad" <<'PY'
import json
import sys
from pathlib import Path
v1, v2, bad = sys.argv[1:]
initial = {name: {'image': v1, 'port': 19100 + i} for i, name in enumerate(['site', 'intranet', 'mobile'])}
service = {**initial, 'sample': {'image': v1, 'port': 19103}}
interfaces = {name: {**entry, 'image': v2} if name in initial else entry for name, entry in service.items()}
unhealthy = {**interfaces, 'site': {**interfaces['site'], 'image': bad}}
for name in ('initial', 'service', 'interfaces', 'unhealthy'):
    Path(name + '.json').write_text(json.dumps({'alegria_catalog': globals()[name]}))
PY
printf '[alegria]\nlocalhost\n' >inventory.ini
run_playbook() {
  ansible-playbook -i inventory.ini -c local -b "$GITHUB_WORKSPACE/deploy/ansible/site.yml" \
    -e ansible_python_interpreter=/usr/bin/python3 -e alegria_root=/opt/alegria-ci-contract \
    -e "alegria_operation=$1" -e "@$2.json"
}
stack() {
  sudo docker compose -p alegria-ansible-fixture --project-directory /opt/alegria-ci-contract \
    -f /opt/alegria-ci-contract/candidate.compose.json "$@"
}
body() { test "$(curl --noproxy '*' -fsS --retry 3 --retry-connrefused "http://127.0.0.1:$1/")" = "$2"; }
run_playbook fresh initial
body 19100 v1; body 19101 v1; body 19102 v1
if run_playbook fresh initial; then echo 'Unexpected fresh replay'; exit 1; fi
original=$(stack ps -q site)
run_playbook service service
[[ $(stack ps -q site) == "$original" ]]
body 19103 v1
sample=$(stack ps -q sample)
run_playbook interfaces interfaces
body 19100 v2; body 19101 v2; body 19102 v2
[[ $(stack ps -q site) != "$original" && $(stack ps -q sample) == "$sample" ]]
latest=$(stack ps -q site)
run_playbook interfaces interfaces
[[ $(stack ps -q site) != "$latest" && $(stack ps -q sample) == "$sample" ]]
if run_playbook interfaces unhealthy; then echo 'Unexpected unhealthy success'; exit 1; fi
body 19100 v2; body 19101 v2; body 19102 v2; body 19103 v1
[[ $(stack ps -q sample) == "$sample" ]]
sudo test ! -e /opt/alegria-ci-contract/unresolved.json
printf 'Validated clean install, replay refusal, service isolation, interface replacement, same-digest redeploy and rollback.\n'
