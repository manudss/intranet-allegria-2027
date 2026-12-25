#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
root=$(cd -- "$(dirname -- "$0")/../../.." && pwd)
cd "$root"
fixture=deploy/mailman/lab/interactive/Dockerfile
[[ -f "$fixture" ]]
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
docker build --platform linux/amd64 --iidfile "$scratch/image.txt" \
  --label org.alegria.purpose=mailman-synthetic-fixture -f "$fixture" .
image=$(<"$scratch/image.txt")
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
python3 - "$image" > "$scratch/proof.json" <<'PY'
import json
import sys
print(json.dumps({'alegria_mailman_fixture_enabled': True, 'alegria_mailman_fixture_image': sys.argv[1]}))
PY
ansible-playbook -i localhost, deploy/ansible/mailman-fixture.yml -e "@$scratch/proof.json"
