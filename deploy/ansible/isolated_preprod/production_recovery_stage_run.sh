#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${GITHUB_REPOSITORY-}" == manudss/intranet-allegria-2027 && "${GITHUB_REF-}" == refs/heads/review/alegria-preprod-ovh-authoff-dec26 && "${GITHUB_RUN_ATTEMPT-}" == 1 && "${GITHUB_EVENT_NAME-}" == push ]] || exit 2
tmp=$(mktemp -d "$RUNNER_TEMP/alegria-ssh.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
printf '%s\n' "${ISOLATED_OVH_SSH_PRIVATE_KEY:?}" > "$tmp/key"
printf '%s\n' "${ISOLATED_OVH_SSH_HOST_PIN:?}" > "$tmp/known_hosts"
unset ISOLATED_OVH_SSH_PRIVATE_KEY ISOLATED_OVH_SSH_HOST_PIN SSH_AUTH_SOCK
[[ $(wc -l < "$tmp/known_hosts") -eq 1 ]]
read -r host kind pub extra < "$tmp/known_hosts"
[[ "$host" =~ ^vps-[0-9a-f]{8}\.vps\.ovh\.net$ && "$kind" == ssh-ed25519 && "$pub" =~ ^[A-Za-z0-9+/=]{68}$ && -z "$extra" ]]
ssh-keygen -lf "$tmp/known_hosts" > "$tmp/host-fingerprint"
[[ $(cut -d ' ' -f 2 "$tmp/host-fingerprint") == SHA256:RiO3XZEaKZx3MY9YvQrVjzVbEx++2xBYcJu8iDt+cBg ]]
ssh-keygen -lf "$tmp/key" > "$tmp/client-fingerprint"
[[ $(cut -d ' ' -f 2 "$tmp/client-fingerprint") == SHA256:DJ9B4x4/CDOZeZVwdOd3QJzYViA1gceVec0wk3ttPfk ]]
[[ "$tmp" =~ ^[a-zA-Z0-9/._-]+$ ]]
cat > "$tmp/ssh_config" <<CFG
Host alegria-ovh-isolated
    HostName $host
    User ubuntu
    Port 22
    BatchMode yes
    PasswordAuthentication no
    KbdInteractiveAuthentication no
    IdentitiesOnly yes
    IdentityAgent none
    IdentityFile $tmp/key
    StrictHostKeyChecking yes
    UserKnownHostsFile $tmp/known_hosts
    GlobalKnownHostsFile /dev/null
    HostKeyAlgorithms ssh-ed25519
    UpdateHostKeys no
    ConnectTimeout 8
CFG
printf '%s\n' 'alegria-ovh-isolated ansible_connection=ssh ansible_user=ubuntu ansible_python_interpreter=/usr/bin/python3' > "$tmp/inventory"
export ANSIBLE_HOST_KEY_CHECKING=True
export ANSIBLE_SSH_USETTY=false
export ANSIBLE_PIPELINING=true
export ANSIBLE_SSH_ARGS="-F $tmp/ssh_config -o ControlMaster=no -o RequestTTY=no"
export ANSIBLE_NOCOLOR=1
bin="$RUNNER_TEMP/ansible-ovh/bin"
[[ "${OVH_PROD_RECOVERY_OPERATION-}" == host-only-no-secrets ]]
[[ "$(cat deploy/ansible/isolated_preprod/production-recovery-host-only-once.txt)" == "${OVH_PROD_RECOVERY_EXPECTED:?}" ]]
source=8452323f9ea1fa32fce78f4faed6f74d28d06cf6
repo=https://github.com/manudss/intranet-allegria-2027.git
review=deploy/ansible/isolated_preprod
actual=$(git ls-remote "$repo" refs/heads/prod | cut -f1)
[[ "$actual" == "$source" ]]
git fetch --no-tags --depth=1 "$repo" "$source"
[[ $(git rev-parse FETCH_HEAD) == "$source" ]]
mkdir -m 0700 "$tmp/bundle"
for f in install.sh deploy.sh smoke.sh compose.yml check-database.cjs; do
  git show "$source:deploy/production/$f" > "$tmp/bundle/$f"
done
cp -- "$review/"{historical-8452323.sha256,stage-recovery-key.sh} "$tmp/bundle/"
(cd "$tmp/bundle" && sha256sum --check historical-8452323.sha256)
export OVH_PROD_RECOVERY_LOCAL_BUNDLE="$tmp/bundle"
if ! "$bin/ansible-playbook" -i "$tmp/inventory" "$review/production-recovery-stage.yml" > "$tmp/prod-stage.log" 2>&1; then
  awk '/^TASK /{task=$0} /^fatal:/{print task}' "$tmp/prod-stage.log" >&2
  printf 'Production files/host transport not verified; check the exact stage before retry.\n' >&2
  exit 4
fi
awk '/^alegria-ovh-isolated[ ]+:/{print}' "$tmp/prod-stage.log"
receipt=$(sed -nE 's/^[[:space:]]*"(PROD_RECOVERY_HOST_KEY_PUBLIC_DER_B64=[A-Za-z0-9+/=]{480,650})"[[:space:]]*$/\1/p' "$tmp/prod-stage.log")
[[ "$(wc -l <<< "$receipt")" == 1 && "$receipt" == PROD_RECOVERY_HOST_KEY_PUBLIC_DER_B64=* ]]
printf '%s\n' "$receipt"
printf 'Production stage only: no database connection, no service start, no ingress.\n'
