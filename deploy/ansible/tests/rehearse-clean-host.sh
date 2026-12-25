#!/usr/bin/env bash
# Coexistence on a disposable GitHub Docker host. Never run this on a VPS.
set -Eeuo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
cd "$(dirname "$0")/../../.."
[[ $(git status --porcelain --untracked-files=no) == '' ]]
work=$(mktemp -d)
cloud=alegria-target-nextcloud
capture=alegria-target-mail-capture
web=alegria-ansible-fixture
base=/opt/alegria-ci-contract
busybox=busybox@sha256:ab3c17bffe320906cb217e1ef8d840a2c188a4a133b53216f6f10acb6360981d
for project in "$cloud" "$capture" "$web" alegria-mailman-fixture; do
  [[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]
  [[ -z $(docker volume ls -q --filter "label=com.docker.compose.project=$project") ]]
  [[ -z $(docker network ls -q --filter "label=com.docker.compose.project=$project") ]]
done
[[ ! -e "$base" && ! -L "$base" ]]
compose() { docker compose --project-directory "$work" -f "$work/$1.json" "${@:2}"; }
cleanup() {
  ec=$?; trap - EXIT
  for entry in nextcloud mail-capture; do
    if [[ -f "$work/$entry.json" ]]; then
      compose "$entry" down -v --remove-orphans || ec=1
    fi
  done
  if sudo -n test -f "$base/candidate.compose.json"; then
    sudo -n docker compose -p "$web" --project-directory "$base" -f "$base/candidate.compose.json" down -v || ec=1
  fi
  sudo -n rm -rf -- "$base"
  rm -rf -- "$work"
  exit "$ec"
}
trap cleanup EXIT

# Load the reviewed fixture images before starting the isolated containers. None are published.
docker pull "$busybox"
python3 - "$work" <<'D2FX'
import json, pathlib, secrets, sys
sys.path.insert(0, 'deploy/ansible')
from render_profiles import render, PROFILES

root = pathlib.Path(sys.argv[1])
digests = {'web':'20ae01494f634cde41ed7ff64ec4bd76795b54414bcbc19e0951d22d4e99d157',
           'postgres':'a21b89cba8b1d2fde2c32d6bf5b50d540ab370ac05e93dfc63ad36a8893341ae',
           'cache':'e4ee3e03ce8f75471f40937a7c6b2b0e500390b6812fcdf5cb32c01295ded446',
           'capture':'c17238042fcdd49d399934c56a42a896a32efdb857210556ea8b40cef4934f4c'}
req = {'classification':'review-only','profiles':{
  p:{'local_port':19110+i,'private_root':f'/etc/alegria-managed/{p}',
     'references':{svc:f'{img}@sha256:{digests.get(svc, "a" * 64)}' for svc,img in refs.items()}}
  for i,(p,refs) in enumerate(PROFILES.items())}}
profiles = render(req)
pg, redis, auth = (secrets.token_hex(20) for _ in range(3))
values = {'pg-password':pg,'redis-password':redis,
          'redis-config':f'bind 0.0.0.0\nprotected-mode yes\nrequirepass {redis}\nsave ""\nappendonly no\n',
          'cloud-admin':auth}
for fname, text in values.items():
    (root/fname).write_text(text if text.endswith('\n') else text+'\n')
for name in ('nextcloud','mail-capture'):
    model = profiles[name]
    for service in model['services'].values():
        service.pop('ports', None)
        service['networks'] = ['fixture']
    model['networks'] = {'fixture':{'internal':True}}
    if name == 'nextcloud':
        model['secrets']['cloud-admin'] = {'file':'placeholder'}
        for fname,value in model['secrets'].items():
            value['file'] = str(root/fname)
        web = model['services']['web']
        web['secrets'].append('cloud-admin')
        web['networks'] = {'fixture':{'aliases':['nextcloud.alegria.invalid','not-trusted.alegria.invalid']}}
        web['environment'].update(NEXTCLOUD_ADMIN_USER='fixture',
                                  NEXTCLOUD_ADMIN_PASSWORD_FILE='/run/secrets/cloud-admin',
                                  NEXTCLOUD_TRUSTED_DOMAINS='nextcloud.alegria.invalid')
        web['depends_on'] = {'postgres':{'condition':'service_healthy'},'cache':{'condition':'service_healthy'}}
        model['services']['cache']['secrets'].append('redis-password')
        model['services']['cache']['healthcheck'] = {
            'test':['CMD-SHELL','REDISCLI_AUTH="$$(cat /run/secrets/redis-password)" redis-cli ping | grep -Fx PONG'],
            'interval':'3s','timeout':'3s','retries':20}
    else:
        # This proves the isolated capture process, not the staged real SMTP/TLS/auth contract.
        del model['secrets']
        svc = model['services']['capture']
        svc.pop('secrets')
        svc['environment'] = {'MP_DATABASE':'/data/mailpit.db','MP_DISABLE_VERSION_CHECK':'true'}
    (root/(name+'.json')).write_text(json.dumps(model))
D2FX
for entry in nextcloud mail-capture; do
  jq -r '.services[].image' "$work/$entry.json" | while IFS= read -r image; do docker pull "$image"; done
  compose "$entry" up --detach --pull never
  test "$(docker network inspect --format '{{.Internal}}' "alegria-target-${entry}_fixture")" = true
  for id in $(compose "$entry" ps -q); do
    docker inspect --format '{{json .HostConfig.PortBindings}}' "$id" | jq -e '. == null or . == {}' >/dev/null
  done
done
# Exercise existing Caddy route rendering and generic Ansible operations in the presence of Nextcloud/Mailpit.
bash deploy/ansible/tests/render-routing.sh
bash deploy/ansible/tests/rehearse.sh
cloud_status() {
  docker run --rm --network "${cloud}_fixture" "$busybox" \
    wget -T 8 -qO- http://nextcloud.alegria.invalid/status.php |
    jq -e '.installed and (.maintenance | not) and (.needsDbUpgrade | not)' >/dev/null
}
for n in {1..38}; do if cloud_status; then break; fi; sleep 4; done
cloud_status
if docker run --rm --network "${cloud}_fixture" "$busybox" \
    wget -T 8 -qO- http://not-trusted.alegria.invalid/status.php; then
  echo 'Unexpected acceptance of an untrusted Nextcloud Host header'; exit 1
fi
mail_count() {
  docker run --rm --network "${capture}_fixture" "$busybox" wget -qO- http://capture:8025/api/v1/messages |
    jq -er '.total'
}
[[ $(mail_count) == 0 ]]
# Exercise the already-proved persistent Mailman lifecycle while the other processes are running.
# Its hook verifies reachability and independent process health while Mailman is actually up.
ALEGRIA_COEXISTENCE_FIXTURE=yes bash deploy/ansible/tests/rehearse-mailman-vps.sh
[[ $(mail_count) == 0 ]]
cloud_status
curl --noproxy '*' -fsS http://127.0.0.1:19100/ | grep -Fx 'v2'
compose nextcloud restart web
for n in {1..25}; do if cloud_status; then break; fi; sleep 3; done
cloud_status
compose nextcloud exec -T -u www-data web php occ user:info fixture | grep -q 'user_id: fixture'
printf '%s\n' 'Composite fixture: real Nextcloud/Postgres/Redis and independent Mailpit, generic Ansible/Caddy route checks, and real Mailman lifecycle coexist. No Jitsi media, Collectives plugin, production Auth, TLS/DNS or VPS equivalence asserted.'
