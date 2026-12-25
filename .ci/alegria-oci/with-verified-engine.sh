#!/usr/bin/env bash
# Dedicated GitHub-hosted test daemon only. Buildx continues using the stock hosted runner daemon.
set -euo pipefail
umask 077
[[ ${GITHUB_ACTIONS-} == true && ${RUNNER_ENVIRONMENT-} == github-hosted &&
  ${GITHUB_REPOSITORY-} == manudss/intranet-allegria-2027 && ${GITHUB_EVENT_NAME-} == push && ${GITHUB_RUN_ATTEMPT-} == 1 &&
  ${GITHUB_REF-} == refs/heads/review/ovh-auth-engine-check-v3 && $(uname -s):$(uname -m) == Linux:x86_64 ]]
[[ ${GITHUB_RUN_ID:?} =~ ^[0-9]+$ ]]
work=$(mktemp -d "${RUNNER_TEMP:?}/alegria-engine.XXXXXXXX")
unit="alegria-oci-test-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}.service"
started=false
cleanup() {
  if [[ $started == true ]]; then sudo -n systemctl stop "$unit" || true; fi
  # The runner is ephemeral. Never operate on any preexisting daemon or directory.
}
trap cleanup EXIT
archive="$work/docker-29.10.2.tgz"
curl --proto '=https' --fail --silent --show-error --max-time 90 \
  --output "$archive" https://download.docker.com/linux/static/stable/x86_64/docker-29.10.2.tgz
# Same digest as the vendor's adjacent .sha256; deliberately pinned, not acquired from the network during this job.
printf '%s  %s\n' 6813af07af22b513006ef8c5a06ce9de8e19342274fdd300999ebd11ef5501d9 "$archive" | sha256sum -c -
tar --extract --gzip --file "$archive" --directory "$work" --no-same-owner
rm -f -- "$archive"
test -x "$work/docker/docker"; test -x "$work/docker/dockerd"
mkdir -m 700 "$work/cli"
python3 - "$work" "$(id -gn)" <<'PY'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]); grp=sys.argv[2]
settings={"hosts":[f"unix://{p}/engine.sock"],"group":grp,"data-root":str(p/"data"),"exec-root":str(p/"exec"),
          "pidfile":str(p/"engine.pid"),"bridge":"none","iptables":False,"ip6tables":False,"ip-forward":False,
          "ip-masq":False,"userland-proxy":False,"features":{"containerd-snapshotter":True}}
(p/"daemon.json").write_text(json.dumps(settings))
PY
"$work/docker/dockerd" --validate --config-file "$work/daemon.json"
# systemd and all elevated lifecycle operations are isolated to this job's one disposable engine.
existing_unit=$(systemctl list-units --all --plain --no-legend "$unit")
[[ -z $existing_unit ]]
sudo -n systemd-run --quiet --unit="$unit" --property=Type=exec --property=KillMode=control-group --property=PrivateNetwork=yes \
  --setenv="PATH=$work/docker:/usr/sbin:/usr/bin:/sbin:/bin" "$work/docker/dockerd" --config-file "$work/daemon.json"
started=true
main_pid=$(systemctl show --property=MainPID --value "$unit")
[[ $main_pid =~ ^[1-9][0-9]*$ ]]
runner_net=$(readlink /proc/self/ns/net)
engine_net=$(sudo -n readlink "/proc/$main_pid/ns/net")
[[ $runner_net == net:* && $engine_net == net:* && $runner_net != "$engine_net" ]]
export ALEGRIA_TEST_ENGINE_PATH="$work"
for _ in $(seq 1 30); do
  if [[ -S "$work/engine.sock" ]] && "$work/docker/docker" --host "unix://$work/engine.sock" --config "$work/cli" info > "$work/ready.log" 2>&1; then break; fi
  sleep 2
done
if ! [[ -s "$work/ready.log" && -S "$work/engine.sock" ]] ||
   ! "$work/docker/docker" --host "unix://$work/engine.sock" --config "$work/cli" info --format '{{json .DriverStatus}}' |
       jq -e 'any(.[]; .[0] == "driver-type" and (.[1]|startswith("io.containerd.snapshotter")))'; then
  sudo -n journalctl --no-pager -u "$unit" -n 45
  exit 1
fi
server_version=$("$work/docker/docker" --host "unix://$work/engine.sock" --config "$work/cli" version --format '{{.Server.Version}}')
[[ $server_version == 29.10.2 ]]
printf 'Isolated Docker engine version: %s\n' "$server_version"
"$@"
