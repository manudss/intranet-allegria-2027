#!/usr/bin/env bash
# Non-activating installation of the reviewed VPS production files. Run as root.
# Does not set up SSH access or secrets, connect to Neon, start containers, or edit ingress.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $(id -u) == 0 && $# == 1 && $1 == --stage ]]
src=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
root=/opt/alegria-production
[[ ! -L "$root" ]]
if [[ -e "$root" ]]; then
  [[ -d "$root" && $(stat -c '%U:%G:%a' "$root") == root:root:750 ]]
  [[ ! -e "$root/.cutover-approved" ]]
else
  install -d -o root -g root -m 0750 -- "$root"
fi
[[ -z $(ss -Hlt 'sport = :18086') ]]
exec 9>"$root/.install.lock"
flock -n 9
required=(deploy.sh check-database.cjs compose.yml smoke.sh install.sh)
for filename in "${required[@]}"; do
  [[ -f "$src/$filename" && ! -L "$src/$filename" && ! -L "$root/$filename" ]]
done
for filename in deploy.sh smoke.sh install.sh; do bash -n "$src/$filename"; done
staging=$(mktemp -d "$root/.stage.XXXXXXXX")
trap 'rm -rf -- "$staging"' EXIT
for filename in "${required[@]}"; do
  mode=0640
  # A read-only bind mount exposes this non-secret code to the unprivileged `node` user.
  if [[ "$filename" == check-database.cjs ]]; then mode=0644; fi
  if [[ "$filename" == *.sh ]]; then mode=0750; fi
  install -o root -g root -m "$mode" -- "$src/$filename" "$staging/$filename"
done
# Check the Compose syntax with a fake isolated configuration, no daemon pull or write.
printf '%s\n' 'DATABASE_URL=postgresql://unused:unused@localhost/unused' > "$staging/runtime.env"
PROD_RUNTIME_IMAGE=ghcr.io/example/disabled@sha256:0000000000000000000000000000000000000000000000000000000000000000 \
  docker compose --env-file /dev/null --project-name alegria-production -f "$staging/compose.yml" config --quiet
for filename in "${required[@]}"; do mv -f -- "$staging/$filename" "$root/$filename"; done
cd "$root"
sha256sum "${required[@]}"
printf 'Alegria production files staged; no database, SSH or ingress activated.\n'
