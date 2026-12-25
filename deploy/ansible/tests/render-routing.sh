#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
work=$(mktemp -d /tmp/alegria-routes.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
ansible-playbook -i deploy/ansible/tests/inventory.ini -c local deploy/ansible/render-routes.yml \
  -e ansible_python_interpreter=/usr/bin/python3 -e @deploy/ansible/tests/route-fixture.json \
  -e "alegria_render_path=$work/Caddyfile"
image=caddy@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d
docker pull "$image"
docker run --rm --network none -v "$work/Caddyfile:/candidate:ro" "$image" caddy adapt \
  --config /candidate --adapter caddyfile > "$work/adapted.json"
python3 - "$work/adapted.json" <<'PY'
import json, sys
from pathlib import Path
config = json.loads(Path(sys.argv[1]).read_text())['apps']['http']['servers']
assert len(config) == 1
fixture = next(iter(config.values()))
assert fixture['listen'] == [':80']
expected = {'site.alegria.invalid': '/site{http.request.uri}', 'mobile.alegria.invalid': '/m{http.request.uri}',
            'intranet.alegria.invalid': None}
for route in fixture['routes']:
    for source in route['match']:
        house = source['host'][0]
        prefix = expected.pop(house)
        entries = route['handle'][0]['routes']
        acts = [act for entry in entries for act in entry['handle']]
        assert any(act.get('handler') == 'static_response' and act.get('status_code') == 404 for act in acts)
        assert any(act.get('handler') == 'reverse_proxy' and act['upstreams'] == [{'dial': '127.0.0.1:19100'}] for act in acts)
        rewrites = [act['uri'] for act in acts if act.get('handler') == 'rewrite']
        assert rewrites == ([prefix] if prefix else []), rewrites
assert not expected, expected
PY
